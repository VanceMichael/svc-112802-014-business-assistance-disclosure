import { DomainError, notFound } from './errors.mjs';
import { disclosableTo, effectiveExhibit } from './access.mjs';
import { recordDisclosure } from './exhibits.mjs';
import { effectiveAssignee } from './works.mjs';
import { atOrNow, toTime } from './time.mjs';

const DESK = 'desk';

/**
 * 机构起草反馈。draft 阶段不构成披露；
 * uses 引用的材料必须当前可对本机构披露，否则先去窗口走授权/摘要处置。
 */
export function draftReply(store, input) {
  const work = store.works.get(input.workId);
  if (!work) throw notFound('分件', input.workId);
  const now = input.at ?? new Date().toISOString();
  const id = input.id ?? store.nextId('RP');
  for (const exhibitId of input.uses ?? []) {
    const ex = store.exhibits.get(exhibitId);
    if (!ex) throw notFound('材料', exhibitId);
    if (!disclosableTo(store, ex, work.agencyId, atOrNow(now))) {
      throw new DomainError(
        'USES_NOT_DISCLOSABLE',
        '反馈引用了当前未授权本机构读取的材料',
        { exhibitId, agencyId: work.agencyId },
      );
    }
  }
  const reply = {
    id,
    workId: work.id,
    agencyId: work.agencyId,
    authorId: input.authorId ?? effectiveAssignee(store, work.id, toTime(now)),
    kind: input.kind ?? '补材料',
    uses: [...(input.uses ?? [])],
    audience: [...(input.audience ?? [])],
    status: 'draft', // draft | issued | published | blocked | recheck
    draftAt: now,
    issuedAt: null,
    publishedAt: null,
    // 签发时锁定的材料版本快照，发布闸门以此为准
    issuedBasis: null,
    blockReason: null,
    supersededBy: null,
  };
  store.replies.set(id, reply);
  return reply;
}

/**
 * 承办人在其有效负责期间签发反馈。
 * 交接后旧人晚到、签发时刻其已不在任的反馈不予采纳。
 */
export function issueReply(store, replyId, at = new Date().toISOString()) {
  const reply = store.replies.get(replyId);
  if (!reply) throw notFound('答复', replyId);
  if (reply.status !== 'draft') {
    throw new DomainError('REPLY_NOT_DRAFT', `答复当前状态为${reply.status}，不能签发`);
  }
  const work = store.getWork(reply.workId);
  const assignee = effectiveAssignee(store, work.id, atOrNow(at));
  if (assignee === null) {
    throw new DomainError('NO_ASSIGNEE', '分件待分派，无人可签发反馈');
  }
  if (reply.authorId && reply.authorId !== assignee) {
    throw new DomainError(
      'AUTHOR_OUT_OF_TENURE',
      '反馈签发时作者已不是有效负责的承办人，该反馈不予采纳',
      { authorId: reply.authorId, effectiveAssignee: assignee },
    );
  }
  // 签发闸门：所有引用材料在签发时刻仍可披露且为生效版本
  const basis = [];
  for (const exhibitId of reply.uses) {
    const ex = effectiveExhibit(store, work.agencyId, exhibitId, atOrNow(at));
    if (!ex) {
      throw new DomainError(
        'USES_NO_LONGER_EFFECTIVE',
        '引用材料已收回授权或被新版本替代，不能签发；请改用未受影响材料后重审',
        { exhibitId },
      );
    }
    basis.push({ exhibitId: ex.id, revision: ex.revision });
  }
  reply.status = 'issued';
  reply.issuedAt = at;
  reply.issuedBasis = basis;
  return reply;
}

/**
 * 窗口把已复核的阶段答复发给对应公司联系人。
 * audience 只放该答复获准面向的联系人；发布前再次过披露闸门。
 * 已发布答复构成历史披露，记入 ledger；其内容之后不得带入新的公开回复。
 */
export function publishReply(store, replyId, at = new Date().toISOString()) {
  const reply = store.replies.get(replyId);
  if (!reply) throw notFound('答复', replyId);
  if (reply.status !== 'issued') {
    throw new DomainError('REPLY_NOT_ISSUED', `答复当前状态为${reply.status}，不能发布`);
  }
  const work = store.getWork(reply.workId);
  for (const { exhibitId } of reply.issuedBasis ?? []) {
    const ex = store.exhibits.get(exhibitId);
    if (!ex || !disclosableTo(store, ex, work.agencyId, atOrNow(at))) {
      throw new DomainError(
        'USES_WITHDRAWN_BEFORE_PUBLISH',
        '发布前引用材料授权被收回，答复退回重审',
        { exhibitId },
      );
    }
  }
  reply.status = 'published';
  reply.publishedAt = at;
  for (const exhibitId of reply.uses) {
    recordDisclosure(store, {
      exhibitId,
      agencyId: work.agencyId,
      replyId: reply.id,
      at,
    });
  }
  return reply;
}

/**
 * 授权收回后的影响评估（窗口在收到 revoke 时调用）。
 *  - 已发布：披露事实保留、阻止继续下载；标记内容冻结，不得进入新公开回复
 *  - 已签发未发布：若仍依赖被撤材料 -> recheck，须改用未受影响材料重审
 *  - 草稿：同样置 recheck，等承办人改稿
 * 不依赖被撤材料的其他机构答复不受影响。
 */
export function applyRevocationImpact(store, exhibitId, agencyId, at = new Date().toISOString()) {
  const impacted = [];
  for (const reply of store.replies.values()) {
    if (reply.agencyId !== agencyId) continue;
    if (!reply.uses.includes(exhibitId)) continue;

    if (reply.status === 'published') {
      reply.frozenAfterRevoke = true;
      reply.frozenAt = at;
      impacted.push({ replyId: reply.id, effect: 'frozen' });
    } else if (reply.status === 'issued' || reply.status === 'draft') {
      reply.status = 'recheck';
      reply.blockReason = `依赖的材料 ${exhibitId} 授权已收回，需改用未受影响材料重审`;
      reply.recheckAt = at;
      impacted.push({ replyId: reply.id, effect: 'recheck' });
    }
  }
  return impacted;
}

/** 重审后的反馈：须去掉被撤材料，重新走签发闸门（生成新答复编号）。 */
export function reissueAfterRecheck(store, oldReplyId, input, at = new Date().toISOString()) {
  const old = store.replies.get(oldReplyId);
  if (!old) throw notFound('答复', oldReplyId);
  if (old.status !== 'recheck') {
    throw new DomainError('REPLY_NOT_RECHECK', '只有重审中的答复可以重新拟定');
  }
  const fresh = draftReply(store, { ...input, workId: old.workId, at });
  if (fresh.uses.some((id) => old.uses.includes(id) && id === input.revokedExhibitId)) {
    throw new DomainError('STILL_USES_REVOKED', '重审答复不得继续引用被撤材料');
  }
  old.supersededBy = fresh.id;
  return fresh;
}

/** 已发布且因收回而冻结的答复，其材料禁止再被任何新答复引用。 */
export function assertNotFromFrozenReply(store, workId, exhibitId) {
  const frozen = [...store.replies.values()].some(
    (r) =>
      r.workId === workId &&
      r.frozenAfterRevoke === true &&
      r.uses.includes(exhibitId),
  );
  if (frozen) {
    throw new DomainError(
      'FROZEN_CONTENT_REUSE',
      '已答复机构不能把被撤材料内容带进新的公开回复',
      { exhibitId },
    );
  }
}
