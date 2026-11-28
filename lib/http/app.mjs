import { DomainError } from '../engine/errors.mjs';
import { LobbyService } from '../engine/service.mjs';

/**
 * 纯标准库 HTTP 适配层。身份经请求头携带：
 *   X-Actor-Kind: desk | contact | agency
 *   X-Actor-Id:   联系人编号或机构编号
 *   X-Assignee-Id: 机构承办人编号
 *   X-At:         可选，指定操作时刻（便于按历史时刻判定生效版本）
 */
function readActor(req) {
  const kind = req.headers['x-actor-kind'];
  const id = req.headers['x-actor-id'];
  if (!kind) return null;
  if (kind === 'desk') return { kind: 'desk' };
  if (kind === 'contact') return { kind: 'contact', contactId: id };
  if (kind === 'agency') return { kind: 'agency', agencyId: id, assigneeId: req.headers['x-assignee-id'] ?? null };
  throw new DomainError('BAD_ACTOR', '未知的调用方身份类型', { kind });
}

const STATUS_BY_CODE = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  NOT_YOUR_RECEIPT: 403,
  NOT_YOUR_WORK: 403,
  NOT_OWN_CONTACT: 403,
  EXHIBIT_WITHDRAWN: 403,
  AUTHOR_OUT_OF_TENURE: 409,
  DUPLICATE: 409,
  MATTER_CLOSED: 409,
  MATTER_HAS_OPEN_WORKS: 409,
  MATTER_HAS_OBJECTIONS: 409,
  EVIDENCE_INCOMPLETE: 422,
  USES_NOT_DISCLOSABLE: 422,
  USES_NO_LONGER_EFFECTIVE: 422,
  USES_WITHDRAWN_BEFORE_PUBLISH: 422,
  FROZEN_CONTENT_REUSE: 422,
};

function send(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new DomainError('BAD_JSON', '请求体不是合法 JSON');
  }
}

export function createApp(service = new LobbyService()) {
  const routes = [];
  const route = (method, pattern, handler) =>
    routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler });

  // 登记 / 归并
  route('POST', '/api/tickets', async (req, res, actor, body) =>
    send(res, 201, service.registerTicket(actor, body)));
  route('POST', '/api/tickets/([^/]+)/links', async (req, res, actor, body, m) =>
    send(res, 200, service.confirmLink(actor, m[1], body.otherTicketId, body.at)));

  // 材料与授权
  route('POST', '/api/exhibits', async (req, res, actor, body) =>
    send(res, 201, service.submitExhibit(actor, body)));
  route('POST', '/api/exhibits/([^/]+)/authorizations', async (req, res, actor, body, m) =>
    send(res, 200, service.authorizeAgency(actor, m[1], body.agencyId, body.at)));
  route('POST', '/api/exhibits/([^/]+)/revocations', async (req, res, actor, body, m) =>
    send(res, 200, service.revokeAgency(actor, m[1], body.agencyId, body.at)));
  route('POST', '/api/exhibits/([^/]+)/summaries', async (req, res, actor, body, m) =>
    send(res, 200, service.provideSummary(actor, m[1], body.agencyId, body.summary, body.at)));
  route('POST', '/api/exhibits/([^/]+)/unhandlable', async (req, res, actor, body, m) =>
    send(res, 200, service.markUnhandlable(actor, m[1], body.agencyId, body.reason, body.at)));
  route('GET', '/api/exhibits/([^/]+)', async (req, res, actor, body, m, url) =>
    send(res, 200, service.openExhibit(actor, m[1], url.searchParams.get('at'))));

  // 分件
  route('POST', '/api/works', async (req, res, actor, body) =>
    send(res, 201, service.createWork(actor, body)));
  route('POST', '/api/works/([^/]+)/handoff', async (req, res, actor, body, m) =>
    send(res, 200, service.handoff(actor, m[1], body.assigneeId, body.at)));
  route('GET', '/api/works/([^/]+)/needs', async (req, res, actor, body, m, url) =>
    send(res, 200, { evidence: service.analyzeNeeds(actor, m[1], url.searchParams.get('at')) }));
  route('POST', '/api/works/([^/]+)/dispositions', async (req, res, actor, body, m) =>
    send(res, 200, service.disposeRestrictedNeed(actor, m[1], body.factKey, body.disposition, body.at)));
  route('POST', '/api/works/([^/]+)/accept', async (req, res, actor, body, m) =>
    send(res, 200, service.acceptWork(actor, m[1], body.at)));
  route('POST', '/api/works/([^/]+)/close', async (req, res, actor, body, m) =>
    send(res, 200, service.closeWork(actor, m[1], body.at, body.note)));
  route('POST', '/api/works/([^/]+)/unhandlable', async (req, res, actor, body, m) =>
    send(res, 200, service.closeWorkUnhandlable(actor, m[1], body.reason, body.at)));
  route('GET', '/api/works/([^/]+)/view', async (req, res, actor, body, m, url) =>
    send(res, 200, service.agencyView(actor, m[1], url.searchParams.get('at'))));
  route('POST', '/api/works/([^/]+)/objections', async (req, res, actor, body, m) =>
    send(res, 200, service.raiseObjection(actor, m[1], body.reason, body.at)));
  route('POST', '/api/works/([^/]+)/objections/resolve', async (req, res, actor, body, m) =>
    send(res, 200, service.resolveObjection(actor, m[1], body.at)));

  // 答复
  route('POST', '/api/replies', async (req, res, actor, body) =>
    send(res, 201, service.draftReply(actor, body)));
  route('POST', '/api/replies/([^/]+)/issue', async (req, res, actor, body, m) =>
    send(res, 200, service.issueReply(actor, m[1], body.at)));
  route('POST', '/api/replies/([^/]+)/publish', async (req, res, actor, body, m) =>
    send(res, 200, service.publishReply(actor, m[1], body.at)));
  route('POST', '/api/replies/([^/]+)/reissue', async (req, res, actor, body, m) =>
    send(res, 201, service.reissueAfterRecheck(actor, m[1], body, body.at)));

  // 查询 / 销号
  route('GET', '/api/receipts/([^/]+)', async (req, res, actor, body, m, url) => {
    const at = url.searchParams.get('at');
    if (actor?.kind === 'desk') return send(res, 200, service.deskView(actor, m[1], at));
    return send(res, 200, service.contactView(actor, m[1], at));
  });
  route('POST', '/api/matters/([^/]+)/close-request', async (req, res, actor, body, m) =>
    send(res, 200, service.requestCloseMatter(actor, m[1], body.at)));
  route('POST', '/api/matters/([^/]+)/close', async (req, res, actor, body, m) =>
    send(res, 200, service.verifyAndCloseMatter(actor, m[1], body.at)));

  return async function handler(req, res) {
    try {
      if (req.url === '/api/health') return send(res, 200, { ok: true });
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const match = routes.find(
        (r) => r.method === req.method && r.pattern.test(pathname),
      );
      if (!match) return send(res, 404, { error: { code: 'NO_ROUTE', message: '没有此接口' } });
      const actor = readActor(req);
      if (!actor) throw new DomainError('NO_ACTOR', '缺少 X-Actor-Kind 身份头');
      const body = req.method === 'GET' ? {} : await readJson(req);
      const m = match.pattern.exec(pathname);
      return await match.handler(req, res, actor, body, m, url);
    } catch (error) {
      if (error instanceof DomainError) {
        return send(res, STATUS_BY_CODE[error.code] ?? 400, {
          error: { code: error.code, message: error.message, details: error.details },
        });
      }
      return send(res, 500, { error: { code: 'INTERNAL', message: error.message } });
    }
  };
}
