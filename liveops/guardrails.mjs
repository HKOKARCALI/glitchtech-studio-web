export const VALID_TRACK_IDS = new Set([
  'f1_monza',
  'f1_monaco',
  'f1_spa',
  'f1_silverstone',
  'f1_istanbul',
  'f1_interlagos',
  'f1_yas_marina',
  'apex_gp',
]);

export const VALID_COMPOUNDS = new Set(['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET']);

export const DENYLIST_REGEXES = [
  /\bformula\s*1\b/i,
  /\bf1\b/i,
  /\bferrari\b/i,
  /\bred\s*bull\b/i,
  /\bmercedes\b/i,
  /\baston\s*martin\b/i,
  /\bverstappen\b/i,
  /\bhamilton\b/i,
  /\bmclaren\b/i,
  /\bfia\b/i,
  /motorsport\s+manager/i,
  /gliitchtech/i,
  /apex/i,
];

export const DEFAULT_BALANCE_TUNING = Object.freeze({
  tireWearScale: 1.0,
  aiPaceScale: 1.0,
  fuelBurnScale: 1.0,
  pitLossOffsetSec: 0.0,
});

export function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeText(str, maxLen = 280) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function hasForbiddenTerm(value, depth = 0) {
  if (depth > 8 || value == null) return false;
  if (typeof value === 'string') {
    return DENYLIST_REGEXES.some((re) => re.test(value));
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenTerm(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      if (k === 'trackId' || k === 'id') continue;
      if (hasForbiddenTerm(k, depth + 1) || hasForbiddenTerm(v, depth + 1)) return true;
    }
  }
  return false;
}

export function clampBalanceTuning(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    tireWearScale: Number(clamp(src.tireWearScale, 0.85, 1.2, DEFAULT_BALANCE_TUNING.tireWearScale).toFixed(3)),
    aiPaceScale: Number(clamp(src.aiPaceScale, 0.92, 1.08, DEFAULT_BALANCE_TUNING.aiPaceScale).toFixed(3)),
    fuelBurnScale: Number(clamp(src.fuelBurnScale, 0.85, 1.15, DEFAULT_BALANCE_TUNING.fuelBurnScale).toFixed(3)),
    pitLossOffsetSec: Number(clamp(src.pitLossOffsetSec, -1.5, 1.5, DEFAULT_BALANCE_TUNING.pitLossOffsetSec).toFixed(2)),
  };
}

export const BROKEN_TURKISH_REGEX =
  /\b(yagmur\w*|saganak\w*|yuksek|dusuk|cikin|hizli|yaris\w*|surus\w*|degis\w*|sicak\w*|soguk|basla\w*|gecis\w*|kacis\w*|tuken\w*|asiri|asinma\w*|dag|cogu|butun|buyuk|kucuk|icin|solanak\w*|pistte\s+yagmur|sag\s+cikin|guc\s+kaybi|yagis\w*)\b/i;

export function isLikelyBrokenTurkish(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed.length < 2) return true;
  if (trimmed.includes('\uFFFD')) return true;
  if (/değişti$/i.test(trimmed)) return true;
  if (BROKEN_TURKISH_REGEX.test(trimmed)) return true;
  const tokens = trimmed.split(/[\s,.;:!?/()"'—–-]+/).filter(Boolean);
  if (tokens.some((tok) => tok.length > 20 && !tok.includes('http'))) return true;
  return false;
}

export function validateWeeklyCrisis(spec) {
  if (!spec || typeof spec !== 'object') return null;
  if (!VALID_TRACK_IDS.has(spec.trackId)) return null;
  if (hasForbiddenTerm(spec)) return null;

  const titleEn = sanitizeText(spec.titleEn, 80);
  const titleTr = sanitizeText(spec.titleTr, 80);
  const taglineEn = sanitizeText(spec.taglineEn, 200);
  const taglineTr = sanitizeText(spec.taglineTr, 200);
  const modifierEn = sanitizeText(spec.modifierEn, 120);
  const modifierTr = sanitizeText(spec.modifierTr, 120);
  if (!titleEn || !taglineEn) return null;
  if (titleTr && isLikelyBrokenTurkish(titleTr)) return null;
  if (taglineTr && isLikelyBrokenTurkish(taglineTr)) return null;
  if (modifierTr && isLikelyBrokenTurkish(modifierTr)) return null;

  const laps = Math.round(clamp(spec.laps, 3, 15, 8));
  const p1Grid = Math.round(clamp(spec.p1Grid, 1, 20, 4));
  let p2Grid = Math.round(clamp(spec.p2Grid, 1, 20, 7));
  if (p2Grid === p1Grid) p2Grid = p1Grid < 20 ? p1Grid + 1 : 19;

  const rainProbability = Number(clamp(spec.rainProbability, 0, 1, 0.25).toFixed(2));
  const weatherScript =
    spec.weatherScript && typeof spec.weatherScript === 'object'
      ? {
          warningAtProgress: Number(clamp(spec.weatherScript.warningAtProgress, 0.05, 0.85, 0.2).toFixed(2)),
          rainStartProgress: Number(clamp(spec.weatherScript.rainStartProgress, 0.1, 0.9, 0.35).toFixed(2)),
          rainEndProgress: Number(clamp(spec.weatherScript.rainEndProgress, 0.2, 1.0, 1.0).toFixed(2)),
        }
      : undefined;

  if (weatherScript && weatherScript.rainStartProgress < weatherScript.warningAtProgress) {
    weatherScript.rainStartProgress = Math.min(0.9, weatherScript.warningAtProgress + 0.1);
  }
  if (weatherScript && weatherScript.rainEndProgress < weatherScript.rainStartProgress) {
    weatherScript.rainEndProgress = Math.min(1.0, weatherScript.rainStartProgress + 0.15);
  }

  return {
    id: sanitizeText(spec.id || `crisis_${spec.trackId}`, 60),
    trackId: spec.trackId,
    titleEn,
    titleTr: titleTr || titleEn,
    taglineEn,
    taglineTr: taglineTr || taglineEn,
    modifierEn: modifierEn || 'STANDARD RULES',
    modifierTr: modifierTr || modifierEn || 'STANDART KURALLAR',
    laps,
    p1Grid,
    p2Grid,
    rainProbability,
    weatherScript,
    rewards: {
      goldCoins: Math.round(clamp(spec.rewards?.goldCoins, 300, 900, 600)),
      silverCoins: Math.round(clamp(spec.rewards?.silverCoins, 200, 600, 350)),
      bronzeCoins: Math.round(clamp(spec.rewards?.bronzeCoins, 100, 400, 200)),
    },
  };
}

export function validateDailyNews(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list.slice(0, 5)) {
    if (!item || typeof item !== 'object' || hasForbiddenTerm(item)) continue;
    const sender = sanitizeText(item.sender, 40);
    const subjectEn = sanitizeText(item.subjectEn, 90);
    const subjectTr = sanitizeText(item.subjectTr, 90);
    const bodyEn = sanitizeText(item.bodyEn, 260);
    const bodyTr = sanitizeText(item.bodyTr, 260);
    if (!sender || !subjectEn || !bodyEn) continue;
    if ((subjectTr && isLikelyBrokenTurkish(subjectTr)) || (bodyTr && isLikelyBrokenTurkish(bodyTr))) continue;
    out.push({
      id: sanitizeText(item.id || `news_${out.length}`, 50),
      sender,
      subjectEn,
      subjectTr: subjectTr || subjectEn,
      bodyEn,
      bodyTr: bodyTr || bodyEn,
    });
  }
  return out.length > 0 ? out : null;
}

export function validateDailyDilemmas(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list.slice(0, 5)) {
    if (!item || typeof item !== 'object' || hasForbiddenTerm(item)) continue;
    const outlet = sanitizeText(item.outlet, 36);
    const handle = sanitizeText(item.handle, 24);
    const promptEn = sanitizeText(item.promptEn, 240);
    const promptTr = sanitizeText(item.promptTr, 240);
    if (!outlet || !promptEn || !Array.isArray(item.choices) || item.choices.length < 2) continue;
    if (promptTr && isLikelyBrokenTurkish(promptTr)) continue;

    const choices = [];
    for (const c of item.choices.slice(0, 3)) {
      const labelEn = sanitizeText(c.labelEn, 48);
      const labelTr = sanitizeText(c.labelTr, 48);
      const resultEn = sanitizeText(c.resultEn, 90);
      const resultTr = sanitizeText(c.resultTr, 90);
      if (!labelEn || !resultEn) continue;
      if ((labelTr && isLikelyBrokenTurkish(labelTr)) || (resultTr && isLikelyBrokenTurkish(resultTr))) continue;
      choices.push({
        id: sanitizeText(c.id || `c_${choices.length}`, 30),
        labelEn,
        labelTr: labelTr || labelEn,
        resultEn,
        resultTr: resultTr || resultEn,
        effect: {
          fundsDeltaUsd: Math.round(clamp(c.effect?.fundsDeltaUsd, -50_000, 180_000, 0)),
          rpDelta: Math.round(clamp(c.effect?.rpDelta, 0, 12, 0)),
          moraleDeltaPct: Math.round(clamp(c.effect?.moraleDeltaPct, -10, 12, 0)),
          coinsDelta: Math.round(clamp(c.effect?.coinsDelta, 0, 120, 0)),
        },
      });
    }
    if (choices.length < 2) continue;
    out.push({
      id: sanitizeText(item.id || `dilemma_${out.length}`, 50),
      outlet,
      handle: handle || `@${outlet.replace(/\s+/g, '')}`,
      promptEn,
      promptTr: promptTr || promptEn,
      choices,
    });
  }
  return out.length > 0 ? out : null;
}

const VALID_COSMETIC_ID_RE = /^(emblem|helmet|finish)_[a-z0-9_]{2,32}$/;

export function validateDailyShopShowcase(list) {
  if (!Array.isArray(list)) return null;
  const cleaned = list
    .filter((id) => typeof id === 'string' && VALID_COSMETIC_ID_RE.test(id))
    .slice(0, 3);
  return cleaned.length === 3 ? cleaned : null;
}

export function validateDeviceToken(token) {
  if (typeof token !== 'string') return null;
  const t = token.trim();
  if (!/^[a-zA-Z0-9_-]{12,128}$/.test(t)) return null;
  return t;
}

export function validateWeekKey(weekKey) {
  if (typeof weekKey !== 'string') return null;
  const trimmed = weekKey.trim();
  return /^\d{4}-W\d{2}$/.test(trimmed) ? trimmed : null;
}

export function validateLeaderboardSubmission(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid payload' };
  const deviceToken = validateDeviceToken(body.deviceToken);
  if (!deviceToken) return { ok: false, error: 'Invalid device token' };

  const weekKey = validateWeekKey(body.weekKey);
  if (!weekKey) return { ok: false, error: 'Invalid week key' };

  const teamName = sanitizeText(body.teamName || 'GT Privateer', 28);
  if (!teamName || hasForbiddenTerm(teamName)) {
    return { ok: false, error: 'Invalid team name' };
  }

  const countryFlag = sanitizeText(body.countryFlag || '🏁', 12) || '🏁';
  const bestPos = Math.round(Number(body.bestPos));
  const laps = Math.round(Number(body.laps));
  const totalTimeMs = Math.round(Number(body.totalTimeMs));

  if (!Number.isFinite(bestPos) || bestPos < 1 || bestPos > 20) {
    return { ok: false, error: 'bestPos out of range (1..20)' };
  }
  if (!Number.isFinite(laps) || laps < 3 || laps > 25) {
    return { ok: false, error: 'laps out of range (3..25)' };
  }
  const minTimeMs = laps * 25_000;
  if (!Number.isFinite(totalTimeMs) || totalTimeMs < minTimeMs || totalTimeMs > 60 * 60 * 1000) {
    return { ok: false, error: 'totalTimeMs failed sanity check' };
  }

  let bestPitMs = null;
  if (body.bestPitMs !== null && body.bestPitMs !== undefined) {
    const pit = Math.round(Number(body.bestPitMs));
    if (!Number.isFinite(pit) || pit < 1400 || pit > 30_000) {
      return { ok: false, error: 'bestPitMs failed sanity check' };
    }
    bestPitMs = pit;
  }

  return {
    ok: true,
    data: {
      weekKey,
      deviceToken,
      teamName,
      countryFlag,
      bestPos,
      totalTimeMs,
      bestPitMs,
    },
  };
}

const rateBuckets = new Map();
export function checkRateLimit(key, maxPerHour = 20, nowMs = Date.now()) {
  const windowMs = 60 * 60 * 1000;
  const entry = rateBuckets.get(key);
  if (!entry || nowMs - entry.windowStart >= windowMs) {
    rateBuckets.set(key, { windowStart: nowMs, count: 1 });
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (nowMs - v.windowStart >= windowMs) rateBuckets.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= maxPerHour) return false;
  entry.count += 1;
  return true;
}

export function resetRateLimits() {
  rateBuckets.clear();
}

export const LEAGUE_TIERS = Object.freeze([
  {
    tier: 0,
    id: 'bronze',
    nameEn: 'BRONZE',
    nameTr: 'BRONZ',
    accentColor: '#d97706',
    promoteRewardCoins: 300,
    holdRewardCoins: 150,
    relegateRewardCoins: 100,
    baselinePoints: 28,
  },
  {
    tier: 1,
    id: 'silver',
    nameEn: 'SILVER',
    nameTr: 'GÜMÜŞ',
    accentColor: '#cbd5e1',
    promoteRewardCoins: 450,
    holdRewardCoins: 220,
    relegateRewardCoins: 120,
    baselinePoints: 52,
  },
  {
    tier: 2,
    id: 'gold',
    nameEn: 'GOLD',
    nameTr: 'ALTIN',
    accentColor: '#facc15',
    promoteRewardCoins: 650,
    holdRewardCoins: 320,
    relegateRewardCoins: 160,
    baselinePoints: 82,
  },
  {
    tier: 3,
    id: 'platinum',
    nameEn: 'PLATINUM',
    nameTr: 'PLATİN',
    accentColor: '#38bdf8',
    promoteRewardCoins: 900,
    holdRewardCoins: 450,
    relegateRewardCoins: 220,
    baselinePoints: 118,
  },
  {
    tier: 4,
    id: 'apex_legend',
    nameEn: 'GT LEGEND',
    nameTr: 'GT EFSANESİ',
    accentColor: '#c084fc',
    promoteRewardCoins: 1200,
    holdRewardCoins: 650,
    relegateRewardCoins: 300,
    baselinePoints: 158,
  },
]);

export function validateRoomCode(code) {
  if (typeof code !== 'string') return null;
  const clean = code.trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(clean) ? clean : null;
}

export function validateFriendRoomCreate(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid payload' };
  const hostToken = validateDeviceToken(body.deviceToken);
  if (!hostToken) return { ok: false, error: 'Invalid device token' };
  const mode = body.mode === 'league' ? 'league' : 'duel';
  const title = sanitizeText(body.title || (mode === 'league' ? 'Friend Championship' : 'Pit Wall Duel'), 32);
  if (!title || hasForbiddenTerm(title)) return { ok: false, error: 'Invalid room title' };
  const hostTeam = sanitizeText(body.hostTeam || 'GT Host', 24);
  if (!hostTeam || hasForbiddenTerm(hostTeam)) return { ok: false, error: 'Invalid host team name' };
  const countryFlag = sanitizeText(body.countryFlag || '🏁', 12) || '🏁';

  const trackId = VALID_TRACK_IDS.has(body.trackId) ? body.trackId : 'f1_monza';
  const laps = Math.round(clamp(body.laps, 5, 15, 8));
  const rain = Boolean(body.rain);

  const leagueTrackPool = ['f1_monza', 'f1_monaco', 'f1_spa', 'f1_istanbul', 'f1_yas_marina'];
  const calendar =
    mode === 'duel'
      ? [
          {
            roundIndex: 0,
            trackId,
            laps,
            rainProbability: rain ? 0.95 : 0.1,
            p1Grid: 5,
            p2Grid: 8,
          },
        ]
      : leagueTrackPool.map((tId, idx) => ({
          roundIndex: idx,
          trackId: tId,
          laps: idx === 1 ? 8 : 7,
          rainProbability: idx === 2 || idx === 3 ? 0.85 : 0.15,
          p1Grid: 4 + (idx % 3),
          p2Grid: 8 + (idx % 3),
        }));

  return {
    ok: true,
    data: {
      mode,
      title,
      hostToken,
      hostTeam,
      countryFlag,
      calendar,
    },
  };
}

export function validateFriendScoreSubmit(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid payload' };
  const deviceToken = validateDeviceToken(body.deviceToken);
  if (!deviceToken) return { ok: false, error: 'Invalid device token' };
  const roundIndex = Math.round(Number(body.roundIndex ?? 0));
  if (!Number.isFinite(roundIndex) || roundIndex < 0 || roundIndex > 4) {
    return { ok: false, error: 'roundIndex out of range (0..4)' };
  }
  const teamName = sanitizeText(body.teamName || 'GT Guest', 24);
  if (!teamName || hasForbiddenTerm(teamName)) return { ok: false, error: 'Invalid team name' };
  const countryFlag = sanitizeText(body.countryFlag || '🏁', 12) || '🏁';
  const bestPos = Math.round(Number(body.bestPos));
  const laps = Math.round(Number(body.laps));
  const totalTimeMs = Math.round(Number(body.totalTimeMs));
  if (!Number.isFinite(bestPos) || bestPos < 1 || bestPos > 20) {
    return { ok: false, error: 'bestPos out of range (1..20)' };
  }
  if (!Number.isFinite(laps) || laps < 3 || laps > 25) {
    return { ok: false, error: 'laps out of range (3..25)' };
  }
  if (!Number.isFinite(totalTimeMs) || totalTimeMs < laps * 25_000 || totalTimeMs > 60 * 60 * 1000) {
    return { ok: false, error: 'totalTimeMs failed sanity check' };
  }
  let bestPitMs = null;
  if (body.bestPitMs !== null && body.bestPitMs !== undefined) {
    const pit = Math.round(Number(body.bestPitMs));
    if (!Number.isFinite(pit) || pit < 1400 || pit > 30_000) {
      return { ok: false, error: 'bestPitMs failed sanity check' };
    }
    bestPitMs = pit;
  }
  const pointsTable = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
  const points = pointsTable[bestPos - 1] ?? 0;
  const strategySummary = sanitizeText(body.strategySummary || '2-Stop Mix', 48);

  return {
    ok: true,
    data: {
      deviceToken,
      roundIndex,
      teamName,
      countryFlag,
      bestPos,
      points,
      totalTimeMs,
      bestPitMs,
      strategySummary,
    },
  };
}
