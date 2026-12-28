// Kirana Ledger — Interactive Showcase, GSAP Motion & Release Resolver

(function () {
  const REPO = 'RoshanKumar404/Store-Ledger';
  const FALLBACK_APK_URL = './downloads/kirana-ledger.apk';
  const FALLBACK_LABEL = 'v1.0.0 · kirana-ledger.apk (24.0 MB)';

  // 1. Phone screen switcher with GSAP panel transition
  const tabs = Array.from(document.querySelectorAll('[role="tab"][data-screen]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"][data-panel]'));
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function activateScreen(screenId) {
    tabs.forEach((tab) => {
      const selected = tab.getAttribute('data-screen') === screenId;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    });

    panels.forEach((panel) => {
      const match = panel.getAttribute('data-panel') === screenId;
      panel.classList.toggle('is-active', match);
      if (match && !prefersReduced && window.gsap) {
        window.gsap.fromTo(
          panel.children,
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.28, stagger: 0.04, ease: 'power2.out', clearProps: 'transform,opacity' },
        );
      }
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-screen');
      if (target) activateScreen(target);
    });
  });

  // 2. GSAP Hero & Scroll Choreography (with prefers-reduced-motion guard)
  function initMotion() {
    if (prefersReduced || !window.gsap) return;
    const gsap = window.gsap;
    if (window.ScrollTrigger) {
      gsap.registerPlugin(window.ScrollTrigger);
    }

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      // Hero staggered entrance
      gsap.from('.js-hero-reveal', {
        opacity: 0,
        y: 18,
        duration: 0.55,
        stagger: 0.08,
        ease: 'expo.out',
        clearProps: 'transform,opacity',
      });

      gsap.from('.js-hero-device', {
        opacity: 0,
        y: 22,
        duration: 0.65,
        delay: 0.14,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });

      if (window.ScrollTrigger) {
        // Section intros
        gsap.utils.toArray('.js-scroll-fade').forEach((el) => {
          gsap.from(el, {
            opacity: 0,
            y: 14,
            duration: 0.4,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            scrollTrigger: {
              trigger: el,
              start: 'top 88%',
              once: true,
            },
          });
        });

        // Bento cards wave stagger
        gsap.from('.js-bento-grid .bento-card', {
          opacity: 0,
          y: 18,
          duration: 0.45,
          stagger: 0.07,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: '.js-bento-grid',
            start: 'top 85%',
            once: true,
          },
        });

        // Role cards stagger
        gsap.from('.js-roles-grid .role-card', {
          opacity: 0,
          y: 18,
          duration: 0.45,
          stagger: 0.08,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: '.js-roles-grid',
            start: 'top 85%',
            once: true,
          },
        });

        // Sales curve SVG draw-in
        const chartLine = document.querySelector('.js-chart-line');
        if (chartLine && typeof chartLine.getTotalLength === 'function') {
          const len = chartLine.getTotalLength();
          gsap.set(chartLine, { strokeDasharray: len, strokeDashoffset: len });
          gsap.to(chartLine, {
            strokeDashoffset: 0,
            duration: 0.9,
            ease: 'power2.out',
            scrollTrigger: {
              trigger: chartLine,
              start: 'top 88%',
              once: true,
            },
          });
        }
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMotion);
  } else {
    initMotion();
  }

  // 3. Resolve latest GitHub Release APK asset URL dynamically (fallback to bundled APK)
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
