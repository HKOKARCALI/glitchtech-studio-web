(function () {
  const KEY = 'gt_lang';
  function applyLang(lang) {
    const valid = lang === 'tr' ? 'tr' : 'en';
    document.body.setAttribute('data-lang', valid);
    document.documentElement.setAttribute('lang', valid);
    try { localStorage.setItem(KEY, valid); } catch (_) {}
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setLang === valid);
    });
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
})();
