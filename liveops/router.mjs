import crypto from 'node:crypto';
import {
  DEFAULT_BALANCE_TUNING,
  checkRateLimit,
  clampBalanceTuning,
  hasForbiddenTerm,
  sanitizeText,
  validateDeviceToken,
  validateFriendRoomCreate,
  validateFriendScoreSubmit,
  validateLeaderboardSubmission,
  validateRoomCode,
  validateWeekKey,
} from './guardrails.mjs';
import {
  ensureDailyAndWeeklyContent,
  getAiProviderStatus,
  getIsoWeekKey,
  getUtcDayKey,
  runTelemetryAnalyst,
} from './aiGenerator.mjs';

const MAX_BODY_BYTES = 128 * 1024;

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-device-token, x-admin-key');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(res, statusCode, data) {
  setCorsHeaders(res);
  const buf = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': buf.byteLength,
  });
  res.end(buf);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function verifyAdminKey(req) {
  const configured = process.env.FGTM_ADMIN_KEY?.trim();
  if (!configured) return false;
  const provided = String(req.headers['x-admin-key'] || '').trim();
  if (!provided) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getPreviousWeekKey(now = new Date()) {
  return getIsoWeekKey(new Date(now.getTime() - 7 * 86400_000));
}

function generateTransferCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function getTierBadge(percentile) {
  if (percentile === null || percentile === undefined) return 'UNRANKED';
  if (percentile <= 5) return 'GT LEGEND';
  if (percentile <= 15) return 'PLATINUM WALL';
  if (percentile <= 40) return 'PODIUM TIER';
  return 'CONTENDER';
}

export function createLiveOpsRouter(db) {
  return async function handleLiveOpsRequest(req, res, parsedUrl) {
    const pathname = parsedUrl.pathname.endsWith('/') && parsedUrl.pathname.length > 1
      ? parsedUrl.pathname.slice(0, -1)
      : parsedUrl.pathname;

    if (!pathname.startsWith('/api/fgtm')) return false;

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return true;
    }

    try {
      // GET /api/fgtm/health
      if (req.method === 'GET' && pathname === '/api/fgtm/health') {
        let dbStatus = 'disconnected';
        try {
          await db.ping();
          dbStatus = db.mode === 'postgres' ? 'connected' : 'memory';
        } catch {
          dbStatus = 'error';
        }
        sendJson(res, 200, {
          ok: true,
          service: 'fgtm-liveops',
          db: dbStatus,
          ai: getAiProviderStatus(),
          weekKey: getIsoWeekKey(),
          dayKey: getUtcDayKey(),
        });
        return true;
      }

      // GET /api/fgtm/config
      if (req.method === 'GET' && pathname === '/api/fgtm/config') {
        const now = new Date();
        const { weekKey, dayKey, weeklyRow, dailyRow } = await ensureDailyAndWeeklyContent(db, { now });
        const tuningRow = await db.getConfig('balance_tuning');
        const balanceTuning = clampBalanceTuning(tuningRow?.payload ?? DEFAULT_BALANCE_TUNING);

        const nextMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const daysToMon = (8 - (nextMonday.getUTCDay() || 7)) % 7 || 7;
        nextMonday.setUTCDate(nextMonday.getUTCDate() + daysToMon);

        sendJson(res, 200, {
          ok: true,
          weekKey,
          dayKey,
          weekEndsAtIso: nextMonday.toISOString(),
          balanceTuning,
          weeklyCrisis: weeklyRow?.payload ?? null,
          dailyNews: dailyRow?.payload?.dailyNews ?? [],
          dailyDilemmas: dailyRow?.payload?.dailyDilemmas ?? [],
          dailyShopShowcase: dailyRow?.payload?.dailyShopShowcase ?? [],
          paddockPassSeason: {
            id: '2026-S01',
            titleEn: 'GT WORLD TOUR',
            titleTr: 'GT DÜNYA TURU',
            maxTier: 30,
          },
          ai: getAiProviderStatus(),
          source: {
            weekly: weeklyRow?.source ?? 'seed',
            daily: dailyRow?.source ?? 'seed',
            tuning: tuningRow?.source ?? 'seed',
          },
        });
        return true;
      }

      // POST /api/fgtm/weekly/submit
      if (req.method === 'POST' && pathname === '/api/fgtm/weekly/submit') {
        const body = await readJsonBody(req);
        const parsed = validateLeaderboardSubmission(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error });
          return true;
        }
        if (!checkRateLimit(`lb:${parsed.data.deviceToken}`, 20)) {
          sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
          return true;
        }
        const stats = await db.upsertWeeklyScore(parsed.data);
        sendJson(res, 200, {
          ok: true,
          weekKey: parsed.data.weekKey,
          rank: stats.rank,
          totalPlayers: stats.totalPlayers,
          percentile: stats.percentile,
          tierBadge: getTierBadge(stats.percentile),
          entry: stats.entry,
        });
        return true;
      }

      // GET /api/fgtm/weekly/leaderboard
      if (req.method === 'GET' && pathname === '/api/fgtm/weekly/leaderboard') {
        const reqWeek = validateWeekKey(parsedUrl.searchParams.get('weekKey') || '') || getIsoWeekKey();
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        const board = await db.getWeeklyLeaderboard(reqWeek, deviceToken, 50);
        const prevKey = getPreviousWeekKey();
        const previousWeek = deviceToken
          ? await db.getPlayerWeeklyRank(prevKey, deviceToken)
          : null;
        sendJson(res, 200, {
          ok: true,
          ...board,
          tierBadge: getTierBadge(board.percentile),
          previousWeek: previousWeek?.rank
            ? { weekKey: prevKey, ...previousWeek, tierBadge: getTierBadge(previousWeek.percentile) }
            : null,
        });
        return true;
      }

      // Cloud Save: PUT / GET / DELETE /api/fgtm/save
      if (pathname === '/api/fgtm/save') {
        const deviceToken = validateDeviceToken(String(req.headers['x-device-token'] || ''));
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Missing or invalid x-device-token header' });
          return true;
        }

        if (req.method === 'PUT') {
          if (!checkRateLimit(`save:${deviceToken}`, 60)) {
            sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
            return true;
          }
          const body = await readJsonBody(req);
          if (!body || typeof body !== 'object' || !body.payload || typeof body.payload !== 'object') {
            sendJson(res, 400, { ok: false, error: 'Missing save payload' });
            return true;
          }
          const saved = await db.upsertCloudSave(deviceToken, body.payload);
          sendJson(res, 200, { ok: true, updatedAt: saved.updatedAt });
          return true;
        }

        if (req.method === 'GET') {
          const saved = await db.getCloudSave(deviceToken);
          if (!saved) {
            sendJson(res, 404, { ok: false, error: 'No cloud save found' });
            return true;
          }
          sendJson(res, 200, { ok: true, payload: saved.payload, updatedAt: saved.updatedAt });
          return true;
        }

        if (req.method === 'DELETE') {
          const deleted = await db.deleteCloudSave(deviceToken);
          sendJson(res, 200, { ok: true, deleted });
          return true;
        }
      }

      // POST /api/fgtm/save/transfer-code
      if (req.method === 'POST' && pathname === '/api/fgtm/save/transfer-code') {
        const deviceToken = validateDeviceToken(String(req.headers['x-device-token'] || ''));
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Missing or invalid x-device-token header' });
          return true;
        }
        const code = generateTransferCode();
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        const ok = await db.setTransferCode(deviceToken, code, expiresAt);
        if (!ok) {
          sendJson(res, 404, { ok: false, error: 'Sync your save before generating a transfer code' });
          return true;
        }
        sendJson(res, 200, { ok: true, transferCode: code, expiresAt });
        return true;
      }

      // POST /api/fgtm/save/redeem
      if (req.method === 'POST' && pathname === '/api/fgtm/save/redeem') {
        const deviceToken = validateDeviceToken(String(req.headers['x-device-token'] || ''));
        const body = await readJsonBody(req);
        const code = String(body?.transferCode || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{6}$/.test(code)) {
          sendJson(res, 400, { ok: false, error: 'Invalid transfer code format' });
          return true;
        }
        const redeemed = await db.redeemTransferCode(code, deviceToken);
        if (!redeemed) {
          sendJson(res, 404, { ok: false, error: 'Transfer code not found or expired' });
          return true;
        }
        sendJson(res, 200, { ok: true, payload: redeemed.payload, updatedAt: redeemed.updatedAt });
        return true;
      }

      // POST /api/fgtm/telemetry
      if (req.method === 'POST' && pathname === '/api/fgtm/telemetry') {
        const body = await readJsonBody(req);
        const rawEvents = Array.isArray(body?.events)
          ? body.events
          : body?.eventName
            ? [body]
            : [];
        const events = rawEvents
          .slice(0, 25)
          .map((ev) => ({
            deviceToken: validateDeviceToken(String(ev?.deviceToken || req.headers['x-device-token'] || '')),
            eventName: sanitizeText(String(ev?.eventName || ''), 48),
            payload: ev?.payload && typeof ev.payload === 'object' ? ev.payload : {},
          }))
          .filter((ev) => ev.eventName.length > 0);
        if (!events.length) {
          sendJson(res, 400, { ok: false, error: 'No valid telemetry events' });
          return true;
        }
        const count = await db.insertTelemetryEvents(events);
        sendJson(res, 200, { ok: true, accepted: count });
        return true;
      }

      // ==================== FRIEND DUEL & PRIVATE LEAGUE ====================
      if (req.method === 'POST' && pathname === '/api/fgtm/friends/rooms') {
        const body = await readJsonBody(req);
        const parsed = validateFriendRoomCreate(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error });
          return true;
        }
        if (!checkRateLimit(`room:${parsed.data.hostToken}`, 15)) {
          sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
          return true;
        }
        let roomCode = generateTransferCode();
        for (let i = 0; i < 4; i++) {
          const exists = await db.getFriendRoom(roomCode);
          if (!exists) break;
          roomCode = generateTransferCode();
        }
        await db.createFriendRoom({ roomCode, ...parsed.data });
        const room = await db.getFriendRoom(roomCode);
        sendJson(res, 200, { ok: true, room });
        return true;
      }

      const roomGetMatch = pathname.match(/^\/api\/fgtm\/friends\/rooms\/([A-Za-z0-9]{6})$/);
      if (req.method === 'GET' && roomGetMatch) {
        const code = validateRoomCode(roomGetMatch[1]);
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (!code) {
          sendJson(res, 400, { ok: false, error: 'Invalid room code' });
          return true;
        }
        const room = await db.getFriendRoom(code);
        if (!room) {
          sendJson(res, 404, { ok: false, error: 'Room not found' });
          return true;
        }
        sendJson(res, 200, {
          ok: true,
          room: {
            ...room,
            standings: room.standings.map((s) => ({
              rank: s.rank,
              teamName: s.teamName,
              countryFlag: s.countryFlag,
              totalPoints: s.totalPoints,
              roundsPlayed: s.roundsPlayed,
              bestPos: s.bestPos,
              totalTimeMs: s.totalTimeMs,
              bestPitMs: s.bestPitMs,
              lastStrategy: s.lastStrategy,
              isYou: Boolean(deviceToken && s.deviceToken === deviceToken),
            })),
            entries: room.entries.map((e) => ({
              roundIndex: e.roundIndex,
              teamName: e.teamName,
              countryFlag: e.countryFlag,
              bestPos: e.bestPos,
              points: e.points,
              totalTimeMs: e.totalTimeMs,
              bestPitMs: e.bestPitMs,
              strategySummary: e.strategySummary,
              isYou: Boolean(deviceToken && e.deviceToken === deviceToken),
            })),
          },
        });
        return true;
      }

      const roomSubmitMatch = pathname.match(/^\/api\/fgtm\/friends\/rooms\/([A-Za-z0-9]{6})\/submit$/);
      if (req.method === 'POST' && roomSubmitMatch) {
        const code = validateRoomCode(roomSubmitMatch[1]);
        if (!code) {
          sendJson(res, 400, { ok: false, error: 'Invalid room code' });
          return true;
        }
        const existing = await db.getFriendRoom(code);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: 'Room not found' });
          return true;
        }
        const body = await readJsonBody(req);
        const parsed = validateFriendScoreSubmit(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error });
          return true;
        }
        const updated = await db.upsertFriendEntry({ roomCode: code, ...parsed.data });
        const myRow = updated.standings.find((s) => s.deviceToken === parsed.data.deviceToken);
        sendJson(res, 200, {
          ok: true,
          rank: myRow?.rank ?? 1,
          totalPlayers: updated.standings.length,
          room: {
            ...updated,
            standings: updated.standings.map((s) => ({
              rank: s.rank,
              teamName: s.teamName,
              countryFlag: s.countryFlag,
              totalPoints: s.totalPoints,
              roundsPlayed: s.roundsPlayed,
              bestPos: s.bestPos,
              totalTimeMs: s.totalTimeMs,
              bestPitMs: s.bestPitMs,
              lastStrategy: s.lastStrategy,
              isYou: s.deviceToken === parsed.data.deviceToken,
            })),
            entries: updated.entries.map((e) => ({
              roundIndex: e.roundIndex,
              teamName: e.teamName,
              countryFlag: e.countryFlag,
              bestPos: e.bestPos,
              points: e.points,
              totalTimeMs: e.totalTimeMs,
              bestPitMs: e.bestPitMs,
              strategySummary: e.strategySummary,
              isYou: e.deviceToken === parsed.data.deviceToken,
            })),
          },
        });
        return true;
      }

      // ==================== WEEKLY PROMOTION / RELEGATION LEAGUES ====================
      if (req.method === 'GET' && pathname === '/api/fgtm/league/me') {
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Missing or invalid deviceToken' });
          return true;
        }
        const teamName = sanitizeText(parsedUrl.searchParams.get('teamName') || 'GT Racing', 24);
        const countryFlag = sanitizeText(parsedUrl.searchParams.get('countryFlag') || '🏁', 12) || '🏁';
        const data = await db.getOrEnrollWeeklyLeague({
          weekKey: getIsoWeekKey(),
          prevWeekKey: getPreviousWeekKey(),
          deviceToken,
          teamName,
          countryFlag,
        });
        sendJson(res, 200, { ok: true, ...data });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/league/points') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' });
          return true;
        }
        const pointsDelta = Math.max(0, Math.min(40, Math.round(Number(body?.pointsDelta || 0))));
        const bestPos = body?.bestPos ? Math.max(1, Math.min(20, Math.round(Number(body.bestPos)))) : null;
        const pitRaw = Number(body?.bestPitMs);
        const bestPitMs = Number.isFinite(pitRaw) && pitRaw >= 1500 && pitRaw <= 20000 ? Math.round(pitRaw) : null;
        const teamName = sanitizeText(body?.teamName || 'GT Racing', 24);
        const countryFlag = sanitizeText(body?.countryFlag || '🏁', 12) || '🏁';
        const data = await db.addWeeklyLeaguePoints({
          weekKey: getIsoWeekKey(),
          prevWeekKey: getPreviousWeekKey(),
          deviceToken,
          teamName,
          countryFlag,
          pointsDelta,
          bestPos,
          bestPitMs,
        });
        sendJson(res, 200, { ok: true, ...data });
        return true;
      }

      // ==================== ALL-PLAYERS GLOBAL LEADERBOARD ====================
      if (req.method === 'POST' && pathname === '/api/fgtm/global/register') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' });
          return true;
        }
        if (!checkRateLimit(`globalreg:${deviceToken}`, 30)) {
          sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
          return true;
        }
        const teamName = sanitizeText(body?.teamName || 'GT Racing', 24) || 'GT Racing';
        if (hasForbiddenTerm(teamName)) {
          sendJson(res, 400, { ok: false, error: 'Invalid team name' });
          return true;
        }
        const countryFlag = sanitizeText(body?.countryFlag || '🏁', 12) || '🏁';
        const leagueTier = Math.max(0, Math.min(4, Math.floor(Number(body?.leagueTier || 0))));
        const seedPoints = Math.max(0, Math.min(250, Math.round(Number(body?.seedPoints || 0))));
        const seedRaces = Math.max(0, Math.min(25, Math.round(Number(body?.seedRaces || 0))));
        const pitRaw = Number(body?.bestPitMs);
        const bestPitMs = Number.isFinite(pitRaw) && pitRaw >= 1500 && pitRaw <= 20000 ? Math.round(pitRaw) : null;
        const board = await db.registerGlobalPlayer({
          deviceToken,
          teamName,
          countryFlag,
          leagueTier,
          seedPoints,
          seedRaces,
          bestPitMs,
        });
        sendJson(res, 200, {
          ok: true,
          rank: board.playerEntry?.rank ?? 1,
          totalPlayers: board.totalPlayers,
          percentile: board.percentile,
          tierBadge: getTierBadge(board.percentile),
          entry: board.playerEntry,
        });
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/fgtm/global/leaderboard') {
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (deviceToken) {
          const rawName = parsedUrl.searchParams.get('teamName');
          const safeName = rawName ? sanitizeText(rawName, 24) : '';
          const teamName = safeName && !hasForbiddenTerm(safeName) ? safeName : 'GT Racing';
          const countryFlag = sanitizeText(parsedUrl.searchParams.get('countryFlag') || '🏁', 12) || '🏁';
          const leagueTier = Math.max(0, Math.min(4, Math.floor(Number(parsedUrl.searchParams.get('leagueTier') || 0))));
          const seedPoints = Math.max(0, Math.min(250, Math.round(Number(parsedUrl.searchParams.get('seedPoints') || 0))));
          const seedRaces = Math.max(0, Math.min(25, Math.round(Number(parsedUrl.searchParams.get('seedRaces') || 0))));
          const pitRaw = Number(parsedUrl.searchParams.get('bestPitMs'));
          const bestPitMs = Number.isFinite(pitRaw) && pitRaw >= 1500 && pitRaw <= 20000 ? Math.round(pitRaw) : null;
          await db.registerGlobalPlayer({
            deviceToken,
            teamName,
            countryFlag,
            leagueTier,
            seedPoints,
            seedRaces,
            bestPitMs,
          });
        }
        const board = await db.getGlobalLeaderboard(deviceToken || null, 100);
        sendJson(res, 200, {
          ok: true,
          ...board,
          tierBadge: getTierBadge(board.percentile),
        });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/league/claim-settlement') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' });
          return true;
        }
        const settled = await db.claimLeagueSettlement(deviceToken);
        if (!settled) {
          sendJson(res, 404, { ok: false, error: 'No pending settlement' });
          return true;
        }
        sendJson(res, 200, { ok: true, settlement: settled });
        return true;
      }

      // Admin endpoints
      if (pathname.startsWith('/api/fgtm/admin/')) {
        if (!verifyAdminKey(req)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return true;
        }

        if (req.method === 'POST' && pathname === '/api/fgtm/admin/run-liveops') {
          const content = await ensureDailyAndWeeklyContent(db, { force: true });
          const proposal = await runTelemetryAnalyst(db);
          sendJson(res, 200, {
            ok: true,
            weekKey: content.weekKey,
            dayKey: content.dayKey,
            sources: {
              weekly: content.weeklyRow?.source,
              daily: content.dailyRow?.source,
            },
            proposal,
          });
          return true;
        }

        if (req.method === 'GET' && pathname === '/api/fgtm/admin/proposals') {
          const proposals = await db.listProposals(20);
          sendJson(res, 200, { ok: true, proposals });
          return true;
        }

        const approveMatch = pathname.match(/^\/api\/fgtm\/admin\/proposals\/(\d+)\/approve$/);
        if (req.method === 'POST' && approveMatch) {
          const id = Number(approveMatch[1]);
          const proposal = await db.getProposalById(id);
          if (!proposal) {
            sendJson(res, 404, { ok: false, error: 'Proposal not found' });
            return true;
          }
          const clamped = clampBalanceTuning(proposal.proposed_tuning);
          await db.setConfig('balance_tuning', clamped, 'ai_approved');
          const updated = await db.markProposalApplied(id);
          sendJson(res, 200, { ok: true, proposal: updated, balanceTuning: clamped });
          return true;
        }
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
      return true;
    } catch (err) {
      if (err?.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'Payload too large (max 128 KB)' });
        return true;
      }
      if (err?.message === 'INVALID_JSON') {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
        return true;
      }
      console.error('[fgtm-liveops] error:', err);
      sendJson(res, 500, { ok: false, error: 'Internal server error' });
      return true;
    }
  };
}
