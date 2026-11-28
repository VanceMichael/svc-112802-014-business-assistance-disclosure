import { Store } from './store.mjs';
import { readRecords } from '../records.mjs';

const DESK = 'desk';

/**
 * 把四类来源资料重建成引擎案卷。
 * 来源资料是各侧分别报告的历史事实，可能不完整，因此这里直接落库，
 * 不走接办/签发闸门；闸门只约束之后发生的新操作。
 */
export function buildStore(records) {
  const store = new Store();
  const { ticket = [], exhibit = [], work = [], reply = [] } = records;

  // 来件：同一 confirmedMatter 的来件登记到同一事项，确认关系双向留痕
  const matterIdByTicket = new Map();
  for (const t of ticket) {
    let matter = t.confirmedMatter ? [...store.matters.values()].find((m) => m.id === t.confirmedMatter) : null;
    if (!matter) {
      matter = {
        id: t.confirmedMatter ?? store.nextId('M'),
        businessId: t.business,
        ticketIds: [],
        status: 'open',
        closedAt: null,
        verifierContactId: null,
        verifiedAt: null,
        closeNote: null,
      };
      store.matters.set(matter.id, matter);
    }
    const entity = {
      id: t.id,
      businessId: t.business,
      contactId: t.contact,
      branch: t.branch,
      channel: t.channel,
      registeredAt: t.confirmedAt ?? null,
      matterId: matter.id,
      confirmedLinks: [],
    };
    store.tickets.set(t.id, entity);
    matter.ticketIds.push(t.id);
    matterIdByTicket.set(t.id, matter.id);
  }
  // 归并确认双向登记
  for (const t of ticket) {
    if (t.requesterConfirmedLink) {
      const entity = store.tickets.get(t.id);
      if (!entity.confirmedLinks.includes(t.requesterConfirmedLink)) {
        entity.confirmedLinks.push(t.requesterConfirmedLink);
      }
    }
  }

  // 材料版本
  for (const e of exhibit) {
    store.exhibits.set(e.id, {
      id: e.id,
      ticketId: e.ticket,
      factKey: e.factKey,
      revision: e.revision,
      revises: e.revises ?? null,
      scope: [...new Set([DESK, ...e.scope])],
      submittedAt: e.effectiveAt ?? null,
      submittedBy: store.tickets.get(e.ticket)?.contactId ?? null,
    });
  }

  // 分件与承办人在任区间
  for (const w of work) {
    const entity = {
      id: w.id,
      matterId: matterIdByTicket.get(w.ticket),
      agencyId: w.agency,
      status: w.acceptance === '接办' ? 'accepted' : 'pending',
      needs: [...w.needs],
      acceptedBasis: null,
      closedBasis: null,
      acceptanceNote: '',
      disposition: {},
      createdAt: null,
      acceptedAt: null,
      closedAt: null,
      objection: null,
    };
    store.works.set(w.id, entity);
    if (w.handoffAt) {
      // 交接：旧承办人区间止于 handoffAt，新人自此在任
      store.tenures.push({
        id: store.nextId('TN'),
        workId: w.id,
        assigneeId: 'bank-clerk-old',
        from: null,
        to: w.handoffAt,
      });
      store.tenures.push({
        id: store.nextId('TN'),
        workId: w.id,
        assigneeId: w.assignee,
        from: w.handoffAt,
        to: null,
      });
    } else if (w.assignee) {
      store.tenures.push({
        id: store.nextId('TN'),
        workId: w.id,
        assigneeId: w.assignee,
        from: null,
        to: null,
      });
    }
  }

  // 答复与披露事实
  for (const r of reply) {
    const w = work.find((x) => x.id === r.work);
    const status = r.kind === '未签'
      ? 'draft'
      : r.sentAt
        ? 'published'
        : 'issued';
    const entity = {
      id: r.id,
      workId: r.work,
      agencyId: w?.agency ?? null,
      authorId: r.author ?? null,
      kind: r.kind,
      uses: [...r.uses],
      audience: [...r.audience],
      status,
      draftAt: null,
      issuedAt: status === 'draft' ? null : (r.sentAt ?? null),
      publishedAt: r.sentAt ?? null,
      issuedBasis: r.uses.map((exhibitId) => ({
        exhibitId,
        revision: store.exhibits.get(exhibitId)?.revision ?? null,
      })),
      blockReason: null,
      supersededBy: null,
      receivedAt: r.receivedAt ?? null,
    };
    store.replies.set(r.id, entity);
    if (status === 'published') {
      for (const exhibitId of r.uses) {
        store.ledger.push({
          id: store.nextId('L'),
          exhibitId,
          agencyId: entity.agencyId,
          replyId: r.id,
          at: r.sentAt,
        });
      }
    }
  }

  return store;
}

export async function loadSeedStore() {
  const [ticket, exhibit, work, reply] = await Promise.all([
    readRecords('ticket'),
    readRecords('exhibit'),
    readRecords('work'),
    readRecords('reply'),
  ]);
  return buildStore({ ticket, exhibit, work, reply });
}
