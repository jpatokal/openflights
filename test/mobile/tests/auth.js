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

      // IATA codes can contain a digit: U2 is easyJet.
      await h.setInputValue(page, "#editor-number", "");
      await h.typeInto(page, "#editor-number", "U21234");
      await page.waitForFunction(
        () => /easyJet/i.test(document.getElementById("editor-airline").value),
        { timeout: 20000 }
      );

      // The code may be set off from the number with a hyphen.
      await h.setInputValue(page, "#editor-number", "");
      await h.typeInto(page, "#editor-number", "QF-12");
      await page.waitForFunction(
        () => /Qantas/i.test(document.getElementById("editor-airline").value),
        { timeout: 20000 }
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
    name: "edit flight: keeps the flight in its trip",
    async run({ page, state }) {
      h.assert(state.marker, "the add-flight test must run first");

      // Put the flight into a trip the way the classic editor would; the mobile
      // editor has no trip field of its own.
      const trid = await page.evaluate(async (marker) => {
        const post = (url, params) =>
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(params),
          }).then((res) => res.text());
        const created = (
          await post("/php/trip.php", {
            type: "NEW",
            name: "Trip " + marker,
            url: "",
            privacy: "N",
          })
        ).split(";");
        if (created[0] !== "1") return null;
        const flight = JSON.parse(await post("/php/flights.php", {})).find(
          (candidate) => candidate.note === marker
        );
        if (!flight) return null;
        const saved = await post("/php/submit.php", {
          param: "EDIT",
          fid: flight.fid,
          src_apid: flight.src_apid,
          dst_apid: flight.dst_apid,
          src_date: flight.date,
          src_time: flight.src_time || "",
          duration: flight.duration,
          distance: flight.distance,
          number: flight.code || "",
          alid: flight.alid,
          seat: flight.seat || "",
          type: flight.seat_type || "",
          class: flight.class || "",
          reason: flight.reason || "",
          registration: flight.registration || "",
          plane: flight.plane || "",
          note: flight.note,
          mode: flight.mode,
          trid: created[1],
        });
        return saved.indexOf("2;") === 0 ? created[1] : null;
      }, state.marker);
      h.assert(trid, "flight assigned to a new trip");

      // Reload so the app knows about the trip, then edit through the UI.
      await page.reload({ waitUntil: "domcontentloaded" });
      await h.waitForAppReady(page);
      await h.showFlightsView(page);
      await h.waitForCardWith(page, state.marker);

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

      await page.$eval("#editor-seat", (el) => (el.value = ""));
      await h.typeInto(page, "#editor-seat", "2B");
      await h.click(page, "#flight-editor-form button[type=submit]");
      await h.waitForCardWith(page, "Seat 2B");

      const result = await page.evaluate(
        async (marker, tripId) => {
          const post = (url, params) =>
            fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams(params),
            }).then((res) => res.text());
          const flight = JSON.parse(await post("/php/flights.php", {})).find(
            (candidate) => candidate.note === marker
          );
          // Remove the trip again; this also takes the flight out of it.
          await post("/php/trip.php", {
            type: "DELETE",
            trid: tripId,
            name: "",
            url: "",
            privacy: "N",
          });
          return flight ? String(flight.trid) : null;
        },
        state.marker,
        trid
      );
      h.assertEqual(result, String(trid), "trip after editing in the app");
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
    name: "layout: adding a flight opens the lower flights pane",
    async run({ page }) {
      await page.setViewport({ width: 1280, height: 900 });
      try {
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
        await h.sleep(200);

        await h.click(page, "#sidebar-add-flight");
        await page.waitForSelector("#flight-editor:not([hidden])", {
          timeout: 10000,
        });
        await page.waitForFunction(
          () => {
            const lower = document.getElementById("desktop-lower");
            return (
              lower.classList.contains("is-open") &&
              document
                .getElementById("view-flights")
                .classList.contains("is-active")
            );
          },
          { timeout: 10000 }
        );
        await h.sleep(200);
        const geometry = await page.evaluate(() => {
          const map = document
            .getElementById("view-map")
            .getBoundingClientRect();
          const flights = document
            .getElementById("view-flights")
            .getBoundingClientRect();
          return {
            mapHeight: Math.round(map.height),
            mapBottom: Math.round(map.bottom),
            flightsTop: Math.round(flights.top),
            flightsHeight: Math.round(flights.height),
          };
        });
        h.assert(
          geometry.mapHeight >= 220,
          "the map stays visible behind the editor"
        );
        h.assert(
          geometry.flightsHeight > 200,
          "the flights pane opens in the lower pane"
        );
        h.assert(
          geometry.mapBottom <= geometry.flightsTop + 2,
          "the flights pane sits below the map"
        );

        await h.click(page, "#editor-cancel");
        await page.waitForFunction(
          () => document.getElementById("flight-editor").hidden
        );
        await h.click(page, "#desktop-lower-close");
        await page.waitForFunction(
          () =>
            !document
              .getElementById("desktop-lower")
              .classList.contains("is-open")
        );
      } finally {
        await page.setViewport({ width: 390, height: 844 });
        await page.waitForFunction(
          () => !document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
      }
    },
  },
  {
    name: "layout: desktop sidebar replaces the add button",
    async run({ page }) {
      await page.setViewport({ width: 1280, height: 900 });
      try {
        // Reload for the default pane state; the session keeps us signed in.
        await page.reload({ waitUntil: "domcontentloaded" });
        await h.waitForAppReady(page);
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 20000 }
        );
        await h.sleep(250);

        const controls = await page.evaluate(() => {
          const box = (id) => {
            const el = document.getElementById(id);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              top: Math.round(r.top),
              bottom: Math.round(r.bottom),
              hidden: el.hidden === true,
              display: getComputedStyle(el).display,
              bg: getComputedStyle(el).backgroundColor,
              primary: el.classList.contains("btn--primary"),
            };
          };
          return {
            fabHidden: document.getElementById("add-flight").hidden,
            addFlight: box("sidebar-add-flight"),
            importBtn: box("sidebar-import"),
            flightsBtn: box("sidebar-flights-btn"),
            overviewBtn: box("sidebar-overview-btn"),
            filterToggle: box("filter-toggle"),
            userChip: box("user-chip"),
            summary: box("sidebar-summary"),
            accountButton: document.getElementById("sidebar-account-btn"),
            logoutButton: document.getElementById("sidebar-logout-btn"),
            accountSection: getComputedStyle(
              document.getElementById("sidebar-account")
            ).display,
            demoDisclaimer: getComputedStyle(
              document.getElementById("sidebar-account-status")
            ).display,
          };
        });
        h.assert(controls.fabHidden, "the add FAB is hidden on desktop");
        h.assert(
          !controls.addFlight.hidden && controls.addFlight.display !== "none",
          "Add flight is shown when logged in"
        );
        h.assert(
          !controls.importBtn.hidden && controls.importBtn.display !== "none",
          "Import flights is shown when logged in"
        );
        h.assert(!controls.flightsBtn.hidden, "List flights is in the sidebar");
        h.assert(!controls.overviewBtn.hidden, "Overview is in the sidebar");
        h.assert(!controls.addFlight.primary, "Add flight is not highlighted");
        h.assert(
          controls.addFlight.bg === controls.flightsBtn.bg,
          "Add flight matches the other plain sidebar controls"
        );
        h.assert(
          controls.userChip.top < controls.summary.top &&
            controls.summary.top < controls.filterToggle.top &&
            controls.filterToggle.top < controls.overviewBtn.top &&
            controls.overviewBtn.top < controls.flightsBtn.top &&
            controls.flightsBtn.top < controls.addFlight.top &&
            controls.addFlight.top < controls.importBtn.top,
          "order is account, divider, stats, Filter, Overview, List flights, Add flight, Import flights"
        );
        h.assertEqual(
          controls.accountButton,
          null,
          "there is no separate Account button when signed in"
        );
        h.assertEqual(
          controls.logoutButton,
          null,
          "there is no Log out button when signed in"
        );
        h.assertEqual(
          controls.accountSection,
          "none",
          "the inline login section is hidden when signed in"
        );
        h.assertEqual(
          controls.demoDisclaimer,
          "none",
          "the demo-data disclaimer is hidden when signed in"
        );
        h.assert(
          controls.userChip.display !== "none",
          "the signed-in user chip is shown in the sidebar"
        );

        // Opening flights does not bring a FAB back.
        await h.click(page, "#sidebar-flights-btn");
        await page.waitForFunction(() =>
          document.getElementById("desktop-lower").classList.contains("is-open")
        );
        h.assert(
          await page.$eval("#add-flight", (el) => el.hidden),
          "the add FAB stays hidden with the lower pane open"
        );

        await h.click(page, "#desktop-lower-close");
        await page.waitForFunction(
          () =>
            !document
              .getElementById("desktop-lower")
              .classList.contains("is-open")
        );
      } finally {
        await page.setViewport({ width: 390, height: 844 });
        await page.waitForFunction(
          () => !document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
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
    name: "donate prompt: opens automatically for the X warning level",
    async run({ page }) {
      const available = await page.evaluate(() => !!window.__openflightsDebug);
      h.assert(available, "debug handle available (?mapdebug=1)");
      try {
        await page.evaluate(() => {
          window.__openflightsDebug.state.selfElite = "X";
          window.__openflightsDebug.afterLogin();
        });
        await page.waitForSelector("#donate-prompt:not([hidden])", {
          timeout: 10000,
        });
        h.assert(
          await page.$eval("#user-sheet", (el) => el.hidden),
          "full account sheet is not opened"
        );
        const donate = await page.$eval("#donate-prompt-link", (el) => ({
          hidden: el.hidden,
          href: el.getAttribute("href"),
          target: el.getAttribute("target"),
          rel: el.getAttribute("rel") || "",
        }));
        h.assert(!donate.hidden, "donate link visible in the prompt");
        h.assert(/\/donate$/.test(donate.href), "prompt links to /donate");
        h.assertEqual(donate.target, "_blank", "donate opens a new tab");
        h.assert(/\bnoopener\b/.test(donate.rel), "donate rel=noopener");
        h.assertIncludes(
          await page.$eval("#donate-prompt-elite-note", (el) =>
            el.textContent.replace(/\s+/g, " ")
          ),
          "please consider donating",
          "prompt asks for a donation"
        );
        h.assertEqual(
          await page.$eval("#donate-prompt-elite-name", (el) =>
            el.textContent.trim()
          ),
          "Account warning",
          "account warning bar is shown in the prompt"
        );
        h.assert(
          (await page.$("#donate-prompt-copy")) === null,
          "there is no extra copy line outside the warning bar"
        );
        h.assertEqual(
          await page.$eval("#donate-prompt-elite-icon", (el) =>
            el.getAttribute("src")
          ),
          "/img/icon-warning.png",
          "warning icon is shown in the prompt"
        );
        await h.click(page, "#donate-prompt-dismiss");
        await page.waitForFunction(
          () => document.getElementById("donate-prompt").hidden,
          { timeout: 10000 }
        );
      } finally {
        await page.evaluate(() => {
          window.__openflightsDebug.state.selfElite = "";
        });
        await h.click(page, "#donate-prompt-close");
      }
    },
  },
  {
    name: "logout: returns to demo mode",
    async run({ page }) {
      // Stand in for the password typed at login, which stays in the hidden
      // form unless the page was reloaded in between.
      await page.$eval("#login-password", (el) => (el.value = "leftover"));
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
      // The login form is shown again now; it must not still hold the password.
      h.assertEqual(
        await page.$eval("#login-password", (el) => el.value),
        "",
        "password field after logout"
      );
    },
  },
];
