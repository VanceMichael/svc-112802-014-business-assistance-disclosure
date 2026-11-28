import { DomainError, notFound } from './errors.mjs';
import { analyzeNeeds, effectiveAssignee } from './works.mjs';
import { visibleExhibitsForAgency, visibleExhibitsForContact } from './access.mjs';
import { isMatterContact, ticketsOfContact } from './matters.mjs';
import { toTime } from './time.mjs';


function nextStepForWork(store, work, at) {
  if (work.status === 'closed') return { code: 'DONE', text: '该分件已报结' };
  if (work.status === 'unhandlable') {
    return { code: 'DONE_UNHANDLABLE', text: `该分件已认定无法办理：${work.unhandlableReason ?? ''}` };
  }
  const analysis = analyzeNeeds(store, work, at);
  const missing = analysis.filter((x) => x.state === 'missing');
  const restricted = analysis.filter((x) => x.state === 'restricted' && !x.disposition);
  if (missing.length) {
    return { code: 'WAIT_ENTERPRISE_EVIDENCE', text: '等待企业补交证据', facts: missing.map((x) => x.factKey) };
  }
  if (restricted.length) {
    return {
      code: 'WAIT_DESK_DISPOSITION',
      text: '窗口须就受限材料选择请授权、提供摘要或认定无法办理',
      facts: restricted.map((x) => x.factKey),
    };
  }
  if (work.status === 'pending') return { code: 'WAIT_AGENCY_ACCEPT', text: '证据齐备，等待机构确认接办' };
  return { code: 'WAIT_AGENCY_CLOSE', text: '等待机构报结' };
}

function workViewForContact(store, work, contactId, at, ownFactKeys) {
  const replies = [...store.replies.values()]
    .filter((r) => r.workId === work.id)
    .map((r) => {
      // 非受众联系人只知道有反馈发出，看不到内容与引用材料
      const addressed = r.audience.includes(contactId);
      return addressed
        ? {
            id: r.id,
            kind: r.kind,
            status: r.status,
            uses: [...r.uses],
            issuedAt: r.issuedAt,
            publishedAt: r.publishedAt,
            frozenAfterRevoke: r.frozenAfterRevoke ?? false,
          }
        : { id: r.id, status: r.status, addressedToYou: false };
    });
  const nextStep = nextStepForWork(store, work, at);
  // 等待补料/处置的事实名按联系人裁剪：只提示其本人材料涉及的事实
  if (Array.isArray(nextStep.facts)) {
    nextStep.facts = nextStep.facts.filter((factKey) => ownFactKeys.has(factKey));
  }
  return {
    workId: work.id,
    agencyId: work.agencyId,
    status: work.status,
    assigneeId: effectiveAssignee(store, work.id, at),
    // 不对企业联系人展开机构工作范围内的事实名，避免带出他人材料线索
    nextStep,
    replies,
  };
}

/**
 * 企业联系人凭自己的原回执查询：
 * 只看到自己来件下的材料；其他联系人的材料不出现在响应里。
 */
export function contactView(store, ticketId, contactId, at = Date.now()) {
  const ticket = store.tickets.get(ticketId);
  if (!ticket) throw notFound('来件', ticketId);
  if (ticket.contactId !== contactId) {
    throw new DomainError('NOT_YOUR_RECEIPT', '该回执不属于当前联系人，不能查询');
  }
  const matter = store.getMatter(ticket.matterId);
  const ownTickets = ticketsOfContact(store, matter, contactId);
  const exhibits = visibleExhibitsForContact(store, ownTickets.map((t) => t.id));
  const ownFactKeys = new Set(exhibits.map((ex) => ex.factKey));
  const works = [...store.works.values()]
    .filter((w) => w.matterId === matter.id)
    .map((w) => workViewForContact(store, w, contactId, at, ownFactKeys));

  return {
    receipt: { ticketId: ticket.id, matterId: matter.id, branch: ticket.branch, channel: ticket.channel },
    matterStatus: matter.status,
    myExhibits: exhibits.map((ex) => ({
      id: ex.id,
      factKey: ex.factKey,
      revision: ex.revision,
      scope: [...ex.scope],
      submittedAt: ex.submittedAt,
    })),
    works,
    // 披露事实只回传与自己材料相关的，让企业知道授权收回前发生过什么
    disclosures: store.ledger
      .filter((l) => exhibits.some((ex) => ex.id === l.exhibitId))
      .map((l) => ({ exhibitId: l.exhibitId, agencyId: l.agencyId, replyId: l.replyId, at: l.at })),
  };
}

/** 机构凭分件号查询：只看到对本机构生效的材料与自己的反馈。 */
export function agencyView(store, workId, agencyId, at = Date.now()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (work.agencyId !== agencyId) {
    throw new DomainError('NOT_YOUR_WORK', '该分件不属于当前机构');
  }
  const matter = store.getMatter(work.matterId);
  const visible = visibleExhibitsForAgency(store, matter, agencyId, at);
  return {
    workId: work.id,
    matterId: matter.id,
    status: work.status,
    assigneeId: effectiveAssignee(store, work.id, at),
    evidence: analyzeNeeds(store, work, at),
    visibleExhibits: visible.map((ex) => ({
      id: ex.id,
      factKey: ex.factKey,
      revision: ex.revision,
      ticketId: ex.ticketId,
    })),
    replies: [...store.replies.values()]
      .filter((r) => r.workId === work.id)
      .map((r) => ({ id: r.id, kind: r.kind, status: r.status, uses: [...r.uses], issuedAt: r.issuedAt })),
    nextStep: nextStepForWork(store, work, at),
  };
}

/** 窗口视角：凭任一原回执查到全事项，但对外答复仍按受众裁剪留痕。 */
export function deskView(store, ticketId, at = Date.now()) {
  const ticket = store.tickets.get(ticketId);
  if (!ticket) throw notFound('来件', ticketId);
  const matter = store.getMatter(ticket.matterId);
  return {
    matter: {
      id: matter.id,
      businessId: matter.businessId,
      status: matter.status,
      ticketIds: [...matter.ticketIds],
      verifiedAt: matter.verifiedAt ?? null,
      closedAt: matter.closedAt ?? null,
    },
    tickets: matter.ticketIds.map((id) => {
      const t = store.getTicket(id);
      return {
        id: t.id,
        contactId: t.contactId,
        branch: t.branch,
        channel: t.channel,
        confirmedLinks: [...t.confirmedLinks],
      };
    }),
    works: [...store.works.values()]
      .filter((w) => w.matterId === matter.id)
      .map((w) => ({
        workId: w.id,
        agencyId: w.agencyId,
        status: w.status,
        assigneeId: effectiveAssignee(store, w.id, at),
        evidence: analyzeNeeds(store, w, at),
        disposition: w.disposition,
        nextStep: nextStepForWork(store, w, at),
      })),
    disclosures: [...store.ledger].filter((l) =>
      matter.ticketIds.some((tid) => {
        const ex = store.exhibits.get(l.exhibitId);
        return ex && ex.ticketId === tid;
      }),
    ),
  };
}

/**
 * 销号条件：应办的分件全部办结或已说明无法办理，
 * 且由有权确认的企业联系人（事项下任一凭证本人）核对。
 */
export function requestCloseMatter(store, matterId, at = new Date().toISOString()) {
  const matter = store.matters.get(matterId);
  if (!matter) throw notFound('事项', matterId);
  const works = [...store.works.values()].filter((w) => w.matterId === matterId);
  // 异议优先提示：异议分件本身也处于未办结状态
  const reopened = works.filter((w) => w.objection && w.objection.resolvedAt === null);
  if (reopened.length) {
    throw new DomainError('MATTER_HAS_OBJECTIONS', '存在未处理完的异议，不能销号', {
      workIds: reopened.map((w) => w.id),
    });
  }
  const unfinished = works.filter((w) => w.status !== 'closed' && w.status !== 'unhandlable');
  if (unfinished.length) {
    throw new DomainError('MATTER_HAS_OPEN_WORKS', '仍有分件未办结或未说明无法办理，不能销号', {
      workIds: unfinished.map((w) => w.id),
    });
  }
  return { ready: true, note: '可由企业有权联系人核对后销号' };
}

export function verifyAndCloseMatter(store, matterId, contactId, at = new Date().toISOString()) {
  const matter = store.matters.get(matterId);
  if (!matter) throw notFound('事项', matterId);
  if (!isMatterContact(store, matter, contactId)) {
    throw new DomainError('NOT_MATTER_CONTACT', '只有事项下来件的联系人有权核对销号');
  }
  requestCloseMatter(store, matterId, at);
  matter.verifierContactId = contactId;
  matter.verifiedAt = at;
  matter.status = 'closed';
  matter.closedAt = at;
  return matter;
}

/**
 * 企业对某个分件提出异议：只重开该分件及依赖它的答复，
 * 其他机构已确认的结果继续有效，主事项回到办理中。
 */
export function raiseObjection(store, workId, contactId, reason, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  const matter = store.getMatter(work.matterId);
  if (!isMatterContact(store, matter, contactId)) {
    throw new DomainError('NOT_MATTER_CONTACT', '非本事项联系人不能提出异议');
  }
  work.objection = { raisedBy: contactId, reason, at, resolvedAt: null };
  if (work.status === 'closed' || work.status === 'unhandlable') {
    work.status = 'accepted'; // 回到办理中，原结论挂起
  }
  if (matter.status === 'closed') {
    matter.status = 'open';
    matter.closedAt = null;
  }
  // 依赖该分件的已发布答复：披露事实保留，结论标记为随分件重审
  for (const reply of store.replies.values()) {
    if (reply.workId === workId && reply.status === 'published') {
      reply.reopenedAt = at;
    }
  }
  return work;
}

export function resolveObjection(store, workId, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (!work.objection) throw new DomainError('NO_OBJECTION', '该分件没有待处理异议');
  work.objection.resolvedAt = at;
  return work;
}
