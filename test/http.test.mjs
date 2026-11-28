import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { createApp } from '../lib/http/app.mjs';
import { LobbyService } from '../lib/engine/service.mjs';

function start(service = new LobbyService()) {
  const server = createServer(createApp(service));
  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      const stop = () =>
        new Promise((done) => {
          server.closeAllConnections();
          server.close(done);
        });
      resolve({ server, stop, base: `http://localhost:${port}` });
    });
  });
}

async function call(base, { method = 'GET', path, body, actor }) {
  const headers = { 'content-type': 'application/json' };
  if (actor) {
    headers['X-Actor-Kind'] = actor.kind;
    if (actor.contactId) headers['X-Actor-Id'] = actor.contactId;
    if (actor.agencyId) headers['X-Actor-Id'] = actor.agencyId;
    if (actor.assigneeId) headers['X-Assignee-Id'] = actor.assigneeId;
  }
  const res = await fetch(base + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('完整 HTTP 流程：登记、归并、限界分件、授权处置到答复发布', async () => {
  const { stop, base } = await start();
  const desk = { kind: 'desk' };
  const fin = { kind: 'contact', contactId: 'C-fin' };

  try {
  let r = await call(base, { method: 'POST', path: '/api/tickets', actor: desk, body: {
    id: 'T-1', businessId: 'B-1', contactId: 'C-fin', branch: '设备融资',
  } });
  assert.equal(r.status, 201);
  r = await call(base, { method: 'POST', path: '/api/tickets', actor: desk, body: {
    id: 'T-2', businessId: 'B-1', contactId: 'C-lab', branch: '设备试制',
  } });
  assert.equal(r.status, 201);

  // 无身份头被拒
  r = await call(base, { method: 'GET', path: '/api/receipts/T-1' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'NO_ACTOR');

  // 窗口不能代替企业确认归并
  r = await call(base, { method: 'POST', path: '/api/tickets/T-1/links', actor: desk, body: { otherTicketId: 'T-2' } });
  assert.equal(r.status, 403);

  r = await call(base, { method: 'POST', path: '/api/tickets/T-1/links', actor: fin, body: { otherTicketId: 'T-2' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.merged, false);
  r = await call(base, { method: 'POST', path: '/api/tickets/T-2/links',
    actor: { kind: 'contact', contactId: 'C-lab' }, body: { otherTicketId: 'T-1' } });
  assert.equal(r.json.merged, true);
  const matterId = r.json.matter.id;

  // 材料与分件
  r = await call(base, { method: 'POST', path: '/api/exhibits', actor: fin, body: {
    ticketId: 'T-1', contactId: 'C-fin', factKey: '设备清单', scope: ['bank-3'],
  } });
  assert.equal(r.status, 201);
  const exhibitId = r.json.exhibit.id;
  r = await call(base, { method: 'POST', path: '/api/exhibits', actor: fin, body: {
    ticketId: 'T-1', contactId: 'C-fin', factKey: '现金流', scope: [],
  } });
  const cashId = r.json.exhibit.id;

  r = await call(base, { method: 'POST', path: '/api/works', actor: desk, body: {
    matterId, agencyId: 'bank-3', needs: ['设备清单', '现金流'], assigneeId: 'clerk-1',
  } });
  const workId = r.json.id;

  // 受限证据未处置，接办被 422 拒绝
  r = await call(base, { method: 'POST', path: `/api/works/${workId}/accept`,
    actor: { kind: 'agency', agencyId: 'bank-3', assigneeId: 'clerk-1' } });
  assert.equal(r.status, 422);
  assert.deepEqual(r.json.error.details.blocking.map((b) => b.factKey), ['现金流']);

  // 窗口请授权后接办
  r = await call(base, { method: 'POST', path: `/api/exhibits/${cashId}/authorizations`, actor: desk, body: { agencyId: 'bank-3' } });
  assert.equal(r.status, 200);
  r = await call(base, { method: 'POST', path: `/api/works/${workId}/accept`,
    actor: { kind: 'agency', agencyId: 'bank-3', assigneeId: 'clerk-1' } });
  assert.equal(r.status, 200);

  // 起草、签发、发布
  r = await call(base, { method: 'POST', path: '/api/replies',
    actor: { kind: 'agency', agencyId: 'bank-3', assigneeId: 'clerk-1' },
    body: { workId, kind: '办结', uses: [exhibitId, cashId], audience: ['C-fin'] } });
  const replyId = r.json.id;
  r = await call(base, { method: 'POST', path: `/api/replies/${replyId}/issue`,
    actor: { kind: 'agency', agencyId: 'bank-3', assigneeId: 'clerk-1' } });
  assert.equal(r.status, 200);
  r = await call(base, { method: 'POST', path: `/api/replies/${replyId}/publish`, actor: desk });
  assert.equal(r.status, 200);

  // 收回授权后机构继续读取被 403 拒绝，披露事实仍可查
  r = await call(base, { method: 'POST', path: `/api/exhibits/${cashId}/revocations`, actor: desk, body: { agencyId: 'bank-3' } });
  assert.equal(r.status, 200);
  r = await call(base, { method: 'GET', path: `/api/exhibits/${cashId}`,
    actor: { kind: 'agency', agencyId: 'bank-3' } });
  assert.equal(r.status, 403);
  r = await call(base, { method: 'GET', path: '/api/receipts/T-1', actor: fin });
  assert.equal(r.status, 200);
  assert.ok(r.json.disclosures.some((d) => d.exhibitId === cashId));

  // 报结、核对销号
  r = await call(base, { method: 'POST', path: `/api/works/${workId}/close`,
    actor: { kind: 'agency', agencyId: 'bank-3', assigneeId: 'clerk-1' } });
  assert.equal(r.status, 200);
  r = await call(base, { method: 'POST', path: `/api/matters/${matterId}/close`, actor: fin });
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'closed');
  } finally {
    await stop();
  }
});

test('未知路由与健康检查', async () => {
  const { stop, base } = await start();
  const health = await call(base, { method: 'GET', path: '/api/health' });
  assert.equal(health.status, 200);
  const missing = await call(base, { method: 'GET', path: '/api/nope', actor: { kind: 'desk' } });
  assert.equal(missing.status, 404);
  await stop();
});
