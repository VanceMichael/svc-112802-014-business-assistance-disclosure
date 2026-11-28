import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScenario } from './scenario.mjs';

test('收回授权后阻止继续下载，但保留披露事实', async () => {
  const { svc, desk, agency, contact, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  // 银行在收回前读取过
  const opened = svc.openExhibit(agency('bank-3', 'clerk-old'), ids.eCash, t.t1010);
  assert.equal(opened.id, ids.eCash);

  const { grant, impact } = svc.revokeAgency(contact('C-fin'), ids.eCash, 'bank-3', t.t1100);
  assert.equal(grant.kind, 'revoke');
  assert.ok(Array.isArray(impact));
  // 收回后下载被拒
  assert.throws(
    () => svc.openExhibit(agency('bank-3', 'clerk-old'), ids.eCash, t.t1110),
    /已停止下载/,
  );
  // 披露事实仍在
  const view = svc.contactView(contact('C-fin'), 'T-1', t.t1110);
  assert.ok(view.disclosures.some((d) => d.exhibitId === ids.eCash && d.agencyId === 'bank-3'));
});

test('已发布答复内容冻结，不得带入新的公开回复', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1010);
  const rp = svc.draftReply(agency('bank-3', 'clerk-old'), {
    workId: ids.wBank, kind: '办结', uses: [ids.eList, ids.eCash], audience: ['C-fin'], at: t.t1015,
  });
  svc.issueReply(agency('bank-3', 'clerk-old'), rp.id, t.t1015);
  svc.publishReply(desk, rp.id, t.t1030);

  // 收回现金流授权
  svc.revokeAgency({ kind: 'desk' }, ids.eCash, 'bank-3', t.t1100);
  const frozen = svc.store.getReply(rp.id);
  assert.equal(frozen.frozenAfterRevoke, true);
  assert.equal(frozen.status, 'published'); // 已发布不撤回，只冻结再利用

  // 新答复引用被撤材料被拒
  assert.throws(
    () =>
      svc.draftReply(agency('bank-3', 'clerk-old'), {
        workId: ids.wBank, kind: '补充说明', uses: [ids.eCash], audience: ['C-fin'], at: t.t1110,
      }),
    /被撤材料内容带进新的公开回复|当前未授权/,
  );
});

test('已签发未发布、仍依赖被撤材料的答复退回重审；改用未受影响材料后可重新签发', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1010);
  const rp = svc.draftReply(agency('bank-3', 'clerk-old'), {
    workId: ids.wBank, kind: '办结', uses: [ids.eList, ids.eCash], audience: ['C-fin'], at: t.t1015,
  });
  svc.issueReply(agency('bank-3', 'clerk-old'), rp.id, t.t1015);
  // 尚未发布即收回
  const { impact } = svc.revokeAgency({ kind: 'desk' }, ids.eCash, 'bank-3', t.t1030);
  assert.deepEqual(impact, [{ replyId: rp.id, effect: 'recheck' }]);
  assert.equal(svc.store.getReply(rp.id).status, 'recheck');
  assert.throws(() => svc.publishReply(desk, rp.id, t.t1030), /不能发布/);

  // 重审：去掉被撤材料，仅用设备清单
  const fresh = svc.reissueAfterRecheck(agency('bank-3', 'clerk-old'), rp.id, {
    kind: '办结', uses: [ids.eList], audience: ['C-fin'], revokedExhibitId: ids.eCash, at: t.t1100,
  }, t.t1100);
  svc.issueReply(agency('bank-3', 'clerk-old'), fresh.id, t.t1100);
  svc.publishReply(desk, fresh.id, t.t1110);
  assert.equal(svc.store.getReply(fresh.id).status, 'published');
  assert.equal(svc.store.getReply(rp.id).supersededBy, fresh.id);
});

test('一家机构被撤材料不影响使用未受影响材料的其他机构', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  const rpLab = svc.draftReply(agency('lab-review', 'lab-clerk'), {
    workId: ids.wLab, kind: '办结', uses: [ids.eLab], audience: ['C-lab'], at: t.t1015,
  });
  svc.issueReply(agency('lab-review', 'lab-clerk'), rpLab.id, t.t1015);
  svc.publishReply(desk, rpLab.id, t.t1030);

  // 银行线收回设备清单授权
  svc.revokeAgency({ kind: 'desk' }, ids.eList, 'bank-3', t.t1100);
  // 实验室答复不受波及，分件可正常报结
  const closed = svc.closeWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1110);
  assert.equal(closed.status, 'closed');
  assert.equal(svc.store.getReply(rpLab.id).status, 'published');
  assert.notEqual(svc.store.getReply(rpLab.id).frozenAfterRevoke, true);
});

test('窗口授权收回不能作用于窗口自身留存', async () => {
  const { svc, contact, ids, t } = await buildScenario();
  assert.throws(
    () => svc.revokeAgency(contact('C-fin'), ids.eCash, 'desk', t.t1100),
    /窗口留存需要不能收回/,
  );
});
