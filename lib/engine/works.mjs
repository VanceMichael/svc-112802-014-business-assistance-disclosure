import { DomainError, notFound } from './errors.mjs';
import { disclosableTo, visibleExhibitsForAgency } from './access.mjs';
import { atOrNow, toTime } from './time.mjs';

/**
 * 把事项拆给一个机构承办。一个事项可拆多个分件，彼此独立推进。
 */
export function createWork(store, input) {
  const matter = store.matters.get(input.matterId);
  if (!matter) throw notFound('事项', input.matterId);
  const id = input.id ?? store.nextId('W');
  const now = input.createdAt ?? new Date().toISOString();
  const work = {
    id,
    matterId: matter.id,
    agencyId: input.agencyId,
    status: 'pending', // pending 待分派 | accepted 接办 | closed 报结 | unhandlable 无法办理
    needs: [...(input.needs ?? [])],
    // 接办/报结所依据的材料版本快照，部门只对生效版本负责
    acceptedBasis: null,
    closedBasis: null,
    acceptanceNote: input.acceptanceNote ?? '',
    disposition: {}, // factKey -> { kind: authorize|summary|unhandlable, at, note }
    createdAt: now,
    acceptedAt: null,
    closedAt: null,
    objection: null,
  };
  store.works.set(id, work);
  if (input.assigneeId) {
    addTenure(store, work.id, input.assigneeId, now, null);
  }
  return work;
}

export function addTenure(store, workId, assigneeId, from, to = null) {
  const tenure = { id: store.nextId('TN'), workId, assigneeId, from, to };
  store.tenures.push(tenure);
  return tenure;
}

/**
 * 同一机构更换承办人：结束旧人在任区间，开启新人区间。
 * 区间是判断“反馈签发时谁在有效负责”的唯一依据。
 */
export function handoff(store, workId, newAssigneeId, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  const current = effectiveAssignee(store, workId, at);
  if (current === newAssigneeId) {
    throw new DomainError('SAME_ASSIGNEE', '接手承办人与现任相同', { assigneeId: newAssigneeId });
  }
  const open = store.tenures
    .filter((t) => t.workId === workId && t.to === null)
    .sort((a, b) => (toTime(b.from) ?? 0) - (toTime(a.from) ?? 0));
  for (const t of open) t.to = at;
  return addTenure(store, workId, newAssigneeId, at, null);
}

/** at 时刻有效负责的承办人；没有在任区间返回 null（待分派）。 */
export function effectiveAssignee(store, workId, at = Date.now()) {
  const now = atOrNow(at);
  const t = store.tenures
    .filter((x) => {
      if (x.workId !== workId) return false;
      const from = toTime(x.from);
      const to = toTime(x.to);
      return (from === null || from <= now) && (to === null || to > now);
    })
    .sort((a, b) => {
      const fa = toTime(a.from) ?? 0;
      const fb = toTime(b.from) ?? 0;
      return fb - fa;
    })[0];
  return t ? t.assigneeId : null;
}

/**
 * 按承办机构的工作范围核对实际缺少的证据。
 * 关键区分：
 *  - provided   已提供且当前可对本机构披露
 *  - restricted 已提供但不能对本机构披露——不得算作“企业未提交”，
 *               只能由窗口选择请授权、给摘要或认定无法办理
 *  - missing    全事项都没有对应 factKey 的材料，才是真缺件
 */
export function analyzeNeeds(store, work, at = Date.now()) {
  const matter = store.getMatter(work.matterId);
  const visible = visibleExhibitsForAgency(store, matter, work.agencyId, at);
  const visibleByFact = new Map(visible.map((ex) => [ex.factKey, ex]));

  const allExhibits = matter.ticketIds.flatMap((tid) =>
    [...store.exhibits.values()].filter((ex) => ex.ticketId === tid),
  );
  const result = [];
  for (const factKey of work.needs) {
    if (visibleByFact.has(factKey)) {
      result.push({ factKey, state: 'provided', exhibitId: visibleByFact.get(factKey).id });
      continue;
    }
    const hidden = allExhibits
      .filter((ex) => ex.factKey === factKey)
      .sort((a, b) => b.revision - a.revision);
    if (hidden.length) {
      const ex = hidden[0];
      result.push({
        factKey,
        state: 'restricted',
        exhibitId: ex.id,
        reason: disclosableTo(store, ex, work.agencyId, at)
          ? '该版本尚未对本机构生效'
          : '已提交但未授权向本机构披露',
        disposition: work.disposition[factKey] ?? null,
      });
    } else {
      result.push({ factKey, state: 'missing' });
    }
  }
  return result;
}

/** 窗口对 restricted 项作出处置：请授权 / 可披露摘要 / 认定无法办理。 */
export function disposeRestrictedNeed(store, workId, factKey, disposition, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (!work.needs.includes(factKey)) {
    throw new DomainError('FACT_NOT_NEEDED', '该事实不在本分件工作范围内', { factKey });
  }
  if (!['authorize', 'summary', 'unhandlable'].includes(disposition.kind)) {
    throw new DomainError('BAD_DISPOSITION', '处置类型只能是 authorize、summary 或 unhandlable');
  }
  work.disposition[factKey] = { ...disposition, at };
  return work.disposition[factKey];
}

/**
 * 机构确认接办。只能依据对自己生效的版本：
 * 仍有 missing 或未处置的 restricted 证据时不得接办。
 */
export function acceptWork(store, workId, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (work.status !== 'pending') {
    throw new DomainError('WORK_NOT_PENDING', `分件当前状态为${work.status}，不能接办`);
  }
  const analysis = analyzeNeeds(store, work, toTime(at));
  const blocking = analysis.filter((x) => x.state === 'missing' || (x.state === 'restricted' && !x.disposition));
  if (blocking.length) {
    throw new DomainError('EVIDENCE_INCOMPLETE', '尚有缺件或未处置的受限材料，不能接办', {
      blocking: blocking.map(({ factKey, state }) => ({ factKey, state })),
    });
  }
  const matter = store.getMatter(work.matterId);
  const basis = visibleExhibitsForAgency(store, matter, work.agencyId, toTime(at)).map((ex) => ({
    exhibitId: ex.id,
    revision: ex.revision,
  }));
  work.status = 'accepted';
  work.acceptedAt = at;
  work.acceptedBasis = basis;
  return work;
}

/** 机构报结：同样只对当时对自己生效的版本留痕。 */
export function closeWork(store, workId, at = new Date().toISOString(), note = '') {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (work.status !== 'accepted') {
    throw new DomainError('WORK_NOT_ACCEPTED', `分件当前状态为${work.status}，不能报结`);
  }
  const matter = store.getMatter(work.matterId);
  const basis = visibleExhibitsForAgency(store, matter, work.agencyId, toTime(at)).map((ex) => ({
    exhibitId: ex.id,
    revision: ex.revision,
  }));
  work.status = 'closed';
  work.closedAt = at;
  work.closedBasis = basis;
  work.closeNote = note;
  return work;
}

/** 窗口依据“材料不能披露且无替代”认定该分件对应段无法办理。 */
export function closeWorkUnhandlable(store, workId, reason, at = new Date().toISOString()) {
  const work = store.works.get(workId);
  if (!work) throw notFound('分件', workId);
  if (work.status === 'closed') {
    throw new DomainError('WORK_CLOSED', '分件已报结');
  }
  work.status = 'unhandlable';
  work.closedAt = at;
  work.unhandlableReason = reason;
  return work;
}
