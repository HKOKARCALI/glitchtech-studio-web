import {
  DEFAULT_BALANCE_TUNING,
  clampBalanceTuning,
  hasForbiddenTerm,
  isLikelyBrokenTurkish,
  validateDailyDilemmas,
  validateDailyNews,
  validateDailyShopShowcase,
  validateWeeklyCrisis,
} from './guardrails.mjs';

export const WEEKLY_CRISIS_POOL = [
  {
    id: 'crisis_spa_monsoon',
    trackId: 'f1_spa',
    titleEn: 'Ardennes Storm Rescue',
    titleTr: 'Ardennes Sağanak Kurtarışı',
    taglineEn: 'Heavy rain hits early — split strategy on Intermediates to break into the podium!',
    taglineTr: 'Erken sağanak geliyor — podyuma çıkmak için Inter lastikle stratejini böl!',
    modifierEn: 'MONSOON CROSSOVER',
    modifierTr: 'SAĞANAK GEÇİŞİ',
    laps: 8,
    p1Grid: 5,
    p2Grid: 9,
    rainProbability: 1.0,
    weatherScript: { warningAtProgress: 0.12, rainStartProgress: 0.28, rainEndProgress: 0.95 },
    rewards: { goldCoins: 650, silverCoins: 380, bronzeCoins: 220 },
  },
  {
    id: 'crisis_monaco_undercut',
    trackId: 'f1_monaco',
    titleEn: 'Harbor Undercut Duel',
    titleTr: 'Liman Undercut Düellosu',
    taglineEn: 'Tight barriers and high pit value. Time your pit window to jump traffic!',
    taglineTr: 'Dar bariyerler, kritik pit penceresi. Trafiği atlamak için doğru turda pite gir!',
    modifierEn: 'HIGH PIT VALUE',
    modifierTr: 'KRİTİK PİT',
    laps: 10,
    p1Grid: 6,
    p2Grid: 10,
    rainProbability: 0.15,
    rewards: { goldCoins: 650, silverCoins: 380, bronzeCoins: 220 },
  },
  {
    id: 'crisis_monza_tow',
    trackId: 'f1_monza',
    titleEn: 'Temple Slipstream Surge',
    titleTr: 'Hız Tapınağı Hava Koridoru',
    taglineEn: 'Manage ERS carefully down the straights and snatch P1 in the final braking zone.',
    taglineTr: 'Düzlüklerde ERS enerjini koru, son frenlemede liderliği kap!',
    modifierEn: 'SLIPSTREAM SPRINT',
    modifierTr: 'HAVA KORİDORU',
    laps: 8,
    p1Grid: 4,
    p2Grid: 8,
    rainProbability: 0.1,
    rewards: { goldCoins: 600, silverCoins: 350, bronzeCoins: 200 },
  },
  {
    id: 'crisis_istanbul_rain',
    trackId: 'f1_istanbul',
    titleEn: 'Bosphorus Wet Sprint',
    titleTr: 'İstanbul Islak Apeks',
    taglineEn: 'Changing grip around Turn 8 rewards brave Intermediate timing and smooth pace.',
    taglineTr: '8. virajda değişen tutuş, cesur Intermediate zamanlamasını ödüllendiriyor.',
    modifierEn: 'DRY TO WET',
    modifierTr: 'KURUDAN ISLAK PİSTE',
    laps: 9,
    p1Grid: 6,
    p2Grid: 11,
    rainProbability: 0.9,
    weatherScript: { warningAtProgress: 0.2, rainStartProgress: 0.36, rainEndProgress: 0.9 },
    rewards: { goldCoins: 650, silverCoins: 380, bronzeCoins: 220 },
  },
  {
    id: 'crisis_silverstone_showers',
    trackId: 'f1_silverstone',
    titleEn: 'Maggotts Passing Storm',
    titleTr: 'Silverstone Geçici Yağmur',
    taglineEn: 'Brief mid-race shower threatens slick runners — stay sharp on tire temps!',
    taglineTr: 'Yarış ortası kısa yağmur slick lastikleri zorlayacak — sıcaklığa dikkat!',
    modifierEn: 'PASSING SHOWER',
    modifierTr: 'GEÇİCİ SAĞANAK',
    laps: 8,
    p1Grid: 4,
    p2Grid: 9,
    rainProbability: 0.85,
    weatherScript: { warningAtProgress: 0.22, rainStartProgress: 0.38, rainEndProgress: 0.72 },
    rewards: { goldCoins: 600, silverCoins: 350, bronzeCoins: 200 },
  },
  {
    id: 'crisis_interlagos_charge',
    trackId: 'f1_interlagos',
    titleEn: 'Sao Paulo Comeback',
    titleTr: 'Sao Paulo Geri Dönüşü',
    taglineEn: 'Starting outside the top 5 with rain looming. Aggressive calls win trophies!',
    taglineTr: 'İlk 5 dışında başlıyorsun ve yağmur kapıda. Cesur kararlar kupa getirir!',
    modifierEn: 'BACK-ROW CHARGE',
    modifierTr: 'ARKADAN YÜKSELİŞ',
    laps: 9,
    p1Grid: 8,
    p2Grid: 12,
    rainProbability: 0.8,
    weatherScript: { warningAtProgress: 0.18, rainStartProgress: 0.34, rainEndProgress: 0.88 },
    rewards: { goldCoins: 700, silverCoins: 400, bronzeCoins: 240 },
  },
  {
    id: 'crisis_yas_marina_night',
    trackId: 'f1_yas_marina',
    titleEn: 'Twilight Strategy Finale',
    titleTr: 'Alacakaranlık Strateji Finali',
    taglineEn: 'Cooling track under the lights favors late Soft stints for maximum attack.',
    taglineTr: 'Işıklar altında soğuyan asfalt, son bölümde Soft lastik atağını ödüllendirir.',
    modifierEn: 'NIGHT SPRINT',
    modifierTr: 'GECE SPRİNTİ',
    laps: 9,
    p1Grid: 3,
    p2Grid: 7,
    rainProbability: 0.0,
    rewards: { goldCoins: 600, silverCoins: 350, bronzeCoins: 200 },
  },
  {
    id: 'crisis_gt_floodlight',
    trackId: 'f1_yas_marina',
    titleEn: 'GT Floodlight Showdown',
    titleTr: 'GT Projektör Kapışması',
    taglineEn: 'Fast stadium layout with surprise clouds — balance ERS attack and tire life.',
    taglineTr: 'Hızlı stadyum pisti ve sürpriz bulutlar — ERS atağı ile lastik ömrünü dengele.',
    modifierEn: 'MIXED GRIP',
    modifierTr: 'DEĞİŞKEN TUTUŞ',
    laps: 9,
    p1Grid: 5,
    p2Grid: 8,
    rainProbability: 0.7,
    weatherScript: { warningAtProgress: 0.3, rainStartProgress: 0.45, rainEndProgress: 0.82 },
    rewards: { goldCoins: 600, silverCoins: 350, bronzeCoins: 200 },
  },
];

export const PADDOCK_NEWS_POOL = [
  {
    id: 'news_aero_freeze',
    sender: 'PADDOCK WIRE',
    subjectEn: 'Mid-Season Floor Revisions Under Review',
    subjectTr: 'Sezon Ortası Taban Güncellemeleri Gündemde',
    bodyEn: 'Stewards confirmed tighter floor checks this weekend. Teams running smooth ride-height setups keep strong cornering pace.',
    bodyTr: 'Hakemler bu hafta sonu taban kontrollerini sıkılaştırdı. Dengeli sürüş yüksekliği koruyan takımlar viraj hızını saklıyor.',
  },
  {
    id: 'news_rain_radar',
    sender: 'WEATHER DESK',
    subjectEn: 'Volatile Front Moving Toward Grid',
    subjectTr: 'Piste Doğru Hareketli Hava Cephesi',
    bodyEn: 'Trackside meteorologists warn of sudden wind shifts that could punish late pit decisions during crossover laps.',
    bodyTr: 'Pist meteorologları geçiş turlarında geç pit kararlarını cezalandırabilecek ani rüzgar değişimlerine dikkat çekti.',
  },
  {
    id: 'news_pit_benchmark',
    sender: 'RACE ANALYST',
    subjectEn: 'Sub-2.2s Stops Becoming Title Currency',
    subjectTr: '2.2 Saniye Altı Pitler Şampiyonluk Belirliyor',
    bodyEn: 'Midfield battles have flipped on single pit stops across recent weekends. Crew execution is gaining full seconds over stint pace.',
    bodyTr: 'Son hafta sonlarında orta sıra mücadeleleri tek pit stopta tersine döndü. Ekip hızı tüm stint temposunu belirleyebiliyor.',
  },
  {
    id: 'news_soft_deg',
    sender: 'TYRE LAB',
    subjectEn: 'Thermal Window Tightens on Fresh Softs',
    subjectTr: 'Yeni Soft Lastikte Sıcaklık Penceresi Daraldı',
    bodyEn: 'High push on Lap 1 burns peak grip quickly. Smart managers blend Balanced pace early before unleashing late stints.',
    bodyTr: 'İlk turda aşırı zorlama maksimum tutuşu hızlı yakıyor. Akıllı menajerler başında dengeli gidip sonunda saldırıyor.',
  },
  {
    id: 'news_ers_battle',
    sender: 'ENGINEERING BRIEF',
    subjectEn: 'Battery Harvesting Key in DRS Trains',
    subjectTr: 'DRS Treninde Batarya Dolumu Kritik',
    bodyEn: 'Saving energy through technical sectors enables decisive overtakes into main braking zones without burning extra fuel.',
    bodyTr: 'Teknik sektörlerde enerji biriktirmek, ekstra yakıt yakmadan ana frenleme bölgelerinde net geçişler sağlıyor.',
  },
  {
    id: 'news_sponsor_mood',
    sender: 'COMMERCIAL DESK',
    subjectEn: 'Broadcast Partners Demand Bold Calls',
    subjectTr: 'Yayın Ortakları Cesur Stratejiler İstiyor',
    bodyEn: 'Undercut wins and wet-weather gambles are driving record paddock ratings — consistent top-5 finishes unlock premium contracts.',
    bodyTr: 'Undercut zaferleri ve yağmur kumarları izlenme rekorları kırıyor — düzenli ilk 5 bitirişleri büyük sponsorlar getiriyor.',
  },
];

export const PADDOCK_DILEMMA_POOL = [
  {
    id: 'dil_slow_stop',
    outlet: 'XBC SPORT',
    handle: '@XBCSport',
    promptEn: 'Press asks why Car #2 lost 1.2s in the pits last weekend. How do you respond?',
    promptTr: 'Basın, 2 numaralı aracın geçen yarış pitte neden 1.2 sn kaybettiğini soruyor. Yanıtın ne?',
    choices: [
      {
        id: 'defend_crew',
        labelEn: 'Defend Pit Crew',
        labelTr: 'Pit Ekibini Savun',
        resultEn: '+5% Team Morale • Crew rallied behind you!',
        resultTr: '+%5 Takım Morali • Ekip arkanda kenetlendi!',
        effect: { fundsDeltaUsd: 0, rpDelta: 2, moraleDeltaPct: 5, coinsDelta: 20 },
      },
      {
        id: 'sponsor_pivot',
        labelEn: 'Highlight Sponsor Data',
        labelTr: 'Sponsor Verisini Öv',
        resultEn: '+$120K Sponsor Bonus earned!',
        resultTr: '+$120K Sponsor Bonusu kazanıldı!',
        effect: { fundsDeltaUsd: 120_000, rpDelta: 0, moraleDeltaPct: 0, coinsDelta: 15 },
      },
      {
        id: 'push_rd',
        labelEn: 'Blame Equipment Hardware',
        labelTr: 'Ekipmanı İşaret Et',
        resultEn: '+5 Research Points unlocked for jack upgrades!',
        resultTr: 'Geliştirmeler için +5 Araştırma Puanı!',
        effect: { fundsDeltaUsd: 0, rpDelta: 5, moraleDeltaPct: -2, coinsDelta: 10 },
      },
    ],
  },
  {
    id: 'dil_rain_risk',
    outlet: 'PADDOCK WIRE',
    handle: '@PaddockWire',
    promptEn: 'Forecast models split on Sunday rain. Your strategist awaits your weekend briefing direction.',
    promptTr: 'Tahmin modelleri Pazar yağmurunda bölünmüş durumda. Stratejistin hafta sonu yönlendirmesi bekliyor.',
    choices: [
      {
        id: 'prep_wet',
        labelEn: 'Prioritize Wet Setup',
        labelTr: 'Islak Ayara Odaklan',
        resultEn: '+4 RP on rain telemetry & +20 Coins!',
        resultTr: 'Yağmur telemetrisinde +4 RP ve +20 Coin!',
        effect: { fundsDeltaUsd: 0, rpDelta: 4, moraleDeltaPct: 2, coinsDelta: 20 },
      },
      {
        id: 'sell_hospitality',
        labelEn: 'Host VIP Paddock Tour',
        labelTr: 'VIP Padok Turu Düzenle',
        resultEn: '+$140K Hospitality Revenue!',
        resultTr: '+$140K Ağırlama Geliri!',
        effect: { fundsDeltaUsd: 140_000, rpDelta: 0, moraleDeltaPct: 0, coinsDelta: 10 },
      },
      {
        id: 'trust_drivers',
        labelEn: 'Back Driver Instinct',
        labelTr: 'Pilot Sezgisine Güven',
        resultEn: '+6% Driver Relationship boost!',
        resultTr: '+%6 Pilot İlişkisi artışı!',
        effect: { fundsDeltaUsd: 0, rpDelta: 1, moraleDeltaPct: 6, coinsDelta: 15 },
      },
    ],
  },
  {
    id: 'dil_rival_rumor',
    outlet: 'GRID INSIDER',
    handle: '@GridInsider',
    promptEn: 'A rival team claims your rear wing flexes excessively on long straights. What is your counter?',
    promptTr: 'Rakip takım arka kanadının uzun düzlüklerde esnediğini iddia ediyor. Karşı hamlen ne?',
    choices: [
      {
        id: 'publish_data',
        labelEn: 'Share Aero Scans',
        labelTr: 'Aero Taramasını Paylaş',
        resultEn: '+6 RP & clean press coverage!',
        resultTr: '+6 RP ve olumlu basın yansıması!',
        effect: { fundsDeltaUsd: 0, rpDelta: 6, moraleDeltaPct: 1, coinsDelta: 15 },
      },
      {
        id: 'shrug_off',
        labelEn: 'Turn It Into Merch',
        labelTr: 'Bunu Ürüne Çevir',
        resultEn: '+$110K Fan Store boost!',
        resultTr: '+$110K Taraftar Mağazası geliri!',
        effect: { fundsDeltaUsd: 110_000, rpDelta: 0, moraleDeltaPct: 3, coinsDelta: 25 },
      },
      {
        id: 'rally_garage',
        labelEn: 'Fuel Garage Motivation',
        labelTr: 'Garajı Motive Et',
        resultEn: '+8% Morale across both cars!',
        resultTr: 'İki araçta +%8 Moral artışı!',
        effect: { fundsDeltaUsd: 0, rpDelta: 0, moraleDeltaPct: 8, coinsDelta: 15 },
      },
    ],
  },
  {
    id: 'dil_night_sim',
    outlet: 'PIT LANE FM',
    handle: '@PitLaneFM',
    promptEn: 'Your engineers offer an optional overnight simulator run before qualifying.',
    promptTr: 'Mühendislerin sıralama öncesi isteğe bağlı gece simülatör çalışması öneriyor.',
    choices: [
      {
        id: 'approve_sim',
        labelEn: 'Run Full Sim',
        labelTr: 'Tam Simülasyon Yap',
        resultEn: '+7 RP gained (small overtime cost)',
        resultTr: '+7 RP kazanıldı (ufak mesai maliyeti)',
        effect: { fundsDeltaUsd: -20_000, rpDelta: 7, moraleDeltaPct: 2, coinsDelta: 20 },
      },
      {
        id: 'rest_team',
        labelEn: 'Let Crew Rest',
        labelTr: 'Ekibi Dinlendir',
        resultEn: '+7% Morale & crisp pit focus!',
        resultTr: '+%7 Moral ve keskin pit odağı!',
        effect: { fundsDeltaUsd: 0, rpDelta: 1, moraleDeltaPct: 7, coinsDelta: 20 },
      },
      {
        id: 'sponsor_shoot',
        labelEn: 'Film Sponsor Spot',
        labelTr: 'Sponsor Filmi Çek',
        resultEn: '+$130K Production Payout!',
        resultTr: '+$130K Çekim Ödemesi!',
        effect: { fundsDeltaUsd: 130_000, rpDelta: 0, moraleDeltaPct: -1, coinsDelta: 15 },
      },
    ],
  },
  {
    id: 'dil_team_orders',
    outlet: 'TRACK TV',
    handle: '@TrackTV',
    promptEn: 'TV microphones ask whether you will issue team orders if both cars run nose-to-tail.',
    promptTr: 'Mikrofonlar iki araç arka arkaya giderse takım emri verip vermeyeceğini soruyor.',
    choices: [
      {
        id: 'let_race',
        labelEn: 'Let Them Race',
        labelTr: 'Yarışmalarına İzin Ver',
        resultEn: '+50 Pit Coins fan bonus & +3% Morale!',
        resultTr: '+50 Pit Coin taraftar bonusu ve +%3 Moral!',
        effect: { fundsDeltaUsd: 0, rpDelta: 0, moraleDeltaPct: 3, coinsDelta: 50 },
      },
      {
        id: 'team_first',
        labelEn: 'Team Points First',
        labelTr: 'Önce Takım Puanı',
        resultEn: '+$95K Partner Confidence bonus!',
        resultTr: '+$95K Ortak Güven bonusu!',
        effect: { fundsDeltaUsd: 95_000, rpDelta: 2, moraleDeltaPct: 0, coinsDelta: 15 },
      },
      {
        id: 'data_driven',
        labelEn: 'Follow Live Telemetry',
        labelTr: 'Canlı Telemetriye Uy',
        resultEn: '+5 RP Strategy Lab credit!',
        resultTr: '+5 RP Strateji Laboratuvarı kredisi!',
        effect: { fundsDeltaUsd: 0, rpDelta: 5, moraleDeltaPct: 1, coinsDelta: 15 },
      },
    ],
  },
  {
    id: 'dil_brake_temp',
    outlet: 'EURO RACING',
    handle: '@EuroRacing',
    promptEn: 'Practice shows higher-than-expected front brake temperatures on heavy stops.',
    promptTr: 'Antrenmanlarda sert frenlemelerde beklenenden yüksek ön fren sıcaklığı görüldü.',
    choices: [
      {
        id: 'extra_cooling',
        labelEn: 'Open Cooling Ducts',
        labelTr: 'Soğutma Kanallarını Aç',
        resultEn: '+4 RP & safer reliability margin!',
        resultTr: '+4 RP ve daha güvenli dayanıklılık!',
        effect: { fundsDeltaUsd: 0, rpDelta: 4, moraleDeltaPct: 3, coinsDelta: 15 },
      },
      {
        id: 'parts_supplier',
        labelEn: 'Co-Brand Brake Test',
        labelTr: 'Markalı Fren Testi',
        resultEn: '+$125K Technical Partner fee!',
        resultTr: '+$125K Teknik Ortak ödemesi!',
        effect: { fundsDeltaUsd: 125_000, rpDelta: 1, moraleDeltaPct: 0, coinsDelta: 10 },
      },
      {
        id: 'lift_coast',
        labelEn: 'Coach Lift-and-Coast',
        labelTr: 'Gaz Kesme Eğitimi',
        resultEn: '+5% Relationship with both drivers!',
        resultTr: 'İki pilotla +%5 İlişki artışı!',
        effect: { fundsDeltaUsd: 0, rpDelta: 2, moraleDeltaPct: 5, coinsDelta: 15 },
      },
    ],
  },
];

export const COSMETIC_IDS_POOL = [
  'emblem_apex_wing',
  'emblem_checkered_crown',
  'emblem_turbo_bolt',
  'emblem_night_wolf',
  'emblem_carbon_shield',
  'emblem_nordic_star',
  'emblem_sun_crest',
  'emblem_storm_crest',
  'helmet_cobalt_arrow',
  'helmet_crimson_viper',
  'helmet_emerald_grid',
  'helmet_gold_visor',
  'helmet_arctic_pulse',
  'helmet_neon_drift',
  'finish_matte_carbon',
  'finish_anodized_gold',
  'finish_liquid_chrome',
  'finish_sunset_pearl',
];

export function getIsoWeekKey(now = new Date()) {
  const tmp = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getUtcDayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickSeeded(list, seedStr, count) {
  const copy = [...list];
  let seed = hashSeed(seedStr);
  const result = [];
  while (result.length < count && copy.length > 0) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const idx = seed % copy.length;
    result.push(copy.splice(idx, 1)[0]);
  }
  return result;
}

export function getAiProviderStatus() {
  if (process.env.GEMINI_API_KEY?.trim()) {
    return {
      provider: 'gemini',
      model: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    };
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    return {
      provider: 'openrouter',
      model: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-3.5-flash-lite',
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return { provider: 'openai', model: 'gpt-4o-mini' };
  }
  return { provider: 'deterministic', model: 'local-seed-pool' };
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callOptionalLlmJson(prompt) {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const openrouterModel = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-3.5-flash-lite';
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !openrouterKey && !openaiKey) return null;

  const systemRule =
    'Return strictly valid JSON only with no markdown fences. Never mention real trademarks, leagues, teams, drivers, or banned branding (no F1, Formula 1, Ferrari, Mercedes, Red Bull, McLaren, Aston Martin, FIA, Verstappen, Hamilton, Apex).';

  // 1) Primary: Google Gemini API (AI Studio)
  if (geminiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemRule }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.75,
            maxOutputTokens: 2048,
          },
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[fgtm-liveops] Gemini HTTP ${res.status}:`, errBody.slice(0, 220));
      } else {
        const json = await res.json();
        const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        const parsed = parseJsonSafe(raw);
        if (parsed) return parsed;
      }
    } catch (err) {
      console.warn('[fgtm-liveops] Gemini call failed:', err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  // 2) Fallback: OpenRouter
  if (openrouterKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openrouterKey}`,
          'HTTP-Referer': 'https://glitchtech.studio',
          'X-Title': 'Formula GT Manager LiveOps',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: openrouterModel,
          response_format: { type: 'json_object' },
          temperature: 0.75,
          max_tokens: 1600,
          messages: [
            { role: 'system', content: systemRule },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[fgtm-liveops] OpenRouter HTTP ${res.status}:`, errBody.slice(0, 200));
      } else {
        const json = await res.json();
        const raw = json?.choices?.[0]?.message?.content;
        const parsed = parseJsonSafe(raw);
        if (parsed) return parsed;
      }
    } catch (err) {
      console.warn('[fgtm-liveops] OpenRouter call failed:', err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  // 3) Fallback: OpenAI
  if (openaiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          temperature: 0.7,
          messages: [
            { role: 'system', content: systemRule },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[fgtm-liveops] OpenAI HTTP ${res.status}:`, errBody.slice(0, 200));
      } else {
        const json = await res.json();
        const raw = json?.choices?.[0]?.message?.content;
        const parsed = parseJsonSafe(raw);
        if (parsed) return parsed;
      }
    } catch (err) {
      console.warn('[fgtm-liveops] OpenAI call failed:', err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export async function generateWeeklyCrisis(weekKey) {
  const fallbackRaw = pickSeeded(WEEKLY_CRISIS_POOL, weekKey, 1)[0];
  const fallback = validateWeeklyCrisis({ ...fallbackRaw, id: `${fallbackRaw.id}_${weekKey}` });

  const llm = await callOptionalLlmJson(
    `Generate ONE fictional mobile open-wheel motorsport strategy weekly scenario JSON for week ${weekKey}. ` +
      `Forbidden words (in ALL fields including titles, taglines, modifiers): F1, Formula 1, Ferrari, Mercedes, Red Bull, McLaren, Aston Martin, FIA, Verstappen, Hamilton, Apex. ` +
      `Keep modifierEn and modifierTr short and punchy (<= 60 chars, complete phrase, never cut mid-word or trailing verb stem). ` +
      `All Turkish fields (titleTr, taglineTr, modifierTr) MUST be natural, fluent UTF-8 Turkish with proper Turkish diacritics (ç, ğ, ı, İ, ö, ş, ü). NEVER transliterate Turkish to ASCII (write "Dağ", "Sağanak", "Yağmur", "Yüksek", "Çıkın", NEVER "Dag", "Saganak", "Yagmur", "Yuksek", "Cikin") and NEVER invent fake words. ` +
      `trackId must be one of: f1_monza, f1_monaco, f1_spa, f1_silverstone, f1_istanbul, f1_interlagos, f1_yas_marina. ` +
      `Schema: {"trackId":"...","titleEn":"...","titleTr":"...","taglineEn":"...","taglineTr":"...","modifierEn":"...","modifierTr":"...","laps":8,"p1Grid":5,"p2Grid":9,"rainProbability":0.7,"weatherScript":{"warningAtProgress":0.2,"rainStartProgress":0.35,"rainEndProgress":0.9},"rewards":{"goldCoins":650,"silverCoins":380,"bronzeCoins":220}}.`
  );
  const validLlm = llm ? validateWeeklyCrisis({ ...llm, id: `ai_crisis_${weekKey}` }) : null;
  if (validLlm) return { payload: validLlm, source: 'ai' };
  return { payload: fallback, source: 'seed' };
}

export async function generateDailyBundle(dayKey) {
  const fallbackNews = validateDailyNews(pickSeeded(PADDOCK_NEWS_POOL, `news_${dayKey}`, 3));
  const fallbackDilemmas = validateDailyDilemmas(pickSeeded(PADDOCK_DILEMMA_POOL, `dil_${dayKey}`, 3));
  const fallbackShowcase = validateDailyShopShowcase(pickSeeded(COSMETIC_IDS_POOL, `shop_${dayKey}`, 3));

  const [llmNews, llmDil] = await Promise.all([
    callOptionalLlmJson(
      `Generate 3 daily fictional motorsport manager news items for ${dayKey} (EN and TR). ` +
        `Forbidden words (including sender, subjects, and bodies): F1, Formula 1, Ferrari, Mercedes, Red Bull, McLaren, Aston Martin, FIA, Verstappen, Hamilton, Apex. ` +
        `Keep each body concise (under 140 chars). All *Tr fields MUST be natural UTF-8 Turkish with proper diacritics (ç, ğ, ı, İ, ö, ş, ü); never transliterate to ASCII or invent words. Return {"dailyNews":[3 items with sender,subjectEn,subjectTr,bodyEn,bodyTr]}.`
    ),
    callOptionalLlmJson(
      `Generate 2 daily fictional motorsport manager press dilemma cards for ${dayKey} (EN and TR). ` +
        `Forbidden words (including outlet, handle, prompts, choices): F1, Formula 1, Ferrari, Mercedes, Red Bull, McLaren, Aston Martin, FIA, Verstappen, Hamilton, Apex. ` +
        `Keep text concise. All *Tr fields MUST be natural UTF-8 Turkish with proper diacritics (ç, ğ, ı, İ, ö, ş, ü); never transliterate to ASCII or invent words. Return {"dailyDilemmas":[2 items with outlet,handle,promptEn,promptTr,choices:[3 items with id,labelEn,labelTr,resultEn,resultTr,effect:{fundsDeltaUsd,rpDelta,moraleDeltaPct,coinsDelta}]]}.`
    ),
  ]);

  const aiNews = llmNews ? validateDailyNews(llmNews.dailyNews) : null;
  const aiDilemmas = llmDil ? validateDailyDilemmas(llmDil.dailyDilemmas) : null;

  return {
    payload: {
      dailyNews: aiNews ?? fallbackNews,
      dailyDilemmas: aiDilemmas ?? fallbackDilemmas,
      dailyShopShowcase: fallbackShowcase,
    },
    source: aiNews || aiDilemmas ? 'ai' : 'seed',
  };
}

function isStaleOrInvalidWeekly(payload) {
  if (!payload || typeof payload !== 'object') return true;
  if (hasForbiddenTerm(payload)) return true;
  if (payload.trackId === 'apex_gp') return true;
  if (typeof payload.modifierTr !== 'string') return true;
  const modTr = payload.modifierTr.trim();
  if (modTr.length < 4 || /değişti$/i.test(modTr)) return true;
  if (isLikelyBrokenTurkish(payload.titleTr) || isLikelyBrokenTurkish(payload.taglineTr) || isLikelyBrokenTurkish(payload.modifierTr)) {
    return true;
  }
  return false;
}

export async function ensureDailyAndWeeklyContent(db, { force = false, now = new Date() } = {}) {
  const weekKey = getIsoWeekKey(now);
  const dayKey = getUtcDayKey(now);

  const tuningRow = await db.getConfig('balance_tuning');
  if (!tuningRow) {
    await db.setConfig('balance_tuning', DEFAULT_BALANCE_TUNING, 'seed');
  }

  let weeklyRow = await db.getConfig(`weekly:${weekKey}`);
  if (!weeklyRow || force || isStaleOrInvalidWeekly(weeklyRow.payload)) {
    const gen = await generateWeeklyCrisis(weekKey);
    weeklyRow = await db.setConfig(`weekly:${weekKey}`, gen.payload, gen.source);
  }

  let dailyRow = await db.getConfig(`daily:${dayKey}`);
  if (!dailyRow || force || hasForbiddenTerm(dailyRow.payload)) {
    const gen = await generateDailyBundle(dayKey);
    dailyRow = await db.setConfig(`daily:${dayKey}`, gen.payload, gen.source);
  }

  return { weekKey, dayKey, weeklyRow, dailyRow };
}

export async function runTelemetryAnalyst(db, { days = 7 } = {}) {
  const metrics = await db.getRecentTelemetrySummary(days);
  const currentRow = await db.getConfig('balance_tuning');
  const current = clampBalanceTuning(currentRow?.payload ?? DEFAULT_BALANCE_TUNING);

  const proposed = { ...current };
  const notes = [];

  for (const [trackId, st] of Object.entries(metrics.trackStats)) {
    if (st.starts >= 5) {
      const abandonRate = st.abandons / st.starts;
      if (abandonRate > 0.3) {
        proposed.tireWearScale = clampBalanceTuning({ ...proposed, tireWearScale: proposed.tireWearScale - 0.04 }).tireWearScale;
        notes.push(`High abandonment on ${trackId} (${Math.round(abandonRate * 100)}%) → gently soften tireWearScale.`);
      }
    }
    if (st.posCount >= 5) {
      const avgPos = st.posSum / st.posCount;
      if (avgPos > 9.5) {
        proposed.aiPaceScale = clampBalanceTuning({ ...proposed, aiPaceScale: proposed.aiPaceScale - 0.02 }).aiPaceScale;
        notes.push(`Players struggling on ${trackId} (avg P${avgPos.toFixed(1)}) → nudge aiPaceScale down.`);
      } else if (avgPos < 2.2) {
        proposed.aiPaceScale = clampBalanceTuning({ ...proposed, aiPaceScale: proposed.aiPaceScale + 0.02 }).aiPaceScale;
        notes.push(`Players dominating on ${trackId} (avg P${avgPos.toFixed(1)}) → nudge aiPaceScale up.`);
      }
    }
  }

  let clampedProposed = clampBalanceTuning(proposed);
  let summary =
    notes.length > 0
      ? notes.join(' ')
      : `Analyzed ${metrics.totalEvents} telemetry events over ${days}d. Balance metrics look healthy; no aggressive shift needed.`;

  const llmAnalysis = await callOptionalLlmJson(
    `You are a LiveOps game balance analyst for a fictional mobile open-wheel racing manager. ` +
      `Current tuning: ${JSON.stringify(current)}. Last ${days}d telemetry: ${JSON.stringify(metrics)}. ` +
      `Return JSON {"summary":"1-2 concise sentences","proposedTuning":{"tireWearScale":number(0.85..1.2),"aiPaceScale":number(0.92..1.08),"fuelBurnScale":number(0.85..1.15),"pitLossOffsetSec":number(-1.5..1.5)}}.`
  );
  if (llmAnalysis?.summary && typeof llmAnalysis.summary === 'string') {
    summary = llmAnalysis.summary.slice(0, 320);
  }
  if (llmAnalysis?.proposedTuning && typeof llmAnalysis.proposedTuning === 'object') {
    clampedProposed = clampBalanceTuning(llmAnalysis.proposedTuning);
  }

  return db.createProposal({
    summary,
    proposedTuning: clampedProposed,
    metrics,
  });
}
