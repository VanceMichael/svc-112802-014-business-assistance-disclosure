import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScenario } from './scenario.mjs';

test('交接后旧承办人晚到的反馈：签发时已不在任则不予采纳', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1015);

  // 旧人在任内起草
  const oldDraft = svc.draftReply(agency('bank-3', 'clerk-old'), {
    workId: ids.wBank, kind: '补材料', uses: [ids.eList], audience: ['C-fin'], at: t.t1110,
  });
  // 12:00 交接给新人
  svc.handoff(desk, ids.wBank, 'clerk-next', t.t1200);

  // 旧人 12:30 才想签发 —— 已不在有效负责期
  assert.throws(
    () => svc.issueReply(agency('bank-3', 'clerk-old'), oldDraft.id, t.t1230),
    /已不是有效负责的承办人/,
  );
  // 草稿仍在，新人可以接手改稿
  assert.equal(svc.store.getReply(oldDraft.id).status, 'draft');
});

test('在任内已签发的反馈，交接后晚到仍可由窗口发布', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1015);
  const rp = svc.draftReply(agency('bank-3', 'clerk-old'), {
    workId: ids.wBank, kind: '办结', uses: [ids.eList], audience: ['C-fin'], at: t.t1110,
  });
  // 11:30 在任内签发
  svc.issueReply(agency('bank-3', 'clerk-old'), rp.id, t.t1130);
  // 12:00 交接
  svc.handoff(desk, ids.wBank, 'clerk-next', t.t1200);
  // 13:00 窗口复核后发布已签发反馈：有效
  const published = svc.publishReply(desk, rp.id, t.t1300);
  assert.equal(published.status, 'published');
  assert.equal(published.issuedAt, t.t1130);
});

test('交接后客户补料送到实际接手方，不自动扩大可阅范围', async () => {
  const { svc, desk, contact, ids, t } = await buildScenario();
  svc.handoff(desk, ids.wBank, 'clerk-next', t.t1200);
  const r = svc.submitExhibit(contact('C-fin'), {
    ticketId: 'T-1', contactId: 'C-fin', factKey: '现金流',
    scope: [], // 仍不授权银行
    submittedAt: t.t1300,
  });
  const bankRoute = r.routes.find((x) => x.agencyId === 'bank-3');
  assert.equal(bankRoute.assigneeId, 'clerk-next'); // 实际接手方
  assert.equal(bankRoute.receivable, false); // 授权范围未变
  // 实验室分件不需要现金流，不在路由里
  assert.ok(!r.routes.some((x) => x.agencyId === 'lab-review'));
});
