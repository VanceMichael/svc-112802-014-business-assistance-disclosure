import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSeedStore } from '../lib/engine/seed.mjs';
import { LobbyService } from '../lib/engine/service.mjs';

test('fixtures 重建成引擎案卷：归并、版本、交接与历史披露均可继续推演', async () => {
  const store = await loadSeedStore();
  const svc = new LobbyService(store);

  // 两份设备来件归并到 M-77，场地来件独立
  const matter = store.getMatter('M-77');
  assert.deepEqual(matter.ticketIds.sort(), ['T-a1', 'T-a2']);
  assert.deepEqual(store.getTicket('T-a1').confirmedLinks, ['T-a2']);
  assert.notEqual(store.getTicket('T-b1').matterId, 'M-77');

  // 设备清单有两个版本；银行只被授权过第一版
  const r1 = store.exhibits.get('e-fin1');
  const r1c = store.exhibits.get('e-fin1c');
  assert.equal(r1.revision, 1);
  assert.equal(r1c.revision, 2);
  assert.ok(r1.scope.includes('bank-3'));
  assert.ok(!r1c.scope.includes('bank-3'));

  // 交接：12:00 后有效承办人是新人
  const at = '2026-12-08T12:30:00+08:00';
  const view = svc.agencyView({ kind: 'agency', agencyId: 'bank-3' }, 'W-a1', at);
  assert.equal(view.assigneeId, 'bank-clerk-next');

  // 历史披露保留：RP-5 已发布，ledger 有记录
  assert.ok(store.ledger.some((l) => l.replyId === 'RP-5' && l.exhibitId === 'e-fin1'));
  assert.equal(store.getReply('RP-5').status, 'published');
  // RP-3 是“未签”草稿，旧人在交接后签发应被拒
  assert.equal(store.getReply('RP-3').status, 'draft');
  assert.throws(
    () => svc.issueReply({ kind: 'agency', agencyId: 'bank-3', assigneeId: 'bank-clerk-old' }, 'RP-3', at),
    /已不是有效负责的承办人/,
  );

  // 现金流材料窗口可见、银行不可见，且被识别为 restricted 而非 missing
  const evidence = svc.analyzeNeeds({ kind: 'desk' }, 'W-a1', at);
  const cash = evidence.find((x) => x.factKey === '现金流');
  assert.equal(cash.state, 'restricted');
  assert.throws(
    () => svc.openExhibit({ kind: 'agency', agencyId: 'bank-3' }, 'e-fin2', at),
    /未授权本机构读取/,
  );
});

test('装载后的案卷仍满足联系人隔离', async () => {
  const store = await loadSeedStore();
  const svc = new LobbyService(store);
  const labView = svc.contactView({ kind: 'contact', contactId: 'C-lab' }, 'T-a2');
  const raw = JSON.stringify(labView);
  assert.ok(!raw.includes('e-fin2')); // 现金流不跨联系人泄露
  assert.ok(raw.includes('e-lab1'));
});
