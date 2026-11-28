import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScenario } from './scenario.mjs';

async function closeAll(svc, desk, agency, ids, t) {
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1015);
  svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  svc.acceptWork(agency('zone-review', 'zone-clerk'), ids.wZone, t.t1015);
  svc.closeWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1100);
  svc.closeWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1100);
  svc.closeWork(agency('zone-review', 'zone-clerk'), ids.wZone, t.t1100);
}

test('存在未办结分件时不能销号', async () => {
  const { svc, desk, contact, agency, ids, t } = await buildScenario();
  svc.authorizeAgency(desk, ids.eCash, 'bank-3', t.t1010);
  svc.acceptWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1015);
  svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  assert.throws(
    () => svc.requestCloseMatter(desk, ids.matterId, t.t1100),
    /仍有分件未办结/,
  );
  assert.throws(
    () => svc.verifyAndCloseMatter(contact('C-fin'), ids.matterId, t.t1100),
    /仍有分件未办结/,
  );
});

test('全部办结并经企业有权联系人核对后才能销号', async () => {
  const { svc, desk, contact, agency, ids, t } = await buildScenario();
  await closeAll(svc, desk, agency, ids, t);
  const ready = svc.requestCloseMatter(desk, ids.matterId, t.t1130);
  assert.equal(ready.ready, true);
  // 非事项联系人无权核对
  assert.throws(
    () => svc.verifyAndCloseMatter(contact('C-safe'), ids.matterId, t.t1130),
    /有权核对销号/,
  );
  const matter = svc.verifyAndCloseMatter(contact('C-fin'), ids.matterId, t.t1130);
  assert.equal(matter.status, 'closed');
  assert.equal(matter.verifierContactId, 'C-fin');
});

test('无法办理的分件须说明理由，同样满足销号前提', async () => {
  const { svc, desk, contact, agency, ids, t } = await buildScenario();
  // 银行分件：现金流无法披露且无替代，窗口认定该段无法办理
  svc.disposeRestrictedNeed(desk, ids.wBank, '现金流', { kind: 'unhandlable', note: '企业拒绝授权' }, t.t1010);
  svc.closeWorkUnhandlable(desk, ids.wBank, '现金流材料无法对银行披露', t.t1015);
  svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  svc.closeWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1100);
  const matter = svc.verifyAndCloseMatter(contact('C-lab'), ids.matterId, t.t1130);
  assert.equal(matter.status, 'closed');
  const dView = svc.deskView(desk, 'T-1', t.t1130);
  const bank = dView.works.find((w) => w.workId === ids.wBank);
  assert.equal(bank.status, 'unhandlable');
});

test('对单个分件的异议只重开该分件及依赖答复，无关机构结果继续有效', async () => {
  const { svc, desk, contact, agency, ids, t } = await buildScenario();
  await closeAll(svc, desk, agency, ids, t);
  // 银行先有一份已发布答复
  const rp = svc.draftReply(agency('bank-3', 'clerk-old'), {
    workId: ids.wBank, kind: '办结', uses: [ids.eList], audience: ['C-fin'], at: t.t1015,
  });
  svc.issueReply(agency('bank-3', 'clerk-old'), rp.id, t.t1015);
  svc.publishReply(desk, rp.id, t.t1030);

  svc.verifyAndCloseMatter(contact('C-fin'), ids.matterId, t.t1130);
  // 企业对银行分件提异议
  const reopened = svc.raiseObjection(contact('C-fin'), ids.wBank, '设备清单口径有误', t.t1200);
  assert.equal(reopened.status, 'accepted');
  assert.equal(svc.store.getMatter(ids.matterId).status, 'open');
  assert.equal(svc.store.getReply(rp.id).reopenedAt, t.t1200);

  // 实验室分件结论不受影响
  const lab = svc.store.getWork(ids.wLab);
  assert.equal(lab.status, 'closed');
  assert.equal(lab.objection, null);

  // 异议未处理完不能重新销号
  assert.throws(() => svc.requestCloseMatter(desk, ids.matterId, t.t1230), /存在未处理完的异议/);
  svc.resolveObjection(desk, ids.wBank, t.t1300);
  svc.closeWork(agency('bank-3', 'clerk-old'), ids.wBank, t.t1320, '按异议修正');
  const matter = svc.verifyAndCloseMatter(contact('C-fin'), ids.matterId, t.t1320);
  assert.equal(matter.status, 'closed');
});

test('阶段答复只对获准受众展示内容，其他联系人只见状态', async () => {
  const { svc, desk, agency, ids, t } = await buildScenario();
  svc.acceptWork(agency('lab-review', 'lab-clerk'), ids.wLab, t.t1015);
  const rp = svc.draftReply(agency('lab-review', 'lab-clerk'), {
    workId: ids.wLab, kind: '办结', uses: [ids.eLab], audience: ['C-lab'], at: t.t1015,
  });
  svc.issueReply(agency('lab-review', 'lab-clerk'), rp.id, t.t1015);
  svc.publishReply(desk, rp.id, t.t1030);

  const labView = svc.contactView({ kind: 'contact', contactId: 'C-lab' }, 'T-2', t.t1100);
  const mine = labView.works.find((w) => w.workId === ids.wLab);
  assert.equal(mine.replies[0].uses[0], ids.eLab);

  // 财务联系人查同一事项，只知道有反馈，拿不到内容与材料引用
  const finView = svc.contactView({ kind: 'contact', contactId: 'C-fin' }, 'T-1', t.t1100);
  const labPart = finView.works.find((w) => w.workId === ids.wLab);
  assert.equal(labPart.replies[0].addressedToYou, false);
  assert.equal(labPart.replies[0].uses, undefined);
});

test('凭任一原回执可查办理进度与下一步，且不泄露他人材料', async () => {
  const { svc, desk, contact, ids } = await buildScenario();
  const view = svc.contactView(contact('C-fin'), 'T-1');
  assert.equal(view.receipt.matterId, ids.matterId);
  const bank = view.works.find((w) => w.workId === ids.wBank);
  assert.ok(['WAIT_DESK_DISPOSITION', 'WAIT_ENTERPRISE_EVIDENCE'].includes(bank.nextStep.code));
  // 整份响应不含研发与场地材料编号
  const raw = JSON.stringify(view);
  assert.ok(!raw.includes(ids.eLab));
  assert.ok(!raw.includes(ids.eSafe));
  // 窗口凭同一回执看到全事项
  const dView = svc.deskView(desk, 'T-1');
  assert.equal(dView.matter.ticketIds.length, 2);
});
