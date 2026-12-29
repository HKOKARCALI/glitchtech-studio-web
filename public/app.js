(function () {
  const KEY = 'gt_lang';
  const state = {
    lang: 'en',
    cat: 'all',
    platform: 'all',
    query: '',
  };

  const CAT_LABELS = {
    all: { en: 'All', tr: 'Tümü' },
    featured: { en: 'Featured Hits', tr: 'Öne Çıkanlar' },
    racing: { en: 'Racing & Drift', tr: 'Yarış & Drift' },
    puzzle: { en: 'Puzzle & Board', tr: 'Bulmaca & Masa' },
    action: { en: 'Action & Escape', tr: 'Aksiyon & Kaçış' },
    kids: { en: 'Kids & Education', tr: 'Çocuk & Eğitim' },
    apps: { en: 'Apps', tr: 'Uygulamalar' },
  };

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function matchesFilters(g) {
    if (state.cat === 'featured' && !g.featured) return false;
    if (state.cat !== 'all' && state.cat !== 'featured' && g.cat !== state.cat) return false;
    if (state.platform === 'ios' && !g.iosUrl) return false;
    if (state.platform === 'android' && !g.androidUrl) return false;
    if (state.query) {
      const q = state.query.toLowerCase();
      const hay = [g.name, g.genreEn, g.genreTr, g.descEn, g.descTr].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function countForCat(games, cat) {
    if (cat === 'all') return games.length;
    if (cat === 'featured') return games.filter((g) => g.featured).length;
    return games.filter((g) => g.cat === cat).length;
  }

  function renderCatalog() {
    const grid = document.getElementById('gamesGrid');
    const games = window.GLITCHTECH_GAMES;
    if (!grid || !Array.isArray(games)) return;

    const lang = state.lang;
    const catWrap = document.getElementById('catFilters');
    if (catWrap) {
      const order = ['all', 'featured', 'racing', 'puzzle', 'action', 'kids', 'apps'];
      catWrap.innerHTML = order
        .map((cat) => {
          const label = CAT_LABELS[cat][lang];
          const cnt = countForCat(games, cat);
          const active = state.cat === cat ? ' active' : '';
          return `<button type="button" class="filter-pill${active}" data-cat="${cat}" aria-pressed="${state.cat === cat}">${esc(label)} <span class="pill-count">${cnt}</span></button>`;
        })
        .join('');
    }

    document.querySelectorAll('[data-platform]').forEach((btn) => {
      const active = btn.dataset.platform === state.platform;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const searchInput = document.getElementById('gamesSearch');
    if (searchInput) {
      searchInput.placeholder = lang === 'tr' ? 'Oyun veya kategori ara...' : 'Search games or genres...';
      searchInput.setAttribute('aria-label', searchInput.placeholder);
    }

    const filtered = games.filter(matchesFilters);
    const countEl = document.getElementById('gamesCount');
    if (countEl) {
      countEl.textContent = lang === 'tr'
        ? `${games.length} oyundan ${filtered.length} tanesi gösteriliyor`
        : `Showing ${filtered.length} of ${games.length} titles`;
    }

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <p>${lang === 'tr' ? 'Aramana uygun oyun bulunamadı.' : 'No titles match your current filters.'}</p>
          <button type="button" class="btn btn-secondary btn-sm" id="resetCatalogBtn">${lang === 'tr' ? 'Filtreleri Sıfırla' : 'Reset Filters'}</button>
        </div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((g) => {
        const genre = lang === 'tr' ? g.genreTr : g.genreEn;
        const desc = lang === 'tr' ? g.descTr : g.descEn;
        const badge = lang === 'tr' ? g.badgeTr : g.badgeEn;
        const tags = [];
        if (badge) tags.push(`<span class="tag tag-gold">${esc(badge)}</span>`);
        tags.push(`<span class="tag">${esc(genre)}</span>`);
        if (g.iosUrl) tags.push('<span class="tag tag-amber tag-ios">iOS</span>');
        if (g.androidUrl) tags.push('<span class="tag tag-cyan tag-android">Android</span>');

        const actions = [];
        if (g.iosUrl) {
          actions.push(`<a class="btn ${g.androidUrl ? 'btn-primary' : 'btn-primary'} btn-sm" href="${esc(g.iosUrl)}" target="_blank" rel="noopener">App Store</a>`);
        }
        if (g.androidUrl) {
          actions.push(`<a class="btn ${g.iosUrl ? 'btn-secondary' : 'btn-primary'} btn-sm" href="${esc(g.androidUrl)}" target="_blank" rel="noopener">Google Play</a>`);
        }
        if (g.detailsUrl) {
          actions.push(`<a class="btn btn-secondary btn-sm" href="${esc(g.detailsUrl)}">${lang === 'tr' ? 'Detaylar' : 'Details'}</a>`);
        }

        return `
          <article class="game-card${g.featured ? ' featured' : ''}">
            <div class="game-top">
              <img class="game-icon" src="${esc(g.icon)}" alt="${esc(g.name)}" loading="lazy" width="68" height="68" />
              <div class="game-meta">
                <h3>${esc(g.name)}</h3>
                <div class="game-tags">${tags.join('')}</div>
              </div>
            </div>
            <p class="game-desc">${esc(desc)}</p>
            <div class="game-actions">${actions.join('')}</div>
          </article>`;
      })
      .join('');
  }

  function applyLang(lang) {
    const valid = lang === 'tr' ? 'tr' : 'en';
    state.lang = valid;
    document.body.setAttribute('data-lang', valid);
    document.documentElement.setAttribute('lang', valid);
    try { localStorage.setItem(KEY, valid); } catch (_) {}
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setLang === valid);
    });
    renderCatalog();
  }

  let initial = 'en';
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'tr' || saved === 'en') initial = saved;
  } catch (_) {}
  applyLang(initial);

  document.addEventListener('click', (e) => {
    const langBtn = e.target.closest('[data-set-lang]');
    if (langBtn) {
      applyLang(langBtn.dataset.setLang);
      return;
    }

    const catBtn = e.target.closest('[data-cat]');
    if (catBtn) {
      state.cat = catBtn.dataset.cat;
      renderCatalog();
      return;
    }

    const platBtn = e.target.closest('[data-platform]');
    if (platBtn) {
      state.platform = platBtn.dataset.platform;
      renderCatalog();
      return;
    }

    if (e.target.closest('#resetCatalogBtn')) {
      state.cat = 'all';
      state.platform = 'all';
      state.query = '';
      const searchInput = document.getElementById('gamesSearch');
      if (searchInput) searchInput.value = '';
      renderCatalog();
      return;
    }

    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      const text = copyBtn.dataset.copy;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          const orig = copyBtn.textContent;
          copyBtn.textContent = document.body.getAttribute('data-lang') === 'tr' ? 'Kopyalandı!' : 'Copied!';
          setTimeout(() => { copyBtn.textContent = orig; }, 1600);
        });
      }
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'gamesSearch') {
      state.query = e.target.value.trim();
      renderCatalog();
    }
  });
})();
