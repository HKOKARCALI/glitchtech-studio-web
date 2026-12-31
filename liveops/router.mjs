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
import { DEFAULT_ANNOUNCEMENTS, MARKET_TAX_PCT, PACK_DEFS, PITY_THRESHOLD, buildCareerMintedCard } from './cardCatalog.mjs';
import { DEFAULT_MONETIZATION_CONFIG, sanitizeMonetizationConfig } from './monetizationConfig.mjs';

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
        let pushDevices = 0;
        try {
          await db.ping();
          dbStatus = db.mode === 'postgres' ? 'connected' : 'memory';
          const ps = await db.getPushTokensSummary();
          pushDevices = ps.count;
        } catch {
          dbStatus = 'error';
        }
        sendJson(res, 200, {
          ok: true,
          service: 'fgtm-liveops',
          db: dbStatus,
          ai: getAiProviderStatus(),
          pushDevices,
          weekKey: getIsoWeekKey(),
          dayKey: getUtcDayKey(),
        });
        return true;
      }

      // GET /api/fgtm/ops/summary (non-PII aggregate metrics for daily monitoring)
      if (req.method === 'GET' && pathname === '/api/fgtm/ops/summary') {
        const weekKey = getIsoWeekKey();
        let dbStatus = 'disconnected';
        let summary = null;
        try {
          await db.ping();
          dbStatus = db.mode === 'postgres' ? 'connected' : 'memory';
          summary = await db.getOpsSummary(weekKey);
        } catch {
          dbStatus = 'error';
        }
        sendJson(res, dbStatus === 'error' ? 500 : 200, {
          ok: dbStatus !== 'error',
          db: dbStatus,
          ai: getAiProviderStatus(),
          weekKey,
          dayKey: getUtcDayKey(),
          ...(summary ?? {}),
        });
        return true;
      }

      // GET /api/fgtm/monetization-config
      if (req.method === 'GET' && pathname === '/api/fgtm/monetization-config') {
        const monRow = await db.getConfig('monetization_config');
        const monetizationConfig = sanitizeMonetizationConfig(monRow?.payload ?? DEFAULT_MONETIZATION_CONFIG);
        sendJson(res, 200, {
          ok: true,
          monetizationConfig,
          source: monRow?.source ?? 'default',
        });
        return true;
      }

      // GET /api/fgtm/config
      if (req.method === 'GET' && pathname === '/api/fgtm/config') {
        const now = new Date();
        const { weekKey, dayKey, weeklyRow, dailyRow } = await ensureDailyAndWeeklyContent(db, { now });
        const tuningRow = await db.getConfig('balance_tuning');
        const balanceTuning = clampBalanceTuning(tuningRow?.payload ?? DEFAULT_BALANCE_TUNING);
        const monRow = await db.getConfig('monetization_config');
        const monetizationConfig = sanitizeMonetizationConfig(monRow?.payload ?? DEFAULT_MONETIZATION_CONFIG);
        const annRow = await db.getConfig('announcements');
        const allAnnouncements = Array.isArray(annRow?.payload) && annRow.payload.length > 0
          ? annRow.payload
          : DEFAULT_ANNOUNCEMENTS;
        const nowMs = now.getTime();
        const announcements = allAnnouncements
          .filter((a) => a && a.active !== false && (!a.expiresAtIso || new Date(a.expiresAtIso).getTime() > nowMs))
          .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));

        const nextMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const daysToMon = (8 - (nextMonday.getUTCDay() || 7)) % 7 || 7;
        nextMonday.setUTCDate(nextMonday.getUTCDate() + daysToMon);

        sendJson(res, 200, {
          ok: true,
          weekKey,
          dayKey,
          weekEndsAtIso: nextMonday.toISOString(),
          balanceTuning,
          monetizationConfig,
          weeklyCrisis: weeklyRow?.payload ?? null,
          dailyNews: dailyRow?.payload?.dailyNews ?? [],
          dailyDilemmas: dailyRow?.payload?.dailyDilemmas ?? [],
          dailyShopShowcase: dailyRow?.payload?.dailyShopShowcase ?? [],
          announcements,
          packCatalog: PACK_DEFS,
          marketTaxPct: MARKET_TAX_PCT,
          pityThreshold: PITY_THRESHOLD,
          paddockPassSeason: (() => {
            const now = new Date();
            const yr = now.getUTCFullYear();
            const mIdx = now.getUTCMonth();
            const themes = [
              ['WINTER TEST SERIES', 'KIŞ TEST SERİSİ'],
              ['TURBO PRE-SEASON', 'TURBO SEZON ÖNCESİ'],
              ['SEASON OPENER TOUR', 'SEZON AÇILIŞ TURU'],
              ['SPRING GRAND PRIX', 'BAHAR GRAND PRIX'],
              ['MONTE CARLO NIGHTS', 'RİVİERA GECELERİ'],
              ['SUMMER SPRINT CUP', 'YAZ SPRINT KUPASI'],
              ['CLASSIC HERITAGE', 'KLASİK MİRAS'],
              ['HIGH-SPEED CHASE', 'YÜKSEK HIZ TAKİBİ'],
              ['AUTUMN SHOWDOWN', 'SONBAHAR HESAPLAŞMASI'],
              ['CHAMPIONSHIP PUSH', 'ŞAMPİYONLUK HAMLESİ'],
              ['FINAL LAP THRILLER', 'SON TUR HEYECANI'],
              ['GT WORLD FINALE', 'GT DÜNYA FİNALİ'],
            ];
            const [titleEn, titleTr] = themes[mIdx] || themes[0];
            return {
              id: `${yr}-${String(mIdx + 1).padStart(2, '0')}`,
              titleEn,
              titleTr,
              maxTier: 30,
              startsAtIso: new Date(Date.UTC(yr, mIdx, 1, 0, 0, 0, 0)).toISOString(),
              endsAtIso: new Date(Date.UTC(yr, mIdx + 1, 1, 0, 0, 0, 0)).toISOString(),
            };
          })(),
          ai: getAiProviderStatus(),
          source: {
            weekly: weeklyRow?.source ?? 'seed',
            daily: dailyRow?.source ?? 'seed',
            tuning: tuningRow?.source ?? 'seed',
            monetization: monRow?.source ?? 'default',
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

      // ==================== CARDS, PACKS & SERVER WALLET ====================
      if (req.method === 'GET' && pathname === '/api/fgtm/cards/inventory') {
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (!deviceToken) {
          sendJson(res, 400, { ok: false, error: 'Missing or invalid deviceToken' });
          return true;
        }
        const localCoinsHint = Number(parsedUrl.searchParams.get('localCoinsHint') || 900);
        const inv = await db.getOrInitWalletAndCards({ deviceToken, localCoinsHint });
        sendJson(res, 200, { ok: true, ...inv, dayKey: getUtcDayKey(), packCatalog: PACK_DEFS, marketTaxPct: MARKET_TAX_PCT, pityThreshold: PITY_THRESHOLD });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/cards/open-pack') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`pack:${deviceToken}`, 30)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const resPack = await db.openCardPack({ deviceToken, packId: String(body?.packId || ''), dayKey: getUtcDayKey() });
        sendJson(res, resPack.ok ? 200 : 400, resPack);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/cards/equip') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        const resEq = await db.equipPlayerCard({
          deviceToken,
          cardId: String(body?.cardId || ''),
          slot: body?.slot ? String(body.slot) : null,
        });
        sendJson(res, resEq.ok ? 200 : 400, resEq);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/cards/race-xp') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`cardxp:${deviceToken}`, 30)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const resXp = await db.awardEquippedCardsRaceXp({
          deviceToken,
          bestPos: body?.bestPos,
          raceCoinsDelta: body?.raceCoinsDelta ?? 0,
        });
        sendJson(res, 200, resXp);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/cards/mint-career-driver') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`cmint:${deviceToken}`, 10)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const seasonKey = String(body?.seasonKey || '').trim();
        if (!/^[A-Za-z0-9_-]{2,40}$/.test(seasonKey)) {
          sendJson(res, 400, { ok: false, error: 'Invalid seasonKey' });
          return true;
        }
        const races = Math.floor(Number(body?.races || 0));
        if (!Number.isFinite(races) || races < 1) {
          sendJson(res, 400, { ok: false, error: 'Driver must complete at least 1 race in Career first' });
          return true;
        }
        const driverName = sanitizeText(body?.driverName || '', 28);
        if (!driverName || hasForbiddenTerm(driverName)) {
          sendJson(res, 400, { ok: false, error: 'Invalid driver name' });
          return true;
        }
        const trainedBy = sanitizeText(body?.trainedBy || 'GT Academy', 24) || 'GT Academy';
        if (hasForbiddenTerm(trainedBy)) {
          sendJson(res, 400, { ok: false, error: 'Invalid team name' });
          return true;
        }
        const countryFlag = sanitizeText(body?.countryFlag || '🏁', 12) || '🏁';
        const card = buildCareerMintedCard({
          driverName,
          countryFlag,
          avgAttr: body?.avgAttr,
          stars: body?.stars,
          wins: body?.wins,
          podiums: body?.podiums,
          races,
          traitHint: String(body?.traitHint || 'overtake_ace'),
          trainedBy,
        });
        const minted = await db.mintCareerDriverCard({ deviceToken, seasonKey, card });
        sendJson(res, minted.ok ? 200 : 400, minted);
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/fgtm/wallet') {
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Missing or invalid deviceToken' }); return true; }
        const localCoinsHint = Number(parsedUrl.searchParams.get('localCoinsHint') || 900);
        const inv = await db.getOrInitWalletAndCards({ deviceToken, localCoinsHint });
        sendJson(res, 200, { ok: true, wallet: inv.wallet });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/wallet/credit') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`wcredit:${deviceToken}`, 30)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const out = await db.creditWalletCoins({ deviceToken, delta: body?.delta, localCoinsHint: body?.localCoinsHint });
        sendJson(res, 200, { ok: true, ...out });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/wallet/debit') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`wdebit:${deviceToken}`, 40)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const out = await db.debitWalletCoins({ deviceToken, delta: body?.delta, localCoinsHint: body?.localCoinsHint });
        sendJson(res, 200, { ok: true, ...out });
        return true;
      }

      // ==================== GLOBAL TRANSFER MARKET ====================
      if (req.method === 'GET' && pathname === '/api/fgtm/market/listings') {
        const deviceToken = validateDeviceToken(parsedUrl.searchParams.get('deviceToken') || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        const data = await db.listMarketListings({
          deviceToken,
          role: sanitizeText(parsedUrl.searchParams.get('role') || '', 24),
          rarity: sanitizeText(parsedUrl.searchParams.get('rarity') || '', 16),
          minOvr: Number(parsedUrl.searchParams.get('minOvr') || 0),
          maxPrice: Number(parsedUrl.searchParams.get('maxPrice') || 0),
          tab: sanitizeText(parsedUrl.searchParams.get('tab') || 'browse', 16),
        });
        sendJson(res, 200, data);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/market/list') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`mlist:${deviceToken}`, 20)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const sellerName = sanitizeText(body?.sellerName || 'GT Racing', 24) || 'GT Racing';
        if (hasForbiddenTerm(sellerName)) { sendJson(res, 400, { ok: false, error: 'Invalid seller name' }); return true; }
        const out = await db.createMarketListing({
          deviceToken,
          sellerName,
          cardId: String(body?.cardId || ''),
          startPrice: body?.startPrice,
          buyNowPrice: body?.buyNowPrice,
          durationHours: body?.durationHours ?? 6,
        });
        sendJson(res, out.ok ? 200 : 400, out);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/market/cancel') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        const out = await db.cancelMarketListing({ deviceToken, listingId: String(body?.listingId || '') });
        sendJson(res, out.ok ? 200 : 400, out);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/market/bid') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`mbid:${deviceToken}`, 40)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const bidderName = sanitizeText(body?.bidderName || 'GT Racing', 24) || 'GT Racing';
        const out = await db.placeMarketBid({
          deviceToken,
          bidderName,
          listingId: String(body?.listingId || ''),
          amount: body?.amount,
        });
        sendJson(res, out.ok ? 200 : 400, out);
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/market/buy-now') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        if (!deviceToken) { sendJson(res, 400, { ok: false, error: 'Invalid deviceToken' }); return true; }
        if (!checkRateLimit(`mbuy:${deviceToken}`, 30)) { sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' }); return true; }
        const buyerName = sanitizeText(body?.buyerName || 'GT Racing', 24) || 'GT Racing';
        const out = await db.buyNowMarketListing({
          deviceToken,
          buyerName,
          listingId: String(body?.listingId || ''),
        });
        sendJson(res, out.ok ? 200 : 400, out);
        return true;
      }

      // ==================== PUSH TOKEN REGISTRATION ====================
      if (req.method === 'POST' && pathname === '/api/fgtm/push/register') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '');
        const pushToken = typeof body?.pushToken === 'string' ? body.pushToken.trim().slice(0, 512) : '';
        if (!deviceToken || pushToken.length < 8) {
          sendJson(res, 400, { ok: false, error: 'Invalid deviceToken or pushToken' });
          return true;
        }
        const platform = ['ios', 'android', 'web'].includes(body?.platform) ? body.platform : 'unknown';
        const locale = sanitizeText(body?.locale || 'en', 10) || 'en';
        await db.registerPushToken({ deviceToken, pushToken, platform, locale });
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/fgtm/support/tickets') {
        const body = await readJsonBody(req);
        const deviceToken = validateDeviceToken(body?.deviceToken || '') || 'anonymous';
        if (!checkRateLimit(`support:${deviceToken}`, 5, 30 * 60 * 1000)) {
          sendJson(res, 429, { ok: false, error: 'Too many support messages. Please try again later.' });
          return true;
        }
        const allowedCats = ['bug', 'billing', 'feedback', 'account', 'other'];
        const category = allowedCats.includes(body?.category) ? body.category : 'other';
        const message = sanitizeText(body?.message || '', 1000);
        if (message.length < 6) {
          sendJson(res, 400, { ok: false, error: 'Message must be at least 6 characters.' });
          return true;
        }
        const email = sanitizeText(body?.email || '', 120) || null;
        const teamName = sanitizeText(body?.teamName || '', 40) || null;
        const appVersion = sanitizeText(body?.appVersion || '', 24) || null;
        const platform = sanitizeText(body?.platform || '', 24) || null;
        const lang = body?.lang === 'tr' ? 'tr' : 'en';
        const ticket = await db.createSupportTicket({
          deviceToken,
          teamName,
          category,
          email,
          message,
          appVersion,
          platform,
          lang,
        });
        sendJson(res, 200, { ok: true, ticket });
        return true;
      }

      // Admin endpoints
      if (pathname.startsWith('/api/fgtm/admin/')) {
        if (!verifyAdminKey(req)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return true;
        }

        if (req.method === 'GET' && pathname === '/api/fgtm/admin/support/tickets') {
          const tickets = await db.listSupportTickets(60);
          sendJson(res, 200, { ok: true, tickets });
          return true;
        }

        const supStatusMatch = pathname.match(/^\/api\/fgtm\/admin\/support\/tickets\/([A-Za-z0-9_-]+)\/status$/);
        if (req.method === 'POST' && supStatusMatch) {
          const ticketId = supStatusMatch[1];
          const body = await readJsonBody(req);
          const status = body?.status === 'resolved' ? 'resolved' : body?.status === 'open' ? 'open' : null;
          if (!status) {
            sendJson(res, 400, { ok: false, error: 'Invalid status' });
            return true;
          }
          const updated = await db.updateSupportTicketStatus(ticketId, status);
          if (!updated) {
            sendJson(res, 404, { ok: false, error: 'Ticket not found' });
            return true;
          }
          sendJson(res, 200, { ok: true, ticket: updated });
          return true;
        }

        if (req.method === 'GET' && pathname === '/api/fgtm/admin/monetization-config') {
          const monRow = await db.getConfig('monetization_config');
          sendJson(res, 200, {
            ok: true,
            monetizationConfig: sanitizeMonetizationConfig(monRow?.payload ?? DEFAULT_MONETIZATION_CONFIG),
            source: monRow?.source ?? 'default',
          });
          return true;
        }

        if (req.method === 'PUT' && pathname === '/api/fgtm/admin/monetization-config') {
          const body = await readJsonBody(req);
          const sanitized = sanitizeMonetizationConfig({
            ...(body || {}),
            updatedAtIso: new Date().toISOString(),
          });
          await db.setConfig('monetization_config', sanitized, 'admin');
          sendJson(res, 200, { ok: true, monetizationConfig: sanitized });
          return true;
        }

        if (req.method === 'POST' && pathname === '/api/fgtm/admin/monetization-config/reset') {
          const resetCfg = sanitizeMonetizationConfig({
            ...DEFAULT_MONETIZATION_CONFIG,
            updatedAtIso: new Date().toISOString(),
          });
          await db.setConfig('monetization_config', resetCfg, 'default');
          sendJson(res, 200, { ok: true, monetizationConfig: resetCfg });
          return true;
        }

        if (req.method === 'GET' && pathname === '/api/fgtm/admin/player-sim-report') {
          const row = await db.getConfig('player_sim_report');
          sendJson(res, 200, { ok: true, report: row?.payload ?? null, updatedAtIso: row?.payload?.generatedAtIso ?? null });
          return true;
        }

        if (req.method === 'POST' && pathname === '/api/fgtm/admin/player-sim-report') {
          const body = await readJsonBody(req);
          const payload = {
            generatedAtIso: new Date().toISOString(),
            summary: body && typeof body === 'object' ? body : {},
          };
          await db.setConfig('player_sim_report', payload, 'player_sim');
          sendJson(res, 200, { ok: true, report: payload });
          return true;
        }

        if (req.method === 'GET' && pathname === '/api/fgtm/admin/announcements') {
          const annRow = await db.getConfig('announcements');
          const list = Array.isArray(annRow?.payload) && annRow.payload.length > 0 ? annRow.payload : DEFAULT_ANNOUNCEMENTS;
          const ps = await db.getPushTokensSummary();
          sendJson(res, 200, { ok: true, announcements: list, pushDevices: ps.count });
          return true;
        }

        if (req.method === 'POST' && pathname === '/api/fgtm/admin/announcements') {
          const body = await readJsonBody(req);
          const titleEn = sanitizeText(body?.titleEn || '', 80);
          const titleTr = sanitizeText(body?.titleTr || titleEn, 80);
          const bodyEn = sanitizeText(body?.bodyEn || '', 320);
          const bodyTr = sanitizeText(body?.bodyTr || bodyEn, 320);
          if (!titleEn || !bodyEn) {
            sendJson(res, 400, { ok: false, error: 'titleEn and bodyEn are required' });
            return true;
          }
          const annRow = await db.getConfig('announcements');
          const cur = Array.isArray(annRow?.payload) && annRow.payload.length > 0
            ? [...annRow.payload]
            : [...DEFAULT_ANNOUNCEMENTS];
          const allowedCta = ['cards', 'market', 'global', 'league', 'crisis', 'pass', 'none'];
          const ctaTarget = allowedCta.includes(body?.ctaTarget) ? body.ctaTarget : 'cards';
          const item = {
            id: `ann_${crypto.randomBytes(4).toString('hex')}`,
            active: true,
            priority: Math.max(1, Math.min(999, Math.round(Number(body?.priority || 120)))),
            badgeEn: sanitizeText(body?.badgeEn || 'LIVEOPS NEWS', 36),
            badgeTr: sanitizeText(body?.badgeTr || 'LIVEOPS HABER', 36),
            titleEn,
            titleTr,
            bodyEn,
            bodyTr,
            highlightsEn: Array.isArray(body?.highlightsEn) ? body.highlightsEn.map((h) => sanitizeText(String(h), 90)).filter(Boolean).slice(0, 4) : [],
            highlightsTr: Array.isArray(body?.highlightsTr) ? body.highlightsTr.map((h) => sanitizeText(String(h), 90)).filter(Boolean).slice(0, 4) : [],
            ctaLabelEn: sanitizeText(body?.ctaLabelEn || 'CHECK IT OUT', 32),
            ctaLabelTr: sanitizeText(body?.ctaLabelTr || 'HEMEN GÖR', 32),
            ctaTarget,
            expiresAtIso: body?.expiresAtIso || new Date(Date.now() + 30 * 86400_000).toISOString(),
          };
          const updated = [item, ...cur].slice(0, 12);
          await db.setConfig('announcements', updated, 'admin');
          sendJson(res, 200, { ok: true, announcement: item, announcements: updated });
          return true;
        }

        const annDelMatch = pathname.match(/^\/api\/fgtm\/admin\/announcements\/([A-Za-z0-9_-]+)$/);
        if (req.method === 'DELETE' && annDelMatch) {
          const id = annDelMatch[1];
          const annRow = await db.getConfig('announcements');
          const cur = Array.isArray(annRow?.payload) && annRow.payload.length > 0
            ? [...annRow.payload]
            : [...DEFAULT_ANNOUNCEMENTS];
          const updated = cur.filter((a) => a.id !== id);
          await db.setConfig('announcements', updated, 'admin');
          sendJson(res, 200, { ok: true, announcements: updated });
          return true;
        }

        if (req.method === 'POST' && pathname === '/api/fgtm/admin/push/broadcast') {
          const body = await readJsonBody(req);
          const title = sanitizeText(body?.title || 'Formula GT Manager', 80);
          const message = sanitizeText(body?.body || '', 220);
          const deepLink = sanitizeText(body?.deepLink || 'cards', 24);
          if (!message) { sendJson(res, 400, { ok: false, error: 'Push body is required' }); return true; }
          const summary = await db.getPushTokensSummary();
          const fcmKey = process.env.FCM_SERVER_KEY;
          if (!fcmKey) {
            sendJson(res, 200, {
              ok: true,
              sent: 0,
              registeredDevices: summary.count,
              note: 'Configure FCM_SERVER_KEY on Railway to deliver live remote pushes.',
            });
            return true;
          }
          let sent = 0;
          for (const t of summary.tokens) {
            try {
              const r = await fetch('https://fcm.googleapis.com/fcm/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `key=${fcmKey}` },
                body: JSON.stringify({
                  to: t.pushToken,
                  notification: { title, body: message },
                  data: { deepLink },
                }),
              });
              if (r.ok) sent += 1;
            } catch {
              // continue
            }
          }
          sendJson(res, 200, { ok: true, sent, registeredDevices: summary.count });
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

        const rejectMatch = pathname.match(/^\/api\/fgtm\/admin\/proposals\/(\d+)\/reject$/);
        if (req.method === 'POST' && rejectMatch) {
          const id = Number(rejectMatch[1]);
          const proposal = await db.getProposalById(id);
          if (!proposal) {
            sendJson(res, 404, { ok: false, error: 'Proposal not found' });
            return true;
          }
          const updated = await db.markProposalRejected(id);
          sendJson(res, 200, { ok: true, proposal: updated });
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
