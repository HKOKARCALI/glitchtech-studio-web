import { hasForbiddenTerm, sanitizeText } from './guardrails.mjs';

export const ALLOWED_OFFER_SKUS = [
  'starter_pack',
  'no_ads',
  'coins_2500',
  'paddock_pass_monthly',
  'season_pass',
];

export const REWARDED_PLACEMENT_IDS = [
  'post_race_2x',
  'shop_coins',
  'daily_2x',
  'streak_restore',
  'career_bonus',
  'garage_coin_boost',
  'wind_tunnel_boost',
  'hq_career_boost',
  'cosmetic_trial',
];

export const OFFER_TRIGGER_IDS = [
  'on_podium',
  'on_low_coins',
  'on_pass_milestone',
  'on_garage_browse',
  'on_vip_upgrade',
];

export const DEFAULT_MONETIZATION_CONFIG = {
  schemaVersion: 1,
  updatedAtIso: null,
  segmentation: {
    nonPayerRewardedUnlockDay: 2,
    adEngagedRewardedThreshold: 3,
    payerAnyPurchaseCounts: true,
    payerSuppressInterstitials: true,
    payerHideAdPrompts: true,
  },
  interstitial: {
    enabled: true,
    minRaceNumber: 2,
    cooldownSec: 90,
    maxPerSession: 6,
    skipIfRewardedThisRace: true,
  },
  rewardedPlacements: {
    post_race_2x: {
      enabled: true,
      unlockMode: 'always',
      rewardAmount: 2,
      dailyCap: 10,
      adGrinderDailyCap: 12,
      cooldownSec: 0,
    },
    shop_coins: {
      enabled: true,
      unlockMode: 'always',
      rewardAmount: 250,
      dailyCap: 3,
      adGrinderDailyCap: 8,
      cooldownSec: 0,
    },
    daily_2x: {
      enabled: true,
      unlockMode: 'always',
      rewardAmount: 2,
      dailyCap: 1,
      adGrinderDailyCap: 1,
      cooldownSec: 0,
    },
    streak_restore: {
      enabled: true,
      unlockMode: 'always',
      rewardAmount: 1,
      dailyCap: 1,
      adGrinderDailyCap: 1,
      cooldownSec: 0,
    },
    career_bonus: {
      enabled: true,
      unlockMode: 'always',
      rewardAmount: 350000,
      dailyCap: 4,
      adGrinderDailyCap: 6,
      cooldownSec: 0,
    },
    garage_coin_boost: {
      enabled: true,
      unlockMode: 'ad_grinder_only',
      rewardAmount: 200,
      dailyCap: 2,
      adGrinderDailyCap: 4,
      cooldownSec: 60,
    },
    wind_tunnel_boost: {
      enabled: true,
      unlockMode: 'ad_grinder_only',
      rewardAmount: 100,
      dailyCap: 1,
      adGrinderDailyCap: 3,
      cooldownSec: 120,
    },
    hq_career_boost: {
      enabled: true,
      unlockMode: 'ad_grinder_only',
      rewardAmount: 350000,
      dailyCap: 1,
      adGrinderDailyCap: 3,
      cooldownSec: 120,
    },
    cosmetic_trial: {
      enabled: true,
      unlockMode: 'ad_grinder_only',
      rewardAmount: 150,
      dailyCap: 1,
      adGrinderDailyCap: 2,
      cooldownSec: 180,
    },
  },
  payerOffers: {
    enabled: true,
    cooldownHours: 4,
    maxPerDay: 3,
    customBannerEn: 'VIP PADDOCK OFFER',
    customBannerTr: 'VIP PADOK TEKLİFİ',
    triggers: {
      on_podium: 'starter_pack',
      on_low_coins: 'coins_2500',
      on_pass_milestone: 'paddock_pass_monthly',
      on_garage_browse: 'coins_2500',
      on_vip_upgrade: 'season_pass',
    },
  },
};

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function toBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  return fallback;
}

function cleanBanner(value, fallback) {
  const cleaned = sanitizeText(typeof value === 'string' ? value : fallback, 48);
  if (!cleaned || hasForbiddenTerm(cleaned)) return fallback;
  return cleaned;
}

export function sanitizeMonetizationConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_MONETIZATION_CONFIG;
  const seg = src.segmentation && typeof src.segmentation === 'object' ? src.segmentation : {};
  const inter = src.interstitial && typeof src.interstitial === 'object' ? src.interstitial : {};
  const rps = src.rewardedPlacements && typeof src.rewardedPlacements === 'object' ? src.rewardedPlacements : {};
  const po = src.payerOffers && typeof src.payerOffers === 'object' ? src.payerOffers : {};
  const trig = po.triggers && typeof po.triggers === 'object' ? po.triggers : {};

  const rewardedPlacements = {};
  for (const id of REWARDED_PLACEMENT_IDS) {
    const defRule = d.rewardedPlacements[id];
    const inRule = rps[id] && typeof rps[id] === 'object' ? rps[id] : {};
    const unlockMode = inRule.unlockMode === 'always' || inRule.unlockMode === 'ad_grinder_only'
      ? inRule.unlockMode
      : defRule.unlockMode;
    rewardedPlacements[id] = {
      enabled: toBool(inRule.enabled, defRule.enabled),
      unlockMode,
      rewardAmount: clampInt(inRule.rewardAmount, 0, 2_000_000, defRule.rewardAmount),
      dailyCap: clampInt(inRule.dailyCap, 0, 20, defRule.dailyCap),
      adGrinderDailyCap: clampInt(inRule.adGrinderDailyCap, 0, 20, defRule.adGrinderDailyCap),
      cooldownSec: clampInt(inRule.cooldownSec, 0, 600, defRule.cooldownSec),
    };
  }

  const triggers = {};
  for (const id of OFFER_TRIGGER_IDS) {
    const defSku = d.payerOffers.triggers[id];
    triggers[id] = ALLOWED_OFFER_SKUS.includes(trig[id]) ? trig[id] : defSku;
  }

  return {
    schemaVersion: 1,
    updatedAtIso: typeof src.updatedAtIso === 'string' ? src.updatedAtIso : null,
    segmentation: {
      nonPayerRewardedUnlockDay: clampInt(seg.nonPayerRewardedUnlockDay, 0, 14, d.segmentation.nonPayerRewardedUnlockDay),
      adEngagedRewardedThreshold: clampInt(seg.adEngagedRewardedThreshold, 1, 20, d.segmentation.adEngagedRewardedThreshold),
      payerAnyPurchaseCounts: toBool(seg.payerAnyPurchaseCounts, d.segmentation.payerAnyPurchaseCounts),
      payerSuppressInterstitials: toBool(seg.payerSuppressInterstitials, d.segmentation.payerSuppressInterstitials),
      payerHideAdPrompts: toBool(seg.payerHideAdPrompts, d.segmentation.payerHideAdPrompts),
    },
    interstitial: {
      enabled: toBool(inter.enabled, d.interstitial.enabled),
      minRaceNumber: clampInt(inter.minRaceNumber, 1, 10, d.interstitial.minRaceNumber),
      cooldownSec: clampInt(inter.cooldownSec, 0, 600, d.interstitial.cooldownSec),
      maxPerSession: clampInt(inter.maxPerSession, 0, 20, d.interstitial.maxPerSession),
      skipIfRewardedThisRace: toBool(inter.skipIfRewardedThisRace, d.interstitial.skipIfRewardedThisRace),
    },
    rewardedPlacements,
    payerOffers: {
      enabled: toBool(po.enabled, d.payerOffers.enabled),
      cooldownHours: clampInt(po.cooldownHours, 0, 72, d.payerOffers.cooldownHours),
      maxPerDay: clampInt(po.maxPerDay, 0, 10, d.payerOffers.maxPerDay),
      customBannerEn: cleanBanner(po.customBannerEn, d.payerOffers.customBannerEn),
      customBannerTr: cleanBanner(po.customBannerTr, d.payerOffers.customBannerTr),
      triggers,
    },
  };
}
