"use strict";

/**
 * Tests that require a signed-in user. The runner creates and logs into a
 * disposable test account before these run and (by default) resets its flights
 * afterwards. If login is unavailable these tests are skipped.
 */

const h = require("../lib/harness");
const childProcess = require("child_process");

// The elite-level test flips the disposable account's tier in the database.
// Every value is overridable so the suite works against non-default stacks.
const TEST_USER = process.env.MOBILE_TEST_USER || "mobiletest";
const DB_CONTAINER = process.env.MOBILE_TEST_DB_CONTAINER || "openflights-db";
const DB_NAME = process.env.MOBILE_TEST_DB || "flightdb2";
const DB_USER = process.env.MOBILE_TEST_DB_USER || "root";

function setElite(level) {
  const sql =
    "UPDATE users SET elite='" + level + "' WHERE name='" + TEST_USER + "'";
  childProcess.execSync(
    "docker exec -i " +
      DB_CONTAINER +
      " mysql -u" +
      DB_USER +
      " " +
      DB_NAME +
      ' -e "' +
      sql +
      '"',
    { stdio: "ignore", timeout: 15000 }
  );
}

function canSetElite() {
  try {
    childProcess.execSync(
      "docker exec -i " +
        DB_CONTAINER +
        " mysql -u" +
        DB_USER +
        " " +
        DB_NAME +
        ' -e "SELECT 1"',
      { stdio: "ignore", timeout: 15000 }
    );
    return true;
  } catch (e) {
    return false;
  }
}

// Ask the app to reload through a filter change (avoids a page reload).
async function reloadUser(page) {
  await h.click(page, "#clear-filters");
}

module.exports = [
  {
    name: "fab: visible on map and flights, hidden on overview",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="map"]');
      await page.waitForSelector("#view-map.is-active");
      h.assert(
        !(await page.$eval("#add-flight", (el) => el.hidden)),
        "FAB visible on map"
      );

      await h.click(page, '.tabbar__tab[data-view="flights"]');
      h.assert(
        !(await page.$eval("#add-flight", (el) => el.hidden)),
        "FAB visible on flights"
      );

      await h.click(page, '.tabbar__tab[data-view="overview"]');
      h.assert(
        await page.$eval("#add-flight", (el) => el.hidden),
        "FAB hidden on overview"
      );

      await h.click(page, '.tabbar__tab[data-view="flights"]');
    },
  },
  {
    name: "editor: opens and requires airports",
    async run({ page }) {
      await h.openAddEditor(page);
      h.assert(
        await page.$eval("#editor-delete", (el) => el.hidden),
        "delete is hidden when adding"
      );
      const editorOverflow = await page.$eval("#flight-editor", (el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
      }));
      h.assert(
        editorOverflow.scrollWidth <= editorOverflow.clientWidth + 1,
        "add-flight dialog has no horizontal scroll"
      );
      h.assertEqual(
        editorOverflow.overflowX,
        "hidden",
        "add-flight dialog clips horizontal overflow"
      );
      await h.click(page, "#flight-editor-form button[type=submit]");
      await page.waitForFunction(
        () => {
          const error = document.getElementById("editor-error");
          return !error.hidden && /airport/i.test(error.textContent);
        },
        { timeout: 10000 }
      );
      await h.closeEditor(page);
    },
  },
  {
    name: "editor: airport autocomplete fills route and distance",
    async run({ page }) {
      await h.openAddEditor(page);
      await h.selectAirport(page, "#editor-from", "#from-suggestions", "SIN");
      await h.selectAirport(page, "#editor-to", "#to-suggestions", "JFK");

      await page.waitForFunction(
        () =>
          document.getElementById("editor-route").textContent.includes("SIN"),
        { timeout: 10000 }
      );
      await page.waitForFunction(
        () => {
          const distance = document.getElementById("editor-distance").value;
          const duration = document.getElementById("editor-duration").value;
          return Number(distance) > 0 && /^\d{2}:\d{2}$/.test(duration);
        },
        { timeout: 10000 }
      );

      const route = await page.$eval("#editor-route", (el) =>
        el.textContent.trim()
      );
      h.assertIncludes(route, "SIN", "route origin");
      h.assertIncludes(route, "JFK", "route destination");

      await h.closeEditor(page);
    },
  },
  {
    name: "editor: flight number fills the airline",
    async run({ page }) {
      await h.openAddEditor(page);
      await h.typeInto(page, "#editor-number", "JQ123");
      await page.waitForFunction(
        () => /Jetstar/.test(document.getElementById("editor-airline").value),
        { timeout: 20000 }
      );
      const airline = await page.$eval("#editor-airline", (el) => el.value);
      h.assertIncludes(
        airline,
        "Jetstar",
        "airline inferred from flight number"
      );
      await h.closeEditor(page);
    },
  },
  {
    name: "editor: unknown airline is flagged and blocks save",
    async run({ page }) {
      await h.openAddEditor(page);
      await h.selectAirport(page, "#editor-from", "#from-suggestions", "SIN");
      await h.selectAirport(page, "#editor-to", "#to-suggestions", "JFK");

      await h.typeInto(page, "#editor-airline", "Definitely Not An Airline");
      // Dismiss the suggestion dropdown before clicking Save.
      await h.click(page, "#editor-note");
      await h.click(page, "#flight-editor-form button[type=submit]");

      await page.waitForFunction(
        () => {
          const error = document.getElementById("editor-error");
          return !error.hidden && /unknown airline/i.test(error.textContent);
        },
        { timeout: 10000 }
      );
      h.assert(
        await page.$eval("#editor-airline", (el) =>
          el.classList.contains("input--invalid")
        ),
        "airline field flagged red"
      );
      h.assert(
        !(await page.$eval("#flight-editor", (el) => el.hidden)),
        "editor stays open after validation error"
      );

      await h.closeEditor(page);
    },
  },
  {
    name: "add flight: saves and appears in the list",
    async run({ page, state }) {
      const marker = "e2e-" + Date.now();
      state.marker = marker;

      await h.openAddEditor(page);
      await h.selectAirport(page, "#editor-from", "#from-suggestions", "SIN");
      await h.selectAirport(page, "#editor-to", "#to-suggestions", "JFK");
      await h.typeInto(page, "#editor-number", "JQ123");
      await page.waitForFunction(
        () => /Jetstar/.test(document.getElementById("editor-airline").value),
        { timeout: 20000 }
      );

      await h.click(page, "#editor-note");
      await h.typeInto(page, "#editor-note", marker);
      await h.click(page, "#flight-editor-form button[type=submit]");

      await page.waitForFunction(
        () => document.getElementById("flight-editor").hidden,
        { timeout: 20000 }
      );
      await h.waitForCardWith(page, marker);
      await h.waitForCardWith(page, "SIN → JFK");

      const noteShown = await page.evaluate((note) => {
        return Array.from(
          document.querySelectorAll("#flight-list .flight-card__note")
        ).some((node) => node.textContent === note);
      }, marker);
      h.assert(noteShown, "notes are shown on the owner's own cards");
    },
  },
  {
    name: "edit flight: prefills and saves changes",
    async run({ page, state }) {
      h.assert(state.marker, "the add-flight test must run first");

      const opened = await page.evaluate((marker) => {
        const card = Array.from(
          document.querySelectorAll("#flight-list .flight-card")
        ).find((candidate) => candidate.textContent.includes(marker));
        if (!card) return false;
        card.click();
        return true;
      }, state.marker);
      h.assert(opened, "added flight card found");

      await page.waitForSelector("#flight-editor:not([hidden])", {
        timeout: 10000,
      });
      await page.waitForFunction(
        () =>
          document.getElementById("flight-editor-title").textContent ===
          "Edit flight",
        { timeout: 10000 }
      );

      h.assertIncludes(
        await page.$eval("#editor-number", (el) => el.value),
        "JQ123",
        "prefilled flight number"
      );
      h.assertIncludes(
        await page.$eval("#editor-airline", (el) => el.value),
        "Jetstar",
        "prefilled airline"
      );
      h.assertIncludes(
        await page.$eval("#editor-from", (el) => el.value),
        "SIN",
        "prefilled origin"
      );
      h.assertIncludes(
        await page.$eval("#editor-to", (el) => el.value),
        "JFK",
        "prefilled destination"
      );

      await page.$eval("#editor-seat", (el) => (el.value = ""));
      await h.typeInto(page, "#editor-seat", "1A");
      await h.setInputValue(page, "#editor-date", "2099-01-01");
      await h.click(page, "#flight-editor-form button[type=submit]");

      await page.waitForFunction(
        (marker) =>
          Array.from(
            document.querySelectorAll("#flight-list .flight-card")
          ).some(
            (card) =>
              card.textContent.includes(marker) &&
              card.textContent.includes("Seat 1A")
          ),
        { timeout: 20000 },
        state.marker
      );

      const future = await page.evaluate((marker) => {
        const card = Array.from(
          document.querySelectorAll("#flight-list .flight-card")
        ).find((candidate) => candidate.textContent.includes(marker));
        if (!card) return null;
        const date = card.querySelector(".flight-card__date");
        const rowStyle = getComputedStyle(card);
        const dateStyle = date ? getComputedStyle(date) : null;
        return {
          marked: card.classList.contains("is-future"),
          background: rowStyle.backgroundColor,
          shadow: rowStyle.boxShadow,
          dateItalic: dateStyle ? dateStyle.fontStyle : "",
          dateWeight: dateStyle ? dateStyle.fontWeight : "",
        };
      }, state.marker);
      h.assert(future && future.marked, "future flight row is marked");
      h.assert(
        future && future.background !== "rgb(255, 255, 255)",
        "future flight row has a tinted background"
      );
      h.assert(
        future && future.shadow !== "none",
        "future flight row has an accent bar"
      );
      h.assertEqual(future.dateItalic, "italic", "future date is italic");
      h.assertEqual(future.dateWeight, "700", "future date is bold");
    },
  },
  {
    name: "delete flight: arms, then removes the flight",
    async run({ page, state }) {
      h.assert(state.marker, "the add-flight test must run first");

      const opened = await page.evaluate((marker) => {
        const card = Array.from(
          document.querySelectorAll("#flight-list .flight-card")
        ).find((candidate) => candidate.textContent.includes(marker));
        if (!card) return false;
        card.click();
        return true;
      }, state.marker);
      h.assert(opened, "flight card found");

      await page.waitForSelector("#flight-editor:not([hidden])", {
        timeout: 10000,
      });
      await page.waitForFunction(
        () =>
          document.getElementById("flight-editor-title").textContent ===
          "Edit flight",
        { timeout: 10000 }
      );

      h.assert(
        !(await page.$eval("#editor-delete", (el) => el.hidden)),
        "delete is offered when editing"
      );

      const before = await page.$$eval(
        "#flight-list .flight-card",
        (els) => els.length
      );

      // First tap only arms the action.
      await h.click(page, "#editor-delete");
      h.assertEqual(
        await page.$eval("#editor-delete", (el) => el.textContent.trim()),
        "Confirm delete",
        "first tap asks for confirmation"
      );
      h.assert(
        await page.evaluate(
          (marker) =>
            Array.from(
              document.querySelectorAll("#flight-list .flight-card")
            ).some((card) => card.textContent.includes(marker)),
          state.marker
        ),
        "flight is still present after the first tap"
      );

      // Second tap deletes and closes the editor.
      await h.click(page, "#editor-delete");
      await page.waitForFunction(
        () => document.getElementById("flight-editor").hidden,
        { timeout: 20000 }
      );
      await page.waitForFunction(
        (marker) =>
          !Array.from(
            document.querySelectorAll("#flight-list .flight-card")
          ).some((card) => card.textContent.includes(marker)),
        { timeout: 20000 },
        state.marker
      );

      const after = await page.$$eval(
        "#flight-list .flight-card",
        (els) => els.length
      );
      h.assertEqual(after, before - 1, "flight count drops by one");
    },
  },
  {
    name: "layout: adding a flight reveals the list on large screens",
    async run({ page }) {
      await page.setViewport({ width: 1280, height: 900 });
      try {
        await page.waitForFunction(
          () => document.body.classList.contains("pane-layout"),
          { timeout: 10000 }
        );
        await h.sleep(200);

        await h.click(page, "#add-flight");
        await page.waitForSelector("#flight-editor:not([hidden])", {
          timeout: 10000,
        });
        await page.waitForFunction(
          () =>
            document
              .getElementById("view-flights")
              .classList.contains("is-open") &&
            document.getElementById("view-map").classList.contains("is-open"),
          { timeout: 10000 }
        );
        const heights = await page.evaluate(() => {
          const map = document
            .getElementById("view-map")
            .getBoundingClientRect();
          const flights = document
            .getElementById("view-flights")
            .getBoundingClientRect();
          return {
            map: Math.round(map.height),
            flights: Math.round(flights.height),
          };
        });
        h.assert(
          Math.abs(heights.map - heights.flights) <= 2,
          "the flights pane opens at half height"
        );

        await h.click(page, "#editor-cancel");
        await page.waitForFunction(
          () => document.getElementById("flight-editor").hidden
        );
      } finally {
        await page.setViewport({ width: 390, height: 844 });
      }
    },
  },
  {
    name: "layout: the add button follows the open panes",
    async run({ page }) {
      await page.setViewport({ width: 1280, height: 900 });
      try {
        // Reload for the default pane state; the session keeps us signed in.
        await page.reload({ waitUntil: "domcontentloaded" });
        await h.waitForAppReady(page);
        await page.waitForFunction(
          () =>
            document.body.classList.contains("pane-layout") &&
            document.getElementById("view-map").classList.contains("is-open"),
          { timeout: 20000 }
        );
        await h.sleep(250);

        h.assert(
          !(await page.$eval("#add-flight", (el) => el.hidden)),
          "the add button is visible"
        );

        // Flights open: the button belongs to the flights pane corner.
        await h.click(page, '[data-pane-size="flights"]');
        await page.waitForFunction(() =>
          document.getElementById("view-flights").classList.contains("is-open")
        );
        await h.sleep(250);
        const withFlights = await page.evaluate(() => {
          const el = document
            .getElementById("add-flight")
            .getBoundingClientRect();
          const pane = document
            .getElementById("view-flights")
            .getBoundingClientRect();
          return {
            elRight: Math.round(el.right),
            elBottom: Math.round(el.bottom),
            paneRight: Math.round(pane.right),
            paneBottom: Math.round(pane.bottom),
          };
        });
        h.assert(
          Math.abs(withFlights.paneRight - withFlights.elRight) < 40 &&
            Math.abs(withFlights.paneBottom - withFlights.elBottom) < 50,
          "the add button sits in the flights pane corner"
        );

        // Flights closed: the map pane corner.
        await h.click(page, '[data-pane-hide="flights"]');
        await page.waitForFunction(() =>
          document
            .getElementById("view-flights")
            .classList.contains("is-closed")
        );
        await h.sleep(250);
        const withMap = await page.evaluate(() => {
          const el = document
            .getElementById("add-flight")
            .getBoundingClientRect();
          const pane = document
            .getElementById("view-map")
            .getBoundingClientRect();
          return {
            elRight: Math.round(el.right),
            elBottom: Math.round(el.bottom),
            paneRight: Math.round(pane.right),
            paneBottom: Math.round(pane.bottom),
          };
        });
        h.assert(
          Math.abs(withMap.paneRight - withMap.elRight) < 40 &&
            Math.abs(withMap.paneBottom - withMap.elBottom) < 60,
          "the add button sits in the map pane corner"
        );

        // Only the overview open: the button is hidden.
        await h.click(page, '[data-pane-size="overview"]');
        await page.waitForFunction(() =>
          document.getElementById("view-overview").classList.contains("is-open")
        );
        await h.click(page, '[data-pane-hide="map"]');
        await page.waitForFunction(() =>
          document.getElementById("view-map").classList.contains("is-closed")
        );
        h.assert(
          await page.$eval("#add-flight", (el) => el.hidden),
          "the add button is hidden when only the overview is open"
        );
      } finally {
        await page.setViewport({ width: 390, height: 844 });
      }
    },
  },
  {
    name: "cleanup: resets the disposable test account",
    skip: (ctx) => !ctx.canReset,
    async run({ page }) {
      const response = await h.resetFlights(page);
      h.assertMatch(response, /^10;/, "reset response");
    },
  },
  {
    name: "auth sheet: shows account actions when signed in",
    async run({ page }) {
      await h.click(page, "#user-chip");
      await page.waitForSelector("#user-sheet:not([hidden])");
      h.assert(
        await page.$eval("#login-form", (el) => el.hidden),
        "login form hidden when signed in"
      );
      h.assert(
        !(await page.$eval("#logout-btn", (el) => el.hidden)),
        "logout button visible when signed in"
      );
      const chipState = await page.$eval("#user-chip", (el) => ({
        self: el.classList.contains("chip--self"),
        login: el.classList.contains("chip--login"),
      }));
      h.assert(chipState.self, "signed-in chip is marked as self");
      h.assert(!chipState.login, "signed-in chip drops the login styling");
      await h.click(page, "#sheet-done");
      await page.waitForFunction(
        () => document.getElementById("user-sheet").hidden,
        { timeout: 10000 }
      );
    },
  },
  {
    name: "donate: shown for free users and opens /donate in a new tab",
    async run({ page }) {
      await h.click(page, "#user-chip");
      await page.waitForSelector("#user-sheet:not([hidden])");
      const donate = await page.$eval("#donate-btn", (el) => ({
        hidden: el.hidden,
        href: el.getAttribute("href"),
        target: el.getAttribute("target"),
        rel: el.getAttribute("rel"),
      }));
      h.assert(!donate.hidden, "donate link visible for a free account");
      h.assert(/\/donate$/.test(donate.href), "donate links to /donate");
      h.assertEqual(donate.target, "_blank", "donate opens a new tab");
      h.assert(/\bnoopener\b/.test(donate.rel || ""), "donate rel=noopener");
      await h.click(page, "#sheet-close");
    },
  },
  {
    name: "donate: hidden for paid elite levels",
    skip: () => !canSetElite(),
    async run({ page }) {
      await setElite("G");
      try {
        await reloadUser(page);
        await page.waitForSelector("#user-chip .elite-chip--gold", {
          timeout: 15000,
        });
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        h.assert(
          await page.$eval("#donate-btn", (el) => el.hidden),
          "donate link hidden for gold elite"
        );
        await h.click(page, "#sheet-close");
      } finally {
        await setElite("");
        await reloadUser(page);
        await page.waitForFunction(
          () => !document.querySelector("#user-chip .elite-chip"),
          { timeout: 15000 }
        );
      }
    },
  },
  {
    name: "account sheet: opens automatically for the X warning level",
    async run({ page }) {
      const available = await page.evaluate(() => !!window.__openflightsDebug);
      h.assert(available, "debug handle available (?mapdebug=1)");
      try {
        await page.evaluate(() => {
          window.__openflightsDebug.state.selfElite = "X";
          window.__openflightsDebug.afterLogin();
        });
        await page.waitForSelector("#user-sheet:not([hidden])", {
          timeout: 10000,
        });
        h.assert(
          !(await page.$eval("#donate-btn", (el) => el.hidden)),
          "donate visible for the warning level"
        );
        h.assertEqual(
          await page.$eval("#sheet-elite-name", (el) => el.textContent.trim()),
          "Account warning",
          "warning note rendered in the auto-opened sheet"
        );
      } finally {
        await page.evaluate(() => {
          window.__openflightsDebug.state.selfElite = "";
        });
        await h.click(page, "#sheet-close");
      }
    },
  },
  {
    name: "logout: returns to demo mode",
    async run({ page }) {
      await h.logout(page);
      h.assertEqual(
        await page.$eval("#user-chip", (el) => el.textContent.trim()),
        "Login",
        "user chip after logout"
      );
      h.assert(
        await page.$eval("#user-chip", (el) =>
          el.classList.contains("chip--login")
        ),
        "login chip regains primary styling after logout"
      );
      h.assert(
        await page.$eval("#add-flight", (el) => el.hidden),
        "FAB hidden after logout"
      );
    },
  },
];
