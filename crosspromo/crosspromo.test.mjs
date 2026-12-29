import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMemoryCrossPromoDb } from './db.mjs';
import { createCrossPromoRouter } from './router.mjs';

async function startTestServer() {
  process.env.FGTM_ADMIN_KEY = 'test-secret-admin-key';
  const db = createMemoryCrossPromoDb();
  await db.init();
  const router = createCrossPromoRouter(db);
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    router(req, res, parsed).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end('Not found');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, db, baseUrl: `http://127.0.0.1:${port}` };
}

test('Cross-Promo seeded catalog, admin auth, and kids feed compliance', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Admin endpoint rejects missing/wrong key
    const unauth = await fetch(`${baseUrl}/api/promo/admin/state`);
    assert.equal(unauth.status, 401);

    const authRes = await fetch(`${baseUrl}/api/promo/admin/state`, {
      headers: { 'x-admin-key': 'test-secret-admin-key' },
    });
    assert.equal(authRes.status, 200);
    const state = await authRes.json();
    assert.equal(state.ok, true);
    assert.ok(state.games.some((g) => g.id === 'math-bridge' && g.audience === 'kids'));
    assert.ok(state.games.some((g) => g.id === 'carpma-oyunu-ios' && g.audience === 'kids'));
    assert.ok(state.games.some((g) => g.id === 'formula-gt-manager' && g.audience === 'general'));

    // 2. Kids feed returns Math Bridge with forced Parental Gate and attributed iOS URL
    const kidsFeedRes = await fetch(`${baseUrl}/api/promo/feed?app=carpma-oyunu-ios&platform=ios&lang=tr`);
    assert.equal(kidsFeedRes.status, 200);
    const kidsFeed = await kidsFeedRes.json();
    assert.equal(kidsFeed.audience, 'kids');
    assert.equal(kidsFeed.requireParentalGate, true);
    assert.equal(kidsFeed.featured.id, 'math-bridge');
    assert.equal(kidsFeed.featured.requireParentalGate, true);
    assert.ok(kidsFeed.featured.storeUrl.includes('apps.apple.com/app/id6849847965'));
    assert.ok(kidsFeed.featured.storeUrl.includes('ct=carpma_to_mathbridge'));

    // 3. General feed returns general games only with Android UTM referrer
    const genFeedRes = await fetch(`${baseUrl}/api/promo/feed?app=formula-gt-manager&platform=android&lang=en`);
    const genFeed = await genFeedRes.json();
    assert.equal(genFeed.audience, 'general');
    assert.ok(genFeed.items.length >= 2);
    assert.ok(genFeed.items.every((it) => it.audience === 'general'));
    assert.ok(genFeed.items[0].storeUrl.includes('referrer=utm_source%3Dformula-gt-manager'));
  } finally {
    server.close();
  }
});

test('Cross-Promo blocks kids -> general rules, self-target, and auto-disables on audience switch', async () => {
  const { server, baseUrl } = await startTestServer();
  const headers = { 'Content-Type': 'application/json', 'x-admin-key': 'test-secret-admin-key' };
  try {
    // Self-target blocked
    const selfRes = await fetch(`${baseUrl}/api/promo/admin/rules`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ sourceGameId: 'math-bridge', targetGameId: 'math-bridge', enabled: true }),
    });
    assert.equal(selfRes.status, 400);
    assert.equal((await selfRes.json()).error, 'SELF_TARGET_FORBIDDEN');

    // Kids -> General strictly blocked
    const violRes = await fetch(`${baseUrl}/api/promo/admin/rules`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ sourceGameId: 'carpma-oyunu-ios', targetGameId: 'formula-gt-manager', enabled: true }),
    });
    assert.equal(violRes.status, 400);
    assert.equal((await violRes.json()).error, 'KIDS_AUDIENCE_VIOLATION');

    // Switching a general game (formula-gt-manager) to kids auto-disables outgoing general targets
    const switchRes = await fetch(`${baseUrl}/api/promo/admin/games`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'formula-gt-manager',
        name: 'Formula GT Manager',
        audience: 'kids',
        iosAppId: '6848224429',
        enabled: true,
      }),
    });
    assert.equal(switchRes.status, 200);
    const switchData = await switchRes.json();
    assert.ok(switchData.disabledRulesCount >= 2);

    const postSwitchFeed = await fetch(`${baseUrl}/api/promo/feed?app=formula-gt-manager&platform=android&lang=en`).then((r) => r.json());
    assert.equal(postSwitchFeed.items.length, 0);
  } finally {
    server.close();
  }
});

test('Cross-Promo records impressions/clicks and computes CTR accurately', async () => {
  const { server, baseUrl } = await startTestServer();
  const headers = { 'Content-Type': 'application/json', 'x-admin-key': 'test-secret-admin-key' };
  try {
    // Placement filter works (backfill excluded when only menu requested)
    const menuRes = await fetch(`${baseUrl}/api/promo/feed?app=formula-gt-manager&platform=android&placement=menu`).then((r) => r.json());
    assert.equal(menuRes.items.length, 0);
    const backfillRes = await fetch(`${baseUrl}/api/promo/feed?app=formula-gt-manager&platform=android&placement=backfill`).then((r) => r.json());
    assert.ok(backfillRes.items.length >= 2);

    // Record 4 impressions + 1 click -> 25% CTR
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${baseUrl}/api/promo/event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceGameId: 'carpma-oyunu-ios',
          targetGameId: 'math-bridge',
          eventType: 'impression',
          platform: 'ios',
          placement: 'menu',
          lang: 'tr',
        }),
      });
      assert.equal(r.status, 200);
    }
    const clk = await fetch(`${baseUrl}/api/promo/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceGameId: 'carpma-oyunu-ios',
        targetGameId: 'math-bridge',
        eventType: 'click',
        platform: 'ios',
        placement: 'menu',
        lang: 'tr',
      }),
    });
    assert.equal(clk.status, 200);

    const state = await fetch(`${baseUrl}/api/promo/admin/state`, { headers }).then((r) => r.json());
    const pair = state.stats7d.find((s) => s.sourceGameId === 'carpma-oyunu-ios' && s.targetGameId === 'math-bridge');
    assert.ok(pair);
    assert.equal(pair.impressions, 4);
    assert.equal(pair.clicks, 1);
    assert.equal(pair.ctr, 25);
  } finally {
    server.close();
  }
});
