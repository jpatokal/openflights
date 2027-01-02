"use strict";

/**
 * AdSense banner and elite badges.
 *
 * Ads are off in the suite's default debug load. The "enabled" pages use
 * ?mapdebug=1&ads=1, which renders the real AdSense <ins> markup but never
 * loads or calls the Google script, so the suite stays hermetic. Vignette
 * interstitials are AdSense dashboard settings and have no client-side code.
 */

const h = require("../lib/harness");

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const TEST_AD_CONFIG = {
  enabled: true,
  banner: { client: "ca-pub-test", slot: "test-slot" },
};

function withQuery(url, query) {
  return url + (url.indexOf("?") === -1 ? "?" : "&") + query;
}

async function openPage(browser, url, viewport, adsConfig) {
  const page = await browser.newPage();
  if (viewport) await page.setViewport(viewport);
  if (adsConfig) {
    await page.evaluateOnNewDocument((config) => {
      window.OpenFlightsAdsConfig = config;
    }, adsConfig);
  }
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (viewport && viewport.width >= 1024) {
    await page.waitForFunction(
      () => document.body.classList.contains("desktop-layout"),
      { timeout: 10000 }
    );
  }
  await h.waitForAppReady(page);
  return { page, errors };
}

function adState() {
  const ins = document.querySelector(".ad-banner ins.adsbygoogle");
  return {
    banner: !!document.querySelector(".ad-banner"),
    ins: ins
      ? {
          client: ins.getAttribute("data-ad-client"),
          slot: ins.getAttribute("data-ad-slot"),
          format: ins.getAttribute("data-ad-format"),
          responsive: ins.getAttribute("data-full-width-responsive"),
          test: ins.getAttribute("data-ad-test"),
        }
      : null,
    script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
    interstitial: !!document.querySelector(".ad-interstitial"),
    external: performance
      .getEntriesByType("resource")
      .filter((entry) => /googlesyndication|doubleclick/.test(entry.name))
      .length,
  };
}

module.exports = [
  {
    name: "ads: the default debug build renders no ad nodes or requests",
    async run({ page }) {
      const result = await page.evaluate(adState);
      h.assertEqual(
        await page.evaluate(() => typeof window.OpenFlightsAds),
        "object",
        "the ads module is loaded"
      );
      h.assertEqual(
        await page.evaluate(() => window.OpenFlightsAds.isEnabled()),
        false,
        "ads are disabled by default"
      );
      h.assert(!result.banner, "no banner is rendered");
      h.assertEqual(result.ins, null, "no AdSense unit is rendered");
      h.assert(!result.script, "the AdSense script is not loaded");
      h.assert(!result.interstitial, "no custom interstitial exists");
      h.assertEqual(result.external, 0, "no ad-network requests");
    },
  },
  {
    name: "ads: server config overrides defaults and renders the AdSense unit",
    async run({ browser, mobileUrl }) {
      const page = await browser.newPage();
      await page.setViewport(WIDE);
      await page.evaluateOnNewDocument(() => {
        window.OpenFlightsAdsConfig = {
          enabled: true,
          banner: {
            client: "ca-pub-test",
            slot: "test-slot",
            format: "auto",
            full_width_responsive: false,
          },
        };
      });
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      try {
        await page.goto(withQuery(mobileUrl, "mapdebug=1&ads=1"), {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
        await h.waitForAppReady(page);
        await page.waitForSelector(".ad-banner ins.adsbygoogle", {
          timeout: 10000,
        });
        const result = await page.evaluate(() => {
          const config = window.OpenFlightsAds.config;
          const ad = document.querySelector(".ad-banner ins.adsbygoogle");
          return {
            client: config.banner.client,
            slot: config.banner.slot,
            insClient: ad.getAttribute("data-ad-client"),
            insSlot: ad.getAttribute("data-ad-slot"),
            insFormat: ad.getAttribute("data-ad-format"),
            insResponsive: ad.hasAttribute("data-full-width-responsive"),
            insTest: ad.getAttribute("data-ad-test"),
            script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
            external: performance
              .getEntriesByType("resource")
              .filter((entry) =>
                /googlesyndication|doubleclick/.test(entry.name)
              ).length,
          };
        });
        h.assertEqual(result.client, "ca-pub-test", "client override");
        h.assertEqual(result.slot, "test-slot", "slot override");
        h.assertEqual(result.insClient, "ca-pub-test", "data-ad-client");
        h.assertEqual(result.insSlot, "test-slot", "data-ad-slot");
        h.assertEqual(result.insFormat, "auto", "data-ad-format");
        h.assert(
          !result.insResponsive,
          "full_width_responsive=false removes the attribute"
        );
        h.assertEqual(
          result.insTest,
          "1",
          "debug builds mark the unit as test"
        );
        h.assert(!result.script, "the AdSense script is not loaded in tests");
        h.assertEqual(result.external, 0, "no ad-network requests");
        h.assertEqual(errors.length, 0, "no page errors: " + errors.join("; "));
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: ?noads=1 wins over an explicit ?ads=1",
    async run({ browser, mobileUrl }) {
      const { page, errors } = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&ads=1&noads=1"),
        WIDE,
        TEST_AD_CONFIG
      );
      try {
        const result = await page.evaluate(adState);
        h.assertEqual(
          await page.evaluate(() => window.OpenFlightsAds.isEnabled()),
          false,
          "noads disables the module"
        );
        h.assert(!result.banner, "no banner is rendered");
        h.assertEqual(result.ins, null, "no AdSense unit is rendered");
        h.assert(!result.script, "the AdSense script is not loaded");
        h.assertEqual(result.external, 0, "no ad-network requests");
        h.assertEqual(errors.length, 0, "no page errors: " + errors.join("; "));
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: enabled ads without identifiers render nothing",
    async run({ browser, mobileUrl }) {
      const { page, errors } = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&ads=1"),
        WIDE,
        { enabled: true, banner: { client: "", slot: "" } }
      );
      try {
        await h.sleep(300);
        const result = await page.evaluate(adState);
        h.assert(!result.banner, "no banner without a client/slot");
        h.assertEqual(result.ins, null, "no AdSense unit");
        h.assert(!result.script, "no AdSense script");
        h.assertEqual(result.external, 0, "no ad-network requests");
        h.assertEqual(errors.length, 0, "no page errors: " + errors.join("; "));
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: a signed-out user gets the AdSense banner on large screens",
    async run({ browser, mobileUrl }) {
      const { page, errors } = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&ads=1"),
        WIDE,
        TEST_AD_CONFIG
      );
      try {
        await page.waitForSelector(".ad-banner ins.adsbygoogle", {
          timeout: 10000,
        });
        const result = await page.evaluate(() => {
          const banner = document
            .querySelector(".ad-banner")
            .getBoundingClientRect();
          const sidebar = document
            .querySelector(".app-header")
            .getBoundingClientRect();
          const map = document
            .querySelector("#view-map")
            .getBoundingClientRect();
          const ad = document.querySelector(".ad-banner ins.adsbygoogle");
          return {
            bannerTop: Math.round(banner.top),
            bannerLeft: Math.round(banner.left),
            bannerWidth: Math.round(banner.width),
            viewportWidth: window.innerWidth,
            bannerHeight: Math.round(banner.height),
            sidebarHeight: Math.round(sidebar.height),
            mapHeight: Math.round(map.height),
            mapBottom: Math.round(map.bottom),
            tabbar: getComputedStyle(document.querySelector(".tabbar")).display,
            buttons: document
              .querySelector(".ad-banner")
              .querySelectorAll("button").length,
            client: ad.getAttribute("data-ad-client"),
            slot: ad.getAttribute("data-ad-slot"),
            format: ad.getAttribute("data-ad-format"),
            responsive: ad.getAttribute("data-full-width-responsive"),
            test: ad.getAttribute("data-ad-test"),
            script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
            external: performance
              .getEntriesByType("resource")
              .filter((entry) =>
                /googlesyndication|doubleclick/.test(entry.name)
              ).length,
            interstitial: !!document.querySelector(".ad-interstitial"),
          };
        });
        h.assert(result.bannerHeight >= 90, "the banner reserves ad space");
        h.assert(
          result.bannerLeft === 0 &&
            Math.abs(result.bannerWidth - result.viewportWidth) <= 1,
          "the ad pane spans the full screen width"
        );
        h.assert(
          result.mapBottom <= result.bannerTop + 1,
          "the banner sits below the map"
        );
        h.assert(
          Math.abs(result.sidebarHeight - result.mapHeight) <= 2,
          "the sidebar matches the map pane height"
        );
        h.assertEqual(result.tabbar, "none", "the tab bar stays hidden");
        h.assertEqual(result.buttons, 0, "the banner has no close button");
        h.assert(result.client, "the AdSense client is set");
        h.assert(result.slot, "the AdSense slot is set");
        h.assertEqual(result.format, "auto", "the unit is responsive");
        h.assertEqual(
          result.responsive,
          "true",
          "the unit is full-width responsive"
        );
        h.assertEqual(result.test, "1", "debug builds mark the unit as test");
        h.assert(!result.script, "the AdSense script is not loaded in tests");
        h.assertEqual(result.external, 0, "no ad-network requests");
        h.assert(!result.interstitial, "there is no custom interstitial");

        // With the flights pane open and an ad row shown, the map still gets
        // roughly half the total viewport height and the flight pane shrinks.
        await h.click(page, "#sidebar-flights-btn");
        await page.waitForFunction(() =>
          document.getElementById("desktop-lower").classList.contains("is-open")
        );
        await h.sleep(200);
        const split = await page.evaluate(() => {
          const map = document
            .querySelector("#view-map")
            .getBoundingClientRect();
          const lower = document
            .getElementById("desktop-lower")
            .getBoundingClientRect();
          return {
            mapHeight: Math.round(map.height),
            lowerHeight: Math.round(lower.height),
            viewportHeight: window.innerHeight,
          };
        });
        h.assert(
          Math.abs(split.mapHeight - split.viewportHeight / 2) <= 3,
          "the map keeps about half the viewport height (" +
            split.mapHeight +
            "/" +
            split.viewportHeight +
            ")"
        );
        h.assert(
          split.lowerHeight < split.mapHeight,
          "the flights pane yields height to the map"
        );
        h.assertEqual(errors.length, 0, "no page errors: " + errors.join("; "));
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: an oversized creative cannot widen the page",
    async run({ browser, mobileUrl }) {
      const { page } = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&ads=1"),
        WIDE,
        TEST_AD_CONFIG
      );
      try {
        await page.waitForSelector(".ad-banner ins.adsbygoogle", {
          timeout: 10000,
        });
        // Reproduce AdSense keeping a fixed 1200px creative after the window
        // is narrowed: inject a wider iframe and check it cannot scroll the
        // document horizontally.
        await page.setViewport({ width: 1100, height: 900 });
        await h.sleep(200);
        const result = await page.evaluate(() => {
          const banner = document.querySelector(".ad-banner");
          const ins = banner.querySelector("ins.adsbygoogle");
          const frame = document.createElement("iframe");
          frame.style.cssText =
            "width:2400px;height:90px;border:0;display:block;flex:0 0 auto;";
          ins.appendChild(frame);
          return {
            htmlClient: document.documentElement.clientWidth,
            htmlScroll: document.documentElement.scrollWidth,
            overflowX: getComputedStyle(banner).overflowX,
          };
        });
        h.assert(
          result.htmlScroll <= result.htmlClient + 1,
          "an oversized ad iframe must not create a page scrollbar"
        );
        h.assert(
          result.overflowX === "hidden" || result.overflowX === "clip",
          "the banner clips oversized ad content"
        );
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: a signed-out phone gets a minimal banner above the tab bar",
    async run({ browser, mobileUrl }) {
      const { page, errors } = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&ads=1"),
        NARROW,
        TEST_AD_CONFIG
      );
      try {
        await page.waitForSelector(".ad-banner ins.adsbygoogle", {
          timeout: 10000,
        });
        const result = await page.evaluate(() => {
          const banner = document
            .querySelector(".ad-banner")
            .getBoundingClientRect();
          const main = document
            .querySelector(".app-main")
            .getBoundingClientRect();
          const tab = document.querySelector(".tabbar");
          const tabRect = tab.getBoundingClientRect();
          const ad = document.querySelector(".ad-banner ins.adsbygoogle");
          return {
            display: getComputedStyle(document.querySelector(".ad-banner"))
              .display,
            bannerTop: Math.round(banner.top),
            bannerBottom: Math.round(banner.bottom),
            bannerHeight: Math.round(banner.height),
            mainBottom: Math.round(main.bottom),
            tabTop: Math.round(tabRect.top),
            tabDisplay: getComputedStyle(tab).display,
            client: ad.getAttribute("data-ad-client"),
            slot: ad.getAttribute("data-ad-slot"),
            mobile: ad.getAttribute("data-ad-mobile"),
            width: ad.style.width,
            height: ad.style.height,
            test: ad.getAttribute("data-ad-test"),
            script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
            external: performance
              .getEntriesByType("resource")
              .filter((entry) =>
                /googlesyndication|doubleclick/.test(entry.name)
              ).length,
            interstitial: !!document.querySelector(".ad-interstitial"),
          };
        });
        h.assertEqual(result.display, "flex", "the mobile pane is visible");
        h.assert(
          result.bannerHeight >= 50,
          "the pane reserves a mobile banner"
        );
        h.assert(
          result.mainBottom <= result.bannerTop + 1,
          "the pane sits below the app content"
        );
        h.assert(
          result.bannerBottom <= result.tabTop + 1,
          "the pane sits above the tab bar"
        );
        h.assert(result.tabDisplay !== "none", "the tab bar is visible");
        h.assert(result.client, "the AdSense client is set");
        h.assert(result.slot, "the AdSense slot is set");
        h.assertEqual(result.mobile, "1", "the unit is a mobile banner");
        h.assertEqual(result.width, "320px", "the mobile unit is 320px wide");
        h.assertEqual(result.height, "50px", "the mobile unit is 50px tall");
        h.assertEqual(result.test, "1", "debug builds mark the unit as test");
        h.assert(!result.script, "the AdSense script is not loaded in tests");
        h.assertEqual(result.external, 0, "no ad-network requests");
        h.assert(!result.interstitial, "there is no custom interstitial");
        h.assertEqual(errors.length, 0, "no page errors: " + errors.join("; "));
      } finally {
        await page.close();
      }
    },
  },
  {
    name: "ads: elite gating applies to the mobile pane",
    async run({ browser, mobileUrl }) {
      const cases = [
        { code: "G", banner: false },
        { code: "P", banner: false },
        { code: "S", banner: true },
      ];
      for (const item of cases) {
        const { page, errors } = await openPage(
          browser,
          withQuery(mobileUrl, "mapdebug=1&ads=1&elite=" + item.code),
          NARROW,
          TEST_AD_CONFIG
        );
        try {
          if (item.banner) {
            await page.waitForSelector(".ad-banner ins.adsbygoogle", {
              timeout: 10000,
            });
          } else {
            await h.sleep(300);
          }
          const result = await page.evaluate(() => {
            const banner = document.querySelector(".ad-banner");
            return {
              banner: !!banner,
              ins: !!document.querySelector(".ad-banner ins.adsbygoogle"),
              display: banner ? getComputedStyle(banner).display : "none",
              tabbar: getComputedStyle(document.querySelector(".tabbar"))
                .display,
            };
          });
          h.assertEqual(
            result.banner,
            item.banner,
            item.code + " mobile banner visibility"
          );
          h.assertEqual(
            result.ins,
            item.banner,
            item.code + " mobile AdSense unit visibility"
          );
          if (item.banner) {
            h.assertEqual(result.display, "flex", item.code + " pane visible");
            h.assert(
              result.tabbar !== "none",
              item.code + " keeps the tab bar"
            );
          }
          h.assertEqual(
            errors.length,
            0,
            "no page errors: " + errors.join("; ")
          );
        } finally {
          await page.close();
        }
      }
    },
  },
  {
    name: "ads: gold/platinum drop the banner but silver keeps it",
    async run({ browser, mobileUrl }) {
      const cases = [
        { code: "G", banner: false, cls: "gold", label: "Gold" },
        { code: "P", banner: false, cls: "platinum", label: "Platinum" },
        { code: "S", banner: true, cls: "silver", label: "Silver" },
      ];
      for (const item of cases) {
        const { page, errors } = await openPage(
          browser,
          withQuery(mobileUrl, "mapdebug=1&ads=1&elite=" + item.code),
          WIDE,
          TEST_AD_CONFIG
        );
        try {
          if (item.banner) {
            await page.waitForSelector(".ad-banner ins.adsbygoogle", {
              timeout: 10000,
            });
          } else {
            await h.sleep(300);
          }
          const result = await page.evaluate(() => {
            const chip = document.querySelector("#user-chip .elite-chip");
            return {
              banner: !!document.querySelector(".ad-banner"),
              ins: !!document.querySelector(".ad-banner ins.adsbygoogle"),
              canBanner: window.OpenFlightsAds.canShow("banner"),
              script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
              chipClass: chip ? chip.className : "",
              chipTitle: chip ? chip.getAttribute("title") : "",
            };
          });
          h.assertEqual(
            result.banner,
            item.banner,
            item.code + " banner visibility"
          );
          h.assertEqual(
            result.ins,
            item.banner,
            item.code + " AdSense unit visibility"
          );
          h.assertEqual(
            result.canBanner,
            item.banner,
            item.code + " banner policy"
          );
          h.assert(
            !result.script,
            item.code + " does not load AdSense in tests"
          );
          h.assertIncludes(
            result.chipClass,
            "elite-chip--" + item.cls,
            item.code + " badge class"
          );
          h.assertIncludes(
            result.chipTitle,
            item.label,
            item.code + " hover text"
          );
          h.assertEqual(
            errors.length,
            0,
            "no page errors: " + errors.join("; ")
          );
        } finally {
          await page.close();
        }
      }
    },
  },
  {
    name: "ads: free users have no badge and warning accounts get one",
    async run({ browser, mobileUrl }) {
      let opened = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1&elite=X"),
        WIDE
      );
      try {
        const warning = await opened.page.evaluate(() => {
          const chip = document.querySelector("#user-chip .elite-chip");
          return {
            cls: chip ? chip.className : "",
            src: chip ? chip.getAttribute("src") : "",
            title: chip ? chip.getAttribute("title") : "",
          };
        });
        h.assertIncludes(
          warning.cls,
          "elite-chip--warning",
          "warning badge class"
        );
        h.assertIncludes(
          warning.src,
          "icon-warning.png",
          "warning uses the legacy warning icon"
        );
        h.assertIncludes(
          warning.title,
          "supporting",
          "warning hover text suggests donating"
        );
        h.assertEqual(
          opened.errors.length,
          0,
          "no page errors: " + opened.errors.join("; ")
        );
      } finally {
        await opened.page.close();
      }

      opened = await openPage(
        browser,
        withQuery(mobileUrl, "mapdebug=1"),
        WIDE
      );
      try {
        const freeChips = await opened.page.evaluate(
          () => document.querySelectorAll("#user-chip .elite-chip").length
        );
        h.assertEqual(freeChips, 0, "free users have no badge");
      } finally {
        await opened.page.close();
      }
    },
  },
];
