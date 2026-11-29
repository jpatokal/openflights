/**
 * OpenFlights Mobile — AdSense integration.
 *
 * Interstitials are AdSense Vignette ads, configured in the AdSense dashboard.
 * This module only loads the AdSense script and mounts the bottom banner: a
 * fixed 320x50 unit on phones and the responsive horizontal unit on large
 * screens. It deliberately has no custom full-page ad overlay.
 *
 * Configuration comes from `ads-config.php`, which sets
 * `window.OpenFlightsAdsConfig` before this file runs. When that object is
 * absent, or when the deployment has not supplied an AdSense client/slot via
 * `ads-config.local.php`, the module stays disabled.
 *
 * URL overrides:
 *   ?noads=1               always off, regardless of config
 *   ?mapdebug=1            off (the headless test suite's default)
 *   ?mapdebug=1&ads=1      render the banner markup, but never load AdSense
 *   ?mapdebug=1&elite=G    pretend the signed-in user has that elite level
 *
 * Elite policy:
 *   ""/X  free   -> AdSense script (banner + dashboard-configured vignettes)
 *   S     silver -> banner (AdSense vignettes are account-level, not per-user)
 *   G/P   gold/  -> no script, no banner
 */
(function () {
  "use strict";

  const DEFAULTS = {
    enabled: false,
    banner: {
      enabled: true,
      // Deployment-specific AdSense identifiers; supplied by ads-config.local.php.
      client: "",
      slot: "",
      format: "auto",
      fullWidthResponsive: true,
      // Phones use a fixed 320x50 banner so the pane stays minimal; the
      // responsive auto unit can request a near-square creative at 390px.
      mobile: { width: 320, height: 50 },
    },
  };

  const params = new URLSearchParams(window.location.search);
  const noAds = params.get("noads") === "1";
  const debug = params.get("mapdebug") === "1";

  let config = merge(DEFAULTS, window.OpenFlightsAdsConfig || {});

  // Server config controls normal traffic. In debug builds ads are off unless a
  // test asks for the markup explicitly; even then the AdSense script is not
  // requested, which keeps Puppeteer hermetic.
  if (noAds) {
    config.enabled = false;
  } else if (debug) {
    config.enabled = params.get("ads") === "1";
  }

  const networkAllowed = !debug && !noAds;

  const largeQuery = window.matchMedia(
    "(min-width: 1024px) and (min-height: 700px)"
  );

  let elite = "";
  let bannerEl = null;
  let bannerObserver = null;
  let bannerMode = "";

  function merge(base, override) {
    const out = {};
    const source = override || {};
    Object.keys(base).forEach(function (key) {
      const value = base[key];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        out[key] = merge(value, source[key]);
      } else if (key in source) {
        out[key] = source[key];
      } else {
        out[key] = value;
      }
    });
    // Keep forward-compatible keys the server may add.
    Object.keys(source).forEach(function (key) {
      if (!(key in out)) out[key] = source[key];
    });
    return out;
  }

  function isEnabled() {
    return config.enabled === true;
  }

  // Gold/Platinum never load AdSense. Silver keeps the banner; AdSense vignette
  // ads are account-level, so a Silver user may still see them.
  function tier() {
    if (elite === "G" || elite === "P") return "none";
    if (elite === "S") return "banner";
    return "all";
  }

  function isConfigured() {
    return !!(config.banner.client && config.banner.slot);
  }

  function canShow(kind) {
    if (!isEnabled() || kind !== "banner") return false;
    return (
      isConfigured() && config.banner.enabled !== false && tier() !== "none"
    );
  }

  function adsenseScriptUrl() {
    return (
      "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" +
      encodeURIComponent(config.banner.client)
    );
  }

  function ensureAdsenseScript() {
    if (!networkAllowed || !isConfigured()) return;
    if (document.querySelector('script[src*="adsbygoogle.js"]')) return;
    const script = document.createElement("script");
    script.async = true;
    script.crossOrigin = "anonymous";
    script.src = adsenseScriptUrl();
    document.head.appendChild(script);
  }

  function buildBannerSlot(mode) {
    const ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.dataset.adClient = config.banner.client;
    ins.dataset.adSlot = config.banner.slot;

    if (mode === "desktop") {
      ins.style.display = "block";
      ins.dataset.adFormat = config.banner.format || "auto";
      const fullWidth =
        config.banner.fullWidthResponsive !== false &&
        config.banner.full_width_responsive !== false;
      if (fullWidth) {
        ins.dataset.fullWidthResponsive = "true";
      }
    } else {
      const size = config.banner.mobile || { width: 320, height: 50 };
      ins.style.display = "inline-block";
      ins.style.width =
        Math.max(1, Math.round(Number(size.width) || 320)) + "px";
      ins.style.height =
        Math.max(1, Math.round(Number(size.height) || 50)) + "px";
      ins.dataset.adMobile = "1";
    }

    if (!networkAllowed) {
      // Test/placeholder build: keep the real AdSense markup, but no script and
      // no push, so the suite never contacts Google.
      ins.dataset.adTest = "1";
      ins.textContent = "AdSense banner";
      ins.style.display = "flex";
      ins.style.alignItems = "center";
      ins.style.justifyContent = "center";
    }
    return ins;
  }

  function unobserve() {
    if (bannerObserver) {
      bannerObserver.disconnect();
      bannerObserver = null;
    }
  }

  function observeBannerHeight() {
    if (!bannerEl) return;
    const update = function () {
      const height = Math.ceil(bannerEl.getBoundingClientRect().height);
      document.body.style.setProperty("--ad-banner-h", height + "px");
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      unobserve();
      bannerObserver = new ResizeObserver(update);
      bannerObserver.observe(bannerEl);
    }
  }

  function removeBanner() {
    unobserve();
    if (bannerEl && bannerEl.parentNode) {
      bannerEl.parentNode.removeChild(bannerEl);
    }
    bannerEl = null;
    bannerMode = "";
    document.body.classList.remove("has-ad-banner");
    document.body.style.removeProperty("--ad-banner-h");
  }

  function refresh() {
    if (!isEnabled() || !isConfigured() || tier() === "none") {
      removeBanner();
      return;
    }

    // Vignette ads are driven by the AdSense script, so load it on phones too.
    ensureAdsenseScript();

    if (!canShow("banner")) {
      removeBanner();
      return;
    }

    const mode = largeQuery.matches ? "desktop" : "mobile";
    if (bannerEl && bannerMode !== mode) {
      removeBanner();
    }

    if (!bannerEl) {
      bannerMode = mode;
      bannerEl = document.createElement("aside");
      bannerEl.className = "ad-banner";
      bannerEl.setAttribute("role", "complementary");
      bannerEl.setAttribute("aria-label", "Advertisement");

      const label = document.createElement("span");
      label.className = "ad-banner__label";
      label.textContent = "Advertisement";
      bannerEl.appendChild(label);

      bannerEl.appendChild(buildBannerSlot(mode));
      document.body.appendChild(bannerEl);

      if (networkAllowed) {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      }
      observeBannerHeight();
    }

    document.body.classList.add("has-ad-banner");
  }

  window.OpenFlightsAds = {
    config: config,
    isEnabled: isEnabled,
    setElite: function (code) {
      elite = code || "";
    },
    canShow: canShow,
    refresh: refresh,
  };
})();
