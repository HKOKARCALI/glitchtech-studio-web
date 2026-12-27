import pg from 'pg';
import { LEAGUE_TIERS } from './guardrails.mjs';

const { Pool } = pg;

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

  const sanitizePit = (ms) => {
    const n = Number(ms);
    return Number.isFinite(n) && n >= 1500 && n <= 20000 ? Math.round(n) : null;
  };
  const sortGlobal = (rows) =>
    rows.slice().sort((a, b) => {
      if (b.global_points !== a.global_points) return b.global_points - a.global_points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.podiums !== a.podiums) return b.podiums - a.podiums;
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
                ROW_NUMBER() OVER (ORDER BY global_points DESC, wins DESC, podiums DESC, best_pit_ms ASC NULLS LAST, updated_at ASC) AS rank
         FROM fgtm_global_leaderboard
         ORDER BY global_points DESC, wins DESC, podiums DESC, best_pit_ms ASC NULLS LAST, updated_at ASC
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
                    ROW_NUMBER() OVER (ORDER BY global_points DESC, wins DESC, podiums DESC, best_pit_ms ASC NULLS LAST, updated_at ASC) AS rank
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
  };
}

export function createLiveOpsDb() {
  const url = process.env.DATABASE_URL;
  if (url && url.trim()) {
    return createPostgresDb(url.trim());
  }
  return createMemoryDb();
}
