import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  clampBalanceTuning,
  hasForbiddenTerm,
  resetRateLimits,
  validateLeaderboardSubmission,
  validateWeeklyCrisis,
} from './guardrails.mjs';
import { createMemoryDb } from './db.mjs';
import { createLiveOpsRouter } from './router.mjs';
import { ensureDailyAndWeeklyContent, runTelemetryAnalyst } from './aiGenerator.mjs';

async function startTestServer(db) {
  const router = createLiveOpsRouter(db);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handled = await router(req, res, url);
    if (!handled) {
      res.writeHead(404);
      res.end('nope');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('guardrails clamp balance tuning and reject trademarked terms', () => {
  const clamped = clampBalanceTuning({
    tireWearScale: 2.5,
    aiPaceScale: 0.5,
    fuelBurnScale: 1.9,
    pitLossOffsetSec: -5,
  });
  assert.deepEqual(clamped, {
    tireWearScale: 1.2,
    aiPaceScale: 0.92,
    fuelBurnScale: 1.15,
    pitLossOffsetSec: -1.5,
  });

  assert.equal(hasForbiddenTerm({ title: 'Ferrari F1 Showdown' }), true);
  assert.equal(hasForbiddenTerm({ title: 'Apex Storm Rescue' }), false);

  const rejected = validateWeeklyCrisis({
    trackId: 'f1_monza',
    titleEn: 'Red Bull Sprint',
    taglineEn: 'Fast race',
    laps: 8,
  });
  assert.equal(rejected, null);

  const accepted = validateWeeklyCrisis({
    trackId: 'f1_interlagos',
    titleEn: 'Sao Paulo Storm',
    taglineEn: 'Wet crossover drama',
    laps: 20, // clamped to 15
    p1Grid: 6,
    p2Grid: 6, // bumped to 7
    rainProbability: 1.4, // clamped to 1.0
  });
  assert.ok(accepted);
  assert.equal(accepted.laps, 15);
  assert.equal(accepted.p2Grid, 7);
  assert.equal(accepted.rainProbability, 1);
});

test('leaderboard sanity check rejects impossible times and pits', () => {
  const badTime = validateLeaderboardSubmission({
    deviceToken: 'dev_token_123456',
    weekKey: '2026-W52',
    teamName: 'Apex Crew',
    bestPos: 1,
    laps: 8,
    totalTimeMs: 10000, // impossible
  });
  assert.equal(badTime.ok, false);

  const badPit = validateLeaderboardSubmission({
    deviceToken: 'dev_token_123456',
    weekKey: '2026-W52',
    teamName: 'Apex Crew',
    bestPos: 1,
    laps: 8,
    totalTimeMs: 420_000,
    bestPitMs: 500, // impossible
  });
  assert.equal(badPit.ok, false);

  const good = validateLeaderboardSubmission({
    deviceToken: 'dev_token_123456',
    weekKey: '2026-W52',
    teamName: 'Apex Crew',
    bestPos: 2,
    laps: 8,
    totalTimeMs: 420_000,
    bestPitMs: 2050,
  });
  assert.equal(good.ok, true);
});

test('router serves config, leaderboard, cloud save transfer, telemetry, and admin proposals', async () => {
  resetRateLimits();
  process.env.FGTM_ADMIN_KEY = 'test-secret-admin-key';
  const db = createMemoryDb();
  await ensureDailyAndWeeklyContent(db);
  const { server, baseUrl } = await startTestServer(db);

  try {
    // Health & Config
    const health = await fetch(`${baseUrl}/api/fgtm/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.db, 'memory');

    const cfg = await fetch(`${baseUrl}/api/fgtm/config`).then((r) => r.json());
    assert.equal(cfg.ok, true);
    assert.ok(cfg.weeklyCrisis);
    assert.equal(cfg.dailyNews.length, 3);
    assert.equal(cfg.dailyDilemmas.length, 3);
    assert.equal(cfg.dailyShopShowcase.length, 3);

    // Weekly Leaderboard
    const sub1 = await fetch(`${baseUrl}/api/fgtm/weekly/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'player_alpha_123',
        weekKey: cfg.weekKey,
        teamName: 'Alpha Wall',
        countryFlag: '🇹🇷',
        bestPos: 1,
        laps: 8,
        totalTimeMs: 450_000,
        bestPitMs: 2020,
      }),
    }).then((r) => r.json());
    assert.equal(sub1.ok, true);
    assert.equal(sub1.rank, 1);

    await fetch(`${baseUrl}/api/fgtm/weekly/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'player_beta_456',
        weekKey: cfg.weekKey,
        teamName: 'Beta Wall',
        countryFlag: '🇬🇧',
        bestPos: 3,
        laps: 8,
        totalTimeMs: 480_000,
        bestPitMs: 2300,
      }),
    });

    const lb = await fetch(
      `${baseUrl}/api/fgtm/weekly/leaderboard?weekKey=${cfg.weekKey}&deviceToken=player_alpha_123`
    ).then((r) => r.json());
    assert.equal(lb.totalPlayers, 2);
    assert.equal(lb.top50[0].isYou, true);
    assert.equal(lb.percentile, 50);
    assert.equal(lb.tierBadge, 'CONTENDER');

    // Cloud save + Transfer code + Delete
    const putSave = await fetch(`${baseUrl}/api/fgtm/save`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-device-token': 'player_alpha_123' },
      body: JSON.stringify({ payload: { coins: 1500, career: [] } }),
    }).then((r) => r.json());
    assert.equal(putSave.ok, true);

    const codeRes = await fetch(`${baseUrl}/api/fgtm/save/transfer-code`, {
      method: 'POST',
      headers: { 'x-device-token': 'player_alpha_123' },
    }).then((r) => r.json());
    assert.equal(codeRes.ok, true);
    assert.equal(codeRes.transferCode.length, 6);

    const redeemRes = await fetch(`${baseUrl}/api/fgtm/save/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-device-token': 'player_new_device_999' },
      body: JSON.stringify({ transferCode: codeRes.transferCode }),
    }).then((r) => r.json());
    assert.equal(redeemRes.ok, true);
    assert.equal(redeemRes.payload.coins, 1500);

    const delRes = await fetch(`${baseUrl}/api/fgtm/save`, {
      method: 'DELETE',
      headers: { 'x-device-token': 'player_alpha_123' },
    }).then((r) => r.json());
    assert.equal(delRes.deleted, true);

    // Telemetry + Analyst proposal + Approve
    const telRes = await fetch(`${baseUrl}/api/fgtm/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: Array.from({ length: 6 }, () => ({ eventName: 'race_start', payload: { track_id: 'f1_monza' } })).concat(
          Array.from({ length: 3 }, () => ({ eventName: 'race_abandoned', payload: { track_id: 'f1_monza' } }))
        ),
      }),
    }).then((r) => r.json());
    assert.equal(telRes.accepted, 9);

    const unauth = await fetch(`${baseUrl}/api/fgtm/admin/proposals`);
    assert.equal(unauth.status, 401);

    const prop = await runTelemetryAnalyst(db);
    assert.ok(prop.proposed_tuning.tireWearScale < 1.0);

    const approve = await fetch(`${baseUrl}/api/fgtm/admin/proposals/${prop.id}/approve`, {
      method: 'POST',
      headers: { 'x-admin-key': 'test-secret-admin-key' },
    }).then((r) => r.json());
    assert.equal(approve.ok, true);
    assert.equal(approve.balanceTuning.tireWearScale, prop.proposed_tuning.tireWearScale);
  } finally {
    server.close();
  }
});
