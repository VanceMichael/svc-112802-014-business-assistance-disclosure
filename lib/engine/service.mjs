import { Store } from './store.mjs';
import { DomainError, notFound } from './errors.mjs';
import {
  registerTicket,
  confirmLink,
} from './matters.mjs';
import {
  submitExhibit,
  authorizeAgency,
  revokeAgency,
  provideSummary,
  markUnhandlable,
  openExhibit,
} from './exhibits.mjs';
import {
  createWork,
  handoff,
  effectiveAssignee,
  analyzeNeeds,
  disposeRestrictedNeed,
  acceptWork,
  closeWork,
  closeWorkUnhandlable,
} from './works.mjs';
import {
  draftReply,
  issueReply,
  publishReply,
  applyRevocationImpact,
  reissueAfterRecheck,
  assertNotFromFrozenReply,
} from './replies.mjs';
import {
  contactView,
  agencyView,
  deskView,
  requestCloseMatter,
  verifyAndCloseMatter,
  raiseObjection,
  resolveObjection,
} from './tracking.mjs';
import { toTime } from './time.mjs';

/**
 * 会客厅门面：所有用例从这里进入，携带调用方身份 actor。
 * actor: { kind: 'desk' }
 *        { kind: 'contact', contactId }
 *        { kind: 'agency', agencyId, assigneeId }
 */
export class LobbyService {
  constructor(store = new Store()) {
    this.store = store;
  }

  #requireDesk(actor) {
    if (!actor || actor.kind !== 'desk') {
      throw new DomainError('FORBIDDEN', '该操作仅窗口可执行');
    }
  }

  // —— 登记与归并 ——

  registerTicket(actor, input) {
    this.#requireDesk(actor);
    return registerTicket(this.store, input);
  }

  confirmLink(actor, ticketId, otherTicketId, at) {
    if (!actor || actor.kind !== 'contact') {
      throw new DomainError('FORBIDDEN', '归并必须由企业请求方确认，窗口不能依企业编号推定');
    }
    const ticket = this.store.tickets.get(ticketId);
    if (!ticket) throw notFound('来件', ticketId);
    if (ticket.contactId !== actor.contactId) {
      throw new DomainError('NOT_YOUR_RECEIPT', '只能确认自己名下的来件');
    }
    return confirmLink(this.store, ticketId, otherTicketId, at);
  }

  // —— 材料与授权 ——

  submitExhibit(actor, input) {
    if (!actor || actor.kind !== 'contact' || actor.contactId !== input.contactId) {
      throw new DomainError('FORBIDDEN', '只有材料所属来件的联系人可以提交/补料');
    }
    const exhibit = submitExhibit(this.store, input);
    // 补料送到实际接手方：按 scope 与各分件 needs 计算路由，不扩大授权范围
    const ticket = this.store.getTicket(input.ticketId);
    const matter = this.store.getMatter(ticket.matterId);
    const routes = [...this.store.works.values()]
      .filter((w) => w.matterId === matter.id && w.needs.includes(exhibit.factKey))
      .map((w) => ({
        workId: w.id,
        agencyId: w.agencyId,
        assigneeId: effectiveAssignee(this.store, w.id, toTime(exhibit.submittedAt)),
        receivable: exhibit.scope.includes(w.agencyId),
      }));
    return { exhibit, routes };
  }

  authorizeAgency(actor, exhibitId, agencyId, at) {
    this.#requireDesk(actor);
    return authorizeAgency(this.store, exhibitId, agencyId, at);
  }

  /** 企业收回授权；窗口登记后立即评估对在途答复的影响。 */
  revokeAgency(actor, exhibitId, agencyId, at) {
    if (actor?.kind !== 'contact' && actor?.kind !== 'desk') {
      throw new DomainError('FORBIDDEN', '收回授权须由企业联系人发起或窗口代登记');
    }
    const grant = revokeAgency(this.store, exhibitId, agencyId, at);
    const impact = applyRevocationImpact(this.store, exhibitId, agencyId, at ?? new Date().toISOString());
    return { grant, impact };
  }

  provideSummary(actor, exhibitId, agencyId, summary, at) {
    this.#requireDesk(actor);
    return provideSummary(this.store, exhibitId, agencyId, summary, at);
  }

  markUnhandlable(actor, exhibitId, agencyId, reason, at) {
    this.#requireDesk(actor);
    return markUnhandlable(this.store, exhibitId, agencyId, reason, at);
  }

  openExhibit(actor, exhibitId, at) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '仅机构可读取材料');
    return openExhibit(this.store, exhibitId, actor.agencyId, at);
  }

  // —— 分件交办 ——

  createWork(actor, input) {
    this.#requireDesk(actor);
    return createWork(this.store, input);
  }

  handoff(actor, workId, newAssigneeId, at) {
    if (actor?.kind !== 'desk' && actor?.kind !== 'agency') {
      throw new DomainError('FORBIDDEN', '承办人交接须由窗口或机构登记');
    }
    return handoff(this.store, workId, newAssigneeId, at);
  }

  analyzeNeeds(actor, workId, at) {
    const work = this.store.getWork(workId);
    if (actor?.kind === 'agency' && actor.agencyId !== work.agencyId) {
      throw new DomainError('NOT_YOUR_WORK', '该分件不属于当前机构');
    }
    return analyzeNeeds(this.store, work, at ? toTime(at) : Date.now());
  }

  disposeRestrictedNeed(actor, workId, factKey, disposition, at) {
    this.#requireDesk(actor);
    return disposeRestrictedNeed(this.store, workId, factKey, disposition, at);
  }

  acceptWork(actor, workId, at) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '接办由承办机构确认');
    const work = this.store.getWork(workId);
    if (actor.agencyId !== work.agencyId) throw new DomainError('NOT_YOUR_WORK', '该分件不属于当前机构');
    return acceptWork(this.store, workId, at);
  }

  closeWork(actor, workId, at, note) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '报结由承办机构执行');
    const work = this.store.getWork(workId);
    if (actor.agencyId !== work.agencyId) throw new DomainError('NOT_YOUR_WORK', '该分件不属于当前机构');
    return closeWork(this.store, workId, at, note);
  }

  closeWorkUnhandlable(actor, workId, reason, at) {
    this.#requireDesk(actor);
    return closeWorkUnhandlable(this.store, workId, reason, at);
  }

  // —— 答复 ——

  draftReply(actor, input) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '反馈由承办机构起草');
    const work = this.store.getWork(input.workId);
    if (actor.agencyId !== work.agencyId) throw new DomainError('NOT_YOUR_WORK', '该分件不属于当前机构');
    for (const exhibitId of input.uses ?? []) {
      assertNotFromFrozenReply(this.store, work.id, exhibitId);
    }
    return draftReply(this.store, { ...input, authorId: actor.assigneeId ?? input.authorId });
  }

  issueReply(actor, replyId, at) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '反馈由承办机构签发');
    const reply = this.store.getReply(replyId);
    if (actor.agencyId !== reply.agencyId) throw new DomainError('NOT_YOUR_WORK', '该反馈不属于当前机构');
    return issueReply(this.store, replyId, at);
  }

  publishReply(actor, replyId, at) {
    this.#requireDesk(actor);
    return publishReply(this.store, replyId, at);
  }

  reissueAfterRecheck(actor, oldReplyId, input, at) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '重审反馈由承办机构重新拟定');
    const old = this.store.getReply(oldReplyId);
    if (actor.agencyId !== old.agencyId) throw new DomainError('NOT_YOUR_WORK', '该反馈不属于当前机构');
    return reissueAfterRecheck(this.store, oldReplyId, { ...input, authorId: actor.assigneeId }, at);
  }

  // —— 查询、销号、异议 ——

  contactView(actor, ticketId, at) {
    if (actor?.kind !== 'contact') throw new DomainError('FORBIDDEN', '企业查询须携带联系人身份');
    return contactView(this.store, ticketId, actor.contactId, at ? toTime(at) : Date.now());
  }

  agencyView(actor, workId, at) {
    if (actor?.kind !== 'agency') throw new DomainError('FORBIDDEN', '机构查询须携带机构身份');
    return agencyView(this.store, workId, actor.agencyId, at ? toTime(at) : Date.now());
  }

  deskView(actor, ticketId, at) {
    this.#requireDesk(actor);
    return deskView(this.store, ticketId, at ? toTime(at) : Date.now());
  }

  requestCloseMatter(actor, matterId, at) {
    this.#requireDesk(actor);
    return requestCloseMatter(this.store, matterId, at);
  }

  verifyAndCloseMatter(actor, matterId, at) {
    if (actor?.kind !== 'contact') throw new DomainError('FORBIDDEN', '销号须由企业有权联系人核对');
    return verifyAndCloseMatter(this.store, matterId, actor.contactId, at);
  }

  raiseObjection(actor, workId, reason, at) {
    if (actor?.kind !== 'contact') throw new DomainError('FORBIDDEN', '异议由企业联系人提出');
    return raiseObjection(this.store, workId, actor.contactId, reason, at);
  }

  resolveObjection(actor, workId, at) {
    if (actor?.kind !== 'desk' && actor?.kind !== 'agency') {
      throw new DomainError('FORBIDDEN', '异议处理由窗口或承办机构登记');
    }
    return resolveObjection(this.store, workId, at);
  }
}
