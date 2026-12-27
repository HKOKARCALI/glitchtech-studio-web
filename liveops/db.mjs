import pg from 'pg';

const { Pool } = pg;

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
`;

export function createMemoryDb() {
  const config = new Map();
  const leaderboard = new Map(); // `${weekKey}::${deviceToken}` -> row
  const saves = new Map(); // deviceToken -> row
  const telemetry = [];
  const proposals = [];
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
  };
}

export function createLiveOpsDb() {
  const url = process.env.DATABASE_URL;
  if (url && url.trim()) {
    return createPostgresDb(url.trim());
  }
  return createMemoryDb();
}
