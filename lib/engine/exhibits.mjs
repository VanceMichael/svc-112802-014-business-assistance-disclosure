import { DomainError, notFound } from './errors.mjs';
import { disclosableTo, versionsOf } from './access.mjs';
import { toTime } from './time.mjs';

const DESK = 'desk';

/**
 * 企业联系人提交（或修订）材料。
 * 修订沿用同一 factKey，revision 自增；scope 只表达提交人本次的授权意愿。
 */
export function submitExhibit(store, input) {
  const ticket = store.tickets.get(input.ticketId);
  if (!ticket) throw notFound('来件', input.ticketId);
  if (ticket.contactId !== input.contactId) {
    throw new DomainError(
      'NOT_OWN_CONTACT',
      '只有该来件的联系联系人可以补料',
      { ticketId: input.ticketId, contactId: input.contactId },
    );
  }
  const family = versionsOf(store, input.ticketId, input.factKey);
  const revision = family.length ? family[family.length - 1].revision + 1 : 1;
  const id = input.id ?? store.nextId('E');
  const exhibit = {
    id,
    ticketId: input.ticketId,
    factKey: input.factKey,
    revision,
    revises: revision > 1 ? family[family.length - 1].id : null,
    scope: [...new Set([DESK, ...(input.scope ?? [])])],
    submittedAt: input.submittedAt ?? new Date().toISOString(),
    submittedBy: input.contactId,
  };
  if (revision > 1) {
    // 新版本不自动继承旧版对机构的授权范围，以提交人本次 scope 为准
    exhibit.replacedAt = null;
  }
  store.exhibits.set(id, exhibit);
  return exhibit;
}

function addGrant(store, record) {
  const id = record.id ?? store.nextId('G');
  const grant = { id, at: new Date().toISOString(), ...record, id };
  store.grants.set(id, grant);
  return grant;
}

/** 窗口请企业就某材料向某机构追加授权（企业同意后调用）。 */
export function authorizeAgency(store, exhibitId, agencyId, at = new Date().toISOString()) {
  const ex = store.exhibits.get(exhibitId);
  if (!ex) throw notFound('材料', exhibitId);
  if (!ex.scope.includes(agencyId)) ex.scope.push(agencyId);
  return addGrant(store, { kind: 'authorize', exhibitId, agencyId, at });
}

/**
 * 企业收回一项材料对某个机构的使用授权。
 * 只影响该机构；其他机构与窗口不受影响。已发生的披露事实保留在 ledger。
 */
export function revokeAgency(store, exhibitId, agencyId, at = new Date().toISOString()) {
  const ex = store.exhibits.get(exhibitId);
  if (!ex) throw notFound('材料', exhibitId);
  if (agencyId === DESK) {
    throw new DomainError('REVOKE_DESK_FORBIDDEN', '窗口留存需要不能收回');
  }
  return addGrant(store, { kind: 'revoke', exhibitId, agencyId, at });
}

/** 窗口用可披露摘要替代不能直接披露的材料。 */
export function provideSummary(store, exhibitId, agencyId, summary, at = new Date().toISOString()) {
  const ex = store.exhibits.get(exhibitId);
  if (!ex) throw notFound('材料', exhibitId);
  return addGrant(store, {
    kind: 'summary',
    exhibitId,
    agencyId,
    summary,
    at,
  });
}

/** 窗口认定该机构的这一段需求无法办理（材料存在但不能披露且无替代）。 */
export function markUnhandlable(store, exhibitId, agencyId, reason, at = new Date().toISOString()) {
  const ex = store.exhibits.get(exhibitId);
  if (!ex) throw notFound('材料', exhibitId);
  return addGrant(store, {
    kind: 'unhandlable',
    exhibitId,
    agencyId,
    reason,
    at,
  });
}

/**
 * 下载/读取闸门：收回授权后旧版本阻止继续下载，但披露历史仍在 ledger。
 * 每次实际读取都登记披露事实；授权收回不删除这些记录。
 */
export function openExhibit(store, exhibitId, agencyId, at = new Date().toISOString()) {
  const ex = store.exhibits.get(exhibitId);
  if (!ex) throw notFound('材料', exhibitId);
  if (!disclosableTo(store, ex, agencyId, toTime(at))) {
    throw new DomainError(
      'EXHIBIT_WITHDRAWN',
      '该材料当前未授权本机构读取，已停止下载；历史披露事实仍保留',
      { exhibitId, agencyId },
    );
  }
  recordDisclosure(store, { exhibitId, agencyId, replyId: null, at });
  return ex;
}

/** 记录一次实际披露（读取/随答复发出），收回授权不删除这些事实。 */
export function recordDisclosure(store, { exhibitId, agencyId, replyId = null, at }) {
  const entry = {
    id: store.nextId('L'),
    exhibitId,
    agencyId,
    replyId,
    at,
  };
  store.ledger.push(entry);
  return entry;
}

export function hasDisclosure(store, exhibitId, agencyId) {
  return store.ledger.some(
    (e) => e.exhibitId === exhibitId && e.agencyId === agencyId,
  );
}
