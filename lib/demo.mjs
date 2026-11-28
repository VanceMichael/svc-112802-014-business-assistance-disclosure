/**
 * 端到端演示：同一企业财务经理与研发同事的两份来件，
 * 从登记归并、限界分件、授权收回到交接和销号的完整轨迹。
 * 运行：node lib/demo.mjs
 */
import { LobbyService } from './engine/service.mjs';

const desk = { kind: 'desk' };
const who = (contactId) => ({ kind: 'contact', contactId });
const agency = (agencyId, assigneeId) => ({ kind: 'agency', agencyId, assigneeId });
const line = (title) => console.log(`\n== ${title} ==`);

const svc = new LobbyService();

line('1. 窗口登记两份来件，各持各的凭证');
svc.registerTicket(desk, { id: 'T-fin', businessId: 'B-77', contactId: 'C-fin', branch: '设备融资', channel: '会客厅' });
svc.registerTicket(desk, { id: 'T-lab', businessId: 'B-77', contactId: 'C-lab', branch: '设备试制', channel: '网上' });
svc.registerTicket(desk, { id: 'T-safe', businessId: 'B-77', contactId: 'C-safe', branch: '场地验收', channel: '会客厅' });

line('2. 两位联系人双向确认前两份来件是同一事项；企业编号本身不产生归并');
console.log('财务单方确认：', svc.confirmLink(who('C-fin'), 'T-fin', 'T-lab').merged ? '已归并' : '仅登记意愿');
const { matter } = svc.confirmLink(who('C-lab'), 'T-lab', 'T-fin');
console.log('研发再确认：已归并到事项', matter.id);

line('3. 各自提交材料并限定授权机构');
svc.submitExhibit(who('C-fin'), { id: 'e-list', ticketId: 'T-fin', contactId: 'C-fin', factKey: '设备清单', scope: ['bank-3'] });
svc.submitExhibit(who('C-fin'), { id: 'e-cash', ticketId: 'T-fin', contactId: 'C-fin', factKey: '现金流', scope: [] });
svc.submitExhibit(who('C-lab'), { id: 'e-trial', ticketId: 'T-lab', contactId: 'C-lab', factKey: '空载试制许可', scope: ['lab-review'] });
svc.submitExhibit(who('C-safe'), { id: 'e-site', ticketId: 'T-safe', contactId: 'C-safe', factKey: '场地使用', scope: ['zone-review'] });

line('4. 一个事项拆给银行和实验室，场地线独立分件');
svc.createWork(desk, { id: 'W-bank', matterId: matter.id, agencyId: 'bank-3', needs: ['设备清单', '现金流'], assigneeId: 'clerk-old' });
svc.createWork(desk, { id: 'W-lab', matterId: matter.id, agencyId: 'lab-review', needs: ['空载试制许可'], assigneeId: 'lab-clerk' });

line('5. 银行的证据分析：现金流是 restricted（已提交未授权），不算企业缺件');
console.log(svc.analyzeNeeds(desk, 'W-bank').map((x) => `${x.factKey}=${x.state}`).join('，'));

line('6. 窗口请企业授权现金流给银行，银行接办');
svc.authorizeAgency(desk, 'e-cash', 'bank-3');
svc.acceptWork(agency('bank-3', 'clerk-old'), 'W-bank');
svc.acceptWork(agency('lab-review', 'lab-clerk'), 'W-lab');

line('7. 银行旧承办人在任内签发依赖现金流的反馈；交接后旧人晚到的草稿不予采纳');
const issued = svc.draftReply(agency('bank-3', 'clerk-old'), {
  workId: 'W-bank', kind: '补材料', uses: ['e-list', 'e-cash'], audience: ['C-fin'],
});
svc.issueReply(agency('bank-3', 'clerk-old'), issued.id);
svc.handoff(desk, 'W-bank', 'clerk-next');
const late = svc.draftReply(agency('bank-3', 'clerk-old'), { workId: 'W-bank', kind: '补材料', uses: ['e-list'], audience: ['C-fin'] });
try {
  svc.issueReply(agency('bank-3', 'clerk-old'), late.id);
} catch (error) {
  console.log('旧人晚到反馈：', error.message);
}

line('8. 企业收回现金流对银行的授权：在途答复退回重审，下载被拦，披露事实保留');
const { impact } = svc.revokeAgency(who('C-fin'), 'e-cash', 'bank-3');
console.log('影响：', impact);
try {
  svc.openExhibit(agency('bank-3', 'clerk-next'), 'e-cash');
} catch (error) {
  console.log('继续下载：', error.message);
}

line('9. 实验室只用自己的材料，不受银行线收回影响，正常办结');
const labReply = svc.draftReply(agency('lab-review', 'lab-clerk'), { workId: 'W-lab', kind: '办结', uses: ['e-trial'], audience: ['C-lab'] });
svc.issueReply(agency('lab-review', 'lab-clerk'), labReply.id);
svc.publishReply(desk, labReply.id);
svc.closeWork(agency('lab-review', 'lab-clerk'), 'W-lab');

line('10. 银行改用未受影响材料重审重拟并发布');
const recheck = svc.reissueAfterRecheck(agency('bank-3', 'clerk-next'), issued.id, {
  kind: '补材料', uses: ['e-list'], audience: ['C-fin'], revokedExhibitId: 'e-cash',
});
svc.issueReply(agency('bank-3', 'clerk-next'), recheck.id);
svc.publishReply(desk, recheck.id);
svc.closeWork(agency('bank-3', 'clerk-next'), 'W-bank');

line('11. 联系人凭回执查询：财务看不到试制材料，研发看不到现金流');
const finView = svc.contactView(who('C-fin'), 'T-fin');
const labView = svc.contactView(who('C-lab'), 'T-lab');
console.log('财务可见事实：', finView.myExhibits.map((e) => e.factKey).join('，'));
console.log('研发可见事实：', labView.myExhibits.map((e) => e.factKey).join('，'));
console.log('研发响应泄露现金流？', JSON.stringify(labView).includes('现金流'));

line('12. 企业核对后销号；若对银行分件提异议，只重开该分件，实验室结果保持有效');
svc.verifyAndCloseMatter(who('C-fin'), matter.id);
console.log('销号状态：', svc.store.getMatter(matter.id).status);
svc.raiseObjection(who('C-fin'), 'W-bank', '设备清单口径需要更正');
console.log('异议后事项状态：', svc.store.getMatter(matter.id).status,
  '| 实验室分件：', svc.store.getWork('W-lab').status);
