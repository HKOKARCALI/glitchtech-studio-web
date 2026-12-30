import crypto from 'node:crypto';

export const MARKET_TAX_PCT = 5;
export const PITY_THRESHOLD = 10;

export const RARITY_ORDER = ['bronze', 'silver', 'gold', 'legend'];

export const TRAIT_DEFS = Object.freeze({
  rain_master: { en: 'Rain Master', tr: 'Yağmur Ustası', descEn: '+Wet grip & pace in rain', descTr: 'Yağmurda ekstra tutuş ve hız' },
  tyre_whisperer: { en: 'Tyre Whisperer', tr: 'Lastik Fısıldayanı', descEn: 'Slower tyre wear', descTr: 'Daha yavaş lastik aşınması' },
  overtake_ace: { en: 'Overtake Ace', tr: 'Geçiş Avcısı', descEn: 'Stronger racecraft pace', descTr: 'Daha güçlü geçiş temposu' },
  quali_specialist: { en: 'Quali Specialist', tr: 'Sıralama Uzmanı', descEn: 'Sharp peak lap speed', descTr: 'Yüksek tek tur hızı' },
  lightning_pit: { en: 'Lightning Pit', tr: 'Şimşek Pit', descEn: 'Faster pit-stop service', descTr: 'Daha hızlı pit süresi' },
  aero_guru: { en: 'Aero Guru', tr: 'Aero Dehası', descEn: 'High-speed efficiency', descTr: 'Yüksek hız verimliliği' },
  fuel_saver: { en: 'Fuel Saver', tr: 'Yakıt Uzmanı', descEn: 'Lower stint consumption', descTr: 'Daha düşük tüketim' },
  weather_oracle: { en: 'Weather Oracle', tr: 'Hava Kâhini', descEn: 'Smart wet crossover call', descTr: 'İsabetli yağmur stratejisi' },
});

export const CARD_TEMPLATES = Object.freeze([
  // ==================== DRIVERS (18 trademark-safe originals) ====================
  { templateId: 'drv_soren_lind', name: 'S. Lindqvist', countryFlag: '🇸🇪', role: 'driver', rarity: 'bronze', baseOvr: 66, trait: 'fuel_saver' },
  { templateId: 'drv_tomas_novak', name: 'T. Novak', countryFlag: '🇨🇿', role: 'driver', rarity: 'bronze', baseOvr: 67, trait: 'overtake_ace' },
  { templateId: 'drv_diego_mendez', name: 'D. Mendez', countryFlag: '🇲🇽', role: 'driver', rarity: 'bronze', baseOvr: 68, trait: 'tyre_whisperer' },
  { templateId: 'drv_kenji_sato', name: 'K. Sato', countryFlag: '🇯🇵', role: 'driver', rarity: 'bronze', baseOvr: 69, trait: 'rain_master' },
  { templateId: 'drv_emre_kaya', name: 'E. Kaya', countryFlag: '🇹🇷', role: 'driver', rarity: 'bronze', baseOvr: 70, trait: 'overtake_ace' },
  { templateId: 'drv_liam_hart', name: 'L. Hart', countryFlag: '🇬🇧', role: 'driver', rarity: 'bronze', baseOvr: 71, trait: 'quali_specialist' },

  { templateId: 'drv_luca_bellini', name: 'L. Bellini', countryFlag: '🇮🇹', role: 'driver', rarity: 'silver', baseOvr: 75, trait: 'quali_specialist' },
  { templateId: 'drv_henrik_holm', name: 'H. Holm', countryFlag: '🇳🇴', role: 'driver', rarity: 'silver', baseOvr: 76, trait: 'rain_master' },
  { templateId: 'drv_pablo_vega', name: 'P. Vega', countryFlag: '🇪🇸', role: 'driver', rarity: 'silver', baseOvr: 77, trait: 'tyre_whisperer' },
  { templateId: 'drv_deniz_arslan', name: 'D. Arslan', countryFlag: '🇹🇷', role: 'driver', rarity: 'silver', baseOvr: 78, trait: 'overtake_ace' },
  { templateId: 'drv_hugo_moreau', name: 'H. Moreau', countryFlag: '🇫🇷', role: 'driver', rarity: 'silver', baseOvr: 79, trait: 'fuel_saver' },
  { templateId: 'drv_noah_keller', name: 'N. Keller', countryFlag: '🇨🇭', role: 'driver', rarity: 'silver', baseOvr: 80, trait: 'aero_guru' },

  { templateId: 'drv_mateo_silva', name: 'M. Silva', countryFlag: '🇧🇷', role: 'driver', rarity: 'gold', baseOvr: 84, trait: 'rain_master' },
  { templateId: 'drv_felix_richter', name: 'F. Richter', countryFlag: '🇩🇪', role: 'driver', rarity: 'gold', baseOvr: 85, trait: 'tyre_whisperer' },
  { templateId: 'drv_antoine_clair', name: 'A. Clair', countryFlag: '🇫🇷', role: 'driver', rarity: 'gold', baseOvr: 86, trait: 'quali_specialist' },
  { templateId: 'drv_sofia_valenti', name: 'S. Valenti', countryFlag: '🇮🇹', role: 'driver', rarity: 'gold', baseOvr: 87, trait: 'quali_specialist' },
  { templateId: 'drv_oscar_vance', name: 'O. Vance', countryFlag: '🇦🇺', role: 'driver', rarity: 'gold', baseOvr: 88, trait: 'overtake_ace' },

  { templateId: 'drv_max_vermeer', name: 'M. Vermeer', countryFlag: '🇳🇱', role: 'driver', rarity: 'legend', baseOvr: 92, trait: 'rain_master' },
  { templateId: 'drv_elena_delgado', name: 'E. Delgado', countryFlag: '🇪🇸', role: 'driver', rarity: 'legend', baseOvr: 93, trait: 'overtake_ace' },
  { templateId: 'drv_leo_norton', name: 'L. Norton', countryFlag: '🇬🇧', role: 'driver', rarity: 'legend', baseOvr: 94, trait: 'tyre_whisperer' },

  // ==================== TECHNICIANS (12 originals: engineer / pit_chief / strategist) ====================
  { templateId: 'eng_marco_conti', name: 'M. Conti', countryFlag: '🇮🇹', role: 'chief_engineer', rarity: 'bronze', baseOvr: 66, trait: 'aero_guru' },
  { templateId: 'eng_jules_bernard', name: 'J. Bernard', countryFlag: '🇫🇷', role: 'chief_engineer', rarity: 'silver', baseOvr: 77, trait: 'tyre_whisperer' },
  { templateId: 'eng_stefan_voss', name: 'S. Voss', countryFlag: '🇩🇪', role: 'chief_engineer', rarity: 'gold', baseOvr: 86, trait: 'aero_guru' },
  { templateId: 'eng_adrian_croft', name: 'A. Croft', countryFlag: '🇬🇧', role: 'chief_engineer', rarity: 'legend', baseOvr: 93, trait: 'aero_guru' },

  { templateId: 'pit_yusuf_demir', name: 'Y. Demir', countryFlag: '🇹🇷', role: 'pit_chief', rarity: 'bronze', baseOvr: 67, trait: 'lightning_pit' },
  { templateId: 'pit_raf_costa', name: 'R. Costa', countryFlag: '🇧🇷', role: 'pit_chief', rarity: 'silver', baseOvr: 76, trait: 'lightning_pit' },
  { templateId: 'pit_hana_watanabe', name: 'H. Watanabe', countryFlag: '🇯🇵', role: 'pit_chief', rarity: 'gold', baseOvr: 85, trait: 'lightning_pit' },
  { templateId: 'pit_pietro_rossi', name: 'P. Rossi', countryFlag: '🇮🇹', role: 'pit_chief', rarity: 'legend', baseOvr: 92, trait: 'lightning_pit' },

  { templateId: 'str_claire_reed', name: 'C. Reed', countryFlag: '🇬🇧', role: 'strategist', rarity: 'bronze', baseOvr: 68, trait: 'weather_oracle' },
  { templateId: 'str_elena_ruiz', name: 'E. Ruiz', countryFlag: '🇪🇸', role: 'strategist', rarity: 'silver', baseOvr: 78, trait: 'weather_oracle' },
  { templateId: 'str_anna_becker', name: 'A. Becker', countryFlag: '🇩🇪', role: 'strategist', rarity: 'gold', baseOvr: 87, trait: 'tyre_whisperer' },
  { templateId: 'str_hiro_tanaka', name: 'H. Tanaka', countryFlag: '🇯🇵', role: 'strategist', rarity: 'legend', baseOvr: 91, trait: 'weather_oracle' },
]);

export const PACK_DEFS = Object.freeze([
  {
    id: 'daily_free_pack',
    nameEn: 'Daily Free Scout Pack',
    nameTr: 'Günlük Ücretsiz Keşif Paketi',
    descEn: '1 free card every day! Build your garage for free.',
    descTr: 'Her gün 1 ücretsiz kart! Garajını bedava güçlendir.',
    priceCoins: 0,
    cardCount: 1,
    guaranteedMinRarity: 'bronze',
    dailyFree: true,
    dropRates: { bronze: 78, silver: 18, gold: 3.5, legend: 0.5 },
    accent: '#4ade80',
  },
  {
    id: 'bronze_pack',
    nameEn: 'Bronze Paddock Pack',
    nameTr: 'Bronz Padok Paketi',
    descEn: '2 cards — great for quick roster depth & market flips.',
    descTr: '2 kart — kadroyu derinleştir ve pazarda sat.',
    priceCoins: 350,
    cardCount: 2,
    guaranteedMinRarity: 'bronze',
    dailyFree: false,
    dropRates: { bronze: 65, silver: 25, gold: 8, legend: 2 },
    accent: '#d97706',
  },
  {
    id: 'silver_pack',
    nameEn: 'Silver Strategy Pack',
    nameTr: 'Gümüş Strateji Paketi',
    descEn: '3 cards with at least 1 Silver+ driver or technician.',
    descTr: 'En az 1 Gümüş+ pilot veya teknisyen garantili 3 kart.',
    priceCoins: 750,
    cardCount: 3,
    guaranteedMinRarity: 'silver',
    dailyFree: false,
    dropRates: { bronze: 40, silver: 40, gold: 16, legend: 4 },
    accent: '#cbd5e1',
  },
  {
    id: 'gold_pack',
    nameEn: 'Gold Grand Prix Pack',
    nameTr: 'Altın Grand Prix Paketi',
    descEn: '3 cards with at least 1 Gold+ star guaranteed!',
    descTr: 'En az 1 Altın+ yıldız garantili 3 kart!',
    priceCoins: 1400,
    cardCount: 3,
    guaranteedMinRarity: 'gold',
    dailyFree: false,
    dropRates: { bronze: 15, silver: 35, gold: 38, legend: 12 },
    accent: '#facc15',
  },
  {
    id: 'legend_pack',
    nameEn: 'Icon Championship Pack',
    nameTr: 'Efsane Şampiyona Paketi',
    descEn: '3 elite cards with 35% Legend drop rate!',
    descTr: '%35 Efsane şanslı 3 elit kart!',
    priceCoins: 2400,
    cardCount: 3,
    guaranteedMinRarity: 'gold',
    dailyFree: false,
    dropRates: { bronze: 0, silver: 20, gold: 45, legend: 35 },
    accent: '#c084fc',
  },
]);

export const DEFAULT_ANNOUNCEMENTS = Object.freeze([
  {
    id: 'v16_wind_tunnel_pass',
    active: true,
    priority: 165,
    badgeEn: 'NEW UPDATE • v1.6',
    badgeTr: 'YENİ GÜNCELLEME • v1.6',
    badgeEs: 'NUEVA ACTUALIZACIÓN • v1.6',
    badgePt: 'NOVA ATUALIZAÇÃO • v1.6',
    titleEn: '3D Wind Tunnel, 16 Circuits & Monthly Pass!',
    titleTr: '3D Rüzgar Tüneli, 16 Pist & Aylık Pass!',
    titleEs: '¡Túnel de Viento 3D, 16 Circuitos y Pase!',
    titlePt: 'Túnel de Vento 3D, 16 Pistas e Passe Mensal!',
    bodyEn:
      'Tune wing & aero balance in the new 3D Wind Tunnel CFD Lab for real race pace bonuses, race across 16 World Circuits & V10 Legends duels, and unlock rewards in the new Monthly Paddock Pass!',
    bodyTr:
      'Yeni 3D Rüzgar Tüneli CFD Lab ile kanat ve aero dengesini ayarla, 16 Dünya Pisti ve V10 Efsaneleri düellolarında yarış, yeni Aylık Paddock Pass ile özel ödülleri aç!',
    bodyEs:
      'Ajusta el alerón y la aerodinámica en el nuevo Túnel de Viento 3D para ganar ritmo real, compite en 16 circuitos y duelos V10 Legends, y desbloquea premios en el Pase Mensual.',
    bodyPt:
      'Ajuste asas e aerodinâmica no novo Túnel de Vento 3D para bônus reais na pista, corra em 16 circuitos e duelos V10 Legends, e libere prêmios no novo Passe Mensal!',
    highlightsEn: [
      '3D Wind Tunnel CFD Lab in Garage with live setup bonus',
      '16 World Circuits & Classic V10 Legends (1994-2006) duels',
      '5-Red-Lights grid start cam & Live 3D Pit Wall TV booth',
      'Monthly Paddock Pass + 3D helmet & emblem car sync',
    ],
    highlightsTr: [
      'Garajda canlı setup bonuslu 3D Rüzgar Tüneli CFD Lab',
      '16 Dünya Pisti ve Klasik V10 Efsaneleri (1994-2006)',
      '5 kırmızı ışıklı grid kamerası ve Canlı 3D Pit Duvarı TV',
      'Aylık Paddock Pass + araçta 3D kask ve arma senkronu',
    ],
    highlightsEs: [
      'Túnel de Viento 3D en el Garaje con bono real de puesta a punto',
      '16 Circuitos Mundiales y duelos Clásicos V10 (1994-2006)',
      'Cámara de salida con 5 luces rojas y TV Pit Wall 3D en vivo',
      'Pase Mensual de Paddock + cascos y emblemas 3D en el coche',
    ],
    highlightsPt: [
      'Túnel de Vento 3D na Garagem com bônus real de acerto',
      '16 Circuitos Mundiais e duelos Clássicos V10 (1994-2006)',
      'Câmera de largada 5 luzes vermelhas e TV Pit Wall 3D ao vivo',
      'Passe Mensal de Paddock + capacetes e emblemas 3D no carro',
    ],
    ctaLabelEn: 'EXPLORE PADDOCK PASS',
    ctaLabelTr: "PADDOCK PASS'I KEŞFET",
    ctaLabelEs: 'VER PASE MENSUAL',
    ctaLabelPt: 'VER PASSE MENSAL',
    ctaTarget: 'pass',
    expiresAtIso: '2027-06-01T00:00:00.000Z',
  },
  {
    id: 'v14_global_langs_pitwall',
    active: true,
    priority: 140,
    badgeEn: 'NEW UPDATE • v1.4',
    badgeTr: 'YENİ GÜNCELLEME • v1.4',
    badgeEs: 'NUEVA ACTUALIZACIÓN • v1.4',
    badgePt: 'NOVA ATUALIZAÇÃO • v1.4',
    titleEn: 'Spanish & Portuguese + Pit Wall Radio Live!',
    titleTr: 'İspanyolca & Portekizce + Sesli Telsiz Yayında!',
    titleEs: '¡Español, Portugués y Radio en Vivo!',
    titlePt: 'Espanhol, Português e Rádio ao Vivo!',
    bodyEn:
      'Play in English, Turkish, Spanish, or Brazilian Portuguese! Plus Pit Wall Inbox decisions, Academy Wonderkids, voiced Team Radio orders, and instant rewarded bonus coins.',
    bodyTr:
      'İngilizce, Türkçe, İspanyolca ve Portekizce dil desteği! Pit Duvarı Gelen Kutusu, Wonderkid Akademi, sesli Team Radio ve bonus Coin fırsatlarıyla yarış.',
    bodyEs:
      '¡Juega en inglés, turco, español o portugués! Incluye Bandeja del Muro, Jóvenes Promesas, radio con voz y monedas extra.',
    bodyPt:
      'Jogue em inglês, turco, espanhol ou português brasileiro! Inclui Caixa do Pit Wall, Jovens Talentos, rádio com voz e moedas bônus.',
    highlightsEn: [
      'Full EN / TR / ES / PT localization across every screen',
      'Pit Wall Inbox decisions & Academy Wonderkid scouting',
      'Voiced Team Radio orders & faster Card Market rewards',
    ],
    highlightsTr: [
      'Tüm ekranlarda tam EN / TR / ES / PT dil desteği',
      'Pit Duvarı Gelen Kutusu kararları ve Wonderkid keşfi',
      'Sesli Team Radio emirleri ve Kart Pazarı bonusları',
    ],
    highlightsEs: [
      'Traducción completa EN / TR / ES / PT en todo el juego',
      'Bandeja del Muro y ojeo de jóvenes promesas',
      'Radio con voz, órdenes de equipo y monedas bonus',
    ],
    highlightsPt: [
      'Tradução completa EN / TR / ES / PT em todas as telas',
      'Decisões do Pit Wall e olheiros de jovens talentos',
      'Rádio com voz, ordens de equipe e moedas bônus',
    ],
    ctaLabelEn: 'EXPLORE NOW',
    ctaLabelTr: 'HEMEN KEŞFET',
    ctaLabelEs: 'EXPLORAR AHORA',
    ctaLabelPt: 'EXPLORAR AGORA',
    ctaTarget: 'cards',
    expiresAtIso: '2027-06-01T00:00:00.000Z',
  },
  {
    id: 'v12_cards_market_launch',
    active: true,
    priority: 100,
    badgeEn: 'NEW UPDATE • v1.2',
    badgeTr: 'YENİ GÜNCELLEME • v1.2',
    titleEn: 'Paddock Cards & Global Transfer Market!',
    titleTr: 'Padok Kartları & Küresel Transfer Pazarı!',
    bodyEn:
      'Open Daily Free & Gold Packs to sign elite Drivers and Technicians. Level them up in races, then sell or bid on the Global Transfer Market with 5% Paddock tax!',
    bodyTr:
      'Günlük ücretsiz ve Altın paketlerden elit Pilot ve Teknisyen kartları çıkar. Yarışlarda XP kazanıp geliştir, sonra Küresel Transfer Pazarında sat veya teklif ver!',
    highlightsEn: [
      'Driver & Tech cards boost pace, rain grip, tyres & pit stops',
      'Clear Drop Rates + Gold+ guaranteed every 10 paid packs',
      'Bid, Buy Now & Auction-End local alerts built in',
    ],
    highlightsTr: [
      'Pilot & teknisyen kartları hız, yağmur tutuşu, lastik ve piti güçlendirir',
      'Şeffaf çıkma oranları + 10 pakette 1 kesin Altın+ garantisi',
      'Açık artırma, Hemen Al ve bitiş bildirimleri hazır',
    ],
    ctaLabelEn: 'OPEN CARDS & MARKET',
    ctaLabelTr: 'KARTLAR & PAZARI AÇ',
    ctaTarget: 'cards',
    expiresAtIso: '2027-06-01T00:00:00.000Z',
  },
]);

export function getPackDef(packId) {
  return PACK_DEFS.find((p) => p.id === packId) || null;
}

export function getPriceBand(rarity, ovr, level = 1, wins = 0, podiums = 0) {
  const rarityBase = {
    bronze: 220,
    silver: 550,
    gold: 1350,
    legend: 2900,
  }[rarity] ?? 220;
  const lvlBonus = Math.max(0, (Number(level) || 1) - 1) * 140;
  const provenanceBonus = Math.min(900, Math.max(0, Number(wins) || 0) * 55 + Math.max(0, Number(podiums) || 0) * 20);
  const ovrMult = Math.max(0.85, Math.min(1.6, 0.75 + (Number(ovr) || 68) / 140));
  const mid = Math.round((rarityBase + lvlBonus + provenanceBonus) * ovrMult);
  const minPrice = Math.max(100, Math.round((mid * 0.55) / 10) * 10);
  const maxPrice = Math.max(minPrice + 200, Math.round((mid * 2.4) / 10) * 10);
  return { minPrice, maxPrice, suggestedPrice: Math.round(mid / 10) * 10 };
}

function buildStatsForTemplate(tpl, ovr) {
  const clampStat = (v) => Math.max(40, Math.min(99, Math.round(v)));
  if (tpl.role === 'driver') {
    const wetBoost = tpl.trait === 'rain_master' ? 6 : 0;
    const tyreBoost = tpl.trait === 'tyre_whisperer' ? 6 : 0;
    const rcBoost = tpl.trait === 'overtake_ace' ? 5 : 0;
    const paceBoost = tpl.trait === 'quali_specialist' ? 4 : 0;
    return {
      pace: clampStat(ovr + paceBoost),
      racecraft: clampStat(ovr - 1 + rcBoost),
      wet: clampStat(ovr - 2 + wetBoost),
      tyre: clampStat(ovr - 1 + tyreBoost),
      pitBonusMs: 0,
      wearReductionPct: tpl.trait === 'tyre_whisperer' ? 4 : 1,
    };
  }
  if (tpl.role === 'pit_chief') {
    const pitMs = Math.round(Math.max(40, Math.min(340, (ovr - 55) * 7.5 + (tpl.trait === 'lightning_pit' ? 35 : 0))));
    return {
      pace: 0,
      racecraft: 0,
      wet: 0,
      tyre: clampStat(ovr - 5),
      pitBonusMs: pitMs,
      wearReductionPct: 0,
    };
  }
  // chief_engineer or strategist
  const wearPct = Number(Math.max(2, Math.min(11, (ovr - 55) * 0.23 + (tpl.trait === 'tyre_whisperer' ? 2 : 0))).toFixed(1));
  return {
    pace: Math.round(Math.max(0, (ovr - 62) * 0.12) * 10) / 10,
    racecraft: 0,
    wet: tpl.trait === 'weather_oracle' ? 5 : 0,
    tyre: clampStat(ovr),
    pitBonusMs: 0,
    wearReductionPct: wearPct,
  };
}

export function instantiateCardFromTemplate(tpl, opts = {}) {
  const level = Math.max(1, Math.min(10, Math.floor(Number(opts.level) || 1)));
  const ovr = Math.min(99, tpl.baseOvr + (level - 1) + (opts.ovrOffset || 0));
  return {
    cardId: opts.cardId || `card_${crypto.randomBytes(6).toString('hex')}`,
    templateId: tpl.templateId,
    name: tpl.name,
    countryFlag: tpl.countryFlag,
    role: tpl.role,
    rarity: tpl.rarity,
    trait: tpl.trait,
    ovr,
    level,
    xp: Math.max(0, Math.floor(Number(opts.xp) || 0)),
    stats: buildStatsForTemplate(tpl, ovr),
    equippedSlot: opts.equippedSlot ?? null,
    inMarket: Boolean(opts.inMarket),
    source: opts.source || 'pack',
    races: Math.max(0, Math.floor(Number(opts.races) || 0)),
    wins: Math.max(0, Math.floor(Number(opts.wins) || 0)),
    podiums: Math.max(0, Math.floor(Number(opts.podiums) || 0)),
    trainedBy: opts.trainedBy || null,
  };
}

export function generateStarterCards() {
  const d1 = CARD_TEMPLATES.find((t) => t.templateId === 'drv_emre_kaya');
  const d2 = CARD_TEMPLATES.find((t) => t.templateId === 'drv_diego_mendez');
  const eng = CARD_TEMPLATES.find((t) => t.templateId === 'eng_marco_conti');
  const pit = CARD_TEMPLATES.find((t) => t.templateId === 'pit_yusuf_demir');
  return [
    instantiateCardFromTemplate(d1, { equippedSlot: 'driver1', source: 'starter' }),
    instantiateCardFromTemplate(d2, { equippedSlot: 'driver2', source: 'starter' }),
    instantiateCardFromTemplate(eng, { equippedSlot: 'engineer', source: 'starter' }),
    instantiateCardFromTemplate(pit, { equippedSlot: 'pit_chief', source: 'starter' }),
  ];
}

function pickRarity(dropRates, minRarity = 'bronze') {
  const roll = Math.random() * 100;
  let rarity = 'bronze';
  const legendCut = dropRates.legend;
  const goldCut = legendCut + dropRates.gold;
  const silverCut = goldCut + dropRates.silver;
  if (roll < legendCut) rarity = 'legend';
  else if (roll < goldCut) rarity = 'gold';
  else if (roll < silverCut) rarity = 'silver';
  else rarity = 'bronze';

  if (RARITY_ORDER.indexOf(rarity) < RARITY_ORDER.indexOf(minRarity)) {
    return minRarity;
  }
  return rarity;
}

export function rollPackCards(packId, currentPity = 0) {
  const pack = getPackDef(packId);
  if (!pack) return null;
  let nextPity = pack.dailyFree ? currentPity : currentPity + 1;
  const triggerPity = !pack.dailyFree && nextPity >= PITY_THRESHOLD;

  const cards = [];
  let pulledGoldOrBetter = false;
  for (let i = 0; i < pack.cardCount; i++) {
    let minR = i === 0 ? pack.guaranteedMinRarity : 'bronze';
    if (triggerPity && i === 0) {
      minR = 'gold';
    }
    const rarity = pickRarity(pack.dropRates, minR);
    if (rarity === 'gold' || rarity === 'legend') pulledGoldOrBetter = true;
    const pool = CARD_TEMPLATES.filter((t) => t.rarity === rarity);
    const tpl = pool[Math.floor(Math.random() * pool.length)] || CARD_TEMPLATES[0];
    cards.push(instantiateCardFromTemplate(tpl, { source: pack.id }));
  }

  if (pulledGoldOrBetter && !pack.dailyFree) {
    nextPity = 0;
  }
  return { cards, nextPity, triggeredPity: triggerPity };
}

export function generateAiScoutCard(seedNum = 0) {
  const idx = Math.abs(Math.floor(seedNum)) % CARD_TEMPLATES.length;
  const tpl = CARD_TEMPLATES[idx];
  const level = seedNum % 4 === 0 ? 3 : seedNum % 2 === 0 ? 2 : 1;
  const races = (seedNum % 5) + level * 2;
  const wins = tpl.rarity === 'legend' ? Math.max(1, (seedNum % 4) + 1) : tpl.rarity === 'gold' ? (seedNum % 3) : seedNum % 2;
  const podiums = Math.min(races, wins + (seedNum % 3) + (tpl.rarity === 'bronze' ? 0 : 1));
  return instantiateCardFromTemplate(tpl, {
    level,
    source: 'ai_scout',
    races,
    wins,
    podiums,
  });
}

const VALID_CAREER_TRAITS = ['rain_master', 'tyre_whisperer', 'overtake_ace', 'quali_specialist', 'fuel_saver'];

export function buildCareerMintedCard({
  driverName,
  countryFlag = '🏁',
  avgAttr = 12,
  stars = 3,
  wins = 0,
  podiums = 0,
  races = 1,
  traitHint = 'overtake_ace',
  trainedBy = 'GT Academy',
}) {
  const cleanRaces = Math.max(1, Math.min(200, Math.floor(Number(races) || 1)));
  const cleanWins = Math.max(0, Math.min(cleanRaces, Math.floor(Number(wins) || 0)));
  const cleanPodiums = Math.max(cleanWins, Math.min(cleanRaces, Math.floor(Number(podiums) || 0)));
  const rawAttr = Number(avgAttr) || 12;
  const normalizedAttr = rawAttr <= 22 ? rawAttr * 4.5 : rawAttr; // support 0..20 or 40..99 scale
  const starBoost = Math.max(1, Math.min(5, Number(stars) || 2.5)) * 2.4;
  const winBoost = Math.min(6, cleanWins * 1.1 + cleanPodiums * 0.35);
  let ovr = Math.round(Math.max(66, Math.min(92, 48 + normalizedAttr * 0.36 + starBoost + winBoost)));
  if (ovr >= 90 && cleanWins < 3) ovr = 89;

  const rarity = ovr >= 90 ? 'legend' : ovr >= 82 ? 'gold' : ovr >= 73 ? 'silver' : 'bronze';
  const trait = VALID_CAREER_TRAITS.includes(traitHint) ? traitHint : 'overtake_ace';
  const level = Math.max(1, Math.min(10, 1 + Math.floor(cleanRaces / 3) + Math.floor(cleanWins / 2)));
  const tpl = {
    templateId: 'career_custom_driver',
    name: String(driverName || 'Academy Driver').slice(0, 28),
    countryFlag: String(countryFlag || '🏁').slice(0, 12),
    role: 'driver',
    rarity,
    trait,
    baseOvr: ovr - (level - 1),
  };
  return instantiateCardFromTemplate(tpl, {
    level,
    ovrOffset: 0,
    equippedSlot: null,
    inMarket: false,
    source: 'career_academy',
    races: cleanRaces,
    wins: cleanWins,
    podiums: cleanPodiums,
    trainedBy: String(trainedBy || 'GT Academy').slice(0, 24),
  });
}

export function applyCardXp(card, xpGain) {
  const xpPerLevel = 120;
  let level = Math.max(1, Math.min(10, Number(card.level) || 1));
  let xp = Math.max(0, Number(card.xp) || 0) + Math.max(0, Math.round(xpGain));
  let ovr = Number(card.ovr) || 68;
  let leveledUp = false;

  while (level < 10 && xp >= xpPerLevel) {
    xp -= xpPerLevel;
    level += 1;
    ovr = Math.min(99, ovr + 1);
    leveledUp = true;
  }
  if (level >= 10) xp = Math.min(xp, xpPerLevel);

  const tpl = CARD_TEMPLATES.find((t) => t.templateId === card.templateId) || { role: card.role, trait: card.trait };
  const stats = buildStatsForTemplate(tpl, ovr);
  return {
    ...card,
    level,
    xp,
    ovr,
    stats,
    leveledUp,
  };
}
