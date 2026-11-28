import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScenario } from './scenario.mjs';

test('机构可见材料严格受 scope 限制，同事项其他联系人材料不外泄', async () => {
  const { svc, agency, ids } = await buildScenario();
  const view = svc.agencyView(agency('bank-3'), ids.wBank);
  const facts = view.visibleExhibits.map((e) => e.factKey);
  assert.deepEqual(facts, ['设备清单']);
  assert.ok(!JSON.stringify(view).includes('空载试制许可'));
  assert.ok(!JSON.stringify(view).includes('场地使用'));
});

test('已提供但未授权的材料标记 restricted，不能算作企业未提交', async () => {
  const { svc, desk, ids } = await buildScenario();
  const analysis = svc.analyzeNeeds(desk, ids.wBank);
  const cash = analysis.find((x) => x.factKey === '现金流');
  const list = analysis.find((x) => x.factKey === '设备清单');
  assert.equal(cash.state, 'restricted');
  assert.equal(cash.exhibitId, ids.eCash);
  assert.equal(list.state, 'provided');
  // 真正缺件才是 missing
  svc.createWork(desk, {
    id: 'W-extra', matterId: ids.matterId, agencyId: 'bank-3', needs: ['环评报告'],
  });
  const extra = svc.analyzeNeeds(desk, 'W-extra');
  assert.equal(extra[0].state, 'missing');
});

test('restricted 未处置时机构不能接办', async () => {
  const { svc, agency, ids } = await buildScenario();
  assert.throws(
    () => svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank),
    /尚有缺件或未处置的受限材料/,
  );
});

test('窗口三种处置：请授权 / 摘要 / 认定无法办理', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  // 请企业授权后，材料对银行可披露
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  let analysis = svc.analyzeNeeds(desk, ids.wBank, t.t1010);
  assert.equal(analysis.find((x) => x.factKey === '现金流').state, 'provided');
  const bank = svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1010);
  assert.equal(bank.status, 'accepted');
  assert.ok(bank.acceptedBasis.some((b) => b.exhibitId === ids.eCash));

  // 另一条线：lab 分件证据齐备可直接接办
  const lab = svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  assert.equal(lab.status, 'accepted');
});

test('摘要处置让 restricted 项不再阻塞接办，且不扩大原始材料披露', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.disposeRestrictedNeed(desk, ids.wBank, '现金流', { kind: 'summary', note: '可披露摘要已生成' }, t.t1010);
  const work = svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1010);
  assert.equal(work.status, 'accepted');
  // 银行仍读不到原始现金流材料
  assert.throws(() => svc.openExhibit(agency('bank-3'), ids.eCash, t.t1010), /未授权本机构读取/);
});

test('机构只能依据对自己生效的版本接办与报结并留版本快照', async () => {
  const { svc, desk, agency, contact, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1010);
  // 银行报结后，财务提交设备清单第二版（不再授权银行）
  svc.closeWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1100, '初版答复');
  svc.submitExhibit(contact('C-fin'), {
    ticketId: 'T-1', contactId: 'C-fin', factKey: '设备清单',
    scope: [], submittedAt: t.t1150,
  });
  const work = svc.store.getWork(ids.wBank);
  assert.equal(work.closedBasis.find((b) => b.exhibitId === ids.eList).revision, 1);
  // 银行在新版本生效后看不到旧版之外的内容
  const view = svc.agencyView(agency('bank-3'), ids.wBank, t.t1150);
  assert.ok(!view.visibleExhibits.some((e) => e.factKey === '设备清单' && e.revision === 2));
});
