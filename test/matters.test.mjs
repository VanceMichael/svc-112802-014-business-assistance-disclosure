import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScenario } from './scenario.mjs';

test('窗口登记来件即生成独立凭证与事项', async () => {
  const { svc, ids } = await buildScenario();
  const ticket = svc.store.getTicket('T-1');
  assert.equal(ticket.matterId, ids.matterId);
  const matter = svc.store.getMatter(ids.matterId);
  assert.deepEqual(matter.ticketIds.sort(), ['T-1', 'T-2']);
  // 场地线没有归并，独立成事项
  assert.notEqual(ids.matter3, ids.matterId);
});

test('归并只能由双方联系人确认，窗口不能凭企业编号推定', async () => {
  const { svc, desk } = await buildScenario();
  assert.throws(
    () => svc.confirmLink(desk, 'T-1', 'T-2'),
    /企业请求方确认/,
  );
});

test('单方确认只登记意愿，不移动材料', async () => {
  const { svc, contact } = await buildScenario();
  // 重新建一个未归并对：场地来件与财务来件同企业
  const before = svc.store.getTicket('T-1').matterId;
  const partial = svc.confirmLink(contact('C-fin'), 'T-1', 'T-3', '2026-12-08T09:40:00+08:00');
  assert.equal(partial.merged, false);
  assert.equal(svc.store.getTicket('T-1').matterId, before);
  assert.deepEqual(svc.store.getTicket('T-1').confirmedLinks, ['T-2', 'T-3']);
});

test('不同法人的来件拒绝归并', async () => {
  const { svc, desk, contact } = await buildScenario();
  svc.registerTicket(desk, {
    id: 'T-9', businessId: 'B-2', contactId: 'C-other', branch: '其他',
  });
  assert.throws(
    () => svc.confirmLink(contact('C-other'), 'T-9', 'T-1'),
    /不同法人/,
  );
});

test('归并后联系人仍只能看自己来件下的材料', async () => {
  const { svc, contact, ids } = await buildScenario();
  const finView = svc.contactView(contact('C-fin'), 'T-1');
  const finFacts = finView.myExhibits.map((e) => e.factKey).sort();
  assert.deepEqual(finFacts, ['现金流', '设备清单']);

  const labView = svc.contactView(contact('C-lab'), 'T-2');
  assert.deepEqual(labView.myExhibits.map((e) => e.factKey), ['空载试制许可']);
  // 研发看不到财务的商业材料，即使事项已归并
  assert.ok(!JSON.stringify(labView).includes('现金流'));
  assert.equal(labView.receipt.matterId, ids.matterId);
});

test('回执不属于当前联系人时拒绝查询', async () => {
  const { svc, contact } = await buildScenario();
  assert.throws(() => svc.contactView(contact('C-lab'), 'T-1'), /回执不属于当前联系人/);
});

test('补料生成新版本且按提交人本次授权确定范围，不自动继承旧授权', async () => {
  const { svc, contact, t } = await buildScenario();
  const r2 = svc.submitExhibit(contact('C-fin'), {
    ticketId: 'T-1', contactId: 'C-fin', factKey: '设备清单',
    scope: [], // 新版本不再授权银行
    submittedAt: t.t1150,
  });
  assert.equal(r2.exhibit.revision, 2);
  assert.equal(r2.exhibit.revises, 'e-list-r1');
  assert.deepEqual(r2.exhibit.scope, ['desk']);
  // 路由仍计算到银行分件（在 needs 内），但标记为当前不可接收
  const bankRoute = r2.routes.find((x) => x.agencyId === 'bank-3');
  assert.equal(bankRoute.receivable, false);
});
