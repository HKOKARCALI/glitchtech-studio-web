import pg from 'pg';

const { Pool } = pg;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cp_games (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('kids', 'general')),
  icon_url TEXT NOT NULL DEFAULT '',
  banner_url TEXT NOT NULL DEFAULT '',
  ios_app_id TEXT NOT NULL DEFAULT '',
  ios_url TEXT NOT NULL DEFAULT '',
  android_package TEXT NOT NULL DEFAULT '',
  android_url TEXT NOT NULL DEFAULT '',
  title_en TEXT NOT NULL DEFAULT '',
  title_tr TEXT NOT NULL DEFAULT '',
  subtitle_en TEXT NOT NULL DEFAULT '',
  subtitle_tr TEXT NOT NULL DEFAULT '',
  cta_en TEXT NOT NULL DEFAULT 'PLAY FREE',
  cta_tr TEXT NOT NULL DEFAULT 'ÜCRETSİZ OYNA',
  badge_en TEXT NOT NULL DEFAULT 'NEW GAME',
  badge_tr TEXT NOT NULL DEFAULT 'YENİ OYUN',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cp_rules (
  source_game_id TEXT NOT NULL REFERENCES cp_games(id) ON DELETE CASCADE,
  target_game_id TEXT NOT NULL REFERENCES cp_games(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  weight INT NOT NULL DEFAULT 100,
  placements JSONB NOT NULL DEFAULT '["menu","level_end","more_games"]'::jsonb,
  platforms JSONB NOT NULL DEFAULT '["ios","android"]'::jsonb,
  min_sessions_between INT NOT NULL DEFAULT 3,
  require_parental_gate BOOLEAN NOT NULL DEFAULT FALSE,
  campaign_tag TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_game_id, target_game_id)
);

CREATE TABLE IF NOT EXISTS cp_events (
  id BIGSERIAL PRIMARY KEY,
  source_game_id TEXT NOT NULL,
  target_game_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  platform TEXT NOT NULL DEFAULT 'ios',
  placement TEXT NOT NULL DEFAULT 'menu',
  lang TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cp_events_created_at ON cp_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cp_events_pair_type ON cp_events (source_game_id, target_game_id, event_type);
`;

export const SEED_GAMES = [
  {
    id: 'math-bridge',
    name: 'Math Bridge: Times Tables 3D',
    audience: 'kids',
    iconUrl: 'https://glitchtech.studio/assets/icons/math-bridge.png',
    bannerUrl: '',
    iosAppId: '6849847965',
    iosUrl: 'https://apps.apple.com/app/id6849847965',
    androidPackage: 'com.glitchtech.mathbridge',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.glitchtech.mathbridge',
    titleEn: 'Math Bridge 3D',
    titleTr: 'Math Bridge 3D',
    subtitleEn: '3D multiplayer times tables & memory challenge!',
    subtitleTr: '3D çok oyunculu çarpım tablosu & hafıza yarışması!',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'NEW SEQUEL',
    badgeTr: 'YENİ OYUN',
    enabled: true,
  },
  {
    id: 'carpma-oyunu-ios',
    name: 'Çarpım Tablosu Oyunu (iOS)',
    audience: 'kids',
    iconUrl: 'https://glitchtech.studio/assets/icons/math-bridge.png',
    bannerUrl: '',
    iosAppId: '',
    iosUrl: '',
    androidPackage: '',
    androidUrl: '',
    titleEn: 'Times Tables Practice',
    titleTr: 'Çarpım Tablosu Oyunu',
    subtitleEn: 'Master multiplication step by step.',
    subtitleTr: 'Çarpım tablosunu adım adım öğren.',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'KIDS EDU',
    badgeTr: 'EĞİTİM',
    enabled: true,
  },
  {
    id: 'formula-gt-manager',
    name: 'Formula GT Manager',
    audience: 'general',
    iconUrl: 'https://glitchtech.studio/assets/icons/formula-gt-manager.png',
    bannerUrl: 'https://glitchtech.studio/assets/fgtm/feature.jpg',
    iosAppId: '6848224429',
    iosUrl: 'https://apps.apple.com/app/id6848224429',
    androidPackage: 'com.gliitchtech.formulagtmanager',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.gliitchtech.formulagtmanager',
    titleEn: 'Formula GT Manager',
    titleTr: 'Formula GT Manager',
    subtitleEn: 'Run your pit wall, tire strategy & win the GP!',
    subtitleTr: 'Pit duvarını yönet, lastik stratejisini kur ve kazan!',
    ctaEn: 'RACE NOW',
    ctaTr: 'YARIŞA BAŞLA',
    badgeEn: 'FEATURED',
    badgeTr: 'ÖNE ÇIKAN',
    enabled: true,
  },
  {
    id: 'cozy-mahjong',
    name: 'Cozy Mahjong: Tile Match',
    audience: 'general',
    iconUrl: 'https://glitchtech.studio/assets/icons/cozy-mahjong.png',
    bannerUrl: '',
    iosAppId: '',
    iosUrl: '',
    androidPackage: 'com.glitchtech.cozymahjong',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.glitchtech.cozymahjong',
    titleEn: 'Cozy Mahjong',
    titleTr: 'Cozy Mahjong',
    subtitleEn: 'Relaxing wooden tile-matching combos & daily boards.',
    subtitleTr: 'Rahatlatıcı ahşap taş eşleştirme ve günlük tahtalar.',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'PUZZLE',
    badgeTr: 'BULMACA',
    enabled: true,
  },
  {
    id: 'screw-jam',
    name: 'Screw Jam: Bolts Sort Puzzle',
    audience: 'general',
    iconUrl: 'https://glitchtech.studio/assets/icons/screw-jam.png',
    bannerUrl: '',
    iosAppId: '',
    iosUrl: '',
    androidPackage: 'com.glitchtech.screwjam',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.glitchtech.screwjam',
    titleEn: 'Screw Jam Puzzle',
    titleTr: 'Screw Jam Puzzle',
    subtitleEn: 'Unscrew, sort colors & clear clever mechanical boards.',
    subtitleTr: 'Vidaları sök, renkleri sırala ve tahtaları temizle.',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'LOGIC',
    badgeTr: 'ZEKA',
    enabled: true,
  },
  {
    id: 'isim-sehir',
    name: 'İsim Şehir Kelime Oyunu',
    audience: 'general',
    iconUrl: 'https://glitchtech.studio/assets/icons/isim-sehir.png',
    bannerUrl: '',
    iosAppId: '',
    iosUrl: '',
    androidPackage: 'com.glitchtech.isimsehiroyunu',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.glitchtech.isimsehiroyunu',
    titleEn: 'İsim Şehir Word Duel',
    titleTr: 'İsim Şehir Kelime Oyunu',
    subtitleEn: 'Classic Turkish word game with fast competitive rounds.',
    subtitleTr: 'Hızlı turlar ve zengin kategorilerle klasik kelime düellosu.',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'WORD GAME',
    badgeTr: 'KELİME',
    enabled: true,
  },
  {
    id: 'velvet-rivals',
    name: 'Velvet Rivals: Poker Duel',
    audience: 'general',
    iconUrl: 'https://glitchtech.studio/assets/icons/velvet-rivals.jpg',
    bannerUrl: '',
    iosAppId: '',
    iosUrl: '',
    androidPackage: 'com.velvetrivals.game',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.velvetrivals.game',
    titleEn: 'Velvet Rivals',
    titleTr: 'Velvet Rivals',
    subtitleEn: 'Fast-paced stylized card duels & strategy.',
    subtitleTr: 'Hızlı ve stratejik kart düelloları.',
    ctaEn: 'PLAY FREE',
    ctaTr: 'ÜCRETSİZ OYNA',
    badgeEn: 'STRATEGY',
    badgeTr: 'STRATEJİ',
    enabled: true,
  },
];

export const SEED_RULES = [
  {
    sourceGameId: 'carpma-oyunu-ios',
    targetGameId: 'math-bridge',
    enabled: true,
    weight: 100,
    placements: ['menu', 'level_end', 'more_games'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 3,
    requireParentalGate: true,
    campaignTag: 'carpma_to_mathbridge',
  },
  {
    sourceGameId: 'cozy-mahjong',
    targetGameId: 'screw-jam',
    enabled: true,
    weight: 100,
    placements: ['menu', 'level_end', 'more_games'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 3,
    requireParentalGate: false,
    campaignTag: 'mahjong_to_screw',
  },
  {
    sourceGameId: 'screw-jam',
    targetGameId: 'cozy-mahjong',
    enabled: true,
    weight: 100,
    placements: ['menu', 'level_end', 'more_games'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 3,
    requireParentalGate: false,
    campaignTag: 'screw_to_mahjong',
  },
  {
    sourceGameId: 'formula-gt-manager',
    targetGameId: 'cozy-mahjong',
    enabled: true,
    weight: 70,
    placements: ['more_games', 'backfill'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 4,
    requireParentalGate: false,
    campaignTag: 'fgtm_to_mahjong',
  },
  {
    sourceGameId: 'formula-gt-manager',
    targetGameId: 'screw-jam',
    enabled: true,
    weight: 80,
    placements: ['more_games', 'backfill'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 4,
    requireParentalGate: false,
    campaignTag: 'fgtm_to_screw',
  },
  {
    sourceGameId: 'isim-sehir',
    targetGameId: 'cozy-mahjong',
    enabled: true,
    weight: 85,
    placements: ['menu', 'level_end', 'more_games'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 3,
    requireParentalGate: false,
    campaignTag: 'isim_to_mahjong',
  },
  {
    sourceGameId: 'isim-sehir',
    targetGameId: 'screw-jam',
    enabled: true,
    weight: 75,
    placements: ['menu', 'level_end', 'more_games'],
    platforms: ['ios', 'android'],
    minSessionsBetween: 3,
    requireParentalGate: false,
    campaignTag: 'isim_to_screw',
  },
];

function serializeGameRow(r) {
  return {
    id: r.id,
    name: r.name,
    audience: r.audience,
    iconUrl: r.icon_url || '',
    bannerUrl: r.banner_url || '',
    iosAppId: r.ios_app_id || '',
    iosUrl: r.ios_url || '',
    androidPackage: r.android_package || '',
    androidUrl: r.android_url || '',
    titleEn: r.title_en || '',
    titleTr: r.title_tr || '',
    subtitleEn: r.subtitle_en || '',
    subtitleTr: r.subtitle_tr || '',
    ctaEn: r.cta_en || 'PLAY FREE',
    ctaTr: r.cta_tr || 'ÜCRETSİZ OYNA',
    badgeEn: r.badge_en || 'NEW GAME',
    badgeTr: r.badge_tr || 'YENİ OYUN',
    enabled: Boolean(r.enabled),
    createdAtIso: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAtIso: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

function serializeRuleRow(r) {
  const placements = Array.isArray(r.placements) ? r.placements : [];
  const platforms = Array.isArray(r.platforms) ? r.platforms : [];
  return {
    sourceGameId: r.source_game_id,
    targetGameId: r.target_game_id,
    enabled: Boolean(r.enabled),
    weight: Number(r.weight ?? 100),
    placements,
    platforms,
    minSessionsBetween: Number(r.min_sessions_between ?? 3),
    requireParentalGate: Boolean(r.require_parental_gate),
    campaignTag: r.campaign_tag || '',
    updatedAtIso: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

function cloneGame(g) {
  return { ...g };
}

function cloneRule(r) {
  return {
    ...r,
    placements: [...(r.placements || [])],
    platforms: [...(r.platforms || [])],
  };
}

export function createMemoryCrossPromoDb() {
  const games = new Map();
  const rules = new Map();
  const events = [];

  const ruleKey = (s, t) => `${s}::${t}`;

  return {
    mode: 'memory',
    async init() {
      if (games.size > 0) return;
      const now = new Date().toISOString();
      for (const g of SEED_GAMES) {
        games.set(g.id, { ...g, createdAtIso: now, updatedAtIso: now });
      }
      for (const r of SEED_RULES) {
        rules.set(ruleKey(r.sourceGameId, r.targetGameId), { ...cloneRule(r), updatedAtIso: now });
      }
    },
    async close() {},
    async listGames() {
      return Array.from(games.values())
        .sort((a, b) => a.audience.localeCompare(b.audience) || a.name.localeCompare(b.name))
        .map(cloneGame);
    },
    async getGame(id) {
      const g = games.get(id);
      return g ? cloneGame(g) : null;
    },
    async upsertGame(game) {
      const now = new Date().toISOString();
      const prev = games.get(game.id);
      const next = {
        ...game,
        createdAtIso: prev?.createdAtIso || now,
        updatedAtIso: now,
      };
      games.set(game.id, next);

      // If switching to 'kids', auto-disable any outgoing rules pointing at non-kids targets
      let disabledRulesCount = 0;
      if (next.audience === 'kids') {
        for (const [k, r] of rules.entries()) {
          if (r.sourceGameId !== next.id) continue;
          const target = games.get(r.targetGameId);
          if (!target || target.audience !== 'kids') {
            if (r.enabled) {
              rules.set(k, { ...r, enabled: false, requireParentalGate: true, updatedAtIso: now });
              disabledRulesCount += 1;
            }
          } else if (!r.requireParentalGate) {
            rules.set(k, { ...r, requireParentalGate: true, updatedAtIso: now });
          }
        }
      }
      // If a game becomes 'general', auto-disable any incoming rules from 'kids' sources
      if (next.audience === 'general') {
        for (const [k, r] of rules.entries()) {
          if (r.targetGameId !== next.id || !r.enabled) continue;
          const src = games.get(r.sourceGameId);
          if (src && src.audience === 'kids') {
            rules.set(k, { ...r, enabled: false, updatedAtIso: now });
            disabledRulesCount += 1;
          }
        }
      }
      return { game: cloneGame(next), disabledRulesCount };
    },
    async deleteGame(id) {
      const existed = games.delete(id);
      if (existed) {
        for (const k of Array.from(rules.keys())) {
          const [s, t] = k.split('::');
          if (s === id || t === id) rules.delete(k);
        }
      }
      return existed;
    },
    async listRules() {
      return Array.from(rules.values())
        .sort((a, b) => a.sourceGameId.localeCompare(b.sourceGameId) || b.weight - a.weight || a.targetGameId.localeCompare(b.targetGameId))
        .map(cloneRule);
    },
    async upsertRule(rule) {
      const now = new Date().toISOString();
      const next = { ...cloneRule(rule), updatedAtIso: now };
      rules.set(ruleKey(next.sourceGameId, next.targetGameId), next);
      return cloneRule(next);
    },
    async deleteRule(sourceGameId, targetGameId) {
      return rules.delete(ruleKey(sourceGameId, targetGameId));
    },
    async recordEvent(evt) {
      events.push({
        sourceGameId: evt.sourceGameId,
        targetGameId: evt.targetGameId,
        eventType: evt.eventType,
        platform: evt.platform || 'ios',
        placement: evt.placement || 'menu',
        lang: evt.lang || 'en',
        createdAtMs: Date.now(),
      });
    },
    async getStats(days = 30) {
      const cutoff = Date.now() - Math.max(1, Number(days) || 30) * 86400_000;
      const map = new Map();
      for (const e of events) {
        if (e.createdAtMs < cutoff) continue;
        const k = ruleKey(e.sourceGameId, e.targetGameId);
        const row = map.get(k) || {
          sourceGameId: e.sourceGameId,
          targetGameId: e.targetGameId,
          impressions: 0,
          clicks: 0,
        };
        if (e.eventType === 'impression') row.impressions += 1;
        else if (e.eventType === 'click') row.clicks += 1;
        map.set(k, row);
      }
      return Array.from(map.values())
        .map((r) => ({
          ...r,
          ctr: r.impressions > 0 ? Number(((r.clicks / r.impressions) * 100).toFixed(2)) : 0,
        }))
        .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);
    },
  };
}

export function createPostgresCrossPromoDb(connectionString) {
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: 4,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  async function seedIfEmpty() {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM cp_games');
    if ((rows[0]?.cnt || 0) > 0) return;
    for (const g of SEED_GAMES) {
      await pool.query(
        `INSERT INTO cp_games (
          id, name, audience, icon_url, banner_url, ios_app_id, ios_url,
          android_package, android_url, title_en, title_tr, subtitle_en, subtitle_tr,
          cta_en, cta_tr, badge_en, badge_tr, enabled
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
        ON CONFLICT (id) DO NOTHING`,
        [
          g.id, g.name, g.audience, g.iconUrl, g.bannerUrl, g.iosAppId, g.iosUrl,
          g.androidPackage, g.androidUrl, g.titleEn, g.titleTr, g.subtitleEn, g.subtitleTr,
          g.ctaEn, g.ctaTr, g.badgeEn, g.badgeTr, g.enabled,
        ]
      );
    }
    for (const r of SEED_RULES) {
      await pool.query(
        `INSERT INTO cp_rules (
          source_game_id, target_game_id, enabled, weight, placements, platforms,
          min_sessions_between, require_parental_gate, campaign_tag
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9)
        ON CONFLICT (source_game_id, target_game_id) DO NOTHING`,
        [
          r.sourceGameId, r.targetGameId, r.enabled, r.weight,
          JSON.stringify(r.placements), JSON.stringify(r.platforms),
          r.minSessionsBetween, r.requireParentalGate, r.campaignTag,
        ]
      );
    }
  }

  return {
    mode: 'postgres',
    async init() {
      await pool.query(SCHEMA_SQL);
      await seedIfEmpty();
    },
    async close() {
      await pool.end();
    },
    async listGames() {
      const { rows } = await pool.query('SELECT * FROM cp_games ORDER BY audience ASC, name ASC');
      return rows.map(serializeGameRow);
    },
    async getGame(id) {
      const { rows } = await pool.query('SELECT * FROM cp_games WHERE id = $1', [id]);
      return rows[0] ? serializeGameRow(rows[0]) : null;
    },
    async upsertGame(g) {
      const { rows } = await pool.query(
        `INSERT INTO cp_games (
          id, name, audience, icon_url, banner_url, ios_app_id, ios_url,
          android_package, android_url, title_en, title_tr, subtitle_en, subtitle_tr,
          cta_en, cta_tr, badge_en, badge_tr, enabled, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          audience = EXCLUDED.audience,
          icon_url = EXCLUDED.icon_url,
          banner_url = EXCLUDED.banner_url,
          ios_app_id = EXCLUDED.ios_app_id,
          ios_url = EXCLUDED.ios_url,
          android_package = EXCLUDED.android_package,
          android_url = EXCLUDED.android_url,
          title_en = EXCLUDED.title_en,
          title_tr = EXCLUDED.title_tr,
          subtitle_en = EXCLUDED.subtitle_en,
          subtitle_tr = EXCLUDED.subtitle_tr,
          cta_en = EXCLUDED.cta_en,
          cta_tr = EXCLUDED.cta_tr,
          badge_en = EXCLUDED.badge_en,
          badge_tr = EXCLUDED.badge_tr,
          enabled = EXCLUDED.enabled,
          updated_at = NOW()
        RETURNING *`,
        [
          g.id, g.name, g.audience, g.iconUrl, g.bannerUrl, g.iosAppId, g.iosUrl,
          g.androidPackage, g.androidUrl, g.titleEn, g.titleTr, g.subtitleEn, g.subtitleTr,
          g.ctaEn, g.ctaTr, g.badgeEn, g.badgeTr, g.enabled,
        ]
      );

      let disabledRulesCount = 0;
      if (g.audience === 'kids') {
        const res = await pool.query(
          `UPDATE cp_rules r
           SET enabled = FALSE, require_parental_gate = TRUE, updated_at = NOW()
           FROM cp_games t
           WHERE r.source_game_id = $1 AND r.target_game_id = t.id AND t.audience <> 'kids' AND r.enabled = TRUE`,
          [g.id]
        );
        disabledRulesCount += res.rowCount || 0;
        await pool.query(
          `UPDATE cp_rules SET require_parental_gate = TRUE, updated_at = NOW()
           WHERE source_game_id = $1 AND require_parental_gate = FALSE`,
          [g.id]
        );
      } else {
        const res = await pool.query(
          `UPDATE cp_rules r
           SET enabled = FALSE, updated_at = NOW()
           FROM cp_games s
           WHERE r.target_game_id = $1 AND r.source_game_id = s.id AND s.audience = 'kids' AND r.enabled = TRUE`,
          [g.id]
        );
        disabledRulesCount += res.rowCount || 0;
      }

      return { game: serializeGameRow(rows[0]), disabledRulesCount };
    },
    async deleteGame(id) {
      const res = await pool.query('DELETE FROM cp_games WHERE id = $1', [id]);
      return (res.rowCount || 0) > 0;
    },
    async listRules() {
      const { rows } = await pool.query(
        'SELECT * FROM cp_rules ORDER BY source_game_id ASC, weight DESC, target_game_id ASC'
      );
      return rows.map(serializeRuleRow);
    },
    async upsertRule(r) {
      const { rows } = await pool.query(
        `INSERT INTO cp_rules (
          source_game_id, target_game_id, enabled, weight, placements, platforms,
          min_sessions_between, require_parental_gate, campaign_tag, updated_at
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,NOW())
        ON CONFLICT (source_game_id, target_game_id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          weight = EXCLUDED.weight,
          placements = EXCLUDED.placements,
          platforms = EXCLUDED.platforms,
          min_sessions_between = EXCLUDED.min_sessions_between,
          require_parental_gate = EXCLUDED.require_parental_gate,
          campaign_tag = EXCLUDED.campaign_tag,
          updated_at = NOW()
        RETURNING *`,
        [
          r.sourceGameId, r.targetGameId, r.enabled, r.weight,
          JSON.stringify(r.placements), JSON.stringify(r.platforms),
          r.minSessionsBetween, r.requireParentalGate, r.campaignTag,
        ]
      );
      return serializeRuleRow(rows[0]);
    },
    async deleteRule(sourceGameId, targetGameId) {
      const res = await pool.query(
        'DELETE FROM cp_rules WHERE source_game_id = $1 AND target_game_id = $2',
        [sourceGameId, targetGameId]
      );
      return (res.rowCount || 0) > 0;
    },
    async recordEvent(evt) {
      await pool.query(
        `INSERT INTO cp_events (source_game_id, target_game_id, event_type, platform, placement, lang)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [evt.sourceGameId, evt.targetGameId, evt.eventType, evt.platform, evt.placement, evt.lang]
      );
    },
    async getStats(days = 30) {
      const safeDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
      const { rows } = await pool.query(
        `SELECT
           source_game_id,
           target_game_id,
           COUNT(*) FILTER (WHERE event_type = 'impression')::int AS impressions,
           COUNT(*) FILTER (WHERE event_type = 'click')::int AS clicks
         FROM cp_events
         WHERE created_at >= NOW() - ($1::int * INTERVAL '1 day')
         GROUP BY source_game_id, target_game_id
         ORDER BY impressions DESC, clicks DESC`,
        [safeDays]
      );
      return rows.map((r) => {
        const impressions = Number(r.impressions || 0);
        const clicks = Number(r.clicks || 0);
        return {
          sourceGameId: r.source_game_id,
          targetGameId: r.target_game_id,
          impressions,
          clicks,
          ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
        };
      });
    },
  };
}

export function createCrossPromoDb() {
  const url = process.env.DATABASE_URL;
  if (url && url.trim()) {
    return createPostgresCrossPromoDb(url.trim());
  }
  return createMemoryCrossPromoDb();
}
