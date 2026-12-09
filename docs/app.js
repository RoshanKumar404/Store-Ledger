// Kirana Ledger — Showcase & Download Interactivity

(function () {
  const REPO = 'RoshanKumar404/Store-Ledger';
  const FALLBACK_APK_URL = './downloads/kirana-ledger.apk';
  const FALLBACK_LABEL = 'v1.0.0 · kirana-ledger.apk (24.0 MB)';

  // 1. Phone preview tab switcher
  const tabs = Array.from(document.querySelectorAll('[role="tab"][data-screen]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"][data-panel]'));

  function activateScreen(screenId) {
    tabs.forEach((tab) => {
      const selected = tab.getAttribute('data-screen') === screenId;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    panels.forEach((panel) => {
      const match = panel.getAttribute('data-panel') === screenId;
      panel.classList.toggle('is-active', match);
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-screen');
      if (target) activateScreen(target);
    });
  });

  // 2. Resolve latest GitHub Release APK asset URL dynamically
  const downloadButtons = Array.from(document.querySelectorAll('[data-apk-download]'));
  const releaseMetaEl = document.getElementById('release-meta');

  function setDownloadTarget(url, label) {
    downloadButtons.forEach((btn) => {
      btn.setAttribute('href', url);
    });
    if (releaseMetaEl && label) {
      releaseMetaEl.textContent = label;
    }
  }

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((release) => {
      if (!release) {
        setDownloadTarget(FALLBACK_APK_URL, FALLBACK_LABEL);
        return;
      }
      const apkAsset = Array.isArray(release.assets)
        ? release.assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk'))
        : null;

      if (apkAsset && apkAsset.browser_download_url) {
        const sizeMb = apkAsset.size ? `${(apkAsset.size / (1024 * 1024)).toFixed(1)} MB` : 'Android APK';
        const tag = release.tag_name || 'Latest';
        setDownloadTarget(apkAsset.browser_download_url, `${tag} · ${apkAsset.name} (${sizeMb})`);
      } else {
        setDownloadTarget(FALLBACK_APK_URL, FALLBACK_LABEL);
      }
    })
    .catch(() => {
      setDownloadTarget(FALLBACK_APK_URL, FALLBACK_LABEL);
    });
})();
