/**
 * 内存案卷库。所有领域实体集中存放，由 LobbyService 统一改写；
 * 引擎不做磁盘持久化，来源资料通过 seed.mjs 装载成同一套结构。
 *
 * 实体关系：
 *   ticket   窗口登记的来件（联系人个人的凭证）
 *   matter   事项；可由多份来件归并，归并必须经请求方确认
 *   exhibit  材料版本，同一 factKey 可有多版，scope 是提交人授权的机构
 *   grant    对某机构的补充授权 / 授权收回 / 可披露摘要等窗口处置
 *   work     分件：一个事项拆给多个机构
 *   tenure   承办人在任区间，交接以区间切换表达
 *   reply    机构反馈：草稿、已签发、已发布、受阻、重审等状态
 *   ledger   披露事实：材料在何时被何机构实际读取，收回授权不删除
 */
export class Store {
  constructor() {
    this.tickets = new Map();
    this.matters = new Map();
    this.exhibits = new Map();
    this.grants = new Map();
    this.works = new Map();
    this.tenures = [];
    this.replies = new Map();
    this.ledger = [];
    this.counters = new Map();
  }

  /** 生成带前缀的业务编号，便于测试断言。 */
  nextId(prefix) {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}-${n}`;
  }

  get(map, id, label) {
    const item = map.get(id);
    if (!item) {
      const err = new Error(`${label}不存在：${id}`);
      err.code = 'NOT_FOUND';
      throw err;
    }
    return item;
  }

  getTicket(id) {
    return this.get(this.tickets, id, '来件');
  }

  getMatter(id) {
    return this.get(this.matters, id, '事项');
  }

  getExhibit(id) {
    return this.get(this.exhibits, id, '材料');
  }

  getWork(id) {
    return this.get(this.works, id, '分件');
  }

  getReply(id) {
    return this.get(this.replies, id, '答复');
  }
}
