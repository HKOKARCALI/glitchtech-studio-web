import crypto from 'node:crypto';

const MAX_BODY_BYTES = 128 * 1024;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const VALID_AUDIENCES = new Set(['kids', 'general']);
const VALID_PLATFORMS = new Set(['ios', 'android']);
const VALID_PLACEMENTS = new Set(['menu', 'level_end', 'more_games', 'backfill']);

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(res, statusCode, data, cacheControl = 'no-store') {
  setCorsHeaders(res);
  const buf = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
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
  const configured = (process.env.STUDIO_ADMIN_KEY || process.env.FGTM_ADMIN_KEY || '').trim();
  if (!configured) return false;
  const provided = String(req.headers['x-admin-key'] || '').trim();
  if (!provided) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function cleanStr(val, maxLen = 200) {
  return String(val ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function cleanUrl(val) {
  const s = cleanStr(val, 500);
  if (!s) return '';
  if (s.startsWith('/')) return `https://glitchtech.studio${s}`;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function cleanPlacements(arr) {
  if (!Array.isArray(arr)) return ['menu', 'level_end', 'more_games'];
  const out = [...new Set(arr.map((x) => String(x || '').trim()).filter((x) => VALID_PLACEMENTS.has(x)))];
  return out.length > 0 ? out : ['menu'];
}

function cleanPlatforms(arr) {
  if (!Array.isArray(arr)) return ['ios', 'android'];
  const out = [...new Set(arr.map((x) => String(x || '').trim().toLowerCase()).filter((x) => VALID_PLATFORMS.has(x)))];
  return out.length > 0 ? out : ['ios', 'android'];
}

function cleanCampaignTag(raw, fallback) {
  const s = String(raw || fallback || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 64);
  return s || fallback;
}

function buildAttributedStoreUrl(targetGame, sourceId, platform, campaignTag) {
  const tag = cleanCampaignTag(campaignTag, `cp_${sourceId}_to_${targetGame.id}`);
  if (platform === 'ios') {
    const base = targetGame.iosUrl || (targetGame.iosAppId ? `https://apps.apple.com/app/id${targetGame.iosAppId}` : '');
    if (!base) return '';
    try {
      const u = new URL(base);
      if (!u.searchParams.has('ct')) u.searchParams.set('ct', tag);
      if (!u.searchParams.has('mt')) u.searchParams.set('mt', '8');
      return u.toString();
    } catch {
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}ct=${encodeURIComponent(tag)}&mt=8`;
    }
  }
  const base = targetGame.androidUrl
    || (targetGame.androidPackage ? `https://play.google.com/store/apps/details?id=${encodeURIComponent(targetGame.androidPackage)}` : '');
  if (!base) return '';
  const referrer = `utm_source=${sourceId}&utm_medium=cross_promo&utm_campaign=${tag}`;
  try {
    const u = new URL(base);
    u.searchParams.set('referrer', referrer);
    return u.toString();
  } catch {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}referrer=${encodeURIComponent(referrer)}`;
  }
}

function pickWeighted(items) {
  if (!items.length) return null;
  if (items.length === 1) return items[0];
  const total = items.reduce((acc, it) => acc + Math.max(1, Number(it.weight) || 1), 0);
  let r = Math.random() * total;
  for (const it of items) {
    r -= Math.max(1, Number(it.weight) || 1);
    if (r <= 0) return it;
  }
  return items[0];
}

function sanitizeGamePayload(body) {
  const id = cleanStr(body.id, 48).toLowerCase();
  if (!SLUG_RE.test(id)) {
    return { ok: false, error: 'INVALID_GAME_ID', message: 'Game ID must match /^[a-z0-9][a-z0-9-]{1,47}$/' };
  }
  const name = cleanStr(body.name, 80);
  if (!name) {
    return { ok: false, error: 'NAME_REQUIRED', message: 'Game name is required.' };
  }
  const audience = String(body.audience || 'general').toLowerCase();
  if (!VALID_AUDIENCES.has(audience)) {
    return { ok: false, error: 'INVALID_AUDIENCE', message: 'Audience must be "kids" or "general".' };
  }
  const iosAppId = cleanStr(body.iosAppId, 24).replace(/\D/g, '');
  const rawIosUrl = cleanUrl(body.iosUrl);
  const iosUrl = rawIosUrl || (iosAppId ? `https://apps.apple.com/app/id${iosAppId}` : '');
  const androidPackage = cleanStr(body.androidPackage, 120).replace(/[^a-zA-Z0-9._]/g, '');
  const rawAndroidUrl = cleanUrl(body.androidUrl);
  const androidUrl = rawAndroidUrl || (androidPackage ? `https://play.google.com/store/apps/details?id=${androidPackage}` : '');

  return {
    ok: true,
    game: {
      id,
      name,
      audience,
      iconUrl: cleanUrl(body.iconUrl),
      bannerUrl: cleanUrl(body.bannerUrl),
      iosAppId,
      iosUrl,
      androidPackage,
      androidUrl,
      titleEn: cleanStr(body.titleEn || name, 80),
      titleTr: cleanStr(body.titleTr || body.titleEn || name, 80),
      subtitleEn: cleanStr(body.subtitleEn, 160),
      subtitleTr: cleanStr(body.subtitleTr || body.subtitleEn, 160),
      ctaEn: cleanStr(body.ctaEn || 'PLAY FREE', 32),
      ctaTr: cleanStr(body.ctaTr || 'ÜCRETSİZ OYNA', 32),
      badgeEn: cleanStr(body.badgeEn || 'NEW GAME', 28),
      badgeTr: cleanStr(body.badgeTr || 'YENİ OYUN', 28),
      enabled: body.enabled !== false,
    },
  };
}

function validateRulePair(sourceGame, targetGame, body) {
  if (!sourceGame) return { ok: false, status: 404, error: 'SOURCE_NOT_FOUND', message: 'Source game not found.' };
  if (!targetGame) return { ok: false, status: 404, error: 'TARGET_NOT_FOUND', message: 'Target game not found.' };
  if (sourceGame.id === targetGame.id) {
    return { ok: false, status: 400, error: 'SELF_TARGET_FORBIDDEN', message: 'A game cannot cross-promote itself.' };
  }
  if (sourceGame.audience === 'kids' && targetGame.audience !== 'kids') {
    return {
      ok: false,
      status: 400,
      error: 'KIDS_AUDIENCE_VIOLATION',
      message: 'Kids games can only promote other Kids games (COPPA / Apple Kids compliance).',
    };
  }
  const weight = Math.max(1, Math.min(1000, Math.round(Number(body.weight) || 100)));
  const minSessionsBetween = Math.max(1, Math.min(50, Math.round(Number(body.minSessionsBetween) || 3)));
  const requireParentalGate = sourceGame.audience === 'kids' ? true : Boolean(body.requireParentalGate);

  return {
    ok: true,
    rule: {
      sourceGameId: sourceGame.id,
      targetGameId: targetGame.id,
      enabled: body.enabled !== false,
      weight,
      placements: cleanPlacements(body.placements),
      platforms: cleanPlatforms(body.platforms),
      minSessionsBetween,
      requireParentalGate,
      campaignTag: cleanCampaignTag(body.campaignTag, `cp_${sourceGame.id}_to_${targetGame.id}`),
    },
  };
}

export function createCrossPromoRouter(db) {
  return async function handleCrossPromoRequest(req, res, parsedUrl) {
    const pathname = parsedUrl.pathname.endsWith('/') && parsedUrl.pathname.length > 1
      ? parsedUrl.pathname.slice(0, -1)
      : parsedUrl.pathname;

    if (!pathname.startsWith('/api/promo')) return false;

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return true;
    }

    try {
      // ===== PUBLIC: Health =====
      if (pathname === '/api/promo/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, dbMode: db.mode });
        return true;
      }

      // ===== PUBLIC: Cross-Promo Feed =====
      if (pathname === '/api/promo/feed' && req.method === 'GET') {
        const appId = cleanStr(parsedUrl.searchParams.get('app'), 48).toLowerCase();
        const rawPlatform = String(parsedUrl.searchParams.get('platform') || 'ios').toLowerCase();
        const platform = VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : 'ios';
        const rawLang = String(parsedUrl.searchParams.get('lang') || 'en').toLowerCase().slice(0, 2);
        const lang = rawLang === 'tr' ? 'tr' : 'en';
        const rawPlacement = String(parsedUrl.searchParams.get('placement') || '').toLowerCase();
        const placement = VALID_PLACEMENTS.has(rawPlacement) ? rawPlacement : '';
        const limit = Math.max(1, Math.min(10, Math.floor(Number(parsedUrl.searchParams.get('limit')) || 5)));
        const pickMode = String(parsedUrl.searchParams.get('pick') || 'top').toLowerCase();

        if (!appId) {
          sendJson(res, 400, { ok: false, error: 'APP_REQUIRED' });
          return true;
        }

        const [games, rules] = await Promise.all([db.listGames(), db.listRules()]);
        const gameMap = new Map(games.map((g) => [g.id, g]));
        const source = gameMap.get(appId);

        if (!source || !source.enabled) {
          sendJson(res, 200, {
            ok: true,
            app: appId,
            audience: source?.audience || null,
            requireParentalGate: source?.audience === 'kids',
            platform,
            lang,
            featured: null,
            items: [],
          }, 'public, max-age=60');
          return true;
        }

        const requireParentalGate = source.audience === 'kids';
        const items = [];

        for (const r of rules) {
          if (r.sourceGameId !== source.id || !r.enabled) continue;
          const target = gameMap.get(r.targetGameId);
          if (!target || !target.enabled || target.id === source.id) continue;
          // Double defense-in-depth: never leak general game into kids source!
          if (source.audience === 'kids' && target.audience !== 'kids') continue;
          if (!r.platforms.includes(platform)) continue;
          if (placement && !r.placements.includes(placement)) continue;

          const storeUrl = buildAttributedStoreUrl(target, source.id, platform, r.campaignTag);
          if (!storeUrl) continue;

          items.push({
            id: target.id,
            name: target.name,
            audience: target.audience,
            title: lang === 'tr' ? (target.titleTr || target.titleEn || target.name) : (target.titleEn || target.name),
            subtitle: lang === 'tr' ? (target.subtitleTr || target.subtitleEn) : target.subtitleEn,
            badge: lang === 'tr' ? (target.badgeTr || target.badgeEn) : target.badgeEn,
            cta: lang === 'tr' ? (target.ctaTr || target.ctaEn) : target.ctaEn,
            iconUrl: target.iconUrl,
            bannerUrl: target.bannerUrl,
            iosAppId: target.iosAppId,
            androidPackage: target.androidPackage,
            storeUrl,
            weight: r.weight,
            placements: r.placements,
            minSessionsBetween: r.minSessionsBetween,
            requireParentalGate: requireParentalGate || r.requireParentalGate,
            campaignTag: r.campaignTag,
          });
        }

        items.sort((a, b) => b.weight - a.weight);
        const sliced = items.slice(0, limit);
        const featured = pickMode === 'weighted' ? pickWeighted(sliced) : (sliced[0] || null);

        sendJson(res, 200, {
          ok: true,
          app: source.id,
          audience: source.audience,
          requireParentalGate,
          platform,
          lang,
          placement: placement || null,
          featured,
          items: sliced,
        }, 'public, max-age=60');
        return true;
      }

      // ===== PUBLIC: Impression / Click Tracking =====
      if (pathname === '/api/promo/event' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const sourceGameId = cleanStr(body.sourceGameId, 48).toLowerCase();
        const targetGameId = cleanStr(body.targetGameId, 48).toLowerCase();
        const eventType = body.eventType === 'click' ? 'click' : body.eventType === 'impression' ? 'impression' : '';
        const rawPlatform = String(body.platform || 'ios').toLowerCase();
        const platform = VALID_PLATFORMS.has(rawPlatform) ? rawPlatform : 'ios';
        const rawPlacement = String(body.placement || 'menu').toLowerCase();
        const placement = VALID_PLACEMENTS.has(rawPlacement) ? rawPlacement : 'menu';
        const lang = String(body.lang || 'en').toLowerCase().slice(0, 2) === 'tr' ? 'tr' : 'en';

        if (!SLUG_RE.test(sourceGameId) || !SLUG_RE.test(targetGameId) || !eventType) {
          sendJson(res, 400, { ok: false, error: 'INVALID_EVENT' });
          return true;
        }
        await db.recordEvent({ sourceGameId, targetGameId, eventType, platform, placement, lang });
        sendJson(res, 200, { ok: true });
        return true;
      }

      // ===== ADMIN AUTH GATE =====
      if (pathname.startsWith('/api/promo/admin')) {
        if (!verifyAdminKey(req)) {
          sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
          return true;
        }
      }

      // ===== ADMIN: Full State =====
      if (pathname === '/api/promo/admin/state' && req.method === 'GET') {
        const [games, rules, stats7d, stats30d] = await Promise.all([
          db.listGames(),
          db.listRules(),
          db.getStats(7),
          db.getStats(30),
        ]);
        sendJson(res, 200, { ok: true, dbMode: db.mode, games, rules, stats7d, stats30d });
        return true;
      }

      // ===== ADMIN: Upsert Game =====
      if (pathname === '/api/promo/admin/games' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const parsed = sanitizeGamePayload(body);
        if (!parsed.ok) {
          sendJson(res, 400, parsed);
          return true;
        }
        const saved = await db.upsertGame(parsed.game);
        sendJson(res, 200, { ok: true, game: saved.game, disabledRulesCount: saved.disabledRulesCount });
        return true;
      }

      // ===== ADMIN: Delete Game =====
      if (pathname.startsWith('/api/promo/admin/games/') && req.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/promo/admin/games/'.length)).trim().toLowerCase();
        if (!SLUG_RE.test(id)) {
          sendJson(res, 400, { ok: false, error: 'INVALID_GAME_ID' });
          return true;
        }
        const deleted = await db.deleteGame(id);
        sendJson(res, deleted ? 200 : 404, { ok: deleted, id });
        return true;
      }

      // ===== ADMIN: Upsert Single Rule =====
      if (pathname === '/api/promo/admin/rules' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const sourceId = cleanStr(body.sourceGameId, 48).toLowerCase();
        const targetId = cleanStr(body.targetGameId, 48).toLowerCase();
        const [sourceGame, targetGame] = await Promise.all([db.getGame(sourceId), db.getGame(targetId)]);
        const validated = validateRulePair(sourceGame, targetGame, body);
        if (!validated.ok) {
          sendJson(res, validated.status, { ok: false, error: validated.error, message: validated.message });
          return true;
        }
        const saved = await db.upsertRule(validated.rule);
        sendJson(res, 200, { ok: true, rule: saved });
        return true;
      }

      // ===== ADMIN: Delete Rule =====
      if (pathname === '/api/promo/admin/rules' && req.method === 'DELETE') {
        const sourceId = cleanStr(parsedUrl.searchParams.get('source'), 48).toLowerCase();
        const targetId = cleanStr(parsedUrl.searchParams.get('target'), 48).toLowerCase();
        const deleted = await db.deleteRule(sourceId, targetId);
        sendJson(res, deleted ? 200 : 404, { ok: deleted });
        return true;
      }

      // ===== ADMIN: Bulk Save Rules for Source Game =====
      if (pathname === '/api/promo/admin/rules/bulk' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const sourceId = cleanStr(body.sourceGameId, 48).toLowerCase();
        const targets = Array.isArray(body.targets) ? body.targets : [];
        const sourceGame = await db.getGame(sourceId);
        if (!sourceGame) {
          sendJson(res, 404, { ok: false, error: 'SOURCE_NOT_FOUND' });
          return true;
        }
        const allGames = await db.listGames();
        const gameMap = new Map(allGames.map((g) => [g.id, g]));

        const saved = [];
        for (const t of targets) {
          const targetId = cleanStr(t.targetGameId, 48).toLowerCase();
          const targetGame = gameMap.get(targetId);
          const validated = validateRulePair(sourceGame, targetGame, t);
          if (!validated.ok) {
            sendJson(res, validated.status, { ok: false, error: validated.error, message: validated.message });
            return true;
          }
          saved.push(await db.upsertRule(validated.rule));
        }
        sendJson(res, 200, { ok: true, rules: saved });
        return true;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      return true;
    } catch (err) {
      if (err?.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'PAYLOAD_TOO_LARGE' });
        return true;
      }
      if (err?.message === 'INVALID_JSON') {
        sendJson(res, 400, { ok: false, error: 'INVALID_JSON' });
        return true;
      }
      console.error('[crosspromo] error:', err);
      sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR' });
      return true;
    }
  };
}
