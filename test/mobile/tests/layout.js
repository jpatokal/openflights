"use strict";

/**
 * Desktop layout: the header becomes a fixed right-hand sidebar and the map
 * stays visible in the left workspace, with one optional lower pane for the
 * flight list or stats. Phones keep the tabbed, single-view layout.
 */

const h = require("../lib/harness");

const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };

async function enterLarge(page) {
  await page.setViewport(WIDE);
  // Reload so every test starts from the documented default: sidebar shown,
  // map visible and the lower pane closed.
  await page.reload({ waitUntil: "domcontentloaded" });
  await h.waitForAppReady(page);
  await page.waitForFunction(
    () => {
      const ctx = window.__openflightsMap;
      const size = ctx && ctx.map ? ctx.map.getSize() : null;
      return (
        document.body.classList.contains("desktop-layout") &&
        size &&
        size[1] > 0 &&
        ctx.airportLayerSource.getFeatures().length > 0
      );
    },
    { timeout: 20000 }
  );
  await h.sleep(200);
}

async function leaveLarge(page) {
  await page.setViewport(NARROW);
  await page.waitForFunction(
    () => !document.body.classList.contains("desktop-layout"),
    { timeout: 10000 }
  );
}

async function layoutState(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        width: Math.round(r.width),
        height: Math.round(r.height),
        display: getComputedStyle(el).display,
        hidden: el.hidden === true,
        borderTop: getComputedStyle(el).borderTopWidth,
      };
    };
    const byId = (id) => box(document.getElementById(id));
    const ctx = window.__openflightsMap;
    const lower = document.getElementById("desktop-lower");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      desktop: document.body.classList.contains("desktop-layout"),
      sidebar: box(document.querySelector(".app-header")),
      main: box(document.querySelector(".app-main")),
      map: byId("view-map"),
      flights: byId("view-flights"),
      overview: byId("view-overview"),
      lower: box(lower),
      lowerOpen: lower.classList.contains("is-open"),
      activeLower: Array.from(lower.querySelectorAll(".view.is-active")).map(
        (el) => el.id
      ),
      mapSize: ctx && ctx.map ? ctx.map.getSize() : null,
      tabbar: getComputedStyle(document.querySelector(".tabbar")).display,
      filterToggle: box(document.getElementById("filter-toggle")),
      filterPanel: box(document.getElementById("filter-panel")),
      userChip: box(document.getElementById("user-chip")),
      loginForm: box(document.getElementById("login-form")),
      loginBtn: box(document.getElementById("sidebar-login-btn")),
      signup: box(document.getElementById("sidebar-signup")),
      accountSection: box(document.getElementById("sidebar-account")),
      brand: box(document.querySelector(".brand")),
      about: box(document.getElementById("about-link")),
      addFlight: box(document.getElementById("sidebar-add-flight")),
      importBtn: box(document.getElementById("sidebar-import")),
      flightsBtn: box(document.getElementById("sidebar-flights-btn")),
      overviewBtn: box(document.getElementById("sidebar-overview-btn")),
      flightsBtnLabel: document
        .getElementById("sidebar-flights-btn")
        .textContent.trim(),
      overviewBtnLabel: document
        .getElementById("sidebar-overview-btn")
        .textContent.trim(),
      addFlightLabel: document
        .getElementById("sidebar-add-flight")
        .textContent.trim(),
      summary: box(document.getElementById("sidebar-summary")),
      accountStatus: box(document.getElementById("sidebar-account-status")),
      segmentsRow: box(
        document.querySelector("#sidebar-summary .sidebar-summary__row")
      ),
      sidebarHeadings: Array.from(document.querySelectorAll(".app-header h3"))
        .filter((el) => getComputedStyle(el).display !== "none")
        .map((el) => el.textContent.trim()),
      sidebarSections: Array.from(
        document.querySelectorAll(".sidebar-section--desktop")
      ).map((el) => getComputedStyle(el).display),
      tabs: Array.from(
        document.querySelectorAll("#desktop-lower-bar [data-lower]")
      ).map((el) => ({
        lower: el.dataset.lower,
        active: el.classList.contains("is-active"),
        selected: el.getAttribute("aria-selected"),
        display: getComputedStyle(el).display,
        label: el.textContent.trim(),
        icon: !!el.querySelector("svg"),
      })),
      lowerBar: box(document.getElementById("desktop-lower-bar")),
    };
  });
}

function tabState(state, lower) {
  return state.tabs.find((tab) => tab.lower === lower);
}

async function waitForLower(page, view, open) {
  await page.waitForFunction(
    (view, open) => {
      const lower = document.getElementById("desktop-lower");
      const target = document.getElementById("view-" + view);
      const isOpen = lower.classList.contains("is-open");
      return open
        ? isOpen && target.classList.contains("is-active")
        : !isOpen && !target.classList.contains("is-active");
    },
    { timeout: 10000 },
    view,
    open
  );
  await h.sleep(150);
}

// First visible airport/cluster of the given kind, in page coordinates.
async function findFeaturePixel(page, kind) {
  return page.evaluate((kind) => {
    const ctx = window.__openflightsMap;
    const rect = ctx.map.getTargetElement().getBoundingClientRect();
    for (const feature of ctx.airportLayerSource.getFeatures()) {
      const members = feature.get("features") || [];
      const memberCount = members.length || 1;
      if (kind === "cluster" ? memberCount <= 1 : memberCount > 1) continue;
      const pixel = ctx.map.getPixelFromCoordinate(
        feature.getGeometry().getCoordinates()
      );
      if (
        pixel[0] < 0 ||
        pixel[1] < 0 ||
        pixel[0] > rect.width ||
        pixel[1] > rect.height
      ) {
        continue;
      }
      if (ctx.map.forEachFeatureAtPixel(pixel, (f) => f)) {
        return { x: rect.left + pixel[0], y: rect.top + pixel[1] };
      }
    }
    return null;
  }, kind);
}

// Airport labels whose text box falls outside the map viewport. The labels are
// read through the layer's style function so the check tracks the real font and
// offsets instead of duplicating them.
async function clippedLabels(page) {
  return page.evaluate(() => {
    const ctx = window.__openflightsMap;
    const size = ctx.map.getSize();
    const styleFunction = ctx.airportLayer.getStyleFunction();
    const g = document.createElement("canvas").getContext("2d");
    let checked = 0;
    const clipped = [];

    ctx.airportLayerSource.getFeatures().forEach((feature) => {
      const styles = styleFunction(feature, ctx.view.getResolution());
      const list = Array.isArray(styles) ? styles : [styles];
      const text = list
        .map((style) => style && style.getText())
        .find((candidate) => candidate && candidate.getText());
      if (!text) return;

      const pixel = ctx.map.getPixelFromCoordinate(
        feature.getGeometry().getCoordinates()
      );
      // Only pins that are on screen have labels worth checking; the world
      // clamp may legitimately push outliers just outside the viewport.
      if (
        pixel[0] < 0 ||
        pixel[1] < 0 ||
        pixel[0] > size[0] ||
        pixel[1] > size[1]
      ) {
        return;
      }

      g.font = text.getFont();
      const metrics = g.measureText(text.getText());
      const ascent =
        metrics.fontBoundingBoxAscent == null
          ? 10
          : metrics.fontBoundingBoxAscent;
      const left = pixel[0] + text.getOffsetX();
      const right = left + metrics.width;
      const bottom = pixel[1] + text.getOffsetY();
      const top = bottom - (ascent + (metrics.fontBoundingBoxDescent || 0));

      checked += 1;
      if (left < 0 || top < 0 || right > size[0] || bottom > size[1]) {
        clipped.push({
          label: text.getText(),
          left: Math.round(left),
          top: Math.round(top),
          right: Math.round(right),
          bottom: Math.round(bottom),
        });
      }
    });

    return { checked, size, clipped };
  });
}

module.exports = [
  {
    name: "layout: desktop uses a right sidebar and keeps the map visible",
    async run({ page }) {
      try {
        await enterLarge(page);
        const p = await layoutState(page);

        h.assert(p.desktop, "desktop layout class is applied");
        h.assertEqual(p.tabbar, "none", "the tab bar is hidden");
        h.assert(
          p.sidebar.width >= 280 && p.sidebar.width <= 320,
          "the sidebar is about 300px wide (got " + p.sidebar.width + ")"
        );
        h.assert(
          Math.abs(p.sidebar.right - p.viewport.width) <= 1,
          "the sidebar is flush with the right edge"
        );
        h.assert(p.sidebar.top === 0, "the sidebar starts at the top");
        h.assert(
          Math.abs(p.sidebar.height - p.map.height) <= 2,
          "the sidebar has the same height as the map pane"
        );
        h.assert(
          Math.abs(p.sidebar.bottom - p.map.bottom) <= 2,
          "the sidebar ends with the map pane"
        );
        h.assert(
          p.map.display !== "none" && p.map.height > 400,
          "the map is visible"
        );
        h.assert(
          p.mapSize && p.mapSize[1] > 0,
          "the map was sized against its visible container"
        );
        h.assert(!p.lowerOpen, "the lower pane starts closed");
        h.assertEqual(p.lower.display, "none", "the lower pane takes no space");

        // Top bar controls now live in the sidebar.
        h.assert(p.brand.display !== "none", "the logo is visible");
        h.assert(p.brand.left >= p.sidebar.left, "the logo is in the sidebar");
        h.assert(p.about.display !== "none", "the About link is visible");
        h.assert(p.about.left >= p.sidebar.left, "About is in the sidebar");
        h.assert(
          p.filterToggle.display !== "none" && p.filterToggle.height > 0,
          "the Filter button is visible in the sidebar"
        );
        h.assert(
          p.filterToggle.left >= p.sidebar.left,
          "the Filter button lives in the sidebar"
        );
        h.assert(
          p.filterPanel.hidden && p.filterPanel.display === "none",
          "the filter controls start hidden behind the Filter button"
        );

        // Signed out: Log in and Sign up share a row at the top of the sidebar;
        // the username/password boxes live in the dialog instead.
        h.assert(
          !p.loginBtn.hidden && p.loginBtn.height > 0,
          "the Log in button is shown in the sidebar"
        );
        h.assert(
          p.loginBtn.left >= p.sidebar.left,
          "the Log in button lives in the sidebar"
        );
        h.assert(
          !p.signup.hidden && p.signup.height > 0,
          "the Sign up button is shown in the sidebar"
        );
        h.assert(
          Math.abs(p.loginBtn.top - p.signup.top) <= 2 &&
            p.loginBtn.left < p.signup.left,
          "Log in and Sign up are in the same row"
        );
        h.assert(
          p.loginBtn.top < p.filterToggle.top,
          "the account buttons are above the Filter button"
        );
        h.assert(
          p.loginBtn.top < p.summary.top,
          "the account buttons are at the top of the sidebar"
        );
        const inlineLogin = await page.evaluate(() => ({
          formInSidebar: document
            .getElementById("sidebar-account")
            .contains(document.getElementById("login-form")),
          usernameHeight: Math.round(
            document.getElementById("login-username").getBoundingClientRect()
              .height
          ),
          passwordHeight: Math.round(
            document.getElementById("login-password").getBoundingClientRect()
              .height
          ),
        }));
        h.assert(
          !inlineLogin.formInSidebar,
          "the login form is not inline in the sidebar"
        );
        h.assertEqual(
          inlineLogin.usernameHeight,
          0,
          "no username box is shown until the dialog opens"
        );
        h.assertEqual(
          inlineLogin.passwordHeight,
          0,
          "no password box is shown until the dialog opens"
        );
        h.assertEqual(
          p.userChip.display,
          "none",
          "the redundant Login chip is hidden"
        );
        h.assertEqual(
          p.sidebarHeadings.length,
          0,
          "sidebar sections have no visible Account/Summary/Control labels"
        );
        h.assert(
          p.addFlight.hidden && p.addFlight.display === "none",
          "Add flight is hidden while signed out"
        );
        h.assert(
          p.importBtn.hidden && p.importBtn.display === "none",
          "Import flights is hidden while signed out"
        );
        h.assert(
          !p.flightsBtn.hidden && p.flightsBtn.height > 0,
          "List flights is available while signed out"
        );
        h.assert(
          !p.summary.hidden && p.summary.height > 0,
          "the stats are visible"
        );
        h.assertEqual(
          p.flightsBtnLabel,
          "List flights",
          "the flights control is labelled List flights"
        );
        h.assertEqual(
          p.addFlightLabel,
          "Add flight",
          "the add control is labelled Add flight"
        );
        h.assert(
          p.loginBtn.top < p.summary.top &&
            p.summary.top < p.filterToggle.top &&
            p.filterToggle.top < p.overviewBtn.top &&
            p.overviewBtn.top < p.flightsBtn.top,
          "sections are ordered account, stats, then Filter, Overview, List flights"
        );
        h.assert(
          p.accountSection.borderTop === "0px" && p.summary.borderTop !== "0px",
          "a divider separates the account block from the stats"
        );
        h.assert(
          !p.accountStatus.hidden &&
            p.accountStatus.height > 0 &&
            p.accountStatus.left >= p.sidebar.left,
          "the signed-out demo disclaimer is in the sidebar stats section"
        );
        h.assert(
          p.accountStatus.top < p.segmentsRow.top,
          "the demo disclaimer sits above the Segments display"
        );
        const statusInfo = await page.evaluate(() => ({
          text: document
            .getElementById("sidebar-account-status")
            .textContent.trim(),
          inAccount: document
            .getElementById("sidebar-account")
            .contains(document.getElementById("sidebar-account-status")),
        }));
        h.assertEqual(
          statusInfo.text,
          "Not signed in — showing demo data.",
          "the disclaimer text explains demo mode"
        );
        h.assert(
          !statusInfo.inAccount,
          "the disclaimer is no longer in the account block"
        );

        const authButtons = await page.evaluate(() => {
          const style = (el) => {
            const s = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return {
              bg: s.backgroundColor,
              color: s.color,
              top: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
              primary: el.classList.contains("btn--primary"),
            };
          };
          return {
            login: style(document.getElementById("sidebar-login-btn")),
            signup: style(document.getElementById("sidebar-signup")),
          };
        });
        h.assert(
          authButtons.login.bg !== authButtons.signup.bg,
          "Sign up is not highlighted like Log in"
        );
        h.assert(
          authButtons.login.primary && !authButtons.signup.primary,
          "Log in is primary and Sign up uses the plain button style"
        );
        h.assert(
          Math.abs(authButtons.login.width - authButtons.signup.width) <= 2 &&
            Math.abs(authButtons.login.height - authButtons.signup.height) <=
              2 &&
            Math.abs(authButtons.login.top - authButtons.signup.top) <= 1,
          "Log in and Sign up are equal-sized buttons in one row"
        );

        // The Log in button opens the same dialog as the mobile Login chip.
        await h.click(page, "#sidebar-login-btn");
        await page.waitForSelector("#user-sheet:not([hidden])", {
          timeout: 10000,
        });
        const dialog = await page.evaluate(() => ({
          title: document.getElementById("user-sheet-title").textContent.trim(),
          userVisible:
            document.getElementById("login-username").getBoundingClientRect()
              .height > 0,
          passVisible:
            document.getElementById("login-password").getBoundingClientRect()
              .height > 0,
        }));
        h.assertEqual(dialog.title, "Login", "the dialog is the login dialog");
        h.assert(dialog.userVisible, "the dialog shows the username field");
        h.assert(dialog.passVisible, "the dialog shows the password field");
        await h.click(page, "#sheet-close");
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: the initial map fit leaves room for airport labels",
    async run({ page }) {
      try {
        await enterLarge(page);
        const result = await clippedLabels(page);

        h.assert(result.checked > 0, "expected labelled airports on the map");
        h.assert(
          result.clipped.length === 0,
          "labels clipped by the initial fit (viewport " +
            result.size.join("x") +
            "): " +
            JSON.stringify(result.clipped.slice(0, 5))
        );
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: the lower pane switches between flights and overview and closes",
    async run({ page }) {
      try {
        await enterLarge(page);
        const base = await layoutState(page);

        await h.click(page, "#sidebar-flights-btn");
        await waitForLower(page, "flights", true);
        const flights = await layoutState(page);

        h.assert(flights.lowerOpen, "the lower pane opens");
        h.assertEqual(
          flights.activeLower.join(","),
          "view-flights",
          "flights fills the lower pane"
        );
        h.assert(
          flights.map.display !== "none" && flights.map.height >= 220,
          "the map stays visible above the lower pane"
        );
        h.assert(
          flights.flights.height > 200,
          "the flights pane has a usable height"
        );
        h.assert(
          flights.map.bottom <= flights.flights.top + 2,
          "the map sits above the lower pane"
        );
        h.assert(
          Math.abs(flights.sidebar.height - flights.map.height) <= 2 &&
            flights.sidebar.bottom <= flights.lower.top + 2,
          "the sidebar matches the map height and ends above the lower pane"
        );
        h.assert(
          flights.lower.left === 0 &&
            Math.abs(flights.lower.width - flights.viewport.width) <= 1,
          "the flights pane spans the full screen width"
        );
        h.assert(
          flights.map.height < base.map.height,
          "the map shrinks to make room for the lower pane"
        );
        h.assert(
          flights.mapSize && flights.mapSize[1] > 0,
          "the map resized with the lower pane"
        );
        h.assert(tabState(flights, "flights").active, "Flights tab is active");
        h.assertEqual(
          tabState(flights, "flights").selected,
          "true",
          "Flights tab is selected"
        );
        h.assertEqual(
          tabState(flights, "flights").label,
          "Flights",
          "the lower tab is named like the mobile tab"
        );
        h.assert(
          tabState(flights, "flights").icon,
          "the Flights tab uses the mobile icon"
        );
        h.assertEqual(
          flights.flightsBtnLabel,
          "List flights",
          "the sidebar flights control is labelled List flights"
        );
        h.assertEqual(
          flights.overviewBtnLabel,
          "Overview",
          "the sidebar overview button uses the mobile name"
        );

        const scrolling = await page.evaluate(() => {
          const body = document.getElementById("flights-body");
          return {
            overflowY: getComputedStyle(body).overflowY,
            clientHeight: body.clientHeight,
          };
        });
        h.assert(
          scrolling.overflowY === "auto" || scrolling.overflowY === "scroll",
          "the flights pane scrolls internally"
        );
        h.assert(scrolling.clientHeight > 0, "the flights body has height");

        // The expand toggle sits next to Close and hides the map when active.
        const paneActions = await page.evaluate(() => {
          const expand = document
            .getElementById("desktop-lower-expand")
            .getBoundingClientRect();
          const close = document
            .getElementById("desktop-lower-close")
            .getBoundingClientRect();
          return {
            expandRight: Math.round(expand.right),
            closeLeft: Math.round(close.left),
            pressed: document
              .getElementById("desktop-lower-expand")
              .getAttribute("aria-pressed"),
          };
        });
        h.assert(
          paneActions.expandRight <= paneActions.closeLeft + 1,
          "the fullscreen toggle sits next to the close button"
        );
        h.assertEqual(
          paneActions.pressed,
          "false",
          "the lower pane starts unexpanded"
        );

        await h.click(page, "#desktop-lower-expand");
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-lower-expanded"),
          { timeout: 10000 }
        );
        await h.sleep(150);
        const expanded = await layoutState(page);
        h.assertEqual(expanded.map.display, "none", "expanding hides the map");
        h.assert(
          expanded.lower.height > flights.lower.height + 50,
          "the lower pane expands to fill the workspace"
        );
        h.assert(
          expanded.flights.height > flights.flights.height + 50,
          "the flights content grows"
        );
        h.assertEqual(
          await page.$eval("#desktop-lower-expand", (el) =>
            el.getAttribute("aria-pressed")
          ),
          "true",
          "the toggle reports the expanded state"
        );

        await h.click(page, "#desktop-lower-expand");
        await page.waitForFunction(
          () => !document.body.classList.contains("desktop-lower-expanded"),
          { timeout: 10000 }
        );
        await h.sleep(150);
        const restored = await layoutState(page);
        h.assert(
          restored.map.display !== "none" && restored.map.height >= 220,
          "restoring shows the map again"
        );
        h.assert(
          Math.abs(restored.lower.height - flights.lower.height) <= 2,
          "the lower pane returns to its previous height"
        );
        h.assertEqual(
          await page.$eval("#desktop-lower-expand", (el) =>
            el.getAttribute("aria-pressed")
          ),
          "false",
          "the toggle reports the restored state"
        );

        // Overview replaces flights without hiding the map.
        await h.click(page, '#desktop-lower-bar [data-lower="overview"]');
        await waitForLower(page, "overview", true);
        const overview = await layoutState(page);
        h.assertEqual(
          overview.activeLower.join(","),
          "view-overview",
          "overview replaces flights in the same pane"
        );
        h.assertEqual(
          overview.flights.display,
          "none",
          "flights is hidden while overview is shown"
        );
        h.assert(overview.map.height >= 220, "the map remains visible");
        h.assert(
          overview.overview.height > 200,
          "the overview pane has height"
        );
        h.assert(
          tabState(overview, "overview").active,
          "Overview tab is active"
        );
        h.assertEqual(
          tabState(overview, "overview").label,
          "Overview",
          "the lower tab is named Overview"
        );
        h.assert(
          tabState(overview, "overview").icon,
          "the Overview tab uses the mobile icon"
        );
        const overviewCards = await page.evaluate(() => {
          const cards = Array.from(
            document.querySelectorAll(
              "#view-overview .view__scroll-body > .card"
            )
          );
          const scrollBody = document.querySelector(
            "#view-overview .view__scroll-body"
          );
          return {
            summary: getComputedStyle(
              document.querySelector("#view-overview .overview-summary")
            ).display,
            visible: cards.filter(
              (el) => getComputedStyle(el).display !== "none"
            ).length,
            columns: getComputedStyle(scrollBody)
              .gridTemplateColumns.trim()
              .split(/\s+/).length,
          };
        });
        h.assertEqual(
          overviewCards.summary,
          "none",
          "the desktop Overview hides the Segments/Distance/Time block"
        );
        h.assert(
          overviewCards.visible > 1,
          "the remaining desktop Overview cards are still shown"
        );
        h.assertEqual(
          overviewCards.columns,
          3,
          "the desktop Overview lays out cards in three columns"
        );

        // Closing the lower pane gives the map its space back.
        await h.click(page, "#desktop-lower-close");
        await waitForLower(page, "overview", false);
        const closed = await layoutState(page);
        h.assert(!closed.lowerOpen, "the lower pane closes");
        h.assertEqual(closed.lower.display, "none", "the lower pane is hidden");
        h.assertEqual(
          closed.activeLower.length,
          0,
          "no lower view remains active"
        );
        h.assert(
          closed.map.height > flights.map.height,
          "the map regains the lower pane's space"
        );

        // The Overview button reopens it; the shared tab switches back to Flights.
        await h.click(page, "#sidebar-overview-btn");
        await waitForLower(page, "overview", true);
        const reopened = await layoutState(page);
        h.assertEqual(
          reopened.activeLower.join(","),
          "view-overview",
          "Overview opens the overview pane"
        );
        await h.click(page, '#desktop-lower-bar [data-lower="flights"]');
        await waitForLower(page, "flights", true);
        const switched = await layoutState(page);
        h.assertEqual(
          switched.activeLower.join(","),
          "view-flights",
          "the Flights tab switches back"
        );
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: the Filter button reveals the filters and changes close them",
    async run({ page }) {
      try {
        await enterLarge(page);
        const before = await layoutState(page);
        h.assert(before.filterPanel.hidden, "the filter controls start hidden");

        await h.click(page, "#filter-toggle");
        await page.waitForFunction(
          () => !document.getElementById("filter-panel").hidden,
          { timeout: 10000 }
        );
        await h.sleep(100);
        const opened = await layoutState(page);
        h.assert(
          !opened.filterPanel.hidden && opened.filterPanel.height > 0,
          "the Filter button reveals the controls"
        );
        h.assert(
          opened.filterPanel.left >= opened.sidebar.left,
          "the filter controls open inside the sidebar"
        );
        h.assert(
          opened.filterPanel.borderTop !== "0px",
          "the filter dialog is drawn as a distinct panel"
        );
        const filterLabels = await page.$$eval(
          "#filter-panel .field__label",
          (els) => els.map((el) => el.textContent.trim())
        );
        h.assertEqual(
          filterLabels.join(","),
          "Year,Carrier,Mode,Class",
          "the filter dialog labels each control"
        );
        h.assertEqual(
          await page.$eval("#clear-filters", (el) => el.textContent.trim()),
          "Clear filters",
          "the clear control names what it clears"
        );

        const filterStyle = () =>
          page.$eval("#filter-toggle", (el) => {
            const s = getComputedStyle(el);
            return {
              bg: s.backgroundColor,
              border: s.borderColor,
              color: s.color,
              active: el.classList.contains("is-active"),
            };
          });
        await page.mouse.move(10, 10);
        const idleStyle = await filterStyle();

        const value = await page.$eval("#carrier-select", (sel) => {
          const option = Array.from(sel.options).find((o) => o.value !== "0");
          return option ? option.value : "";
        });
        h.assert(value, "expected at least one carrier option");
        await page.select("#carrier-select", value);
        await page.waitForFunction(
          () => document.getElementById("filter-panel").hidden,
          { timeout: 10000 }
        );
        await h.waitForAppReady(page);
        await page.mouse.move(10, 10);
        const after = await layoutState(page);
        h.assert(
          after.filterPanel.hidden && after.filterPanel.height === 0,
          "the filter controls close after choosing a carrier"
        );
        const activeStyle = await filterStyle();
        h.assert(
          activeStyle.active,
          "the active-filter state is still tracked"
        );
        h.assertEqual(
          activeStyle.bg,
          idleStyle.bg,
          "the Filter button has no active background highlight"
        );
        h.assertEqual(
          activeStyle.border,
          idleStyle.border,
          "the Filter button has no active border highlight"
        );
        h.assertEqual(
          activeStyle.color,
          idleStyle.color,
          "the Filter button has no active text highlight"
        );
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: the airport chooser anchors to the cluster",
    async run({ page }) {
      try {
        await enterLarge(page);
        const pixel = await findFeaturePixel(page, "cluster");
        h.assert(pixel, "no visible airport cluster found");

        await page.mouse.click(pixel.x, pixel.y);
        await page.waitForSelector("#airport-chooser:not([hidden])", {
          timeout: 10000,
        });
        await h.sleep(200);

        const info = await page.evaluate(() => {
          const chooser = document.getElementById("airport-chooser");
          const mapPane = document.getElementById("view-map");
          const chooserRect = chooser.getBoundingClientRect();
          const paneRect = mapPane.getBoundingClientRect();
          const backdrop = document.getElementById("chooser-backdrop");
          return {
            inOverlay: chooser.parentElement.classList.contains(
              "ol-overlay-container"
            ),
            position: getComputedStyle(chooser).position,
            backdrop: getComputedStyle(backdrop).display,
            top: Math.round(chooserRect.top),
            bottom: Math.round(chooserRect.bottom),
            paneTop: Math.round(paneRect.top),
            paneBottom: Math.round(paneRect.bottom),
          };
        });

        h.assert(info.inOverlay, "chooser lives in the map overlay container");
        h.assertEqual(info.position, "static", "chooser is not a fixed sheet");
        h.assertEqual(info.backdrop, "none", "no modal backdrop on desktop");
        h.assert(
          info.top >= info.paneTop - 2 && info.bottom <= info.paneBottom + 2,
          "chooser is anchored inside the map pane"
        );

        await h.click(page, "#chooser-close");
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: an airport's Flights action opens the lower flights pane",
    async run({ page }) {
      try {
        await enterLarge(page);
        const pixel = await findFeaturePixel(page, "airport");
        h.assert(pixel, "no visible airport found");

        await page.mouse.click(pixel.x, pixel.y);
        await page.waitForSelector("#airport-popup-flights", {
          timeout: 10000,
        });
        await h.click(page, "#airport-popup-flights");
        await waitForLower(page, "flights", true);

        const p = await layoutState(page);
        h.assert(p.map.height >= 220, "the map stays visible");
        h.assertEqual(
          p.activeLower.join(","),
          "view-flights",
          "flights opens in the lower pane"
        );
        const filtered = await page.$eval("#airport-filter", (el) => el.hidden);
        h.assert(!filtered, "the airport filter is applied");
      } finally {
        await leaveLarge(page);
      }
    },
  },
  {
    name: "layout: below the cutoff keeps the top bar and one view",
    async run({ page }) {
      try {
        await page.setViewport({ width: 900, height: 900 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await h.waitForAppReady(page);
        await h.click(page, '.tabbar__tab[data-view="map"]');
        await page.waitForFunction(
          () =>
            !document.body.classList.contains("desktop-layout") &&
            document.querySelectorAll(".view.is-active").length === 1,
          { timeout: 10000 }
        );
        const p = await layoutState(page);
        h.assert(!p.desktop, "desktop layout is not applied");
        h.assert(p.tabbar !== "none", "the tab bar is visible");
        h.assert(
          p.sidebar.top === 0 && p.sidebar.bottom <= p.map.top + 2,
          "the header is a top bar above the views"
        );
        h.assertEqual(
          p.lowerBar.display,
          "none",
          "the lower pane bar is hidden"
        );
        h.assert(
          p.filterToggle.display !== "none",
          "the Filter toggle is available"
        );
        h.assertEqual(
          p.sidebarSections.join(","),
          "none,none,none",
          "desktop sidebar sections are hidden"
        );
        h.assert(
          await page.$eval("#view-map", (el) =>
            el.classList.contains("is-active")
          ),
          "the map is the active view"
        );
      } finally {
        await page.setViewport(NARROW);
      }
    },
  },
];
