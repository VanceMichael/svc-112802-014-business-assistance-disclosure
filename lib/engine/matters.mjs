import { DomainError, notFound } from './errors.mjs';
import { toTime } from './time.mjs';

/**
 * 登记来件并生成独立凭证（事项）。
 * 同一法人编号本身不产生任何互看或归并效果——归并只能由请求方确认。
 */
export function registerTicket(store, input) {
  const id = input.id ?? store.nextId('T');
  if (store.tickets.has(id)) {
    throw new DomainError('DUPLICATE', `来件编号已存在：${id}`, { id });
  }
  const ticket = {
    id,
    businessId: input.businessId,
    contactId: input.contactId,
    branch: input.branch ?? '',
    channel: input.channel ?? '会客厅',
    registeredAt: input.registeredAt ?? new Date().toISOString(),
    matterId: null,
    // 该联系人确认过的关联来件；确认是双向动作，两边都要留痕
    confirmedLinks: [],
  };
  const matter = {
    id: input.matterId ?? store.nextId('M'),
    businessId: input.businessId,
    ticketIds: [id],
    status: 'open', // open | closed
    closedAt: null,
    // 销号前由企业方有权联系人核对
    verifierContactId: null,
    verifiedAt: null,
    closeNote: null,
  };
  ticket.matterId = matter.id;
  store.tickets.set(id, ticket);
  store.matters.set(matter.id, matter);
  return { ticket, matter };
}

/**
 * 请求方确认两份来件属于同一事项后归并。
 * 窗口不得仅凭 businessId 推定归并；须两份来件的联系人各自确认对方。
 */
export function confirmLink(store, ticketId, otherTicketId, at = new Date().toISOString()) {
  const ticket = store.tickets.get(ticketId);
  const other = store.tickets.get(otherTicketId);
  if (!ticket) throw notFound('来件', ticketId);
  if (!other) throw notFound('来件', otherTicketId);
  if (ticket.businessId !== other.businessId) {
    throw new DomainError(
      'LINK_DIFFERENT_BUSINESS',
      '不同法人的来件不能归并为同一事项',
      { business: [ticket.businessId, other.businessId] },
    );
  }
  if (!ticket.confirmedLinks.includes(otherTicketId)) {
    ticket.confirmedLinks.push(otherTicketId);
  }

  // 双方均确认才真正归并；单方确认只登记意愿，不移动任何材料
  if (!(other.confirmedLinks.includes(ticketId) && ticket.confirmedLinks.includes(otherTicketId))) {
    return { merged: false, matter: store.getMatter(ticket.matterId) };
  }

  const matterA = store.getMatter(ticket.matterId);
  const matterB = store.getMatter(other.matterId);
  if (matterA.id === matterB.id) {
    return { merged: false, matter: matterA };
  }
  const survivor = toTime(matterA.closedAt) === null ? matterA : matterB;
  const absorbed = survivor === matterA ? matterB : matterA;
  if (absorbed.status === 'closed' || survivor.status === 'closed') {
    throw new DomainError('MATTER_CLOSED', '已销号事项不能再归并，请重新登记来件');
  }
  for (const tid of absorbed.ticketIds) {
    const t = store.getTicket(tid);
    t.matterId = survivor.id;
    survivor.ticketIds.push(tid);
  }
  store.matters.delete(absorbed.id);
  survivor.linkedConfirmedAt = at;
  return { merged: true, matter: survivor, absorbedMatterId: absorbed.id };
}

/** 联系人在该事项下拥有的来件（通常一份；归并后仍只返回自己的）。 */
export function ticketsOfContact(store, matter, contactId) {
  return matter.ticketIds
    .map((id) => store.getTicket(id))
    .filter((t) => t.contactId === contactId);
}

/** 联系人是否为该事项任一凭证的本人。 */
export function isMatterContact(store, matter, contactId) {
  return ticketsOfContact(store, matter, contactId).length > 0;
}
