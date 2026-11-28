import { atOrNow, toTime } from './time.mjs';

const DESK = 'desk';

/** 同一 factKey 的材料按版本号排序。 */
export function versionsOf(store, ticketId, factKey) {
  return [...store.exhibits.values()]
    .filter((ex) => ex.ticketId === ticketId && ex.factKey === factKey)
    .sort((a, b) => a.revision - b.revision);
}

/**
 * 在 at 时刻对某机构生效的材料版本。
 * 生效条件：版本在 at 前提交，scope 含该机构（窗口/desk 始终可见），
 * 且没有在 at 之前对该机构收回授权（grant 记录优先于 scope 判断）。
 * 材料被新版本替代后，旧版本也不再是“当前生效版本”。
 */
export function effectiveExhibit(store, agencyId, exhibitId, at = Date.now()) {
  const now = atOrNow(at);
  const ex = store.exhibits.get(exhibitId);
  if (!ex) return null;
  const submittedAt = toTime(ex.submittedAt);
  if (submittedAt !== null && submittedAt > now) return null;

  const family = versionsOf(store, ex.ticketId, ex.factKey);
  if (family.some((other) =>
    other.revision > ex.revision && toTime(other.submittedAt) !== null && toTime(other.submittedAt) <= now)) {
    return null;
  }
  return disclosableTo(store, ex, agencyId, now) ? ex : null;
}

/** 窗口可见一切；机构需在 scope 内且授权未被收回。 */
export function disclosableTo(store, exhibit, agencyId, at = Date.now()) {
  if (agencyId === DESK) return true;
  if (!exhibit.scope.includes(agencyId)) return false;
  const now = atOrNow(at);
  const revoked = store.grants.values().some(
    (g) =>
      g.exhibitId === exhibit.id &&
      g.agencyId === agencyId &&
      g.kind === 'revoke' &&
      toTime(g.at) <= now,
  );
  return !revoked;
}

/**
 * 机构在 at 时刻能看到的某事项全部材料（含不同联系人提交的），
 * 只返回当时生效的版本。
 */
export function visibleExhibitsForAgency(store, matter, agencyId, at = Date.now()) {
  const ticketIds = new Set(matter.ticketIds);
  const result = [];
  for (const ex of store.exhibits.values()) {
    if (!ticketIds.has(ex.ticketId)) continue;
    if (effectiveExhibit(store, agencyId, ex.id, at)) result.push(ex);
  }
  // 同一 factKey 只保留最高可见版本（effectiveExhibit 已过滤旧版，双保险）
  const byFact = new Map();
  for (const ex of result) {
    const prev = byFact.get(ex.factKey);
    if (!prev || prev.revision < ex.revision) byFact.set(ex.factKey, ex);
  }
  return [...byFact.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 联系人可阅的材料：自己来件下的全部材料（查看与补料权随凭证走）。
 * 归并不授予其查看其他联系人来件材料的权利。
 */
export function visibleExhibitsForContact(store, ticketIds) {
  const mine = new Set(ticketIds);
  return [...store.exhibits.values()]
    .filter((ex) => mine.has(ex.ticketId))
    .sort((a, b) => a.id.localeCompare(b.id));
}
