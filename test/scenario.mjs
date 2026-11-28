import { LobbyService } from '../lib/engine/service.mjs';

const desk = { kind: 'desk' };
const contact = (contactId) => ({ kind: 'contact', contactId });
const agency = (agencyId, assigneeId = null) => ({ kind: 'agency', agencyId, assigneeId });

/**
 * 构造跨联系人、跨机构的标准办理场景，时间线集中管理，
 * 各测试在返回的 service 上继续推演授权收回、交接等分支。
 */
export async function buildScenario(Service = LobbyService) {
  const svc = new Service();
  // 时间线相对当前时刻向过去展开，保证默认时刻查询时材料均已生效；
  // 各测试仍可用这些键表达先后顺序。
  const base = Date.now() - 24 * 3600 * 1000;
  const at = (minutes) => new Date(base + minutes * 60 * 1000).toISOString();
  const t = {
    t0900: at(0),
    t0930: at(30),
    t1000: at(60),
    t1005: at(65),
    t1010: at(70),
    t1015: at(75),
    t1100: at(120),
    t1110: at(130),
    t1130: at(150),
    t1150: at(170),
    t1200: at(180),
    t1230: at(210),
    t1300: at(240),
    t1320: at(260),
  };

  // 三份来件：财务、研发（同一事项候选）、场地（另一条线）
  const r1 = svc.registerTicket(desk, {
    id: 'T-1', businessId: 'B-1', contactId: 'C-fin', branch: '设备融资',
    channel: '会客厅', registeredAt: t.t0900,
  });
  const r2 = svc.registerTicket(desk, {
    id: 'T-2', businessId: 'B-1', contactId: 'C-lab', branch: '设备试制',
    channel: '网上', registeredAt: t.t0900,
  });
  svc.registerTicket(desk, {
    id: 'T-3', businessId: 'B-1', contactId: 'C-safe', branch: '场地验收',
    channel: '会客厅', registeredAt: t.t0900,
  });

  // 归并必须双向确认
  svc.confirmLink(contact('C-fin'), 'T-1', 'T-2', t.t0930);
  const merge = svc.confirmLink(contact('C-lab'), 'T-2', 'T-1', t.t0930);
  const matterId = merge.matter.id;
  const matter3 = svc.store.getTicket('T-3').matterId;

  // 材料：各自来件、各自授权范围
  const eList = svc.submitExhibit(contact('C-fin'), {
    id: 'e-list-r1', ticketId: 'T-1', contactId: 'C-fin', factKey: '设备清单',
    scope: ['bank-3'], submittedAt: t.t1000,
  }).exhibit;
  const eCash = svc.submitExhibit(contact('C-fin'), {
    id: 'e-cash', ticketId: 'T-1', contactId: 'C-fin', factKey: '现金流',
    scope: [], submittedAt: t.t1005,
  }).exhibit;
  const eLab = svc.submitExhibit(contact('C-lab'), {
    id: 'e-lab', ticketId: 'T-2', contactId: 'C-lab', factKey: '空载试制许可',
    scope: ['lab-review'], submittedAt: t.t1010,
  }).exhibit;
  const eSafe = svc.submitExhibit(contact('C-safe'), {
    id: 'e-safe', ticketId: 'T-3', contactId: 'C-safe', factKey: '场地使用',
    scope: ['zone-review'], submittedAt: t.t1015,
  }).exhibit;

  // 分件
  const wBank = svc.createWork(desk, {
    id: 'W-bank', matterId, agencyId: 'bank-3', needs: ['设备清单', '现金流'],
    assigneeId: 'clerk-old', createdAt: t.t1015,
  });
  const wLab = svc.createWork(desk, {
    id: 'W-lab', matterId, agencyId: 'lab-review', needs: ['空载试制许可'],
    assigneeId: 'lab-clerk', createdAt: t.t1015,
  });
  const wZone = svc.createWork(desk, {
    id: 'W-zone', matterId: matter3, agencyId: 'zone-review', needs: ['场地使用'],
    assigneeId: 'zone-clerk', createdAt: t.t1015,
  });

  return {
    svc, t, desk, contact, agency,
    ids: { matterId, matter3, eList: eList.id, eCash: eCash.id, eLab: eLab.id, eSafe: eSafe.id,
      wBank: wBank.id, wLab: wLab.id, wZone: wZone.id },
  };
}
