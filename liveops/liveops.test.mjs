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
  assert.equal(hasForbiddenTerm({ title: 'Apex Storm Rescue' }), true);
  assert.equal(hasForbiddenTerm({ title: 'GT Storm Rescue' }), false);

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
    teamName: 'GT Crew',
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
    assert.match(cfg.paddockPassSeason.id, /^\d{4}-\d{2}$/);
    assert.ok(new Date(cfg.paddockPassSeason.endsAtIso).getTime() > Date.now());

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

    // Wallet GET + credit + debit sync with localCoinsHint initialization
    const wCredit = await fetch(`${baseUrl}/api/fgtm/wallet/credit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'wallet_qa_sync_1', delta: 600, localCoinsHint: 2000 }),
    }).then((r) => r.json());
    assert.equal(wCredit.ok, true);
    assert.equal(wCredit.wallet.coins, 2600);

    const wGet = await fetch(`${baseUrl}/api/fgtm/wallet?deviceToken=wallet_qa_sync_1`).then((r) => r.json());
    assert.equal(wGet.ok, true);
    assert.equal(wGet.wallet.coins, 2600);

    const wDebit = await fetch(`${baseUrl}/api/fgtm/wallet/debit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'wallet_qa_sync_1', delta: 450 }),
    }).then((r) => r.json());
    assert.equal(wDebit.ok, true);
    assert.equal(wDebit.wallet.coins, 2150);

    const wDebitInit = await fetch(`${baseUrl}/api/fgtm/wallet/debit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'wallet_qa_sync_2', delta: 100, localCoinsHint: 1800 }),
    }).then((r) => r.json());
    assert.equal(wDebitInit.ok, true);
    assert.equal(wDebitInit.wallet.coins, 1700);

    // Large legitimate credit up to 10000 accepted
    const wBigCredit = await fetch(`${baseUrl}/api/fgtm/wallet/credit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'wallet_qa_sync_2', delta: 6000 }),
    }).then((r) => r.json());
    assert.equal(wBigCredit.ok, true);
    assert.equal(wBigCredit.wallet.coins, 7700);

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

    // Reject proposal leaves balance_tuning unchanged
    const prop2 = await runTelemetryAnalyst(db);
    const reject = await fetch(`${baseUrl}/api/fgtm/admin/proposals/${prop2.id}/reject`, {
      method: 'POST',
      headers: { 'x-admin-key': 'test-secret-admin-key' },
    }).then((r) => r.json());
    assert.equal(reject.ok, true);
    assert.equal(reject.proposal.status, 'rejected');
    const cfgAfterReject = await fetch(`${baseUrl}/api/fgtm/config`).then((r) => r.json());
    assert.equal(cfgAfterReject.balanceTuning.tireWearScale, prop.proposed_tuning.tireWearScale);

    // Friend Duel & 5-Race Private League
    const createRoom = await fetch(`${baseUrl}/api/fgtm/friends/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'friend_host_12345',
        mode: 'league',
        title: 'Sunday Crew Cup',
        hostTeam: 'Hakan GP',
        countryFlag: '🇹🇷',
      }),
    }).then((r) => r.json());
    assert.equal(createRoom.ok, true);
    assert.equal(createRoom.room.roomCode.length, 6);
    assert.equal(createRoom.room.calendar.length, 5);

    const code = createRoom.room.roomCode;
    const subHost = await fetch(`${baseUrl}/api/fgtm/friends/rooms/${code}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'friend_host_12345',
        roundIndex: 0,
        teamName: 'Hakan GP',
        countryFlag: '🇹🇷',
        bestPos: 2,
        laps: 7,
        totalTimeMs: 390_000,
        bestPitMs: 2100,
        strategySummary: 'S->M Undercut',
      }),
    }).then((r) => r.json());
    assert.equal(subHost.ok, true);

    const subGuest = await fetch(`${baseUrl}/api/fgtm/friends/rooms/${code}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'friend_guest_67890',
        roundIndex: 0,
        teamName: 'Mert Racing',
        countryFlag: '🇹🇷',
        bestPos: 1,
        laps: 7,
        totalTimeMs: 382_000,
        bestPitMs: 1990,
        strategySummary: '1-Stop Inter',
      }),
    }).then((r) => r.json());
    assert.equal(subGuest.ok, true);
    assert.equal(subGuest.rank, 1);
    assert.equal(subGuest.room.standings.length, 2);
    assert.equal(subGuest.room.standings[0].totalPoints, 25);
    assert.equal(subGuest.room.standings[1].totalPoints, 18);

    // Weekly Promotion League
    const lg = await fetch(`${baseUrl}/api/fgtm/league/me?deviceToken=league_player_111&teamName=GT%20TR&countryFlag=TR`).then((r) => r.json());
    assert.equal(lg.ok, true);
    assert.equal(lg.tier, 0);
    assert.equal(lg.standings.length, 20);
    assert.equal(lg.standings.filter((r) => r.zone === 'promote').length, 5);
    assert.equal(lg.standings.filter((r) => r.zone === 'relegate').length, 5);

    // Renaming via league/me updates standing row immediately
    const renamed = await fetch(`${baseUrl}/api/fgtm/league/me?deviceToken=league_player_111&teamName=Bosphorus%20GT&countryFlag=%F0%9F%87%B9%F0%9F%87%B7`).then((r) => r.json());
    assert.equal(renamed.ok, true);
    const meRow = renamed.standings.find((r) => r.isYou);
    assert.equal(meRow?.teamName, 'Bosphorus GT');
    assert.equal(meRow?.countryFlag, '🇹🇷');

    const boosted = await fetch(`${baseUrl}/api/fgtm/league/points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'league_player_111',
        teamName: 'Bosphorus GT',
        countryFlag: '🇹🇷',
        pointsDelta: 30,
        bestPos: 1,
        bestPitMs: 2100,
      }),
    }).then((r) => r.json());
    assert.equal(boosted.ok, true);
    assert.equal(boosted.playerPoints, 30);
    assert.equal(boosted.racesPlayed, 1);
    assert.equal(boosted.globalRank, 1);
    assert.equal(boosted.globalPoints, 30);

    // Universal All-Players Global Leaderboard (0-race enrollment + race updates + rename)
    const regNew = await fetch(`${baseUrl}/api/fgtm/global/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'newcomer_player_222',
        teamName: 'Rookie Works',
        countryFlag: '🇬🇧',
        leagueTier: 0,
        seedPoints: 0,
        seedRaces: 0,
      }),
    }).then((r) => r.json());
    assert.equal(regNew.ok, true);
    assert.equal(regNew.totalPlayers, 2);
    assert.equal(regNew.rank, 2);

    const gBoard = await fetch(
      `${baseUrl}/api/fgtm/global/leaderboard?deviceToken=newcomer_player_222&teamName=Renamed%20Rookie&countryFlag=%F0%9F%87%AC%F0%9F%87%A7`
    ).then((r) => r.json());
    assert.equal(gBoard.ok, true);
    assert.equal(gBoard.totalPlayers, 2);
    assert.equal(gBoard.top100[0].teamName, 'Bosphorus GT');
    assert.equal(gBoard.top100[0].wins, 1);
    assert.equal(gBoard.top100[0].podiums, 1);
    assert.equal(gBoard.top100[0].bestPitMs, 2100);
    assert.equal(gBoard.top100[1].teamName, 'Renamed Rookie');
    assert.equal(gBoard.top100[1].isYou, true);
    assert.equal(gBoard.playerEntry.rank, 2);

    // ==================== v1.2 CARDS, PACKS, GLOBAL MARKET, POPUPS & PUSH ====================
    const invA = await fetch(`${baseUrl}/api/fgtm/cards/inventory?deviceToken=card_seller_001&localCoinsHint=3000`).then((r) => r.json());
    assert.equal(invA.ok, true);
    assert.equal(invA.wallet.coins, 3000);
    assert.equal(invA.cards.length, 4);

    // Daily free pack works once, rejected second time
    const free1 = await fetch(`${baseUrl}/api/fgtm/cards/open-pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', packId: 'daily_free_pack' }),
    }).then((r) => r.json());
    assert.equal(free1.ok, true);
    assert.equal(free1.openedCards.length, 1);

    const free2 = await fetch(`${baseUrl}/api/fgtm/cards/open-pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', packId: 'daily_free_pack' }),
    });
    assert.equal(free2.status, 400);

    // Paid pack deducts coins and increments pity counter
    const bronzeOpen = await fetch(`${baseUrl}/api/fgtm/cards/open-pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', packId: 'bronze_pack' }),
    }).then((r) => r.json());
    assert.equal(bronzeOpen.ok, true);
    assert.equal(bronzeOpen.openedCards.length, 2);
    assert.equal(bronzeOpen.wallet.coins, 3000 - 350);

    // Race XP awards XP + provenance (races/wins/podiums) to equipped cards
    const xpRes = await fetch(`${baseUrl}/api/fgtm/cards/race-xp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', bestPos: 1, raceCoinsDelta: 200 }),
    }).then((r) => r.json());
    assert.equal(xpRes.ok, true);
    assert.equal(xpRes.xpGained, 90);
    assert.equal(xpRes.wallet.coins, 3000 - 350 + 200);
    const eqCardAfterWin = xpRes.cards.find((c) => c.equippedSlot === 'driver1');
    assert.equal(eqCardAfterWin.races, 1);
    assert.equal(eqCardAfterWin.wins, 1);
    assert.equal(eqCardAfterWin.podiums, 1);

    // Career Trained Driver -> Tradeable Market Card Bridge (anti-exploit 1x/season)
    const minted = await fetch(`${baseUrl}/api/fgtm/cards/mint-career-driver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'card_seller_001',
        seasonKey: 'slot0_s1',
        driverName: 'K. Demir',
        countryFlag: '🇹🇷',
        avgAttr: 16,
        stars: 4,
        wins: 3,
        podiums: 4,
        races: 5,
        traitHint: 'rain_master',
        trainedBy: 'Bosphorus GT',
      }),
    }).then((r) => r.json());
    assert.equal(minted.ok, true);
    assert.equal(minted.card.source, 'career_academy');
    assert.equal(minted.card.wins, 3);
    assert.equal(minted.card.podiums, 4);
    assert.equal(minted.card.races, 5);
    assert.equal(minted.card.trainedBy, 'Bosphorus GT');

    // Second export in same season rejected
    const mintDup = await fetch(`${baseUrl}/api/fgtm/cards/mint-career-driver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'card_seller_001',
        seasonKey: 'slot0_s1',
        driverName: 'K. Demir',
        races: 5,
        wins: 3,
        podiums: 4,
      }),
    });
    assert.equal(mintDup.status, 400);

    // Market: list an unequipped card (from free pack), enforce price band, bid + instant refund + buy now with 5% tax
    const sellCard = free1.openedCards[0];
    const badList = await fetch(`${baseUrl}/api/fgtm/market/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', sellerName: 'Seller GT', cardId: sellCard.cardId, startPrice: 5, buyNowPrice: 10 }),
    });
    assert.equal(badList.status, 400);

    const marketInit = await fetch(`${baseUrl}/api/fgtm/market/listings?deviceToken=card_buyer_002`).then((r) => r.json());
    assert.equal(marketInit.ok, true);
    assert.ok(marketInit.listings.length >= 12);

    // Use a valid bronze/silver price band inside any rarity
    const rarityBase = { bronze: 220, silver: 550, gold: 1350, legend: 2900 }[sellCard.rarity] || 220;
    const ovrMult = Math.max(0.85, Math.min(1.6, 0.75 + sellCard.ovr / 140));
    const safeStart = Math.max(150, Math.round((rarityBase * ovrMult * 0.9) / 10) * 10);
    const safeBuy = safeStart + 200;
    const listed = await fetch(`${baseUrl}/api/fgtm/market/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', sellerName: 'Seller GT', cardId: sellCard.cardId, startPrice: safeStart, buyNowPrice: safeBuy, durationHours: 6 }),
    }).then((r) => r.json());
    assert.equal(listed.ok, true);

    await fetch(`${baseUrl}/api/fgtm/cards/inventory?deviceToken=card_bidder_003&localCoinsHint=5000`);
    await fetch(`${baseUrl}/api/fgtm/cards/inventory?deviceToken=card_buyer_004&localCoinsHint=5000`);
    const bid1 = await fetch(`${baseUrl}/api/fgtm/market/bid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_bidder_003', bidderName: 'Bidder 3', listingId: listed.listing.listingId, amount: safeStart }),
    }).then((r) => r.json());
    assert.equal(bid1.ok, true);
    assert.equal(bid1.wallet.coins, 5000 - safeStart);

    // Buy now refunds bidder_003 instantly and pays seller 95% (5% Paddock tax)
    const buyNow = await fetch(`${baseUrl}/api/fgtm/market/buy-now`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_buyer_004', buyerName: 'Buyer 4', listingId: listed.listing.listingId }),
    }).then((r) => r.json());
    assert.equal(buyNow.ok, true);
    assert.equal(buyNow.card.cardId, sellCard.cardId);

    const bidderAfter = await fetch(`${baseUrl}/api/fgtm/cards/inventory?deviceToken=card_bidder_003`).then((r) => r.json());
    assert.equal(bidderAfter.wallet.coins, 5000);

    // Admin announcement popup & push token registration
    const pushReg = await fetch(`${baseUrl}/api/fgtm/push/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'card_seller_001', pushToken: 'fcm_tok_demo_123456', platform: 'ios', locale: 'tr' }),
    }).then((r) => r.json());
    assert.equal(pushReg.ok, true);

    const annCreate = await fetch(`${baseUrl}/api/fgtm/admin/announcements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': 'test-secret-admin-key' },
      body: JSON.stringify({ titleEn: 'Flash Gold Event', titleTr: 'Altın Etkinlik', bodyEn: '2x Card XP this weekend!', bodyTr: 'Hafta sonu 2x Kart XP!', ctaTarget: 'cards' }),
    }).then((r) => r.json());
    assert.equal(annCreate.ok, true);
    const cfgAfterAnn = await fetch(`${baseUrl}/api/fgtm/config`).then((r) => r.json());
    assert.ok(cfgAfterAnn.announcements.some((a) => a.titleEn === 'Flash Gold Event'));

    // Player Support Ticket inbox
    const supCreate = await fetch(`${baseUrl}/api/fgtm/support/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: 'card_seller_001',
        teamName: 'Seller GT',
        category: 'bug',
        email: 'player@example.com',
        message: 'Pit button took a moment during rain crossover.',
        appVersion: '1.2.0',
        platform: 'ios',
        lang: 'en',
      }),
    }).then((r) => r.json());
    assert.equal(supCreate.ok, true);
    assert.match(supCreate.ticket.ticketId, /^SUP-[0-9A-F]{6}$/);
    assert.equal(supCreate.ticket.status, 'open');

    const supList = await fetch(`${baseUrl}/api/fgtm/admin/support/tickets`, {
      headers: { 'x-admin-key': 'test-secret-admin-key' },
    }).then((r) => r.json());
    assert.equal(supList.ok, true);
    assert.equal(supList.tickets.length, 1);

    const supResolve = await fetch(`${baseUrl}/api/fgtm/admin/support/tickets/${supCreate.ticket.ticketId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': 'test-secret-admin-key' },
      body: JSON.stringify({ status: 'resolved' }),
    }).then((r) => r.json());
    assert.equal(supResolve.ok, true);
    assert.equal(supResolve.ticket.status, 'resolved');

    // Non-PII aggregate ops summary for daily automation
    const opsSummary = await fetch(`${baseUrl}/api/fgtm/ops/summary`).then((r) => r.json());
    assert.equal(opsSummary.ok, true);
    assert.equal(typeof opsSummary.pushDevices, 'number');
    assert.equal(opsSummary.openSupportTickets, 0);
    assert.equal(opsSummary.totalSupportTickets, 1);
    assert.equal(typeof opsSummary.globalTotal, 'number');
    assert.equal(typeof opsSummary.globalActiveRacers, 'number');
    assert.equal(typeof opsSummary.activeMarketListings, 'number');

    // Guardrails: block "Apex" (including compound handles/outlets) in user-facing AI text while allowing internal trackId/id and longer modifierTr
    const { hasForbiddenTerm, validateDailyNews, validateDailyDilemmas, validateWeeklyCrisis } = await import('./guardrails.mjs');
    assert.equal(hasForbiddenTerm({ id: 'apex_gp', trackId: 'apex_gp', titleEn: 'GT Night Sprint' }), false);
    assert.equal(hasForbiddenTerm({ sender: 'Apex Racing Chronicle', subjectEn: 'Update' }), true);
    assert.equal(hasForbiddenTerm({ handle: '@apex_insider', outlet: 'ApexInsider' }), true);
    assert.equal(validateDailyNews([{ sender: 'Global Apex Racing', subjectEn: 'Test', bodyEn: 'Body' }]), null);
    assert.equal(validateDailyDilemmas([{
      outlet: 'ApexInsider',
      handle: '@apex_insider',
      promptEn: 'Sponsor prompt',
      choices: [
        { labelEn: 'Yes', resultEn: 'Done', effect: {} },
        { labelEn: 'No', resultEn: 'Skipped', effect: {} },
      ],
    }]), null);
    const longMod = 'Şiddetli sağanak yarış ortasında lastik stratejisini tamamen değiştiriyor ve erken pit avantajı sunuyor';
    const validCrisis = validateWeeklyCrisis({
      id: 'ai_crisis_test',
      trackId: 'f1_spa',
      titleEn: 'Rain Duel',
      taglineEn: 'React quickly to rain.',
      modifierEn: 'Heavy rain mid-race crossover',
      modifierTr: longMod,
    });
    assert.ok(validCrisis);
    assert.equal(validCrisis.modifierTr, longMod);

    // Dynamic monetization config endpoints + auth + clamping + reset
    const pubMon = await fetch(`${baseUrl}/api/fgtm/monetization-config`).then((r) => r.json());
    assert.equal(pubMon.ok, true);
    assert.equal(pubMon.monetizationConfig.segmentation.nonPayerRewardedUnlockDay, 2);
    assert.equal(pubMon.monetizationConfig.rewardedPlacements.shop_coins.dailyCap, 3);
    assert.equal(pubMon.monetizationConfig.rewardedPlacements.garage_coin_boost.unlockMode, 'always');
    assert.equal(pubMon.monetizationConfig.rewardedPlacements.garage_coin_boost.dailyCap, 2);
    assert.equal(pubMon.monetizationConfig.rewardedPlacements.hq_career_boost.unlockMode, 'always');
    assert.equal(pubMon.monetizationConfig.rewardedPlacements.hq_career_boost.dailyCap, 2);

    // UTF-8 Turkish quality guardrails
    const { isLikelyBrokenTurkish } = await import('./guardrails.mjs');
    assert.equal(isLikelyBrokenTurkish('Dag Solanakistani'), true);
    assert.equal(isLikelyBrokenTurkish('Ani dag saganakindan sag cikin.'), true);
    assert.equal(isLikelyBrokenTurkish('Yuksek yagmur ihtimali ve kaygan zemin.'), true);
    assert.equal(isLikelyBrokenTurkish('Dağ Sağanağı'), false);
    assert.equal(isLikelyBrokenTurkish('Ani dağ sağanağından sağ çıkın.'), false);
    assert.equal(isLikelyBrokenTurkish('Yüksek yağmur ihtimali ve kaygan zemin.'), false);
    assert.equal(isLikelyBrokenTurkish('İstanbul Islak Geçiş'), false);
    assert.equal(validateWeeklyCrisis({
      id: 'bad_tr_crisis',
      trackId: 'f1_spa',
      titleEn: 'Mountain Storm',
      titleTr: 'Dag Solanakistani',
      taglineEn: 'Survive sudden rain.',
      taglineTr: 'Ani dag saganakindan sag cikin.',
      modifierEn: 'High rain chance',
      modifierTr: 'Yuksek yagmur ihtimali ve kaygan zemin.',
    }), null);

    const cfgWithMon = await fetch(`${baseUrl}/api/fgtm/config`).then((r) => r.json());
    assert.equal(cfgWithMon.monetizationConfig.segmentation.payerSuppressInterstitials, true);

    const unauthMon = await fetch(`${baseUrl}/api/fgtm/admin/monetization-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segmentation: { nonPayerRewardedUnlockDay: 3 } }),
    });
    assert.equal(unauthMon.status, 401);

    const saveMon = await fetch(`${baseUrl}/api/fgtm/admin/monetization-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': 'test-secret-admin-key' },
      body: JSON.stringify({
        segmentation: { nonPayerRewardedUnlockDay: 99, adEngagedRewardedThreshold: 0 },
        interstitial: { minRaceNumber: 3, cooldownSec: 120 },
        rewardedPlacements: { shop_coins: { enabled: true, unlockMode: 'always', rewardAmount: 300, dailyCap: 4, adGrinderDailyCap: 10, cooldownSec: 0 } },
        payerOffers: { customBannerEn: 'Apex Deal', triggers: { on_podium: 'invalid_sku' } },
      }),
    });
    assert.equal(saveMon.status, 200);
    const saveMonJson = await saveMon.json();
    assert.equal(saveMonJson.monetizationConfig.segmentation.nonPayerRewardedUnlockDay, 14);
    assert.equal(saveMonJson.monetizationConfig.segmentation.adEngagedRewardedThreshold, 1);
    assert.equal(saveMonJson.monetizationConfig.rewardedPlacements.shop_coins.rewardAmount, 300);
    assert.equal(saveMonJson.monetizationConfig.payerOffers.customBannerEn, 'VIP PADDOCK OFFER');
    assert.equal(saveMonJson.monetizationConfig.payerOffers.triggers.on_podium, 'starter_pack');

    const getAfter = await fetch(`${baseUrl}/api/fgtm/monetization-config`).then((r) => r.json());
    assert.equal(getAfter.monetizationConfig.rewardedPlacements.shop_coins.adGrinderDailyCap, 10);

    const resetMon = await fetch(`${baseUrl}/api/fgtm/admin/monetization-config/reset`, {
      method: 'POST',
      headers: { 'x-admin-key': 'test-secret-admin-key' },
    }).then((r) => r.json());
    assert.equal(resetMon.ok, true);
    assert.equal(resetMon.monetizationConfig.segmentation.nonPayerRewardedUnlockDay, 2);
  } finally {
    server.close();
  }
});
