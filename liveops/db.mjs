import crypto from 'node:crypto';
import pg from 'pg';
import { LEAGUE_TIERS } from './guardrails.mjs';
import {
  MARKET_TAX_PCT,
  applyCardXp,
  generateAiScoutCard,
  generateStarterCards,
  getPackDef,
  getPriceBand,
  rollPackCards,
} from './cardCatalog.mjs';

const { Pool } = pg;

function isRoleValidForSlot(role, slot) {
  if (!slot) return true;
  if (slot === 'driver1' || slot === 'driver2') return role === 'driver';
  if (slot === 'engineer') return role === 'chief_engineer' || role === 'strategist';
  if (slot === 'pit_chief') return role === 'pit_chief';
  return false;
}

function serializeCardRow(r) {
  return {
    cardId: r.card_id,
    templateId: r.template_id,
    name: r.name,
    countryFlag: r.country_flag,
    role: r.role,
    rarity: r.rarity,
    trait: r.trait,
    ovr: Number(r.ovr),
    level: Number(r.level),
    xp: Number(r.xp),
    stats: r.stats,
    equippedSlot: r.equipped_slot || null,
    inMarket: Boolean(r.in_market),
    source: r.source || 'pack',
    races: Number(r.races || 0),
    wins: Number(r.wins || 0),
    podiums: Number(r.podiums || 0),
    trainedBy: r.trained_by || null,
  };
}

function serializeListingRow(r, viewerToken = null) {
  const card = typeof r.card_snapshot === 'string' ? JSON.parse(r.card_snapshot) : r.card_snapshot;
  return {
    listingId: r.listing_id,
    cardId: r.card_id,
    card,
    sellerToken: r.seller_token === viewerToken ? r.seller_token : undefined,
    sellerName: r.seller_name,
    isAiScout: Boolean(r.is_ai_scout),
    isMine: Boolean(viewerToken && r.seller_token === viewerToken),
    isHighBidder: Boolean(viewerToken && r.highest_bidder_token === viewerToken),
    startPrice: Number(r.start_price),
    buyNowPrice: Number(r.buy_now_price),
    currentBid: r.current_bid === null ? null : Number(r.current_bid),
    bidCount: Number(r.bid_count || 0),
    status: r.status,
    expiresAtIso: new Date(r.expires_at).toISOString(),
    createdAtIso: new Date(r.created_at).toISOString(),
  };
}

const AI_LEAGUE_TEAMS = [
  ['Scuderia Rosso', '🇮🇹'], ['Papaya Velocity', '🇬🇧'], ['Silver Arrowworks', '🇩🇪'],
  ['Azure Racing', '🇫🇷'], ['Emerald Works', '🇬🇧'], ['Midnight Bulls', '🇦🇹'],
  ['Nordic Velocity', '🇸🇪'], ['Bosphorus GP', '🇹🇷'], ['Sakura Speed', '🇯🇵'],
  ['Paulista Motorsport', '🇧🇷'], ['Iberia Track', '🇪🇸'], ['Alpine Crest', '🇨🇭'],
  ['Desert Pulse', '🇦🇪'], ['Maple Racing', '🇨🇦'], ['Southern Cross GP', '🇦🇺'],
  ['Baltic Drift', '🇫🇮'], ['Krakow Engine', '🇵🇱'], ['Seoul Aero', '🇰🇷'],
  ['Andes Racing', '🇦🇷'], ['Atlantic Works', '🇺🇸'],
];

function hashSeedNum(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function aggregateFriendStandings(entries) {
  const byPlayer = new Map();
  for (const e of entries) {
    const key = e.device_token;
    const prev = byPlayer.get(key) ?? {
      deviceToken: key,
      teamName: e.team_name,
      countryFlag: e.country_flag,
      totalPoints: 0,
      roundsPlayed: 0,
      bestPos: 99,
      totalTimeMs: 0,
      bestPitMs: null,
      lastStrategy: e.strategy_summary || '',
    };
    prev.totalPoints += Number(e.points || 0);
    prev.roundsPlayed += 1;
    prev.bestPos = Math.min(prev.bestPos, Number(e.best_pos || 20));
    prev.totalTimeMs += Number(e.total_time_ms || 0);
    if (e.best_pit_ms !== null && e.best_pit_ms !== undefined) {
      prev.bestPitMs = prev.bestPitMs === null ? Number(e.best_pit_ms) : Math.min(prev.bestPitMs, Number(e.best_pit_ms));
    }
    prev.lastStrategy = e.strategy_summary || prev.lastStrategy;
    byPlayer.set(key, prev);
  }
  return Array.from(byPlayer.values())
    .sort((a, b) => b.totalPoints - a.totalPoints || a.bestPos - b.bestPos || a.totalTimeMs - b.totalTimeMs)
    .map((r, i) => ({
      rank: i + 1,
      teamName: r.teamName,
      countryFlag: r.countryFlag,
      totalPoints: r.totalPoints,
      roundsPlayed: r.roundsPlayed,
      bestPos: r.bestPos === 99 ? null : r.bestPos,
      totalTimeMs: r.totalTimeMs,
      bestPitMs: r.bestPitMs,
      lastStrategy: r.lastStrategy,
      deviceToken: r.deviceToken,
    }));
}

function padLeagueDivision(realRows, tier, weekKey, divisionId, playerToken) {
  const meta = LEAGUE_TIERS[Math.max(0, Math.min(LEAGUE_TIERS.length - 1, tier))];
  const out = realRows.map((r) => ({
    teamName: r.team_name,
    countryFlag: r.country_flag,
    leaguePoints: Number(r.league_points || 0),
    racesPlayed: Number(r.races_played || 0),
    bestPos: r.best_pos === null || r.best_pos === undefined ? null : Number(r.best_pos),
    isYou: r.device_token === playerToken,
    isAiBaseline: false,
  }));
  let seed = hashSeedNum(`div_${weekKey}_${tier}_${divisionId}`);
  const pool = [...AI_LEAGUE_TEAMS];
  while (out.length < 20 && pool.length > 0) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pickIdx = seed % pool.length;
    const [teamName, countryFlag] = pool.splice(pickIdx, 1)[0];
    if (out.some((o) => o.teamName === teamName)) continue;
    const spread = ((seed >>> 4) % 70) - 35; // -35..+34 around tier baseline
    const pts = Math.max(4, meta.baselinePoints + spread);
    out.push({
      teamName,
      countryFlag,
      leaguePoints: pts,
      racesPlayed: Math.max(1, Math.round(pts / 18)),
      bestPos: Math.max(1, Math.min(12, 6 - Math.floor(spread / 15))),
      isYou: false,
      isAiBaseline: true,
    });
  }
  out.sort((a, b) => b.leaguePoints - a.leaguePoints || (a.bestPos ?? 20) - (b.bestPos ?? 20));
  return out.map((r, i) => ({
    rank: i + 1,
    zone: i < 5 ? 'promote' : i >= 15 ? 'relegate' : 'hold',
    ...r,
  }));
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS fgtm_live_config (
  key TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  source TEXT NOT NULL DEFAULT 'seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_weekly_leaderboard (
  week_key TEXT NOT NULL,
  device_token TEXT NOT NULL,
  team_name TEXT NOT NULL,
  country_flag TEXT NOT NULL DEFAULT '🏁',
  best_pos INT NOT NULL,
  total_time_ms INT NOT NULL,
  best_pit_ms INT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (week_key, device_token)
);
CREATE INDEX IF NOT EXISTS idx_fgtm_weekly_lb_sort
  ON fgtm_weekly_leaderboard (week_key, best_pos ASC, total_time_ms ASC);

CREATE TABLE IF NOT EXISTS fgtm_cloud_saves (
  device_token TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  transfer_code TEXT UNIQUE,
  transfer_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_telemetry_events (
  id BIGSERIAL PRIMARY KEY,
  device_token TEXT,
  event_name TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fgtm_telemetry_created
  ON fgtm_telemetry_events (created_at DESC);

CREATE TABLE IF NOT EXISTS fgtm_ai_proposals (
  id BIGSERIAL PRIMARY KEY,
  summary TEXT NOT NULL,
  proposed_tuning JSONB NOT NULL,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS fgtm_friend_rooms (
  room_code TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  title TEXT NOT NULL,
  host_token TEXT NOT NULL,
  host_team TEXT NOT NULL,
  calendar JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_friend_entries (
  room_code TEXT NOT NULL,
  round_index INT NOT NULL,
  device_token TEXT NOT NULL,
  team_name TEXT NOT NULL,
  country_flag TEXT NOT NULL DEFAULT '🏁',
  best_pos INT NOT NULL,
  points INT NOT NULL DEFAULT 0,
  total_time_ms INT NOT NULL,
  best_pit_ms INT,
  strategy_summary TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_code, round_index, device_token)
);

CREATE TABLE IF NOT EXISTS fgtm_league_profiles (
  device_token TEXT PRIMARY KEY,
  current_tier INT NOT NULL DEFAULT 0,
  team_name TEXT NOT NULL DEFAULT 'GT Racing',
  country_flag TEXT NOT NULL DEFAULT '🏁',
  last_settled_week TEXT,
  pending_settlement JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_league_standings (
  week_key TEXT NOT NULL,
  device_token TEXT NOT NULL,
  tier INT NOT NULL,
  division_id INT NOT NULL DEFAULT 1,
  team_name TEXT NOT NULL,
  country_flag TEXT NOT NULL DEFAULT '🏁',
  league_points INT NOT NULL DEFAULT 0,
  races_played INT NOT NULL DEFAULT 0,
  best_pos INT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (week_key, device_token)
);
CREATE INDEX IF NOT EXISTS idx_fgtm_league_div
  ON fgtm_league_standings (week_key, tier, division_id, league_points DESC);

CREATE TABLE IF NOT EXISTS fgtm_global_leaderboard (
  device_token TEXT PRIMARY KEY,
  team_name TEXT NOT NULL DEFAULT 'GT Racing',
  country_flag TEXT NOT NULL DEFAULT '🏁',
  global_points INT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0,
  podiums INT NOT NULL DEFAULT 0,
  races_played INT NOT NULL DEFAULT 0,
  best_pit_ms INT,
  league_tier INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fgtm_global_rank
  ON fgtm_global_leaderboard (global_points DESC, wins DESC, podiums DESC, best_pit_ms ASC);

CREATE TABLE IF NOT EXISTS fgtm_wallets (
  device_token TEXT PRIMARY KEY,
  coins INT NOT NULL DEFAULT 900,
  pity_counter INT NOT NULL DEFAULT 0,
  free_pack_last_day TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_player_cards (
  card_id TEXT PRIMARY KEY,
  owner_token TEXT NOT NULL,
  template_id TEXT NOT NULL,
  name TEXT NOT NULL,
  country_flag TEXT NOT NULL DEFAULT '🏁',
  role TEXT NOT NULL,
  rarity TEXT NOT NULL,
  trait TEXT NOT NULL,
  ovr INT NOT NULL,
  level INT NOT NULL DEFAULT 1,
  xp INT NOT NULL DEFAULT 0,
  stats JSONB NOT NULL,
  equipped_slot TEXT,
  in_market BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'pack',
  races INT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0,
  podiums INT NOT NULL DEFAULT 0,
  trained_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE fgtm_player_cards ADD COLUMN IF NOT EXISTS races INT NOT NULL DEFAULT 0;
ALTER TABLE fgtm_player_cards ADD COLUMN IF NOT EXISTS wins INT NOT NULL DEFAULT 0;
ALTER TABLE fgtm_player_cards ADD COLUMN IF NOT EXISTS podiums INT NOT NULL DEFAULT 0;
ALTER TABLE fgtm_player_cards ADD COLUMN IF NOT EXISTS trained_by TEXT;
CREATE INDEX IF NOT EXISTS idx_fgtm_cards_owner
  ON fgtm_player_cards (owner_token);

CREATE TABLE IF NOT EXISTS fgtm_career_mints (
  device_token TEXT NOT NULL,
  season_key TEXT NOT NULL,
  card_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_token, season_key)
);

CREATE TABLE IF NOT EXISTS fgtm_market_listings (
  listing_id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  card_snapshot JSONB NOT NULL,
  seller_token TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  is_ai_scout BOOLEAN NOT NULL DEFAULT FALSE,
  start_price INT NOT NULL,
  buy_now_price INT NOT NULL,
  current_bid INT,
  highest_bidder_token TEXT,
  highest_bidder_name TEXT,
  bid_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_fgtm_market_active
  ON fgtm_market_listings (status, expires_at ASC);

CREATE TABLE IF NOT EXISTS fgtm_market_bids (
  id BIGSERIAL PRIMARY KEY,
  listing_id TEXT NOT NULL,
  bidder_token TEXT NOT NULL,
  bidder_name TEXT NOT NULL,
  amount INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_push_tokens (
  device_token TEXT PRIMARY KEY,
  push_token TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  locale TEXT NOT NULL DEFAULT 'en',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fgtm_support_tickets (
  ticket_id TEXT PRIMARY KEY,
  device_token TEXT NOT NULL,
  team_name TEXT,
  category TEXT NOT NULL,
  email TEXT,
  message TEXT NOT NULL,
  app_version TEXT,
  platform TEXT,
  lang TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fgtm_support_created
  ON fgtm_support_tickets (created_at DESC);
`;

export function createMemoryDb() {
  const config = new Map();
  const leaderboard = new Map(); // `${weekKey}::${deviceToken}` -> row
  const saves = new Map(); // deviceToken -> row
  const telemetry = [];
  const proposals = [];
  const friendRooms = new Map();
  const friendEntries = new Map(); // `${roomCode}::${roundIndex}::${deviceToken}` -> row
  const leagueProfiles = new Map();
  const leagueStandings = new Map(); // `${weekKey}::${deviceToken}` -> row
  const globalLeaderboard = new Map(); // deviceToken -> row
  const wallets = new Map(); // deviceToken -> row
  const cards = new Map(); // cardId -> row
  const listings = new Map(); // listingId -> row
  const bids = [];
  const pushTokens = new Map(); // deviceToken -> row
  const supportTickets = [];
  const careerMints = new Map(); // `${deviceToken}::${seasonKey}` -> { cardId, createdAtMs }
  let aiScoutSeq = 0;

  const ensureMemWallet = (deviceToken, localCoinsHint = 900) => {
    let w = wallets.get(deviceToken);
    if (!w) {
      const startCoins = Math.min(5000, Math.max(900, Math.round(Number(localCoinsHint) || 900)));
      w = {
        device_token: deviceToken,
        coins: startCoins,
        pity_counter: 0,
        free_pack_last_day: null,
        updated_at: new Date().toISOString(),
      };
      wallets.set(deviceToken, w);
      for (const c of generateStarterCards()) {
        cards.set(c.cardId, {
          card_id: c.cardId,
          owner_token: deviceToken,
          template_id: c.templateId,
          name: c.name,
          country_flag: c.countryFlag,
          role: c.role,
          rarity: c.rarity,
          trait: c.trait,
          ovr: c.ovr,
          level: c.level,
          xp: c.xp,
          stats: c.stats,
          equipped_slot: c.equippedSlot,
          in_market: false,
          source: c.source,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
    }
    return w;
  };

  const memWalletView = (w) => ({
    coins: Number(w.coins),
    pityCounter: Number(w.pity_counter),
    freePackLastDay: w.free_pack_last_day || '',
  });

  const memOwnerCards = (deviceToken) =>
    Array.from(cards.values())
      .filter((c) => c.owner_token === deviceToken)
      .sort((a, b) => Number(b.ovr) - Number(a.ovr))
      .map(serializeCardRow);

  const settleAndSeedMemMarket = () => {
    const nowMs = Date.now();
    for (const l of listings.values()) {
      if (l.status !== 'active') continue;
      const expMs = new Date(l.expires_at).getTime();
      const remMs = expMs - nowMs;
      // AI Paddock Scout liquidity bid in last 15 min on fair unbid player listings
      if (!l.is_ai_scout && !l.highest_bidder_token && remMs > 0 && remMs <= 15 * 60_000) {
        const snap = l.card_snapshot;
        const band = getPriceBand(snap.rarity, snap.ovr, snap.level, snap.wins || 0, snap.podiums || 0);
        if (l.start_price <= Math.round(band.suggestedPrice * 1.15)) {
          l.current_bid = l.start_price;
          l.highest_bidder_token = 'ai_paddock_scout';
          l.highest_bidder_name = 'AI Paddock Scout';
          l.bid_count = (l.bid_count || 0) + 1;
        }
      }
      if (expMs <= nowMs) {
        if (l.highest_bidder_token) {
          l.status = 'sold';
          l.settled_at = new Date().toISOString();
          if (!l.is_ai_scout) {
            const sellerW = ensureMemWallet(l.seller_token);
            sellerW.coins += Math.round(Number(l.current_bid) * (1 - MARKET_TAX_PCT / 100));
            const existingCard = cards.get(l.card_id);
            if (existingCard) {
              existingCard.owner_token = l.highest_bidder_token;
              existingCard.equipped_slot = null;
              existingCard.in_market = false;
              existingCard.updated_at = new Date().toISOString();
            }
          } else {
            const snap = l.card_snapshot;
            const newId = `card_${crypto.randomBytes(6).toString('hex')}`;
            cards.set(newId, {
              card_id: newId,
              owner_token: l.highest_bidder_token,
              template_id: snap.templateId,
              name: snap.name,
              country_flag: snap.countryFlag,
              role: snap.role,
              rarity: snap.rarity,
              trait: snap.trait,
              ovr: snap.ovr,
              level: snap.level,
              xp: snap.xp || 0,
              stats: snap.stats,
              equipped_slot: null,
              in_market: false,
              source: 'market',
              races: Number(snap.races || 0),
              wins: Number(snap.wins || 0),
              podiums: Number(snap.podiums || 0),
              trained_by: snap.trainedBy || null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
        } else {
          l.status = 'expired';
          l.settled_at = new Date().toISOString();
          if (!l.is_ai_scout) {
            const existingCard = cards.get(l.card_id);
            if (existingCard) {
              existingCard.in_market = false;
              existingCard.updated_at = new Date().toISOString();
            }
          }
        }
      }
    }

    const activeAi = Array.from(listings.values()).filter((l) => l.status === 'active' && l.is_ai_scout).length;
    for (let i = activeAi; i < 12; i++) {
      aiScoutSeq += 1;
      const sc = generateAiScoutCard(aiScoutSeq * 3 + 1);
      const band = getPriceBand(sc.rarity, sc.ovr, sc.level, sc.wins || 0, sc.podiums || 0);
      const listingId = `lst_ai_${crypto.randomBytes(5).toString('hex')}`;
      const startPrice = Math.max(band.minPrice, Math.round((band.suggestedPrice * 0.85) / 10) * 10);
      const buyNowPrice = Math.min(band.maxPrice, Math.max(startPrice + 100, Math.round((band.suggestedPrice * 1.25) / 10) * 10));
      const durMs = ((aiScoutSeq % 10) + 2) * 60 * 60_000;
      listings.set(listingId, {
        listing_id: listingId,
        card_id: sc.cardId,
        card_snapshot: sc,
        seller_token: 'ai_paddock_scout',
        seller_name: 'Paddock Scout',
        is_ai_scout: true,
        start_price: startPrice,
        buy_now_price: buyNowPrice,
        current_bid: null,
        highest_bidder_token: null,
        highest_bidder_name: null,
        bid_count: 0,
        status: 'active',
        expires_at: new Date(nowMs + durMs).toISOString(),
        created_at: new Date().toISOString(),
        settled_at: null,
      });
    }
  };

  const sanitizePit = (ms) => {
    const n = Number(ms);
    return Number.isFinite(n) && n >= 1500 && n <= 20000 ? Math.round(n) : null;
  };
  const sortGlobal = (rows) =>
    rows.slice().sort((a, b) => {
      if (b.global_points !== a.global_points) return b.global_points - a.global_points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.podiums !== a.podiums) return b.podiums - a.podiums;
      if (b.races_played !== a.races_played) return b.races_played - a.races_played;
      const ap = a.best_pit_ms ?? Number.MAX_SAFE_INTEGER;
      const bp = b.best_pit_ms ?? Number.MAX_SAFE_INTEGER;
      if (ap !== bp) return ap - bp;
      return String(a.updated_at).localeCompare(String(b.updated_at));
    });
  let nextProposalId = 1;

  const sortLb = (rows) =>
    rows.sort((a, b) => a.best_pos - b.best_pos || a.total_time_ms - b.total_time_ms);

  return {
    mode: 'memory',
    async init() {},
    async ping() {
      return true;
    },
    async close() {},
    async getConfig(key) {
      return config.get(key) ?? null;
    },
    async setConfig(key, payload, source = 'seed') {
      const row = { key, payload, source, updated_at: new Date().toISOString() };
      config.set(key, row);
      return row;
    },
    async upsertWeeklyScore({ weekKey, deviceToken, teamName, countryFlag, bestPos, totalTimeMs, bestPitMs }) {
      const k = `${weekKey}::${deviceToken}`;
      const existing = leaderboard.get(k);
      const isBetter =
        !existing ||
        bestPos < existing.best_pos ||
        (bestPos === existing.best_pos && totalTimeMs < existing.total_time_ms);
      if (isBetter) {
        leaderboard.set(k, {
          week_key: weekKey,
          device_token: deviceToken,
          team_name: teamName,
          country_flag: countryFlag,
          best_pos: bestPos,
          total_time_ms: totalTimeMs,
          best_pit_ms:
            bestPitMs !== null
              ? existing?.best_pit_ms
                ? Math.min(existing.best_pit_ms, bestPitMs)
                : bestPitMs
              : existing?.best_pit_ms ?? null,
          updated_at: new Date().toISOString(),
        });
      }
      return this.getPlayerWeeklyRank(weekKey, deviceToken);
    },
    async getPlayerWeeklyRank(weekKey, deviceToken) {
      const all = sortLb(Array.from(leaderboard.values()).filter((r) => r.week_key === weekKey));
      const idx = all.findIndex((r) => r.device_token === deviceToken);
      const totalPlayers = all.length;
      if (idx < 0 || totalPlayers === 0) {
        return { rank: null, totalPlayers, percentile: null, entry: null };
      }
      const rank = idx + 1;
      const percentile = Math.max(1, Math.min(100, Math.round((rank / totalPlayers) * 100)));
      const r = all[idx];
      return {
        rank,
        totalPlayers,
        percentile,
        entry: {
          rank,
          teamName: r.team_name,
          countryFlag: r.country_flag,
          bestPos: r.best_pos,
          totalTimeMs: r.total_time_ms,
          bestPitMs: r.best_pit_ms,
        },
      };
    },
    async getWeeklyLeaderboard(weekKey, deviceToken = null, limit = 50) {
      const all = sortLb(Array.from(leaderboard.values()).filter((r) => r.week_key === weekKey));
      const top = all.slice(0, limit).map((r, i) => ({
        rank: i + 1,
        teamName: r.team_name,
        countryFlag: r.country_flag,
        bestPos: r.best_pos,
        totalTimeMs: r.total_time_ms,
        bestPitMs: r.best_pit_ms,
        isYou: Boolean(deviceToken && r.device_token === deviceToken),
      }));
      const playerStats = deviceToken
        ? await this.getPlayerWeeklyRank(weekKey, deviceToken)
        : { rank: null, totalPlayers: all.length, percentile: null, entry: null };
      return {
        weekKey,
        top50: top,
        totalPlayers: all.length,
        playerEntry: playerStats.entry,
        percentile: playerStats.percentile,
      };
    },
    async upsertCloudSave(deviceToken, payload) {
      const existing = saves.get(deviceToken);
      const row = {
        device_token: deviceToken,
        payload,
        transfer_code: existing?.transfer_code ?? null,
        transfer_expires_at: existing?.transfer_expires_at ?? null,
        updated_at: new Date().toISOString(),
      };
      saves.set(deviceToken, row);
      return { updatedAt: row.updated_at };
    },
    async getCloudSave(deviceToken) {
      const row = saves.get(deviceToken);
      if (!row) return null;
      return { payload: row.payload, updatedAt: row.updated_at };
    },
    async deleteCloudSave(deviceToken) {
      return saves.delete(deviceToken);
    },
    async setTransferCode(deviceToken, code, expiresAtIso) {
      const row = saves.get(deviceToken);
      if (!row) return false;
      row.transfer_code = code;
      row.transfer_expires_at = expiresAtIso;
      return true;
    },
    async redeemTransferCode(code, targetDeviceToken = null) {
      const now = Date.now();
      for (const row of saves.values()) {
        if (row.transfer_code === code) {
          if (row.transfer_expires_at && new Date(row.transfer_expires_at).getTime() < now) {
            return null;
          }
          if (targetDeviceToken) {
            saves.set(targetDeviceToken, {
              device_token: targetDeviceToken,
              payload: row.payload,
              transfer_code: null,
              transfer_expires_at: null,
              updated_at: new Date().toISOString(),
            });
          }
          return { payload: row.payload, updatedAt: row.updated_at };
        }
      }
      return null;
    },
    async insertTelemetryEvents(events) {
      for (const ev of events) {
        telemetry.push({
          device_token: ev.deviceToken ?? null,
          event_name: ev.eventName ?? ev.event_name,
          payload: ev.payload ?? {},
          created_at: new Date().toISOString(),
        });
      }
      if (telemetry.length > 5000) telemetry.splice(0, telemetry.length - 5000);
      return events.length;
    },
    async getRecentTelemetrySummary(days = 7) {
      const cutoff = Date.now() - days * 86400_000;
      const recent = telemetry.filter((e) => new Date(e.created_at).getTime() >= cutoff);
      const trackStats = {};
      for (const ev of recent) {
        const trackId = ev.payload?.track_id || ev.payload?.trackId || 'unknown';
        if (!trackStats[trackId]) {
          trackStats[trackId] = { starts: 0, finishes: 0, abandons: 0, posSum: 0, posCount: 0, pitSum: 0, pitCount: 0 };
        }
        const s = trackStats[trackId];
        if (ev.event_name === 'race_start') s.starts += 1;
        else if (ev.event_name === 'race_finish') {
          s.finishes += 1;
          const pos = Number(ev.payload?.best_position ?? ev.payload?.bestPos);
          if (Number.isFinite(pos) && pos >= 1 && pos <= 20) {
            s.posSum += pos;
            s.posCount += 1;
          }
          const pit = Number(ev.payload?.best_pit_ms ?? ev.payload?.bestPitMs);
          if (Number.isFinite(pit) && pit >= 1400 && pit <= 30000) {
            s.pitSum += pit;
            s.pitCount += 1;
          }
        } else if (ev.event_name === 'race_abandoned') {
          s.abandons += 1;
        }
      }
      return { totalEvents: recent.length, windowDays: days, trackStats };
    },
    async createProposal({ summary, proposedTuning, metrics }) {
      const row = {
        id: nextProposalId++,
        summary,
        proposed_tuning: proposedTuning,
        metrics,
        status: 'pending',
        created_at: new Date().toISOString(),
        applied_at: null,
      };
      proposals.unshift(row);
      return row;
    },
    async listProposals(limit = 20) {
      return proposals.slice(0, limit);
    },
    async getProposalById(id) {
      return proposals.find((p) => p.id === Number(id)) ?? null;
    },
    async markProposalApplied(id) {
      const row = proposals.find((p) => p.id === Number(id));
      if (!row) return null;
      row.status = 'applied';
      row.applied_at = new Date().toISOString();
      return row;
    },
    async markProposalRejected(id) {
      const row = proposals.find((p) => p.id === Number(id));
      if (!row) return null;
      row.status = 'rejected';
      row.applied_at = new Date().toISOString();
      return row;
    },
    async createFriendRoom({ roomCode, mode, title, hostToken, hostTeam, calendar }) {
      const row = {
        room_code: roomCode,
        mode,
        title,
        host_token: hostToken,
        host_team: hostTeam,
        calendar,
        created_at: new Date().toISOString(),
      };
      friendRooms.set(roomCode, row);
      return row;
    },
    async getFriendRoom(roomCode) {
      const room = friendRooms.get(roomCode);
      if (!room) return null;
      const entries = Array.from(friendEntries.values()).filter((e) => e.room_code === roomCode);
      return {
        roomCode: room.room_code,
        mode: room.mode,
        title: room.title,
        hostTeam: room.host_team,
        calendar: room.calendar,
        createdAt: room.created_at,
        entries: entries.map((e) => ({
          roundIndex: e.round_index,
          teamName: e.team_name,
          countryFlag: e.country_flag,
          bestPos: e.best_pos,
          points: e.points,
          totalTimeMs: e.total_time_ms,
          bestPitMs: e.best_pit_ms,
          strategySummary: e.strategy_summary,
          deviceToken: e.device_token,
        })),
        standings: aggregateFriendStandings(entries),
      };
    },
    async upsertFriendEntry({ roomCode, roundIndex, deviceToken, teamName, countryFlag, bestPos, points, totalTimeMs, bestPitMs, strategySummary }) {
      const k = `${roomCode}::${roundIndex}::${deviceToken}`;
      const existing = friendEntries.get(k);
      const isBetter = !existing || bestPos < existing.best_pos || (bestPos === existing.best_pos && totalTimeMs < existing.total_time_ms);
      if (isBetter) {
        friendEntries.set(k, {
          room_code: roomCode,
          round_index: roundIndex,
          device_token: deviceToken,
          team_name: teamName,
          country_flag: countryFlag,
          best_pos: bestPos,
          points,
          total_time_ms: totalTimeMs,
          best_pit_ms: bestPitMs,
          strategy_summary: strategySummary,
          updated_at: new Date().toISOString(),
        });
      }
      return this.getFriendRoom(roomCode);
    },
    async getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag }) {
      let profile = leagueProfiles.get(deviceToken);
      if (!profile) {
        profile = {
          device_token: deviceToken,
          current_tier: 0,
          team_name: teamName || 'GT Racing',
          country_flag: countryFlag || '🏁',
          last_settled_week: null,
          pending_settlement: null,
          updated_at: new Date().toISOString(),
        };
        leagueProfiles.set(deviceToken, profile);
      } else {
        if (teamName) profile.team_name = teamName;
        if (countryFlag) profile.country_flag = countryFlag;
      }

      if (prevWeekKey && profile.last_settled_week !== prevWeekKey) {
        const prevRow = leagueStandings.get(`${prevWeekKey}::${deviceToken}`);
        if (prevRow && prevRow.races_played > 0) {
          const peers = Array.from(leagueStandings.values()).filter(
            (r) => r.week_key === prevWeekKey && r.tier === prevRow.tier && r.division_id === prevRow.division_id
          );
          const divTable = padLeagueDivision(peers, prevRow.tier, prevWeekKey, prevRow.division_id, deviceToken);
          const me = divTable.find((d) => d.isYou);
          const rank = me?.rank ?? 10;
          const oldTier = prevRow.tier;
          const tierMeta = LEAGUE_TIERS[oldTier];
          let outcome = 'held';
          let newTier = oldTier;
          let rewardCoins = tierMeta.holdRewardCoins;
          if (rank <= 5 && oldTier < 4) {
            outcome = 'promoted';
            newTier = oldTier + 1;
            rewardCoins = tierMeta.promoteRewardCoins;
          } else if (rank <= 5 && oldTier === 4) {
            outcome = 'promoted';
            newTier = 4;
            rewardCoins = tierMeta.promoteRewardCoins;
          } else if (rank >= 16 && oldTier > 0) {
            outcome = 'relegated';
            newTier = oldTier - 1;
            rewardCoins = tierMeta.relegateRewardCoins;
          }
          profile.current_tier = newTier;
          profile.last_settled_week = prevWeekKey;
          profile.pending_settlement = { weekKey: prevWeekKey, rank, oldTier, newTier, outcome, rewardCoins };
        }
      }

      const sk = `${weekKey}::${deviceToken}`;
      let standing = leagueStandings.get(sk);
      if (!standing) {
        const sameTierCount = Array.from(leagueStandings.values()).filter(
          (r) => r.week_key === weekKey && r.tier === profile.current_tier
        ).length;
        standing = {
          week_key: weekKey,
          device_token: deviceToken,
          tier: profile.current_tier,
          division_id: Math.floor(sameTierCount / 20) + 1,
          team_name: profile.team_name,
          country_flag: profile.country_flag,
          league_points: 0,
          races_played: 0,
          best_pos: null,
          updated_at: new Date().toISOString(),
        };
        leagueStandings.set(sk, standing);
      } else {
        standing.team_name = profile.team_name;
        standing.country_flag = profile.country_flag;
      }

      const realRows = Array.from(leagueStandings.values()).filter(
        (r) => r.week_key === weekKey && r.tier === standing.tier && r.division_id === standing.division_id
      );
      const standings = padLeagueDivision(realRows, standing.tier, weekKey, standing.division_id, deviceToken);
      const playerRow = standings.find((r) => r.isYou) ?? null;

      await this.registerGlobalPlayer({
        deviceToken,
        teamName: profile.team_name,
        countryFlag: profile.country_flag,
        leagueTier: standing.tier,
      });

      return {
        weekKey,
        tier: standing.tier,
        tierMeta: LEAGUE_TIERS[standing.tier],
        divisionId: standing.division_id,
        standings,
        playerRank: playerRow?.rank ?? 20,
        playerPoints: standing.league_points,
        racesPlayed: standing.races_played,
        pendingSettlement: profile.pending_settlement,
      };
    },
    async addWeeklyLeaguePoints({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag, pointsDelta, bestPos, bestPitMs = null }) {
      await this.getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag });
      const sk = `${weekKey}::${deviceToken}`;
      const st = leagueStandings.get(sk);
      const cleanDelta = Math.max(0, Math.round(pointsDelta));
      st.league_points += cleanDelta;
      st.races_played += 1;
      if (Number.isFinite(bestPos) && bestPos >= 1 && bestPos <= 20) {
        st.best_pos = st.best_pos === null ? bestPos : Math.min(st.best_pos, bestPos);
      }
      if (teamName) st.team_name = teamName;
      if (countryFlag) st.country_flag = countryFlag;
      st.updated_at = new Date().toISOString();
      const leagueRes = await this.getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag });
      const globalRes = await this.recordGlobalRace({
        deviceToken,
        teamName: st.team_name,
        countryFlag: st.country_flag,
        leagueTier: st.tier,
        pointsDelta: cleanDelta,
        bestPos: Number.isFinite(bestPos) ? bestPos : null,
        bestPitMs,
      });
      return {
        ...leagueRes,
        globalRank: globalRes.rank,
        globalTotalPlayers: globalRes.totalPlayers,
        globalPoints: globalRes.entry?.globalPoints ?? cleanDelta,
      };
    },
    async claimLeagueSettlement(deviceToken) {
      const profile = leagueProfiles.get(deviceToken);
      if (!profile || !profile.pending_settlement) return null;
      const settled = profile.pending_settlement;
      profile.pending_settlement = null;
      return settled;
    },
    async registerGlobalPlayer({ deviceToken, teamName, countryFlag, leagueTier = 0, seedPoints = 0, seedRaces = 0, bestPitMs = null }) {
      const cleanTier = Math.max(0, Math.min(4, Math.floor(Number(leagueTier) || 0)));
      const cleanSeedPts = Math.max(0, Math.min(250, Math.round(Number(seedPoints) || 0)));
      const cleanSeedRaces = Math.max(0, Math.min(25, Math.round(Number(seedRaces) || 0)));
      const cleanPit = sanitizePit(bestPitMs);
      let row = globalLeaderboard.get(deviceToken);
      if (!row) {
        row = {
          device_token: deviceToken,
          team_name: teamName || 'GT Racing',
          country_flag: countryFlag || '🏁',
          global_points: cleanSeedPts,
          wins: 0,
          podiums: 0,
          races_played: cleanSeedRaces,
          best_pit_ms: cleanPit,
          league_tier: cleanTier,
          updated_at: new Date().toISOString(),
        };
        globalLeaderboard.set(deviceToken, row);
      } else {
        if (teamName) row.team_name = teamName;
        if (countryFlag) row.country_flag = countryFlag;
        row.league_tier = Math.max(row.league_tier, cleanTier);
        if (cleanPit !== null && (row.best_pit_ms === null || cleanPit < row.best_pit_ms)) {
          row.best_pit_ms = cleanPit;
        }
        row.updated_at = new Date().toISOString();
      }
      return this.getGlobalLeaderboard(deviceToken, 100);
    },
    async recordGlobalRace({ deviceToken, teamName, countryFlag, leagueTier = 0, pointsDelta = 0, bestPos = null, bestPitMs = null }) {
      const cleanDelta = Math.max(0, Math.min(40, Math.round(Number(pointsDelta) || 0)));
      const cleanTier = Math.max(0, Math.min(4, Math.floor(Number(leagueTier) || 0)));
      const cleanPit = sanitizePit(bestPitMs);
      const pos = Number.isFinite(bestPos) && bestPos >= 1 && bestPos <= 20 ? Math.round(bestPos) : null;
      let row = globalLeaderboard.get(deviceToken);
      if (!row) {
        row = {
          device_token: deviceToken,
          team_name: teamName || 'GT Racing',
          country_flag: countryFlag || '🏁',
          global_points: 0,
          wins: 0,
          podiums: 0,
          races_played: 0,
          best_pit_ms: null,
          league_tier: cleanTier,
          updated_at: new Date().toISOString(),
        };
        globalLeaderboard.set(deviceToken, row);
      }
      if (teamName) row.team_name = teamName;
      if (countryFlag) row.country_flag = countryFlag;
      row.league_tier = cleanTier;
      row.global_points += cleanDelta;
      row.races_played += 1;
      if (pos === 1) row.wins += 1;
      if (pos !== null && pos <= 3) row.podiums += 1;
      if (cleanPit !== null && (row.best_pit_ms === null || cleanPit < row.best_pit_ms)) {
        row.best_pit_ms = cleanPit;
      }
      row.updated_at = new Date().toISOString();

      const all = sortGlobal(Array.from(globalLeaderboard.values()));
      const idx = all.findIndex((r) => r.device_token === deviceToken);
      const rank = idx >= 0 ? idx + 1 : all.length;
      const totalPlayers = all.length;
      const percentile = totalPlayers > 0 ? Math.max(1, Math.min(100, Math.round((rank / totalPlayers) * 100))) : null;
      return {
        rank,
        totalPlayers,
        percentile,
        entry: {
          rank,
          teamName: row.team_name,
          countryFlag: row.country_flag,
          globalPoints: row.global_points,
          wins: row.wins,
          podiums: row.podiums,
          racesPlayed: row.races_played,
          bestPitMs: row.best_pit_ms,
          leagueTier: row.league_tier,
          isYou: true,
        },
      };
    },
    async getGlobalLeaderboard(deviceToken = null, limit = 100) {
      const all = sortGlobal(Array.from(globalLeaderboard.values()));
      const cap = Math.max(1, Math.min(100, Number(limit) || 100));
      const top100 = all.slice(0, cap).map((r, i) => ({
        rank: i + 1,
        teamName: r.team_name,
        countryFlag: r.country_flag,
        globalPoints: r.global_points,
        wins: r.wins,
        podiums: r.podiums,
        racesPlayed: r.races_played,
        bestPitMs: r.best_pit_ms,
        leagueTier: r.league_tier,
        isYou: Boolean(deviceToken && r.device_token === deviceToken),
      }));
      let playerEntry = null;
      let percentile = null;
      if (deviceToken) {
        const idx = all.findIndex((r) => r.device_token === deviceToken);
        if (idx >= 0) {
          const r = all[idx];
          const rank = idx + 1;
          percentile = Math.max(1, Math.min(100, Math.round((rank / Math.max(1, all.length)) * 100)));
          playerEntry = {
            rank,
            teamName: r.team_name,
            countryFlag: r.country_flag,
            globalPoints: r.global_points,
            wins: r.wins,
            podiums: r.podiums,
            racesPlayed: r.races_played,
            bestPitMs: r.best_pit_ms,
            leagueTier: r.league_tier,
            isYou: true,
          };
        }
      }
      return {
        top100,
        totalPlayers: all.length,
        playerEntry,
        percentile,
      };
    },
    async getOrInitWalletAndCards({ deviceToken, localCoinsHint = 900 }) {
      const w = ensureMemWallet(deviceToken, localCoinsHint);
      return { wallet: memWalletView(w), cards: memOwnerCards(deviceToken) };
    },
    async creditWalletCoins({ deviceToken, delta, localCoinsHint = 900 }) {
      const w = ensureMemWallet(deviceToken, localCoinsHint);
      const clean = Math.max(0, Math.min(10000, Math.round(Number(delta) || 0)));
      w.coins += clean;
      w.updated_at = new Date().toISOString();
      return { wallet: memWalletView(w) };
    },
    async debitWalletCoins({ deviceToken, delta, localCoinsHint = 900 }) {
      const w = ensureMemWallet(deviceToken, localCoinsHint);
      const clean = Math.max(0, Math.min(25000, Math.round(Number(delta) || 0)));
      w.coins = Math.max(0, w.coins - clean);
      w.updated_at = new Date().toISOString();
      return { wallet: memWalletView(w) };
    },
    async openCardPack({ deviceToken, packId, dayKey }) {
      const pack = getPackDef(packId);
      if (!pack) return { ok: false, error: 'Unknown pack' };
      const w = ensureMemWallet(deviceToken);
      if (pack.dailyFree) {
        if (w.free_pack_last_day === dayKey) {
          return { ok: false, error: 'Daily free pack already claimed today' };
        }
        w.free_pack_last_day = dayKey;
      } else {
        if (w.coins < pack.priceCoins) {
          return { ok: false, error: 'Insufficient Pit Coins' };
        }
        w.coins -= pack.priceCoins;
      }
      const rolled = rollPackCards(packId, w.pity_counter);
      w.pity_counter = rolled.nextPity;
      w.updated_at = new Date().toISOString();
      for (const c of rolled.cards) {
        cards.set(c.cardId, {
          card_id: c.cardId,
          owner_token: deviceToken,
          template_id: c.templateId,
          name: c.name,
          country_flag: c.countryFlag,
          role: c.role,
          rarity: c.rarity,
          trait: c.trait,
          ovr: c.ovr,
          level: c.level,
          xp: c.xp,
          stats: c.stats,
          equipped_slot: null,
          in_market: false,
          source: c.source,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      return {
        ok: true,
        wallet: memWalletView(w),
        openedCards: rolled.cards,
        triggeredPity: rolled.triggeredPity,
        cards: memOwnerCards(deviceToken),
      };
    },
    async equipPlayerCard({ deviceToken, cardId, slot }) {
      ensureMemWallet(deviceToken);
      const target = cards.get(cardId);
      if (!target || target.owner_token !== deviceToken) {
        return { ok: false, error: 'Card not found' };
      }
      if (target.in_market) {
        return { ok: false, error: 'Cannot equip a card listed on market' };
      }
      const cleanSlot = slot ? String(slot) : null;
      if (cleanSlot && !['driver1', 'driver2', 'engineer', 'pit_chief'].includes(cleanSlot)) {
        return { ok: false, error: 'Invalid slot' };
      }
      if (!isRoleValidForSlot(target.role, cleanSlot)) {
        return { ok: false, error: 'Card role does not match this slot' };
      }
      if (cleanSlot) {
        for (const c of cards.values()) {
          if (c.owner_token === deviceToken && c.equipped_slot === cleanSlot) {
            c.equipped_slot = null;
          }
        }
      }
      target.equipped_slot = cleanSlot;
      target.updated_at = new Date().toISOString();
      return { ok: true, cards: memOwnerCards(deviceToken) };
    },
    async awardEquippedCardsRaceXp({ deviceToken, bestPos, raceCoinsDelta = 0 }) {
      const w = ensureMemWallet(deviceToken);
      const pos = Math.max(1, Math.min(20, Math.round(Number(bestPos) || 10)));
      const xpGain = Math.max(35, Math.min(90, 95 - pos * 3));
      const coinAdd = Math.max(0, Math.min(1500, Math.round(Number(raceCoinsDelta) || 0)));
      if (coinAdd > 0) w.coins += coinAdd;
      const levelUps = [];
      for (const c of cards.values()) {
        if (c.owner_token === deviceToken && c.equipped_slot) {
          const next = applyCardXp(
            {
              templateId: c.template_id,
              role: c.role,
              trait: c.trait,
              level: c.level,
              xp: c.xp,
              ovr: c.ovr,
            },
            xpGain
          );
          c.level = next.level;
          c.xp = next.xp;
          c.ovr = next.ovr;
          c.stats = next.stats;
          c.races = Number(c.races || 0) + 1;
          if (pos === 1) c.wins = Number(c.wins || 0) + 1;
          if (pos <= 3) c.podiums = Number(c.podiums || 0) + 1;
          c.updated_at = new Date().toISOString();
          if (next.leveledUp) {
            levelUps.push({ cardId: c.card_id, name: c.name, level: next.level, ovr: next.ovr });
          }
        }
      }
      return {
        ok: true,
        wallet: memWalletView(w),
        cards: memOwnerCards(deviceToken),
        xpGained: xpGain,
        levelUps,
      };
    },
    async listMarketListings({ deviceToken, role = '', rarity = '', minOvr = 0, maxPrice = 0, tab = 'browse' }) {
      settleAndSeedMemMarket();
      let arr = Array.from(listings.values()).filter((l) => l.status === 'active');
      if (tab === 'mine') {
        arr = arr.filter((l) => l.seller_token === deviceToken);
      } else if (tab === 'bids') {
        arr = arr.filter((l) => l.highest_bidder_token === deviceToken);
      } else {
        if (role) arr = arr.filter((l) => l.card_snapshot.role === role);
        if (rarity) arr = arr.filter((l) => l.card_snapshot.rarity === rarity);
        if (minOvr > 0) arr = arr.filter((l) => Number(l.card_snapshot.ovr) >= minOvr);
        if (maxPrice > 0) arr = arr.filter((l) => Number(l.buy_now_price) <= maxPrice);
      }
      arr.sort((a, b) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
      const w = ensureMemWallet(deviceToken);
      return {
        ok: true,
        listings: arr.slice(0, 60).map((r) => serializeListingRow(r, deviceToken)),
        wallet: memWalletView(w),
      };
    },
    async createMarketListing({ deviceToken, sellerName, cardId, startPrice, buyNowPrice, durationHours = 6 }) {
      ensureMemWallet(deviceToken);
      const card = cards.get(cardId);
      if (!card || card.owner_token !== deviceToken) return { ok: false, error: 'Card not found' };
      if (card.in_market) return { ok: false, error: 'Card already listed' };
      if (card.equipped_slot) return { ok: false, error: 'Unequip card before selling' };
      const band = getPriceBand(card.rarity, card.ovr, card.level, card.wins || 0, card.podiums || 0);
      const sPrice = Math.round(Number(startPrice));
      const bPrice = Math.round(Number(buyNowPrice));
      if (!Number.isFinite(sPrice) || sPrice < band.minPrice || sPrice > band.maxPrice) {
        return { ok: false, error: `Start price must be ${band.minPrice}–${band.maxPrice} Coins` };
      }
      if (!Number.isFinite(bPrice) || bPrice < sPrice || bPrice > band.maxPrice) {
        return { ok: false, error: `Buy Now must be ${sPrice}–${band.maxPrice} Coins` };
      }
      const durH = [1, 6, 12, 24].includes(Number(durationHours)) ? Number(durationHours) : 6;
      card.in_market = true;
      card.updated_at = new Date().toISOString();
      const listingId = `lst_${crypto.randomBytes(6).toString('hex')}`;
      const row = {
        listing_id: listingId,
        card_id: card.card_id,
        card_snapshot: serializeCardRow(card),
        seller_token: deviceToken,
        seller_name: sellerName || 'GT Racing',
        is_ai_scout: false,
        start_price: sPrice,
        buy_now_price: bPrice,
        current_bid: null,
        highest_bidder_token: null,
        highest_bidder_name: null,
        bid_count: 0,
        status: 'active',
        expires_at: new Date(Date.now() + durH * 3600_000).toISOString(),
        created_at: new Date().toISOString(),
        settled_at: null,
      };
      listings.set(listingId, row);
      return { ok: true, listing: serializeListingRow(row, deviceToken), cards: memOwnerCards(deviceToken) };
    },
    async cancelMarketListing({ deviceToken, listingId }) {
      const l = listings.get(listingId);
      if (!l || l.status !== 'active') return { ok: false, error: 'Listing not found' };
      if (l.seller_token !== deviceToken) return { ok: false, error: 'Not your listing' };
      if (l.highest_bidder_token) return { ok: false, error: 'Cannot cancel listing with active bids' };
      l.status = 'cancelled';
      l.settled_at = new Date().toISOString();
      const c = cards.get(l.card_id);
      if (c) {
        c.in_market = false;
        c.updated_at = new Date().toISOString();
      }
      return { ok: true, cards: memOwnerCards(deviceToken) };
    },
    async placeMarketBid({ deviceToken, bidderName, listingId, amount }) {
      settleAndSeedMemMarket();
      const l = listings.get(listingId);
      if (!l || l.status !== 'active') return { ok: false, error: 'Listing ended or not found' };
      if (l.seller_token === deviceToken) return { ok: false, error: 'Cannot bid on your own listing' };
      const minBid = l.current_bid === null ? l.start_price : l.current_bid + Math.max(20, Math.round(l.start_price * 0.05));
      const cleanAmt = Math.round(Number(amount));
      if (!Number.isFinite(cleanAmt) || cleanAmt < minBid) {
        return { ok: false, error: `Minimum bid is ${minBid} Coins` };
      }
      const w = ensureMemWallet(deviceToken);
      const alreadyHigh = l.highest_bidder_token === deviceToken;
      const refundPrev = alreadyHigh ? Number(l.current_bid || 0) : 0;
      if (w.coins + refundPrev < cleanAmt) {
        return { ok: false, error: 'Insufficient Pit Coins' };
      }
      if (l.highest_bidder_token && l.highest_bidder_token !== 'ai_paddock_scout') {
        const prevW = ensureMemWallet(l.highest_bidder_token);
        prevW.coins += Number(l.current_bid || 0);
      }
      w.coins -= cleanAmt;
      l.current_bid = cleanAmt;
      l.highest_bidder_token = deviceToken;
      l.highest_bidder_name = bidderName || 'GT Racing';
      l.bid_count = (l.bid_count || 0) + 1;
      bids.push({ listing_id: listingId, bidder_token: deviceToken, bidder_name: l.highest_bidder_name, amount: cleanAmt, created_at: new Date().toISOString() });
      return { ok: true, listing: serializeListingRow(l, deviceToken), wallet: memWalletView(w) };
    },
    async buyNowMarketListing({ deviceToken, buyerName, listingId }) {
      settleAndSeedMemMarket();
      const l = listings.get(listingId);
      if (!l || l.status !== 'active') return { ok: false, error: 'Listing already sold or expired' };
      if (l.seller_token === deviceToken) return { ok: false, error: 'Cannot buy your own listing' };
      const w = ensureMemWallet(deviceToken);
      const price = Number(l.buy_now_price);
      const refundSelf = l.highest_bidder_token === deviceToken ? Number(l.current_bid || 0) : 0;
      if (w.coins + refundSelf < price) return { ok: false, error: 'Insufficient Pit Coins' };
      if (l.highest_bidder_token && l.highest_bidder_token !== 'ai_paddock_scout') {
        const prevW = ensureMemWallet(l.highest_bidder_token);
        prevW.coins += Number(l.current_bid || 0);
      }
      w.coins -= price;
      l.status = 'sold';
      l.settled_at = new Date().toISOString();
      l.highest_bidder_token = deviceToken;
      l.highest_bidder_name = buyerName || 'GT Racing';
      let boughtCard;
      if (l.is_ai_scout) {
        const snap = l.card_snapshot;
        const newId = `card_${crypto.randomBytes(6).toString('hex')}`;
        const row = {
          card_id: newId,
          owner_token: deviceToken,
          template_id: snap.templateId,
          name: snap.name,
          country_flag: snap.countryFlag,
          role: snap.role,
          rarity: snap.rarity,
          trait: snap.trait,
          ovr: snap.ovr,
          level: snap.level,
          xp: snap.xp || 0,
          stats: snap.stats,
          equipped_slot: null,
          in_market: false,
          source: 'market',
          races: Number(snap.races || 0),
          wins: Number(snap.wins || 0),
          podiums: Number(snap.podiums || 0),
          trained_by: snap.trainedBy || null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        cards.set(newId, row);
        boughtCard = serializeCardRow(row);
      } else {
        const sellerW = ensureMemWallet(l.seller_token);
        sellerW.coins += Math.round(price * (1 - MARKET_TAX_PCT / 100));
        const c = cards.get(l.card_id);
        if (c) {
          c.owner_token = deviceToken;
          c.equipped_slot = null;
          c.in_market = false;
          c.updated_at = new Date().toISOString();
          boughtCard = serializeCardRow(c);
        }
      }
      return {
        ok: true,
        wallet: memWalletView(w),
        card: boughtCard,
        cards: memOwnerCards(deviceToken),
      };
    },
    async registerPushToken({ deviceToken, pushToken, platform = 'unknown', locale = 'en' }) {
      pushTokens.set(deviceToken, {
        device_token: deviceToken,
        push_token: pushToken,
        platform,
        locale,
        updated_at: new Date().toISOString(),
      });
      return { ok: true };
    },
    async getPushTokensSummary() {
      const all = Array.from(pushTokens.values());
      return { count: all.length, tokens: all.map((r) => ({ pushToken: r.push_token, platform: r.platform, locale: r.locale })) };
    },
    async mintCareerDriverCard({ deviceToken, seasonKey, card }) {
      ensureMemWallet(deviceToken);
      const mk = `${deviceToken}::${seasonKey}`;
      if (careerMints.has(mk)) {
        return { ok: false, error: 'Already exported a driver this career season' };
      }
      const nowMs = Date.now();
      for (const [k, v] of careerMints.entries()) {
        if (k.startsWith(`${deviceToken}::`) && nowMs - v.createdAtMs < 24 * 3600_000) {
          return { ok: false, error: 'Career export cooldown: 1 driver per 24 hours' };
        }
      }
      const row = {
        card_id: card.cardId,
        owner_token: deviceToken,
        template_id: card.templateId,
        name: card.name,
        country_flag: card.countryFlag,
        role: card.role,
        rarity: card.rarity,
        trait: card.trait,
        ovr: card.ovr,
        level: card.level,
        xp: card.xp || 0,
        stats: card.stats,
        equipped_slot: null,
        in_market: false,
        source: 'career_academy',
        races: Number(card.races || 0),
        wins: Number(card.wins || 0),
        podiums: Number(card.podiums || 0),
        trained_by: card.trainedBy || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      cards.set(row.card_id, row);
      careerMints.set(mk, { cardId: row.card_id, createdAtMs: nowMs });
      return { ok: true, card: serializeCardRow(row), cards: memOwnerCards(deviceToken) };
    },
    async createSupportTicket({ deviceToken, teamName, category, email, message, appVersion, platform, lang }) {
      const ticket = {
        ticketId: `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        deviceToken: deviceToken || 'anonymous',
        teamName: teamName || null,
        category: category || 'other',
        email: email || null,
        message,
        appVersion: appVersion || null,
        platform: platform || null,
        lang: lang || 'en',
        status: 'open',
        createdAtIso: new Date().toISOString(),
      };
      supportTickets.unshift(ticket);
      if (supportTickets.length > 500) supportTickets.length = 500;
      return ticket;
    },
    async listSupportTickets(limit = 50) {
      return supportTickets.slice(0, limit);
    },
    async getOpsSummary(weekKey) {
      let globalActiveRacers = 0;
      for (const r of globalLeaderboard.values()) {
        if ((Number(r.races_played) || 0) > 0) globalActiveRacers += 1;
      }
      let weeklyPlayers = 0;
      for (const key of leaderboard.keys()) {
        if (key.startsWith(`${weekKey}::`)) weeklyPlayers += 1;
      }
      const nowMs = Date.now();
      let activeMarketListings = 0;
      let activeMarketBids = 0;
      for (const l of listings.values()) {
        if (l.status === 'active' && new Date(l.expires_at).getTime() > nowMs) {
          activeMarketListings += 1;
          if ((Number(l.bid_count) || 0) > 0) activeMarketBids += 1;
        }
      }
      return {
        pushDevices: pushTokens.size,
        openSupportTickets: supportTickets.filter((t) => t.status === 'open').length,
        totalSupportTickets: supportTickets.length,
        pendingProposals: proposals.filter((p) => p.status === 'pending').length,
        globalTotal: globalLeaderboard.size,
        globalActiveRacers,
        weeklyPlayers,
        activeMarketListings,
        activeMarketBids,
      };
    },
    async updateSupportTicketStatus(ticketId, status) {
      const found = supportTickets.find((t) => t.ticketId === ticketId);
      if (!found) return null;
      found.status = status;
      return found;
    },
  };
}

export function createPostgresDb(connectionString) {
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: 6,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  return {
    mode: 'postgres',
    async init() {
      await pool.query(SCHEMA_SQL);
    },
    async ping() {
      await pool.query('SELECT 1');
      return true;
    },
    async close() {
      await pool.end();
    },
    async getConfig(key) {
      const res = await pool.query(
        'SELECT key, payload, source, updated_at FROM fgtm_live_config WHERE key = $1',
        [key]
      );
      return res.rows[0] ?? null;
    },
    async setConfig(key, payload, source = 'seed') {
      const res = await pool.query(
        `INSERT INTO fgtm_live_config (key, payload, source, updated_at)
         VALUES ($1, $2::jsonb, $3, NOW())
         ON CONFLICT (key) DO UPDATE
           SET payload = EXCLUDED.payload,
               source = EXCLUDED.source,
               updated_at = NOW()
         RETURNING key, payload, source, updated_at`,
        [key, JSON.stringify(payload), source]
      );
      return res.rows[0];
    },
    async upsertWeeklyScore({ weekKey, deviceToken, teamName, countryFlag, bestPos, totalTimeMs, bestPitMs }) {
      await pool.query(
        `INSERT INTO fgtm_weekly_leaderboard
           (week_key, device_token, team_name, country_flag, best_pos, total_time_ms, best_pit_ms, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (week_key, device_token) DO UPDATE
           SET team_name = EXCLUDED.team_name,
               country_flag = EXCLUDED.country_flag,
               best_pos = CASE
                 WHEN EXCLUDED.best_pos < fgtm_weekly_leaderboard.best_pos THEN EXCLUDED.best_pos
                 ELSE fgtm_weekly_leaderboard.best_pos
               END,
               total_time_ms = CASE
                 WHEN EXCLUDED.best_pos < fgtm_weekly_leaderboard.best_pos THEN EXCLUDED.total_time_ms
                 WHEN EXCLUDED.best_pos = fgtm_weekly_leaderboard.best_pos
                   AND EXCLUDED.total_time_ms < fgtm_weekly_leaderboard.total_time_ms THEN EXCLUDED.total_time_ms
                 ELSE fgtm_weekly_leaderboard.total_time_ms
               END,
               best_pit_ms = CASE
                 WHEN EXCLUDED.best_pit_ms IS NULL THEN fgtm_weekly_leaderboard.best_pit_ms
                 WHEN fgtm_weekly_leaderboard.best_pit_ms IS NULL THEN EXCLUDED.best_pit_ms
                 ELSE LEAST(fgtm_weekly_leaderboard.best_pit_ms, EXCLUDED.best_pit_ms)
               END,
               updated_at = NOW()`,
        [weekKey, deviceToken, teamName, countryFlag, bestPos, totalTimeMs, bestPitMs]
      );
      return this.getPlayerWeeklyRank(weekKey, deviceToken);
    },
    async getPlayerWeeklyRank(weekKey, deviceToken) {
      const res = await pool.query(
        `WITH ranked AS (
           SELECT
             device_token, team_name, country_flag, best_pos, total_time_ms, best_pit_ms,
             ROW_NUMBER() OVER (ORDER BY best_pos ASC, total_time_ms ASC) AS rank,
             COUNT(*) OVER () AS total_players
           FROM fgtm_weekly_leaderboard
           WHERE week_key = $1
         )
         SELECT * FROM ranked WHERE device_token = $2`,
        [weekKey, deviceToken]
      );
      if (res.rows.length === 0) {
        const countRes = await pool.query(
          'SELECT COUNT(*)::int AS total FROM fgtm_weekly_leaderboard WHERE week_key = $1',
          [weekKey]
        );
        return { rank: null, totalPlayers: countRes.rows[0]?.total ?? 0, percentile: null, entry: null };
      }
      const r = res.rows[0];
      const rank = Number(r.rank);
      const totalPlayers = Number(r.total_players);
      const percentile = Math.max(1, Math.min(100, Math.round((rank / Math.max(1, totalPlayers)) * 100)));
      return {
        rank,
        totalPlayers,
        percentile,
        entry: {
          rank,
          teamName: r.team_name,
          countryFlag: r.country_flag,
          bestPos: Number(r.best_pos),
          totalTimeMs: Number(r.total_time_ms),
          bestPitMs: r.best_pit_ms === null ? null : Number(r.best_pit_ms),
        },
      };
    },
    async getWeeklyLeaderboard(weekKey, deviceToken = null, limit = 50) {
      const topRes = await pool.query(
        `SELECT device_token, team_name, country_flag, best_pos, total_time_ms, best_pit_ms,
                ROW_NUMBER() OVER (ORDER BY best_pos ASC, total_time_ms ASC) AS rank
         FROM fgtm_weekly_leaderboard
         WHERE week_key = $1
         ORDER BY best_pos ASC, total_time_ms ASC
         LIMIT $2`,
        [weekKey, Math.max(1, Math.min(100, limit))]
      );
      const top50 = topRes.rows.map((r) => ({
        rank: Number(r.rank),
        teamName: r.team_name,
        countryFlag: r.country_flag,
        bestPos: Number(r.best_pos),
        totalTimeMs: Number(r.total_time_ms),
        bestPitMs: r.best_pit_ms === null ? null : Number(r.best_pit_ms),
        isYou: Boolean(deviceToken && r.device_token === deviceToken),
      }));
      const playerStats = deviceToken
        ? await this.getPlayerWeeklyRank(weekKey, deviceToken)
        : await (async () => {
            const c = await pool.query(
              'SELECT COUNT(*)::int AS total FROM fgtm_weekly_leaderboard WHERE week_key = $1',
              [weekKey]
            );
            return { rank: null, totalPlayers: c.rows[0]?.total ?? 0, percentile: null, entry: null };
          })();
      return {
        weekKey,
        top50,
        totalPlayers: playerStats.totalPlayers,
        playerEntry: playerStats.entry,
        percentile: playerStats.percentile,
      };
    },
    async upsertCloudSave(deviceToken, payload) {
      const res = await pool.query(
        `INSERT INTO fgtm_cloud_saves (device_token, payload, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (device_token) DO UPDATE
           SET payload = EXCLUDED.payload,
               updated_at = NOW()
         RETURNING updated_at`,
        [deviceToken, JSON.stringify(payload)]
      );
      return { updatedAt: res.rows[0].updated_at };
    },
    async getCloudSave(deviceToken) {
      const res = await pool.query(
        'SELECT payload, updated_at FROM fgtm_cloud_saves WHERE device_token = $1',
        [deviceToken]
      );
      if (res.rows.length === 0) return null;
      return { payload: res.rows[0].payload, updatedAt: res.rows[0].updated_at };
    },
    async deleteCloudSave(deviceToken) {
      const res = await pool.query(
        'DELETE FROM fgtm_cloud_saves WHERE device_token = $1',
        [deviceToken]
      );
      return (res.rowCount ?? 0) > 0;
    },
    async setTransferCode(deviceToken, code, expiresAtIso) {
      const res = await pool.query(
        `UPDATE fgtm_cloud_saves
         SET transfer_code = $2, transfer_expires_at = $3
         WHERE device_token = $1`,
        [deviceToken, code, expiresAtIso]
      );
      return (res.rowCount ?? 0) > 0;
    },
    async redeemTransferCode(code, targetDeviceToken = null) {
      const res = await pool.query(
        `SELECT payload, updated_at
         FROM fgtm_cloud_saves
         WHERE transfer_code = $1
           AND (transfer_expires_at IS NULL OR transfer_expires_at > NOW())`,
        [code]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      if (targetDeviceToken) {
        await this.upsertCloudSave(targetDeviceToken, row.payload);
      }
      return { payload: row.payload, updatedAt: row.updated_at };
    },
    async insertTelemetryEvents(events) {
      if (!events.length) return 0;
      const values = [];
      const placeholders = events.map((ev, i) => {
        const base = i * 3;
        values.push(ev.deviceToken ?? null, ev.eventName, JSON.stringify(ev.payload ?? {}));
        return `($${base + 1}, $${base + 2}, $${base + 3}::jsonb)`;
      });
      await pool.query(
        `INSERT INTO fgtm_telemetry_events (device_token, event_name, payload)
         VALUES ${placeholders.join(', ')}`,
        values
      );
      return events.length;
    },
    async getRecentTelemetrySummary(days = 7) {
      const res = await pool.query(
        `SELECT event_name, payload
         FROM fgtm_telemetry_events
         WHERE created_at >= NOW() - ($1 || ' days')::interval
         ORDER BY created_at DESC
         LIMIT 5000`,
        [Math.max(1, Math.min(30, Math.round(days)))]
      );
      const trackStats = {};
      for (const ev of res.rows) {
        const trackId = ev.payload?.track_id || ev.payload?.trackId || 'unknown';
        if (!trackStats[trackId]) {
          trackStats[trackId] = { starts: 0, finishes: 0, abandons: 0, posSum: 0, posCount: 0, pitSum: 0, pitCount: 0 };
        }
        const s = trackStats[trackId];
        if (ev.event_name === 'race_start') s.starts += 1;
        else if (ev.event_name === 'race_finish') {
          s.finishes += 1;
          const pos = Number(ev.payload?.best_position ?? ev.payload?.bestPos);
          if (Number.isFinite(pos) && pos >= 1 && pos <= 20) {
            s.posSum += pos;
            s.posCount += 1;
          }
          const pit = Number(ev.payload?.best_pit_ms ?? ev.payload?.bestPitMs);
          if (Number.isFinite(pit) && pit >= 1400 && pit <= 30000) {
            s.pitSum += pit;
            s.pitCount += 1;
          }
        } else if (ev.event_name === 'race_abandoned') {
          s.abandons += 1;
        }
      }
      return { totalEvents: res.rows.length, windowDays: days, trackStats };
    },
    async createProposal({ summary, proposedTuning, metrics }) {
      const res = await pool.query(
        `INSERT INTO fgtm_ai_proposals (summary, proposed_tuning, metrics, status)
         VALUES ($1, $2::jsonb, $3::jsonb, 'pending')
         RETURNING id, summary, proposed_tuning, metrics, status, created_at, applied_at`,
        [summary, JSON.stringify(proposedTuning), JSON.stringify(metrics)]
      );
      return res.rows[0];
    },
    async listProposals(limit = 20) {
      const res = await pool.query(
        `SELECT id, summary, proposed_tuning, metrics, status, created_at, applied_at
         FROM fgtm_ai_proposals
         ORDER BY created_at DESC
         LIMIT $1`,
        [Math.max(1, Math.min(50, limit))]
      );
      return res.rows;
    },
    async getProposalById(id) {
      const res = await pool.query(
        `SELECT id, summary, proposed_tuning, metrics, status, created_at, applied_at
         FROM fgtm_ai_proposals WHERE id = $1`,
        [Number(id)]
      );
      return res.rows[0] ?? null;
    },
    async markProposalApplied(id) {
      const res = await pool.query(
        `UPDATE fgtm_ai_proposals
         SET status = 'applied', applied_at = NOW()
         WHERE id = $1
         RETURNING id, summary, proposed_tuning, metrics, status, created_at, applied_at`,
        [Number(id)]
      );
      return res.rows[0] ?? null;
    },
    async markProposalRejected(id) {
      const res = await pool.query(
        `UPDATE fgtm_ai_proposals
         SET status = 'rejected', applied_at = NOW()
         WHERE id = $1
         RETURNING id, summary, proposed_tuning, metrics, status, created_at, applied_at`,
        [Number(id)]
      );
      return res.rows[0] ?? null;
    },
    async createFriendRoom({ roomCode, mode, title, hostToken, hostTeam, calendar }) {
      const res = await pool.query(
        `INSERT INTO fgtm_friend_rooms (room_code, mode, title, host_token, host_team, calendar)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING *`,
        [roomCode, mode, title, hostToken, hostTeam, JSON.stringify(calendar)]
      );
      return res.rows[0];
    },
    async getFriendRoom(roomCode) {
      const rRes = await pool.query('SELECT * FROM fgtm_friend_rooms WHERE room_code = $1', [roomCode]);
      if (rRes.rows.length === 0) return null;
      const room = rRes.rows[0];
      const eRes = await pool.query(
        'SELECT * FROM fgtm_friend_entries WHERE room_code = $1 ORDER BY round_index ASC, best_pos ASC, total_time_ms ASC',
        [roomCode]
      );
      return {
        roomCode: room.room_code,
        mode: room.mode,
        title: room.title,
        hostTeam: room.host_team,
        calendar: room.calendar,
        createdAt: room.created_at,
        entries: eRes.rows.map((e) => ({
          roundIndex: Number(e.round_index),
          teamName: e.team_name,
          countryFlag: e.country_flag,
          bestPos: Number(e.best_pos),
          points: Number(e.points),
          totalTimeMs: Number(e.total_time_ms),
          bestPitMs: e.best_pit_ms === null ? null : Number(e.best_pit_ms),
          strategySummary: e.strategy_summary,
          deviceToken: e.device_token,
        })),
        standings: aggregateFriendStandings(eRes.rows),
      };
    },
    async upsertFriendEntry({ roomCode, roundIndex, deviceToken, teamName, countryFlag, bestPos, points, totalTimeMs, bestPitMs, strategySummary }) {
      await pool.query(
        `INSERT INTO fgtm_friend_entries
           (room_code, round_index, device_token, team_name, country_flag, best_pos, points, total_time_ms, best_pit_ms, strategy_summary, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
         ON CONFLICT (room_code, round_index, device_token) DO UPDATE
           SET team_name = EXCLUDED.team_name,
               country_flag = EXCLUDED.country_flag,
               best_pos = LEAST(fgtm_friend_entries.best_pos, EXCLUDED.best_pos),
               points = GREATEST(fgtm_friend_entries.points, EXCLUDED.points),
               total_time_ms = CASE
                 WHEN EXCLUDED.best_pos < fgtm_friend_entries.best_pos THEN EXCLUDED.total_time_ms
                 WHEN EXCLUDED.best_pos = fgtm_friend_entries.best_pos AND EXCLUDED.total_time_ms < fgtm_friend_entries.total_time_ms THEN EXCLUDED.total_time_ms
                 ELSE fgtm_friend_entries.total_time_ms
               END,
               best_pit_ms = CASE
                 WHEN EXCLUDED.best_pit_ms IS NULL THEN fgtm_friend_entries.best_pit_ms
                 WHEN fgtm_friend_entries.best_pit_ms IS NULL THEN EXCLUDED.best_pit_ms
                 ELSE LEAST(fgtm_friend_entries.best_pit_ms, EXCLUDED.best_pit_ms)
               END,
               strategy_summary = EXCLUDED.strategy_summary,
               updated_at = NOW()`,
        [roomCode, roundIndex, deviceToken, teamName, countryFlag, bestPos, points, totalTimeMs, bestPitMs, strategySummary]
      );
      return this.getFriendRoom(roomCode);
    },
    async getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag }) {
      await pool.query(
        `INSERT INTO fgtm_league_profiles (device_token, current_tier, team_name, country_flag)
         VALUES ($1, 0, $2, $3)
         ON CONFLICT (device_token) DO UPDATE
           SET team_name = COALESCE(NULLIF($2, ''), fgtm_league_profiles.team_name),
               country_flag = COALESCE(NULLIF($3, ''), fgtm_league_profiles.country_flag),
               updated_at = NOW()`,
        [deviceToken, teamName || 'GT Racing', countryFlag || '🏁']
      );
      const pRes = await pool.query('SELECT * FROM fgtm_league_profiles WHERE device_token = $1', [deviceToken]);
      const profile = pRes.rows[0];

      if (prevWeekKey && profile.last_settled_week !== prevWeekKey) {
        const prevRes = await pool.query(
          'SELECT * FROM fgtm_league_standings WHERE week_key = $1 AND device_token = $2',
          [prevWeekKey, deviceToken]
        );
        if (prevRes.rows.length > 0 && Number(prevRes.rows[0].races_played) > 0) {
          const pr = prevRes.rows[0];
          const peersRes = await pool.query(
            'SELECT * FROM fgtm_league_standings WHERE week_key = $1 AND tier = $2 AND division_id = $3',
            [prevWeekKey, pr.tier, pr.division_id]
          );
          const divTable = padLeagueDivision(peersRes.rows, Number(pr.tier), prevWeekKey, Number(pr.division_id), deviceToken);
          const me = divTable.find((d) => d.isYou);
          const rank = me?.rank ?? 10;
          const oldTier = Number(pr.tier);
          const meta = LEAGUE_TIERS[oldTier];
          let outcome = 'held';
          let newTier = oldTier;
          let rewardCoins = meta.holdRewardCoins;
          if (rank <= 5) {
            outcome = 'promoted';
            newTier = Math.min(4, oldTier + 1);
            rewardCoins = meta.promoteRewardCoins;
          } else if (rank >= 16 && oldTier > 0) {
            outcome = 'relegated';
            newTier = oldTier - 1;
            rewardCoins = meta.relegateRewardCoins;
          }
          const settlement = { weekKey: prevWeekKey, rank, oldTier, newTier, outcome, rewardCoins };
          await pool.query(
            `UPDATE fgtm_league_profiles
             SET current_tier = $2, last_settled_week = $3, pending_settlement = $4::jsonb, updated_at = NOW()
             WHERE device_token = $1`,
            [deviceToken, newTier, prevWeekKey, JSON.stringify(settlement)]
          );
          profile.current_tier = newTier;
          profile.pending_settlement = settlement;
        }
      }

      const existingSt = await pool.query(
        'SELECT * FROM fgtm_league_standings WHERE week_key = $1 AND device_token = $2',
        [weekKey, deviceToken]
      );
      let st = existingSt.rows[0];
      if (!st) {
        const cntRes = await pool.query(
          'SELECT COUNT(*)::int AS cnt FROM fgtm_league_standings WHERE week_key = $1 AND tier = $2',
          [weekKey, profile.current_tier]
        );
        const divisionId = Math.floor((cntRes.rows[0]?.cnt ?? 0) / 20) + 1;
        const ins = await pool.query(
          `INSERT INTO fgtm_league_standings (week_key, device_token, tier, division_id, team_name, country_flag)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [weekKey, deviceToken, profile.current_tier, divisionId, profile.team_name, profile.country_flag]
        );
        st = ins.rows[0];
      } else if (st.team_name !== profile.team_name || st.country_flag !== profile.country_flag) {
        const upd = await pool.query(
          `UPDATE fgtm_league_standings
           SET team_name = $3, country_flag = $4, updated_at = NOW()
           WHERE week_key = $1 AND device_token = $2
           RETURNING *`,
          [weekKey, deviceToken, profile.team_name, profile.country_flag]
        );
        st = upd.rows[0] ?? st;
      }

      const divPeers = await pool.query(
        'SELECT * FROM fgtm_league_standings WHERE week_key = $1 AND tier = $2 AND division_id = $3',
        [weekKey, st.tier, st.division_id]
      );
      const standings = padLeagueDivision(divPeers.rows, Number(st.tier), weekKey, Number(st.division_id), deviceToken);
      const me = standings.find((r) => r.isYou);

      await this.registerGlobalPlayer({
        deviceToken,
        teamName: profile.team_name,
        countryFlag: profile.country_flag,
        leagueTier: Number(st.tier),
      });

      return {
        weekKey,
        tier: Number(st.tier),
        tierMeta: LEAGUE_TIERS[Number(st.tier)],
        divisionId: Number(st.division_id),
        standings,
        playerRank: me?.rank ?? 20,
        playerPoints: Number(st.league_points),
        racesPlayed: Number(st.races_played),
        pendingSettlement: profile.pending_settlement,
      };
    },
    async addWeeklyLeaguePoints({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag, pointsDelta, bestPos, bestPitMs = null }) {
      await this.getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag });
      const cleanDelta = Math.max(0, Math.round(pointsDelta));
      await pool.query(
        `UPDATE fgtm_league_standings
         SET league_points = league_points + $3,
             races_played = races_played + 1,
             best_pos = CASE
               WHEN $4::int IS NULL THEN best_pos
               WHEN best_pos IS NULL THEN $4::int
               ELSE LEAST(best_pos, $4::int)
             END,
             team_name = COALESCE(NULLIF($5, ''), team_name),
             country_flag = COALESCE(NULLIF($6, ''), country_flag),
             updated_at = NOW()
         WHERE week_key = $1 AND device_token = $2`,
        [weekKey, deviceToken, cleanDelta, Number.isFinite(bestPos) ? bestPos : null, teamName || '', countryFlag || '']
      );
      const leagueRes = await this.getOrEnrollWeeklyLeague({ weekKey, prevWeekKey, deviceToken, teamName, countryFlag });
      const globalRes = await this.recordGlobalRace({
        deviceToken,
        teamName: teamName || '',
        countryFlag: countryFlag || '',
        leagueTier: leagueRes.tier,
        pointsDelta: cleanDelta,
        bestPos: Number.isFinite(bestPos) ? bestPos : null,
        bestPitMs,
      });
      return {
        ...leagueRes,
        globalRank: globalRes.rank,
        globalTotalPlayers: globalRes.totalPlayers,
        globalPoints: globalRes.entry?.globalPoints ?? cleanDelta,
      };
    },
    async claimLeagueSettlement(deviceToken) {
      const res = await pool.query(
        `UPDATE fgtm_league_profiles
         SET pending_settlement = NULL, updated_at = NOW()
         WHERE device_token = $1 AND pending_settlement IS NOT NULL
         RETURNING pending_settlement`,
        [deviceToken]
      );
      return res.rows[0]?.pending_settlement ?? null;
    },
    async registerGlobalPlayer({ deviceToken, teamName, countryFlag, leagueTier = 0, seedPoints = 0, seedRaces = 0, bestPitMs = null }) {
      const cleanTier = Math.max(0, Math.min(4, Math.floor(Number(leagueTier) || 0)));
      const cleanSeedPts = Math.max(0, Math.min(250, Math.round(Number(seedPoints) || 0)));
      const cleanSeedRaces = Math.max(0, Math.min(25, Math.round(Number(seedRaces) || 0)));
      const pitNum = Number(bestPitMs);
      const cleanPit = Number.isFinite(pitNum) && pitNum >= 1500 && pitNum <= 20000 ? Math.round(pitNum) : null;
      await pool.query(
        `INSERT INTO fgtm_global_leaderboard
           (device_token, team_name, country_flag, global_points, races_played, best_pit_ms, league_tier, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (device_token) DO UPDATE
           SET team_name = COALESCE(NULLIF($2, ''), fgtm_global_leaderboard.team_name),
               country_flag = COALESCE(NULLIF($3, ''), fgtm_global_leaderboard.country_flag),
               league_tier = GREATEST(fgtm_global_leaderboard.league_tier, $7),
               best_pit_ms = CASE
                 WHEN $6::int IS NULL THEN fgtm_global_leaderboard.best_pit_ms
                 WHEN fgtm_global_leaderboard.best_pit_ms IS NULL THEN $6::int
                 ELSE LEAST(fgtm_global_leaderboard.best_pit_ms, $6::int)
               END,
               updated_at = NOW()`,
        [deviceToken, teamName || 'GT Racing', countryFlag || '🏁', cleanSeedPts, cleanSeedRaces, cleanPit, cleanTier]
      );
      return this.getGlobalLeaderboard(deviceToken, 100);
    },
    async recordGlobalRace({ deviceToken, teamName, countryFlag, leagueTier = 0, pointsDelta = 0, bestPos = null, bestPitMs = null }) {
      const cleanDelta = Math.max(0, Math.min(40, Math.round(Number(pointsDelta) || 0)));
      const cleanTier = Math.max(0, Math.min(4, Math.floor(Number(leagueTier) || 0)));
      const pitNum = Number(bestPitMs);
      const cleanPit = Number.isFinite(pitNum) && pitNum >= 1500 && pitNum <= 20000 ? Math.round(pitNum) : null;
      const pos = Number.isFinite(bestPos) && bestPos >= 1 && bestPos <= 20 ? Math.round(bestPos) : null;
      const winAdd = pos === 1 ? 1 : 0;
      const podAdd = pos !== null && pos <= 3 ? 1 : 0;
      await pool.query(
        `INSERT INTO fgtm_global_leaderboard
           (device_token, team_name, country_flag, global_points, wins, podiums, races_played, best_pit_ms, league_tier, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, NOW())
         ON CONFLICT (device_token) DO UPDATE
           SET team_name = COALESCE(NULLIF($2, ''), fgtm_global_leaderboard.team_name),
               country_flag = COALESCE(NULLIF($3, ''), fgtm_global_leaderboard.country_flag),
               global_points = fgtm_global_leaderboard.global_points + $4,
               wins = fgtm_global_leaderboard.wins + $5,
               podiums = fgtm_global_leaderboard.podiums + $6,
               races_played = fgtm_global_leaderboard.races_played + 1,
               best_pit_ms = CASE
                 WHEN $7::int IS NULL THEN fgtm_global_leaderboard.best_pit_ms
                 WHEN fgtm_global_leaderboard.best_pit_ms IS NULL THEN $7::int
                 ELSE LEAST(fgtm_global_leaderboard.best_pit_ms, $7::int)
               END,
               league_tier = $8,
               updated_at = NOW()`,
        [deviceToken, teamName || 'GT Racing', countryFlag || '🏁', cleanDelta, winAdd, podAdd, cleanPit, cleanTier]
      );
      const board = await this.getGlobalLeaderboard(deviceToken, 1);
      return {
        rank: board.playerEntry?.rank ?? 1,
        totalPlayers: board.totalPlayers,
        percentile: board.percentile,
        entry: board.playerEntry,
      };
    },
    async getGlobalLeaderboard(deviceToken = null, limit = 100) {
      const cap = Math.max(1, Math.min(100, Number(limit) || 100));
      const topRes = await pool.query(
        `SELECT device_token, team_name, country_flag, global_points, wins, podiums, races_played, best_pit_ms, league_tier,
                ROW_NUMBER() OVER (ORDER BY global_points DESC, wins DESC, podiums DESC, races_played DESC, best_pit_ms ASC NULLS LAST, updated_at ASC) AS rank
         FROM fgtm_global_leaderboard
         ORDER BY global_points DESC, wins DESC, podiums DESC, races_played DESC, best_pit_ms ASC NULLS LAST, updated_at ASC
         LIMIT $1`,
        [cap]
      );
      const top100 = topRes.rows.map((r) => ({
        rank: Number(r.rank),
        teamName: r.team_name,
        countryFlag: r.country_flag,
        globalPoints: Number(r.global_points),
        wins: Number(r.wins),
        podiums: Number(r.podiums),
        racesPlayed: Number(r.races_played),
        bestPitMs: r.best_pit_ms === null ? null : Number(r.best_pit_ms),
        leagueTier: Number(r.league_tier),
        isYou: Boolean(deviceToken && r.device_token === deviceToken),
      }));
      const cntRes = await pool.query('SELECT COUNT(*)::int AS total FROM fgtm_global_leaderboard');
      const totalPlayers = cntRes.rows[0]?.total ?? 0;
      let playerEntry = null;
      let percentile = null;
      if (deviceToken) {
        const meRes = await pool.query(
          `SELECT * FROM (
             SELECT device_token, team_name, country_flag, global_points, wins, podiums, races_played, best_pit_ms, league_tier,
                    ROW_NUMBER() OVER (ORDER BY global_points DESC, wins DESC, podiums DESC, races_played DESC, best_pit_ms ASC NULLS LAST, updated_at ASC) AS rank
             FROM fgtm_global_leaderboard
           ) ranked
           WHERE device_token = $1`,
          [deviceToken]
        );
        if (meRes.rows.length > 0) {
          const r = meRes.rows[0];
          const rank = Number(r.rank);
          percentile = Math.max(1, Math.min(100, Math.round((rank / Math.max(1, totalPlayers)) * 100)));
          playerEntry = {
            rank,
            teamName: r.team_name,
            countryFlag: r.country_flag,
            globalPoints: Number(r.global_points),
            wins: Number(r.wins),
            podiums: Number(r.podiums),
            racesPlayed: Number(r.races_played),
            bestPitMs: r.best_pit_ms === null ? null : Number(r.best_pit_ms),
            leagueTier: Number(r.league_tier),
            isYou: true,
          };
        }
      }
      return {
        top100,
        totalPlayers,
        playerEntry,
        percentile,
      };
    },
    async getOrInitWalletAndCards({ deviceToken, localCoinsHint = 900 }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const wRes = await client.query('SELECT * FROM fgtm_wallets WHERE device_token = $1 FOR UPDATE', [deviceToken]);
        let walletRow = wRes.rows[0];
        if (!walletRow) {
          const startCoins = Math.min(5000, Math.max(900, Math.round(Number(localCoinsHint) || 900)));
          const ins = await client.query(
            `INSERT INTO fgtm_wallets (device_token, coins) VALUES ($1, $2) RETURNING *`,
            [deviceToken, startCoins]
          );
          walletRow = ins.rows[0];
          for (const c of generateStarterCards()) {
            await client.query(
              `INSERT INTO fgtm_player_cards
                 (card_id, owner_token, template_id, name, country_flag, role, rarity, trait, ovr, level, xp, stats, equipped_slot, in_market, source)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,FALSE,$14)`,
              [c.cardId, deviceToken, c.templateId, c.name, c.countryFlag, c.role, c.rarity, c.trait, c.ovr, c.level, c.xp, JSON.stringify(c.stats), c.equippedSlot, c.source]
            );
          }
        }
        await client.query('COMMIT');
        const cRes = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return {
          wallet: {
            coins: Number(walletRow.coins),
            pityCounter: Number(walletRow.pity_counter),
            freePackLastDay: walletRow.free_pack_last_day || '',
          },
          cards: cRes.rows.map(serializeCardRow),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async creditWalletCoins({ deviceToken, delta, localCoinsHint = 900 }) {
      await this.getOrInitWalletAndCards({ deviceToken, localCoinsHint });
      const clean = Math.max(0, Math.min(10000, Math.round(Number(delta) || 0)));
      const res = await pool.query(
        `UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1 RETURNING *`,
        [deviceToken, clean]
      );
      const w = res.rows[0];
      return {
        wallet: { coins: Number(w.coins), pityCounter: Number(w.pity_counter), freePackLastDay: w.free_pack_last_day || '' },
      };
    },
    async debitWalletCoins({ deviceToken, delta, localCoinsHint = 900 }) {
      await this.getOrInitWalletAndCards({ deviceToken, localCoinsHint });
      const clean = Math.max(0, Math.min(25000, Math.round(Number(delta) || 0)));
      const res = await pool.query(
        `UPDATE fgtm_wallets SET coins = GREATEST(0, coins - $2), updated_at = NOW() WHERE device_token = $1 RETURNING *`,
        [deviceToken, clean]
      );
      const w = res.rows[0];
      return {
        wallet: { coins: Number(w.coins), pityCounter: Number(w.pity_counter), freePackLastDay: w.free_pack_last_day || '' },
      };
    },
    async openCardPack({ deviceToken, packId, dayKey }) {
      const pack = getPackDef(packId);
      if (!pack) return { ok: false, error: 'Unknown pack' };
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const wRes = await client.query('SELECT * FROM fgtm_wallets WHERE device_token = $1 FOR UPDATE', [deviceToken]);
        const w = wRes.rows[0];
        let nextCoins = Number(w.coins);
        let nextFreeDay = w.free_pack_last_day;
        if (pack.dailyFree) {
          if (w.free_pack_last_day === dayKey) {
            await client.query('ROLLBACK');
            return { ok: false, error: 'Daily free pack already claimed today' };
          }
          nextFreeDay = dayKey;
        } else {
          if (nextCoins < pack.priceCoins) {
            await client.query('ROLLBACK');
            return { ok: false, error: 'Insufficient Pit Coins' };
          }
          nextCoins -= pack.priceCoins;
        }
        const rolled = rollPackCards(packId, Number(w.pity_counter));
        await client.query(
          `UPDATE fgtm_wallets SET coins = $2, pity_counter = $3, free_pack_last_day = $4, updated_at = NOW() WHERE device_token = $1`,
          [deviceToken, nextCoins, rolled.nextPity, nextFreeDay]
        );
        for (const c of rolled.cards) {
          await client.query(
            `INSERT INTO fgtm_player_cards
               (card_id, owner_token, template_id, name, country_flag, role, rarity, trait, ovr, level, xp, stats, equipped_slot, in_market, source)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NULL,FALSE,$13)`,
            [c.cardId, deviceToken, c.templateId, c.name, c.countryFlag, c.role, c.rarity, c.trait, c.ovr, c.level, c.xp, JSON.stringify(c.stats), c.source]
          );
        }
        await client.query('COMMIT');
        const cRes = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return {
          ok: true,
          wallet: { coins: nextCoins, pityCounter: rolled.nextPity, freePackLastDay: nextFreeDay || '' },
          openedCards: rolled.cards,
          triggeredPity: rolled.triggeredPity,
          cards: cRes.rows.map(serializeCardRow),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async equipPlayerCard({ deviceToken, cardId, slot }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tRes = await client.query(
          'SELECT * FROM fgtm_player_cards WHERE card_id = $1 AND owner_token = $2 FOR UPDATE',
          [cardId, deviceToken]
        );
        const target = tRes.rows[0];
        if (!target) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Card not found' };
        }
        if (target.in_market) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Cannot equip a card listed on market' };
        }
        const cleanSlot = slot ? String(slot) : null;
        if (cleanSlot && !['driver1', 'driver2', 'engineer', 'pit_chief'].includes(cleanSlot)) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Invalid slot' };
        }
        if (!isRoleValidForSlot(target.role, cleanSlot)) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Card role does not match this slot' };
        }
        if (cleanSlot) {
          await client.query(
            'UPDATE fgtm_player_cards SET equipped_slot = NULL WHERE owner_token = $1 AND equipped_slot = $2',
            [deviceToken, cleanSlot]
          );
        }
        await client.query(
          'UPDATE fgtm_player_cards SET equipped_slot = $2, updated_at = NOW() WHERE card_id = $1',
          [cardId, cleanSlot]
        );
        await client.query('COMMIT');
        const cRes = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return { ok: true, cards: cRes.rows.map(serializeCardRow) };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async awardEquippedCardsRaceXp({ deviceToken, bestPos, raceCoinsDelta = 0 }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const pos = Math.max(1, Math.min(20, Math.round(Number(bestPos) || 10)));
      const xpGain = Math.max(35, Math.min(90, 95 - pos * 3));
      const coinAdd = Math.max(0, Math.min(1500, Math.round(Number(raceCoinsDelta) || 0)));
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const wRes = await client.query(
          `UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1 RETURNING *`,
          [deviceToken, coinAdd]
        );
        const eqRes = await client.query(
          'SELECT * FROM fgtm_player_cards WHERE owner_token = $1 AND equipped_slot IS NOT NULL FOR UPDATE',
          [deviceToken]
        );
        const levelUps = [];
        for (const c of eqRes.rows) {
          const next = applyCardXp(
            { templateId: c.template_id, role: c.role, trait: c.trait, level: c.level, xp: c.xp, ovr: c.ovr },
            xpGain
          );
          await client.query(
            `UPDATE fgtm_player_cards
             SET level = $2, xp = $3, ovr = $4, stats = $5::jsonb,
                 races = races + 1, wins = wins + $6, podiums = podiums + $7,
                 updated_at = NOW()
             WHERE card_id = $1`,
            [c.card_id, next.level, next.xp, next.ovr, JSON.stringify(next.stats), pos === 1 ? 1 : 0, pos <= 3 ? 1 : 0]
          );
          if (next.leveledUp) {
            levelUps.push({ cardId: c.card_id, name: c.name, level: next.level, ovr: next.ovr });
          }
        }
        await client.query('COMMIT');
        const w = wRes.rows[0];
        const cRes = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return {
          ok: true,
          wallet: { coins: Number(w.coins), pityCounter: Number(w.pity_counter), freePackLastDay: w.free_pack_last_day || '' },
          cards: cRes.rows.map(serializeCardRow),
          xpGained: xpGain,
          levelUps,
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async _settleAndSeedPgMarket() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // AI Scout bid on fair unbid player listings expiring within 15 min
        const soonRes = await client.query(
          `SELECT * FROM fgtm_market_listings
           WHERE status = 'active' AND is_ai_scout = FALSE AND highest_bidder_token IS NULL
             AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '15 minutes'
           FOR UPDATE`
        );
        for (const l of soonRes.rows) {
          const snap = l.card_snapshot;
          const band = getPriceBand(snap.rarity, snap.ovr, snap.level, snap.wins || 0, snap.podiums || 0);
          if (Number(l.start_price) <= Math.round(band.suggestedPrice * 1.15)) {
            await client.query(
              `UPDATE fgtm_market_listings
               SET current_bid = start_price, highest_bidder_token = 'ai_paddock_scout',
                   highest_bidder_name = 'AI Paddock Scout', bid_count = bid_count + 1
               WHERE listing_id = $1`,
              [l.listing_id]
            );
          }
        }
        // Settle expired listings
        const expRes = await client.query(
          `SELECT * FROM fgtm_market_listings WHERE status = 'active' AND expires_at <= NOW() FOR UPDATE`
        );
        for (const l of expRes.rows) {
          if (l.highest_bidder_token) {
            await client.query(
              `UPDATE fgtm_market_listings SET status = 'sold', settled_at = NOW() WHERE listing_id = $1`,
              [l.listing_id]
            );
            if (!l.is_ai_scout) {
              const payout = Math.round(Number(l.current_bid) * (1 - MARKET_TAX_PCT / 100));
              await client.query(
                `UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1`,
                [l.seller_token, payout]
              );
              await client.query(
                `UPDATE fgtm_player_cards SET owner_token = $2, equipped_slot = NULL, in_market = FALSE, updated_at = NOW() WHERE card_id = $1`,
                [l.card_id, l.highest_bidder_token]
              );
            } else {
              const snap = l.card_snapshot;
              const newId = `card_${crypto.randomBytes(6).toString('hex')}`;
              await client.query(
                `INSERT INTO fgtm_player_cards
                   (card_id, owner_token, template_id, name, country_flag, role, rarity, trait, ovr, level, xp, stats, equipped_slot, in_market, source, races, wins, podiums, trained_by)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NULL,FALSE,'market',$13,$14,$15,$16)`,
                [newId, l.highest_bidder_token, snap.templateId, snap.name, snap.countryFlag, snap.role, snap.rarity, snap.trait, snap.ovr, snap.level, snap.xp || 0, JSON.stringify(snap.stats), Number(snap.races || 0), Number(snap.wins || 0), Number(snap.podiums || 0), snap.trainedBy || null]
              );
            }
          } else {
            await client.query(
              `UPDATE fgtm_market_listings SET status = 'expired', settled_at = NOW() WHERE listing_id = $1`,
              [l.listing_id]
            );
            if (!l.is_ai_scout) {
              await client.query(
                `UPDATE fgtm_player_cards SET in_market = FALSE, updated_at = NOW() WHERE card_id = $1`,
                [l.card_id]
              );
            }
          }
        }
        // Maintain 12 active AI Scout listings
        const aiCntRes = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM fgtm_market_listings WHERE status = 'active' AND is_ai_scout = TRUE`
        );
        const need = Math.max(0, 12 - (aiCntRes.rows[0]?.cnt ?? 0));
        for (let i = 0; i < need; i++) {
          const seed = Math.floor(Math.random() * 1000) + i * 7;
          const sc = generateAiScoutCard(seed);
          const band = getPriceBand(sc.rarity, sc.ovr, sc.level, sc.wins || 0, sc.podiums || 0);
          const listingId = `lst_ai_${crypto.randomBytes(5).toString('hex')}`;
          const startPrice = Math.max(band.minPrice, Math.round((band.suggestedPrice * 0.85) / 10) * 10);
          const buyNowPrice = Math.min(band.maxPrice, Math.max(startPrice + 100, Math.round((band.suggestedPrice * 1.25) / 10) * 10));
          const durH = (i % 10) + 2;
          await client.query(
            `INSERT INTO fgtm_market_listings
               (listing_id, card_id, card_snapshot, seller_token, seller_name, is_ai_scout, start_price, buy_now_price, status, expires_at)
             VALUES ($1,$2,$3::jsonb,'ai_paddock_scout','Paddock Scout',TRUE,$4,$5,'active',NOW() + ($6 || ' hours')::interval)`,
            [listingId, sc.cardId, JSON.stringify(sc), startPrice, buyNowPrice, String(durH)]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async listMarketListings({ deviceToken, role = '', rarity = '', minOvr = 0, maxPrice = 0, tab = 'browse' }) {
      await this._settleAndSeedPgMarket();
      const { wallet } = await this.getOrInitWalletAndCards({ deviceToken });
      const res = await pool.query(
        `SELECT * FROM fgtm_market_listings WHERE status = 'active' ORDER BY expires_at ASC LIMIT 200`
      );
      let arr = res.rows;
      if (tab === 'mine') arr = arr.filter((l) => l.seller_token === deviceToken);
      else if (tab === 'bids') arr = arr.filter((l) => l.highest_bidder_token === deviceToken);
      else {
        if (role) arr = arr.filter((l) => l.card_snapshot.role === role);
        if (rarity) arr = arr.filter((l) => l.card_snapshot.rarity === rarity);
        if (minOvr > 0) arr = arr.filter((l) => Number(l.card_snapshot.ovr) >= minOvr);
        if (maxPrice > 0) arr = arr.filter((l) => Number(l.buy_now_price) <= maxPrice);
      }
      return { ok: true, listings: arr.slice(0, 60).map((r) => serializeListingRow(r, deviceToken)), wallet };
    },
    async createMarketListing({ deviceToken, sellerName, cardId, startPrice, buyNowPrice, durationHours = 6 }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const cRes = await client.query(
          'SELECT * FROM fgtm_player_cards WHERE card_id = $1 AND owner_token = $2 FOR UPDATE',
          [cardId, deviceToken]
        );
        const card = cRes.rows[0];
        if (!card) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Card not found' };
        }
        if (card.in_market) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Card already listed' };
        }
        if (card.equipped_slot) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Unequip card before selling' };
        }
        const band = getPriceBand(card.rarity, Number(card.ovr), Number(card.level), Number(card.wins || 0), Number(card.podiums || 0));
        const sPrice = Math.round(Number(startPrice));
        const bPrice = Math.round(Number(buyNowPrice));
        if (!Number.isFinite(sPrice) || sPrice < band.minPrice || sPrice > band.maxPrice) {
          await client.query('ROLLBACK');
          return { ok: false, error: `Start price must be ${band.minPrice}–${band.maxPrice} Coins` };
        }
        if (!Number.isFinite(bPrice) || bPrice < sPrice || bPrice > band.maxPrice) {
          await client.query('ROLLBACK');
          return { ok: false, error: `Buy Now must be ${sPrice}–${band.maxPrice} Coins` };
        }
        const durH = [1, 6, 12, 24].includes(Number(durationHours)) ? Number(durationHours) : 6;
        await client.query('UPDATE fgtm_player_cards SET in_market = TRUE, updated_at = NOW() WHERE card_id = $1', [cardId]);
        const listingId = `lst_${crypto.randomBytes(6).toString('hex')}`;
        const snap = serializeCardRow({ ...card, in_market: true });
        const ins = await client.query(
          `INSERT INTO fgtm_market_listings
             (listing_id, card_id, card_snapshot, seller_token, seller_name, is_ai_scout, start_price, buy_now_price, status, expires_at)
           VALUES ($1,$2,$3::jsonb,$4,$5,FALSE,$6,$7,'active',NOW() + ($8 || ' hours')::interval)
           RETURNING *`,
          [listingId, cardId, JSON.stringify(snap), deviceToken, sellerName || 'GT Racing', sPrice, bPrice, String(durH)]
        );
        await client.query('COMMIT');
        const allCards = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return { ok: true, listing: serializeListingRow(ins.rows[0], deviceToken), cards: allCards.rows.map(serializeCardRow) };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async cancelMarketListing({ deviceToken, listingId }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const lRes = await client.query('SELECT * FROM fgtm_market_listings WHERE listing_id = $1 FOR UPDATE', [listingId]);
        const l = lRes.rows[0];
        if (!l || l.status !== 'active') {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Listing not found' };
        }
        if (l.seller_token !== deviceToken) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Not your listing' };
        }
        if (l.highest_bidder_token) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Cannot cancel listing with active bids' };
        }
        await client.query(`UPDATE fgtm_market_listings SET status = 'cancelled', settled_at = NOW() WHERE listing_id = $1`, [listingId]);
        await client.query('UPDATE fgtm_player_cards SET in_market = FALSE, updated_at = NOW() WHERE card_id = $1', [l.card_id]);
        await client.query('COMMIT');
        const allCards = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return { ok: true, cards: allCards.rows.map(serializeCardRow) };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async placeMarketBid({ deviceToken, bidderName, listingId, amount }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const lRes = await client.query('SELECT * FROM fgtm_market_listings WHERE listing_id = $1 FOR UPDATE', [listingId]);
        const l = lRes.rows[0];
        if (!l || l.status !== 'active' || new Date(l.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Listing ended or not found' };
        }
        if (l.seller_token === deviceToken) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Cannot bid on your own listing' };
        }
        const startP = Number(l.start_price);
        const curB = l.current_bid === null ? null : Number(l.current_bid);
        const minBid = curB === null ? startP : curB + Math.max(20, Math.round(startP * 0.05));
        const cleanAmt = Math.round(Number(amount));
        if (!Number.isFinite(cleanAmt) || cleanAmt < minBid) {
          await client.query('ROLLBACK');
          return { ok: false, error: `Minimum bid is ${minBid} Coins` };
        }
        const wRes = await client.query('SELECT * FROM fgtm_wallets WHERE device_token = $1 FOR UPDATE', [deviceToken]);
        const w = wRes.rows[0];
        const refundSelf = l.highest_bidder_token === deviceToken ? (curB ?? 0) : 0;
        if (Number(w.coins) + refundSelf < cleanAmt) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Insufficient Pit Coins' };
        }
        if (l.highest_bidder_token && l.highest_bidder_token !== 'ai_paddock_scout') {
          await client.query('UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1', [l.highest_bidder_token, curB ?? 0]);
        }
        const nwRes = await client.query(
          'UPDATE fgtm_wallets SET coins = coins - $2, updated_at = NOW() WHERE device_token = $1 RETURNING *',
          [deviceToken, cleanAmt]
        );
        const updL = await client.query(
          `UPDATE fgtm_market_listings
           SET current_bid = $2, highest_bidder_token = $3, highest_bidder_name = $4, bid_count = bid_count + 1
           WHERE listing_id = $1 RETURNING *`,
          [listingId, cleanAmt, deviceToken, bidderName || 'GT Racing']
        );
        await client.query(
          `INSERT INTO fgtm_market_bids (listing_id, bidder_token, bidder_name, amount) VALUES ($1,$2,$3,$4)`,
          [listingId, deviceToken, bidderName || 'GT Racing', cleanAmt]
        );
        await client.query('COMMIT');
        const nw = nwRes.rows[0];
        return {
          ok: true,
          listing: serializeListingRow(updL.rows[0], deviceToken),
          wallet: { coins: Number(nw.coins), pityCounter: Number(nw.pity_counter), freePackLastDay: nw.free_pack_last_day || '' },
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async buyNowMarketListing({ deviceToken, buyerName, listingId }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const lRes = await client.query('SELECT * FROM fgtm_market_listings WHERE listing_id = $1 FOR UPDATE', [listingId]);
        const l = lRes.rows[0];
        if (!l || l.status !== 'active' || new Date(l.expires_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Listing already sold or expired' };
        }
        if (l.seller_token === deviceToken) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Cannot buy your own listing' };
        }
        const price = Number(l.buy_now_price);
        const curB = l.current_bid === null ? 0 : Number(l.current_bid);
        const wRes = await client.query('SELECT * FROM fgtm_wallets WHERE device_token = $1 FOR UPDATE', [deviceToken]);
        const w = wRes.rows[0];
        const refundSelf = l.highest_bidder_token === deviceToken ? curB : 0;
        if (Number(w.coins) + refundSelf < price) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Insufficient Pit Coins' };
        }
        if (l.highest_bidder_token && l.highest_bidder_token !== 'ai_paddock_scout') {
          await client.query('UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1', [l.highest_bidder_token, curB]);
        }
        const nwRes = await client.query(
          'UPDATE fgtm_wallets SET coins = coins - $2, updated_at = NOW() WHERE device_token = $1 RETURNING *',
          [deviceToken, price]
        );
        await client.query(
          `UPDATE fgtm_market_listings SET status = 'sold', settled_at = NOW(), highest_bidder_token = $2, highest_bidder_name = $3 WHERE listing_id = $1`,
          [listingId, deviceToken, buyerName || 'GT Racing']
        );
        let boughtCard;
        if (l.is_ai_scout) {
          const snap = l.card_snapshot;
          const newId = `card_${crypto.randomBytes(6).toString('hex')}`;
          const ins = await client.query(
            `INSERT INTO fgtm_player_cards
               (card_id, owner_token, template_id, name, country_flag, role, rarity, trait, ovr, level, xp, stats, equipped_slot, in_market, source, races, wins, podiums, trained_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NULL,FALSE,'market',$13,$14,$15,$16)
             RETURNING *`,
            [newId, deviceToken, snap.templateId, snap.name, snap.countryFlag, snap.role, snap.rarity, snap.trait, snap.ovr, snap.level, snap.xp || 0, JSON.stringify(snap.stats), Number(snap.races || 0), Number(snap.wins || 0), Number(snap.podiums || 0), snap.trainedBy || null]
          );
          boughtCard = serializeCardRow(ins.rows[0]);
        } else {
          const payout = Math.round(price * (1 - MARKET_TAX_PCT / 100));
          await client.query(
            'UPDATE fgtm_wallets SET coins = coins + $2, updated_at = NOW() WHERE device_token = $1',
            [l.seller_token, payout]
          );
          const updC = await client.query(
            'UPDATE fgtm_player_cards SET owner_token = $2, equipped_slot = NULL, in_market = FALSE, updated_at = NOW() WHERE card_id = $1 RETURNING *',
            [l.card_id, deviceToken]
          );
          boughtCard = updC.rows[0] ? serializeCardRow(updC.rows[0]) : undefined;
        }
        await client.query('COMMIT');
        const nw = nwRes.rows[0];
        const allCards = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return {
          ok: true,
          wallet: { coins: Number(nw.coins), pityCounter: Number(nw.pity_counter), freePackLastDay: nw.free_pack_last_day || '' },
          card: boughtCard,
          cards: allCards.rows.map(serializeCardRow),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async registerPushToken({ deviceToken, pushToken, platform = 'unknown', locale = 'en' }) {
      await pool.query(
        `INSERT INTO fgtm_push_tokens (device_token, push_token, platform, locale, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (device_token) DO UPDATE
           SET push_token = EXCLUDED.push_token, platform = EXCLUDED.platform, locale = EXCLUDED.locale, updated_at = NOW()`,
        [deviceToken, pushToken, platform, locale]
      );
      return { ok: true };
    },
    async getPushTokensSummary() {
      const res = await pool.query('SELECT push_token, platform, locale FROM fgtm_push_tokens');
      return {
        count: res.rows.length,
        tokens: res.rows.map((r) => ({ pushToken: r.push_token, platform: r.platform, locale: r.locale })),
      };
    },
    async mintCareerDriverCard({ deviceToken, seasonKey, card }) {
      await this.getOrInitWalletAndCards({ deviceToken });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingSeason = await client.query(
          'SELECT card_id FROM fgtm_career_mints WHERE device_token = $1 AND season_key = $2',
          [deviceToken, seasonKey]
        );
        if (existingSeason.rows.length > 0) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Already exported a driver this career season' };
        }
        const recent = await client.query(
          `SELECT 1 FROM fgtm_career_mints WHERE device_token = $1 AND created_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
          [deviceToken]
        );
        if (recent.rows.length > 0) {
          await client.query('ROLLBACK');
          return { ok: false, error: 'Career export cooldown: 1 driver per 24 hours' };
        }
        const ins = await client.query(
          `INSERT INTO fgtm_player_cards
             (card_id, owner_token, template_id, name, country_flag, role, rarity, trait, ovr, level, xp, stats, equipped_slot, in_market, source, races, wins, podiums, trained_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NULL,FALSE,'career_academy',$13,$14,$15,$16)
           RETURNING *`,
          [
            card.cardId,
            deviceToken,
            card.templateId,
            card.name,
            card.countryFlag,
            card.role,
            card.rarity,
            card.trait,
            card.ovr,
            card.level,
            card.xp || 0,
            JSON.stringify(card.stats),
            Number(card.races || 0),
            Number(card.wins || 0),
            Number(card.podiums || 0),
            card.trainedBy || null,
          ]
        );
        await client.query(
          'INSERT INTO fgtm_career_mints (device_token, season_key, card_id) VALUES ($1,$2,$3)',
          [deviceToken, seasonKey, card.cardId]
        );
        await client.query('COMMIT');
        const allCards = await pool.query('SELECT * FROM fgtm_player_cards WHERE owner_token = $1 ORDER BY ovr DESC', [deviceToken]);
        return { ok: true, card: serializeCardRow(ins.rows[0]), cards: allCards.rows.map(serializeCardRow) };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async createSupportTicket({ deviceToken, teamName, category, email, message, appVersion, platform, lang }) {
      const ticketId = `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const res = await pool.query(
        `INSERT INTO fgtm_support_tickets
           (ticket_id, device_token, team_name, category, email, message, app_version, platform, lang, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'open')
         RETURNING ticket_id, device_token, team_name, category, email, message, app_version, platform, lang, status, created_at`,
        [
          ticketId,
          deviceToken || 'anonymous',
          teamName || null,
          category || 'other',
          email || null,
          message,
          appVersion || null,
          platform || null,
          lang || 'en',
        ]
      );
      const r = res.rows[0];
      return {
        ticketId: r.ticket_id,
        deviceToken: r.device_token,
        teamName: r.team_name,
        category: r.category,
        email: r.email,
        message: r.message,
        appVersion: r.app_version,
        platform: r.platform,
        lang: r.lang,
        status: r.status,
        createdAtIso: new Date(r.created_at).toISOString(),
      };
    },
    async listSupportTickets(limit = 50) {
      const res = await pool.query(
        `SELECT ticket_id, device_token, team_name, category, email, message, app_version, platform, lang, status, created_at
         FROM fgtm_support_tickets
         ORDER BY created_at DESC
         LIMIT $1`,
        [Math.max(1, Math.min(200, Number(limit) || 50))]
      );
      return res.rows.map((r) => ({
        ticketId: r.ticket_id,
        deviceToken: r.device_token,
        teamName: r.team_name,
        category: r.category,
        email: r.email,
        message: r.message,
        appVersion: r.app_version,
        platform: r.platform,
        lang: r.lang,
        status: r.status,
        createdAtIso: new Date(r.created_at).toISOString(),
      }));
    },
    async getOpsSummary(weekKey) {
      const [pushRes, supRes, propRes, globRes, wkRes, mktRes] = await Promise.all([
        pool.query('SELECT COUNT(*)::int AS cnt FROM fgtm_push_tokens'),
        pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'open')::int AS open_cnt FROM fgtm_support_tickets`),
        pool.query(`SELECT COUNT(*)::int AS cnt FROM fgtm_ai_proposals WHERE status = 'pending'`),
        pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE races_played > 0)::int AS active_cnt FROM fgtm_global_leaderboard`),
        pool.query('SELECT COUNT(*)::int AS cnt FROM fgtm_weekly_leaderboard WHERE week_key = $1', [weekKey]),
        pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE bid_count > 0)::int AS bid_cnt FROM fgtm_market_listings WHERE status = 'active' AND expires_at > NOW()`),
      ]);
      return {
        pushDevices: pushRes.rows[0]?.cnt ?? 0,
        openSupportTickets: supRes.rows[0]?.open_cnt ?? 0,
        totalSupportTickets: supRes.rows[0]?.total ?? 0,
        pendingProposals: propRes.rows[0]?.cnt ?? 0,
        globalTotal: globRes.rows[0]?.total ?? 0,
        globalActiveRacers: globRes.rows[0]?.active_cnt ?? 0,
        weeklyPlayers: wkRes.rows[0]?.cnt ?? 0,
        activeMarketListings: mktRes.rows[0]?.total ?? 0,
        activeMarketBids: mktRes.rows[0]?.bid_cnt ?? 0,
      };
    },
    async updateSupportTicketStatus(ticketId, status) {
      const res = await pool.query(
        `UPDATE fgtm_support_tickets
         SET status = $2
         WHERE ticket_id = $1
         RETURNING ticket_id, device_token, team_name, category, email, message, app_version, platform, lang, status, created_at`,
        [ticketId, status]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        ticketId: r.ticket_id,
        deviceToken: r.device_token,
        teamName: r.team_name,
        category: r.category,
        email: r.email,
        message: r.message,
        appVersion: r.app_version,
        platform: r.platform,
        lang: r.lang,
        status: r.status,
        createdAtIso: new Date(r.created_at).toISOString(),
      };
    },
  };
}

export function createLiveOpsDb() {
  const url = process.env.DATABASE_URL;
  if (url && url.trim()) {
    return createPostgresDb(url.trim());
  }
  return createMemoryDb();
}
