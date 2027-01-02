"use strict";

/**
 * Tests for viewing another user's flight log via ?user=NAME and for the
 * profile visibility controls in the signed-in account sheet.
 *
 * These use dedicated browser contexts so they do not disturb the shared page
 * used by the demo/layout/auth suites.
 */

const h = require("../lib/harness");
const childProcess = require("child_process");

const VIEW_USER = process.env.MOBILE_TEST_VIEW_USER || "mobileview";
const VIEW_PASS = process.env.MOBILE_TEST_VIEW_PASS || "mobileview";
const SIGNUP_USER = process.env.MOBILE_TEST_SIGNUP_USER || "mobilesignup";
const SIGNUP_PASS = process.env.MOBILE_TEST_SIGNUP_PASS || "signuppass";
const DB_CONTAINER = process.env.MOBILE_TEST_DB_CONTAINER || "openflights-db";
const DB_NAME = process.env.MOBILE_TEST_DB || "flightdb2";
const DB_USER = process.env.MOBILE_TEST_DB_USER || "root";

function dbArgs(extra) {
  return (
    "docker exec -i " +
    DB_CONTAINER +
    " mysql -u" +
    DB_USER +
    " " +
    extra +
    DB_NAME
  );
}

function dbExec(sql) {
  childProcess.execSync(dbArgs("") + ' -e "' + sql + '"', {
    stdio: "pipe",
    timeout: 15000,
  });
}

function dbScalar(sql) {
  return childProcess
    .execSync(dbArgs("-N -B ") + ' -e "' + sql + '"', {
      encoding: "utf8",
      timeout: 15000,
    })
    .trim();
}

async function waitForDbValue(sql, expected, timeout = 10000) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeout) {
    last = dbScalar(sql);
    if (last === expected) return;
    await h.sleep(100);
  }
  throw new h.TestFailure(
    `DB value did not become ${JSON.stringify(expected)}; got ${JSON.stringify(
      last
    )}`
  );
}

function cleanupSignupUser() {
  dbExec(
    "DELETE FROM flights WHERE uid=(SELECT uid FROM users WHERE name='" +
      SIGNUP_USER +
      "')"
  );
  dbExec("DELETE FROM users WHERE name='" + SIGNUP_USER + "'");
}

async function prepareViewUser(appUrl, privacy, guestpwHash, elite) {
  await h.ensureTestUser(appUrl, VIEW_USER, VIEW_PASS);
  const name = VIEW_USER;
  const passHash = h.md5(VIEW_PASS + name.toLowerCase());
  const guest = guestpwHash ? "'" + guestpwHash + "'" : "NULL";
  dbExec(
    "UPDATE users SET password='" +
      passHash +
      "', elite='" +
      (elite || "") +
      "', public='" +
      privacy +
      "', units='M', guestpw=" +
      guest +
      " WHERE name='" +
      name +
      "'"
  );
  dbExec(
    "DELETE FROM flights WHERE uid=(SELECT uid FROM users WHERE name='" +
      name +
      "')"
  );
  dbExec(
    "INSERT INTO flights (uid, src_apid, dst_apid, code, src_date, src_time, distance, duration, seat, seat_type, class, reason, alid, plid, registration, note, trid, opp, mode) " +
      "SELECT u.uid, f.src_apid, f.dst_apid, f.code, f.src_date, f.src_time, f.distance, f.duration, f.seat, f.seat_type, f.class, f.reason, f.alid, f.plid, f.registration, 'MobileViewFlight', f.trid, f.opp, f.mode " +
      "FROM users u JOIN flights f ON f.uid = 1 WHERE u.name='" +
      name +
      "' LIMIT 1"
  );
}

function userUrl(mobileUrl, name) {
  const sep = mobileUrl.indexOf("?") === -1 ? "?" : "&";
  return mobileUrl + sep + "user=" + encodeURIComponent(name) + "&mapdebug=1";
}

async function waitForOverviewReady(page) {
  await page.waitForFunction(
    () => {
      const loading = document.getElementById("loading-bar");
      const summary = document.querySelector(
        "#overview-body .overview-summary"
      );
      return summary && (!loading || loading.hidden);
    },
    { timeout: 30000 }
  );
}

async function withFreshPage(browser, fn) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  try {
    await fn(page);
    h.assertEqual(errors.join("; "), "", "no uncaught page errors");
  } finally {
    await context.close();
  }
}

module.exports = [
  {
    name: "view user: open profile loads a read-only log",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "O", null, "");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(userUrl(ctx.mobileUrl, VIEW_USER), {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);

        const state = await page.evaluate(() => {
          const debug = window.__openflightsDebug;
          return {
            mode: debug.state.mode,
            username: debug.state.username,
            canViewFlights: debug.state.canViewFlights,
            cards: document.querySelectorAll("#flight-list .flight-card")
              .length,
            editable: document.querySelectorAll(
              "#flight-list .flight-card.is-editable"
            ).length,
            fabHidden: document.getElementById("add-flight").hidden,
            importHidden: document.getElementById("sidebar-import").hidden,
            addHidden: document.getElementById("sidebar-add-flight").hidden,
            overview: document.getElementById("overview-body").textContent,
          };
        });
        h.assertEqual(state.mode, "user", "viewing another user");
        h.assertEqual(state.username, VIEW_USER, "viewed username");
        h.assert(state.canViewFlights, "open profile reveals flights");
        h.assert(state.cards > 0, "viewed user's flight card is rendered");
        h.assertEqual(state.editable, 0, "flight cards are read-only");
        h.assert(state.fabHidden, "add-flight FAB is hidden");
        h.assert(state.importHidden, "import control is hidden");
        h.assert(state.addHidden, "sidebar add control is hidden");
        h.assertIncludes(
          state.overview,
          "Viewing " + VIEW_USER,
          "overview identifies the viewed user"
        );

        // Clicking a card must not open the editor.
        await h.click(page, "#flight-list .flight-card");
        await h.sleep(150);
        h.assert(
          await page.$eval("#flight-editor", (el) => el.hidden),
          "editor does not open for another user's flight"
        );
      });
    },
  },
  {
    name: "view user: public profile hides detailed flights",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "Y", null, "");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(userUrl(ctx.mobileUrl, VIEW_USER), {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await waitForOverviewReady(page);

        const result = await page.evaluate(() => {
          const debug = window.__openflightsDebug;
          return {
            mode: debug.state.mode,
            canViewFlights: debug.state.canViewFlights,
            message: document.getElementById("flight-list").textContent,
            fabHidden: document.getElementById("add-flight").hidden,
          };
        });
        h.assertEqual(result.mode, "user", "viewing another user");
        h.assert(!result.canViewFlights, "public profiles hide details");
        h.assertIncludes(
          result.message,
          "Flight details are not public for this user.",
          "flight list explains why it is empty"
        );
        h.assert(result.fabHidden, "add-flight FAB is hidden");
      });
    },
  },
  {
    name: "view user: guest password unlocks a private profile",
    async run(ctx) {
      const guestpw = h.md5("secret" + VIEW_USER.toLowerCase());
      await prepareViewUser(ctx.appUrl, "N", guestpw, "");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(userUrl(ctx.mobileUrl, VIEW_USER), {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await page.waitForSelector("#guestpw-sheet:not([hidden])", {
          timeout: 20000,
        });
        const promptText = await page.$eval(
          "#guestpw-status",
          (el) => el.textContent
        );
        h.assertMatch(promptText, /password-protected/i, "prompt explains why");

        // Wrong password shows an inline error and keeps the prompt open.
        await h.typeInto(page, "#guestpw-input", "wrong");
        await h.click(page, "#guestpw-form button[type=submit]");
        await page.waitForFunction(
          () => {
            const status = document.getElementById("guestpw-status");
            const sheet = document.getElementById("guestpw-sheet");
            return (
              !sheet.hidden &&
              status.classList.contains("is-error") &&
              /incorrect/i.test(status.textContent)
            );
          },
          { timeout: 20000 }
        );

        // Correct password loads the read-only flight log.
        await h.typeInto(page, "#guestpw-input", "secret");
        await h.click(page, "#guestpw-form button[type=submit]");
        await page.waitForFunction(
          () => document.getElementById("guestpw-sheet").hidden,
          { timeout: 20000 }
        );
        await h.waitForAppReady(page);

        const result = await page.evaluate(() => {
          const debug = window.__openflightsDebug;
          return {
            mode: debug.state.mode,
            canViewFlights: debug.state.canViewFlights,
            cards: document.querySelectorAll("#flight-list .flight-card")
              .length,
            editable: document.querySelectorAll(
              "#flight-list .flight-card.is-editable"
            ).length,
          };
        });
        h.assertEqual(result.mode, "user", "still viewing the guest profile");
        h.assert(
          result.canViewFlights,
          "valid guest password reveals detailed flights"
        );
        h.assert(result.cards > 0, "flight list is populated");
        h.assertEqual(result.editable, 0, "guest view is read-only");
      });
    },
  },
  {
    name: "profile visibility: non-gold users cannot set a guest password",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "Y", null, "");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await h.login(page, VIEW_USER, VIEW_PASS);
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");

        const controls = await page.evaluate(() => {
          const hidden = (id) => {
            const el = document.getElementById(id);
            return !el || el.hidden || getComputedStyle(el).display === "none";
          };
          const guestsRadio = document.querySelector(
            'input[name="profile-privacy"][value="guests"]'
          );
          return {
            profileHidden: hidden("sheet-profile"),
            guestpwHidden: hidden("profile-guestpw-field"),
            guestsLocked: document
              .getElementById("profile-option-guests")
              .classList.contains("is-locked"),
            guestsRadioDisabled: guestsRadio.disabled,
            guestsLockHidden: hidden("profile-guests-lock"),
            guestsNoteHidden: hidden("profile-guests-note"),
            guestsNote: document.getElementById("profile-guests-note")
              .textContent,
            levels: Array.from(
              document.querySelectorAll('input[name="profile-privacy"]')
            ).map((el) => el.value),
            checked: Array.from(
              document.querySelectorAll('input[name="profile-privacy"]')
            )
              .filter((el) => el.checked)
              .map((el) => el.value),
          };
        });
        h.assert(!controls.profileHidden, "profile visibility is shown");
        h.assertEqual(
          controls.levels.join(","),
          "private,guests,public,open",
          "four visibility levels are offered"
        );
        h.assert(
          controls.guestpwHidden,
          "guest password field is hidden for free users"
        );
        h.assert(
          controls.guestsLocked,
          "guests option is locked for free users"
        );
        h.assert(
          controls.guestsRadioDisabled,
          "guests radio is disabled for free users"
        );
        h.assert(
          !controls.guestsLockHidden,
          "lock icon is shown for free users"
        );
        h.assert(
          !controls.guestsNoteHidden,
          "Gold/Platinum note is shown for free users"
        );
        h.assertIncludes(
          controls.guestsNote,
          "Gold and Platinum members can password-protect their flights.",
          "note explains the Gold/Platinum requirement"
        );
        h.assertEqual(
          controls.checked.join(","),
          "public",
          "current privacy radio is prefilled"
        );

        const link = await page.evaluate(() => {
          const box = document.getElementById("profile-link");
          const anchor = document.getElementById("profile-link-anchor");
          return {
            hidden: box.hidden || getComputedStyle(box).display === "none",
            href: anchor.getAttribute("href"),
            text: anchor.textContent.trim(),
            target: anchor.getAttribute("target"),
            rel: anchor.getAttribute("rel") || "",
          };
        });
        const expectedProfileUrl = "https://openflights.org/user/" + VIEW_USER;
        h.assert(!link.hidden, "profile link is shown for a public profile");
        h.assertEqual(link.href, expectedProfileUrl, "profile link href");
        h.assertEqual(
          link.text,
          "openflights.org/user/" + VIEW_USER,
          "profile link is displayed in the short format"
        );
        h.assertEqual(link.target, "_blank", "profile link opens in a new tab");
        h.assert(/\bnoopener\b/.test(link.rel), "profile link rel=noopener");

        await page.evaluate(() => {
          window.__copiedProfileLink = "";
          const clipboard = {
            writeText: async (text) => {
              window.__copiedProfileLink = text;
            },
          };
          try {
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: clipboard,
            });
          } catch (e) {
            navigator.clipboard.writeText = clipboard.writeText;
          }
        });
        await h.click(page, "#profile-link-copy");
        await page.waitForFunction(() => window.__copiedProfileLink !== "", {
          timeout: 10000,
        });
        h.assertEqual(
          await page.evaluate(() => window.__copiedProfileLink),
          expectedProfileUrl,
          "copy button copies the profile link"
        );

        h.assert(
          await page.$eval("#sheet-save", (el) => el.hidden),
          "Save changes is hidden until a setting changes"
        );
        h.assertEqual(
          await page.$eval("#sheet-done", (el) => el.textContent.trim()),
          "Close",
          "Close label is shown when there are no changes"
        );
        h.assert(
          (await page.$("#profile-save")) === null,
          "there is no separate Save visibility button"
        );

        await h.click(page, 'input[name="profile-privacy"][value="private"]');
        h.assert(
          await page.$eval("#profile-link", (el) => el.hidden),
          "profile link is hidden for a private profile"
        );
        h.assert(
          !(await page.$eval("#sheet-save", (el) => el.hidden)),
          "Save changes appears after changing a setting"
        );
        h.assertEqual(
          await page.$eval("#sheet-done", (el) => el.textContent.trim()),
          "Cancel changes",
          "Close becomes Cancel changes while editing"
        );

        // Cancel changes closes the sheet without persisting anything.
        await h.click(page, "#sheet-done");
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
        h.assertEqual(
          dbScalar("SELECT public FROM users WHERE name='" + VIEW_USER + "'"),
          "Y",
          "cancelling did not change the saved visibility"
        );

        // Reopen and save the change for real.
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        h.assert(
          !(await page.$eval("#profile-link", (el) => el.hidden)),
          "profile link is restored when the sheet reopens"
        );
        await h.click(page, 'input[name="profile-privacy"][value="private"]');
        await h.click(page, "#sheet-save");
        await waitForDbValue(
          "SELECT public FROM users WHERE name='" + VIEW_USER + "'",
          "N"
        );
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
      });
    },
  },
  {
    name: "profile visibility: gold users can set and remove a guest password",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "Y", null, "G");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await h.login(page, VIEW_USER, VIEW_PASS);
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");

        const state = await page.evaluate(() => {
          const hidden = (id) => {
            const el = document.getElementById(id);
            return !el || el.hidden || getComputedStyle(el).display === "none";
          };
          return {
            guestsLocked: document
              .getElementById("profile-option-guests")
              .classList.contains("is-locked"),
            lockHidden: hidden("profile-guests-lock"),
            noteHidden: hidden("profile-guests-note"),
            guestpwHidden: hidden("profile-guestpw-field"),
            guestpwType: document.getElementById("profile-guestpw").type,
          };
        });
        h.assert(!state.guestsLocked, "gold users can use the guests option");
        h.assert(state.lockHidden, "gold users do not see the lock");
        h.assert(state.noteHidden, "gold users do not see the upgrade note");
        h.assert(
          state.guestpwHidden,
          "guest password field is hidden until Guests is selected"
        );
        h.assertEqual(
          state.guestpwType,
          "text",
          "guest password is shown in cleartext"
        );

        await h.click(page, 'input[name="profile-privacy"][value="guests"]');
        await page.waitForFunction(
          () => {
            const field = document.getElementById("profile-guestpw-field");
            return !field.hidden && getComputedStyle(field).display !== "none";
          },
          { timeout: 10000 }
        );

        // Selecting Guests shows the profile link and the bottom Save changes button.
        h.assert(
          !(await page.$eval("#profile-link", (el) => el.hidden)),
          "profile link is shown for Guests"
        );
        h.assert(
          !(await page.$eval("#sheet-save", (el) => el.hidden)),
          "Save changes appears after selecting Guests"
        );

        // Guests requires a password when none is set yet.
        await h.click(page, "#sheet-save");
        await page.waitForFunction(
          () =>
            /enter a guest password/i.test(
              document.getElementById("toast").textContent
            ),
          { timeout: 10000 }
        );

        await h.typeInto(page, "#profile-guestpw", "guestsecret");
        await h.click(page, "#sheet-save");
        const expectedHash = h.md5("guestsecret" + VIEW_USER.toLowerCase());
        await waitForDbValue(
          "SELECT public FROM users WHERE name='" + VIEW_USER + "'",
          "N"
        );
        await waitForDbValue(
          "SELECT guestpw FROM users WHERE name='" + VIEW_USER + "'",
          expectedHash
        );

        // Saving closes the account sheet.
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );

        // Reopen, switch to Private: hides the guest field and removes the password.
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        await page.waitForFunction(
          () => {
            const field = document.getElementById("profile-guestpw-field");
            return !field.hidden;
          },
          { timeout: 15000 }
        );
        await h.click(page, 'input[name="profile-privacy"][value="private"]');
        await page.waitForFunction(
          () => document.getElementById("profile-guestpw-field").hidden,
          { timeout: 10000 }
        );
        await h.click(page, "#sheet-save");
        await waitForDbValue(
          "SELECT IFNULL(guestpw, '') FROM users WHERE name='" +
            VIEW_USER +
            "'",
          ""
        );
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
      });
    },
  },
  {
    name: "units: switches between miles and kilometers",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "O", null, "");
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await h.login(page, VIEW_USER, VIEW_PASS);
        await page.waitForFunction(
          () => {
            const d = window.__openflightsDebug;
            return (
              d &&
              d.state.data.stats &&
              d.state.data.stats.distance_unit === "mi"
            );
          },
          { timeout: 15000 }
        );

        const before = await page.evaluate(() => ({
          unit: window.__openflightsDebug.state.data.stats.distance_unit,
          dist: document
            .querySelector("#flight-list .flight-card .flight-col--dist")
            .textContent.trim(),
          sidebarLabel: document
            .getElementById("sidebar-distance-label")
            .textContent.trim(),
        }));
        h.assertEqual(before.unit, "mi", "default unit is miles");
        h.assert(/ mi$/.test(before.dist), "flight distance is shown in miles");
        h.assertIncludes(before.sidebarLabel, "mi", "summary label uses miles");

        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        const sheet = await page.evaluate(() => {
          const el = document.getElementById("sheet-units");
          return {
            hidden: !el || el.hidden || getComputedStyle(el).display === "none",
            checked: Array.from(
              document.querySelectorAll('input[name="profile-units"]')
            )
              .filter((input) => input.checked)
              .map((input) => input.value),
          };
        });
        h.assert(!sheet.hidden, "distance units section is shown");
        h.assertEqual(sheet.checked.join(","), "M", "miles is prefilled");

        await h.click(page, 'input[name="profile-units"][value="K"]');
        h.assert(
          !(await page.$eval("#sheet-save", (el) => el.hidden)),
          "Save changes appears after changing units"
        );
        await h.click(page, "#sheet-save");
        await waitForDbValue(
          "SELECT units FROM users WHERE name='" + VIEW_USER + "'",
          "K"
        );
        await page.waitForFunction(
          () => {
            const d = window.__openflightsDebug;
            const dist = document.querySelector(
              "#flight-list .flight-card .flight-col--dist"
            );
            return (
              document.getElementById("user-sheet").hidden &&
              d &&
              d.state.data.stats &&
              d.state.data.stats.distance_unit === "km" &&
              dist &&
              / km$/.test(dist.textContent.trim())
            );
          },
          { timeout: 20000 }
        );

        const after = await page.evaluate(() => ({
          unit: window.__openflightsDebug.state.data.stats.distance_unit,
          dist: document
            .querySelector("#flight-list .flight-card .flight-col--dist")
            .textContent.trim(),
          sidebarLabel: document
            .getElementById("sidebar-distance-label")
            .textContent.trim(),
        }));
        h.assertEqual(after.unit, "km", "unit switched to kilometers");
        h.assert(/ km$/.test(after.dist), "flight distance is shown in km");
        h.assertIncludes(
          after.sidebarLabel,
          "km",
          "summary label uses kilometers"
        );

        // Reopen the sheet and switch back to miles.
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        h.assertEqual(
          await page.evaluate(() => {
            const el = document.querySelector(
              'input[name="profile-units"]:checked'
            );
            return el && el.value;
          }),
          "K",
          "kilometers is prefilled after reload"
        );
        await h.click(page, 'input[name="profile-units"][value="M"]');
        await h.click(page, "#sheet-save");
        await waitForDbValue(
          "SELECT units FROM users WHERE name='" + VIEW_USER + "'",
          "M"
        );
        await page.waitForFunction(
          () => {
            const d = window.__openflightsDebug;
            return (
              document.getElementById("user-sheet").hidden &&
              d &&
              d.state.data.stats &&
              d.state.data.stats.distance_unit === "mi"
            );
          },
          { timeout: 20000 }
        );
      });
    },
  },
  {
    name: "donate prompt: non-elite users over 100 flights see it on login",
    async run(ctx) {
      await prepareViewUser(ctx.appUrl, "O", null, "");
      dbExec(
        "INSERT INTO flights (uid, src_apid, dst_apid, code, src_date, src_time, distance, duration, seat, seat_type, class, reason, alid, plid, registration, note, trid, opp, mode) " +
          "SELECT u.uid, f.src_apid, f.dst_apid, f.code, f.src_date, f.src_time, f.distance, f.duration, f.seat, f.seat_type, f.class, f.reason, f.alid, f.plid, f.registration, 'MobileViewBulk', f.trid, f.opp, f.mode " +
          "FROM users u JOIN flights f ON f.uid = 1 WHERE u.name='" +
          VIEW_USER +
          "' LIMIT 100"
      );
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await h.login(page, VIEW_USER, VIEW_PASS);
        await page.waitForSelector("#donate-prompt:not([hidden])", {
          timeout: 15000,
        });
        h.assert(
          await page.$eval("#user-sheet", (el) => el.hidden),
          "full account sheet stays closed"
        );
        h.assertIncludes(
          await page.$eval("#donate-prompt-elite-note", (el) =>
            el.textContent.replace(/\s+/g, " ")
          ),
          "Your free account has over 100 flights!",
          "warning bar explains the over-limit warning"
        );
        h.assertEqual(
          await page.$eval("#donate-prompt-elite-name", (el) =>
            el.textContent.trim()
          ),
          "Account warning",
          "account warning bar is shown in the prompt"
        );
        await h.click(page, "#donate-prompt-dismiss");
        await page.waitForFunction(
          () => document.getElementById("donate-prompt").hidden,
          { timeout: 10000 }
        );
      });
    },
  },
  {
    name: "signup: desktop Sign up opens the mobile signup dialog",
    async run(ctx) {
      await withFreshPage(ctx.browser, async (page) => {
        await page.setViewport({ width: 1280, height: 900 });
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 20000 }
        );
        const initialPath = await page.evaluate(() => window.location.pathname);
        await h.click(page, "#sidebar-signup");
        await page.waitForSelector("#user-sheet:not([hidden])", {
          timeout: 10000,
        });
        await page.waitForSelector("#signup-form:not([hidden])", {
          timeout: 10000,
        });
        const state = await page.evaluate(() => ({
          path: window.location.pathname,
          href: document.getElementById("sidebar-signup").getAttribute("href"),
          loginHidden: document.getElementById("login-form").hidden,
          title: document.getElementById("user-sheet-title").textContent.trim(),
        }));
        h.assertEqual(
          state.path,
          initialPath,
          "Sign up does not navigate to the legacy settings page"
        );
        h.assertEqual(state.href, null, "Sign up is no longer a legacy link");
        h.assert(state.loginHidden, "login form is hidden in signup mode");
        h.assertEqual(
          state.title,
          "Sign up",
          "sheet title switches to Sign up"
        );
        await h.click(page, "#sheet-close");
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );

        // The login dialog still has a Sign up button for signing up.
        await h.click(page, "#sidebar-login-btn");
        await page.waitForSelector("#login-form:not([hidden])", {
          timeout: 10000,
        });
        const loginForm = await page.evaluate(() => {
          const form = document.getElementById("login-form");
          return {
            title: document
              .getElementById("user-sheet-title")
              .textContent.trim(),
            headings: form.querySelectorAll("h3").length,
            signupButtons: Array.from(form.querySelectorAll("button")).filter(
              (button) =>
                /sign up/i.test(button.textContent) &&
                !button.closest("[hidden]")
            ).length,
          };
        });
        h.assertEqual(loginForm.title, "Login", "login sheet title");
        h.assertEqual(
          loginForm.headings,
          0,
          "login form has no duplicate Log in heading"
        );
        h.assertEqual(
          loginForm.signupButtons,
          1,
          "login form has a Sign up button"
        );
        await h.click(page, "#sheet-close");
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
      });
    },
  },
  {
    name: "signup: creates an account with default preferences",
    async run(ctx) {
      cleanupSignupUser();
      await withFreshPage(ctx.browser, async (page) => {
        try {
          await page.goto(ctx.mobileUrl + "?mapdebug=1", {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
          await h.waitForAppReady(page);
          await h.click(page, "#user-chip");
          await page.waitForSelector("#user-sheet:not([hidden])");
          h.assert(
            !(await page.$eval("#login-form", (el) => el.hidden)),
            "login form is shown by default"
          );
          await h.click(page, "#login-signup-btn");
          await page.waitForSelector("#signup-form:not([hidden])", {
            timeout: 10000,
          });
          h.assert(
            await page.$eval("#login-form", (el) => el.hidden),
            "login form is hidden in signup mode"
          );
          const signupForm = await page.evaluate(() => {
            const form = document.getElementById("signup-form");
            const emailLabel = document
              .getElementById("signup-email")
              .closest("label")
              .querySelector(".field__label")
              .textContent.replace(/\s+/g, " ")
              .trim();
            return {
              title: document
                .getElementById("user-sheet-title")
                .textContent.trim(),
              headings: form.querySelectorAll("h3").length,
              loginButtons: Array.from(form.querySelectorAll("button")).filter(
                (button) => /log in/i.test(button.textContent)
              ).length,
              emailLabel: emailLabel,
            };
          });
          h.assertEqual(signupForm.title, "Sign up", "sheet title is Sign up");
          h.assertEqual(
            signupForm.headings,
            0,
            "signup form has no duplicate Sign up heading"
          );
          h.assertEqual(
            signupForm.loginButtons,
            0,
            "signup form has no Log in button"
          );
          h.assertIncludes(
            signupForm.emailLabel,
            "optional, but recommended in case you need to reset your password",
            "email hint explains why it is recommended"
          );

          await h.typeInto(page, "#signup-username", SIGNUP_USER);
          await h.typeInto(page, "#signup-password", SIGNUP_PASS);
          await h.typeInto(page, "#signup-password2", "different");
          await h.click(page, '#signup-form button[type="submit"]');
          await page.waitForFunction(
            () =>
              /don't match/i.test(document.getElementById("toast").textContent),
            { timeout: 10000 }
          );
          h.assertEqual(
            dbScalar(
              "SELECT COUNT(*) FROM users WHERE name='" + SIGNUP_USER + "'"
            ),
            "0",
            "mismatched passwords do not create the account"
          );

          await h.typeInto(page, "#signup-password2", SIGNUP_PASS);
          await h.typeInto(page, "#signup-email", "signup@openflights.example");
          await h.click(page, '#signup-form button[type="submit"]');
          await page.waitForFunction(
            (name) => {
              const chip = document.getElementById("user-chip");
              return (
                chip &&
                chip.textContent.trim() === name &&
                chip.classList.contains("chip--self") &&
                document.getElementById("user-sheet").hidden
              );
            },
            { timeout: 20000 },
            SIGNUP_USER
          );
          await h.waitForAppReady(page);
          h.assertEqual(
            dbScalar(
              "SELECT CONCAT_WS(',', public, editor, units, locale) FROM users WHERE name='" +
                SIGNUP_USER +
                "'"
            ),
            "Y,B,M,en_US",
            "signup uses default visibility, editor, units and locale"
          );
          h.assertEqual(
            await page.evaluate(() => window.__openflightsDebug.state.mode),
            "self",
            "new account is signed in"
          );

          await h.showFlightsView(page);
          h.assertEqual(
            await page.$eval("#flight-list .empty", (el) =>
              el.textContent.replace(/\s+/g, " ").trim()
            ),
            "No flights found. Add a flight?",
            "empty log offers to add a flight"
          );
          await h.click(page, "#flight-list .empty a");
          await page.waitForSelector("#flight-editor:not([hidden])", {
            timeout: 10000,
          });
          h.assertEqual(
            await page.$eval("#flight-editor-title", (el) =>
              el.textContent.trim()
            ),
            "Add flight",
            "empty-state link opens the Add flight dialog"
          );
          await h.closeEditor(page);
        } finally {
          cleanupSignupUser();
        }
      });
    },
  },
  {
    name: "login: failure links to Reset password",
    async run(ctx) {
      await withFreshPage(ctx.browser, async (page) => {
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])");
        await h.typeInto(page, "#login-username", "no_such_user_xyz");
        await h.typeInto(page, "#login-password", "wrongpass");
        await h.click(page, '#login-form button[type="submit"]');
        await page.waitForSelector("#login-error:not([hidden])", {
          timeout: 15000,
        });

        const failure = await page.evaluate(() => ({
          message: document
            .getElementById("login-error-text")
            .textContent.trim(),
          link: document.getElementById("login-reset-link").textContent.trim(),
          signupButtons: Array.from(
            document.querySelectorAll("#login-form button")
          ).filter(
            (button) =>
              /sign up/i.test(button.textContent) && !button.closest("[hidden]")
          ).length,
        }));
        h.assertIncludes(
          failure.message,
          "Login failed",
          "login error is shown inline"
        );
        h.assertEqual(
          failure.link,
          "Reset password?",
          "login error links to Reset password?"
        );
        h.assertEqual(
          failure.signupButtons,
          1,
          "there is no duplicate Sign up button in the error area"
        );

        await h.click(page, "#login-reset-link");
        await page.waitForSelector("#resetpw-sheet:not([hidden])", {
          timeout: 10000,
        });
        const resetDialog = await page.evaluate(() => {
          const sheet = document.getElementById("resetpw-sheet");
          return {
            title: document.getElementById("resetpw-title").textContent.trim(),
            text: sheet.textContent.replace(/\s+/g, " ").trim(),
          };
        });
        h.assertEqual(
          resetDialog.title,
          "Reset password",
          "reset dialog title"
        );
        h.assertIncludes(
          resetDialog.text,
          "send you a link you can use to reset your password",
          "reset dialog explains the e-mail flow"
        );
        h.assert(
          !/2009|uppercase|one tip|case-sensitive/i.test(resetDialog.text),
          "reset dialog omits the legacy password-case tip"
        );

        await h.typeInto(page, "#resetpw-email", "not-an-email");
        await h.click(page, '#resetpw-form button[type="submit"]');
        await page.waitForFunction(
          () =>
            /invalid e-mail address/i.test(
              document.getElementById("resetpw-message").textContent
            ),
          { timeout: 10000 }
        );

        await h.typeInto(page, "#resetpw-email", "nobody@example.invalid");
        await h.click(page, '#resetpw-form button[type="submit"]');
        await page.waitForFunction(
          () =>
            /not registered/i.test(
              document.getElementById("resetpw-message").textContent
            ),
          { timeout: 15000 }
        );
        h.assert(
          await page.$eval("#resetpw-message", (el) =>
            el.classList.contains("is-error")
          ),
          "unregistered e-mail is shown as an error"
        );

        await page.evaluate(() => {
          const originalFetch = window.fetch;
          window.__originalFetch = originalFetch;
          window.fetch = async (url, options) => {
            if (String(url).indexOf("/help/resetpw.php") !== -1) {
              return new Response(
                '<html><body><div id="contexthelp"><p>A password reset link has been mailed to <b>someone@example.test</b>.</p></div></body></html>',
                { status: 200, headers: { "Content-Type": "text/html" } }
              );
            }
            return originalFetch(url, options);
          };
        });
        await h.typeInto(page, "#resetpw-email", "someone@example.test");
        await h.click(page, '#resetpw-form button[type="submit"]');
        await page.waitForFunction(
          () =>
            /mailed to/i.test(
              document.getElementById("resetpw-message").textContent
            ),
          { timeout: 10000 }
        );
        h.assert(
          !(await page.$eval("#resetpw-message", (el) =>
            el.classList.contains("is-error")
          )),
          "mailed reset link message is not an error"
        );
        await page.evaluate(() => {
          window.fetch = window.__originalFetch;
        });

        await h.click(page, "#resetpw-close");
        await page.waitForFunction(
          () => document.getElementById("resetpw-sheet").hidden,
          { timeout: 10000 }
        );
        h.assert(
          !(await page.$eval("#user-sheet", (el) => el.hidden)),
          "login dialog remains open behind the reset dialog"
        );

        await h.click(page, "#login-signup-btn");
        await page.waitForSelector("#signup-form:not([hidden])", {
          timeout: 10000,
        });
        await h.click(page, "#sheet-close");
        await page.waitForFunction(
          () => document.getElementById("user-sheet").hidden,
          { timeout: 10000 }
        );
      });
    },
  },
  {
    name: "layout: flights header stays flush after pane switches",
    async run(ctx) {
      await withFreshPage(ctx.browser, async (page) => {
        await page.setViewport({ width: 1280, height: 900 });
        await page.goto(ctx.mobileUrl + "?mapdebug=1", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await h.waitForAppReady(page);
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 20000 }
        );
        await h.click(page, "#sidebar-flights-btn");
        await page.waitForSelector("#desktop-lower.is-open");
        await h.sleep(150);
        await h.click(page, '.desktop-lower-tab[data-lower="overview"]');
        await h.sleep(100);
        await h.click(page, '.desktop-lower-tab[data-lower="flights"]');
        await h.sleep(150);
        await page.evaluate(() => {
          document.querySelector(
            "#view-flights .view__scroll-body"
          ).scrollTop = 200;
        });
        await h.sleep(100);
        const geom = await page.evaluate(() => {
          const body = document.querySelector(
            "#view-flights .view__scroll-body"
          );
          const head = document.querySelector("#flight-list .flight-row--head");
          const bar = document.querySelector("#desktop-lower-bar");
          return {
            bodyTop: Math.round(body.getBoundingClientRect().top),
            barBottom: Math.round(bar.getBoundingClientRect().bottom),
            headTop: Math.round(head.getBoundingClientRect().top),
            scrollTop: body.scrollTop,
          };
        });
        h.assert(geom.scrollTop > 0, "flights body is scrolled");
        h.assert(
          Math.abs(geom.headTop - geom.bodyTop) <= 1,
          "sticky flights header is flush with the scrollport"
        );
        h.assert(
          Math.abs(geom.bodyTop - geom.barBottom) <= 1,
          "scrollport starts at the lower bar edge"
        );
      });
    },
  },
  {
    name: "cleanup: removes the disposable view user",
    async run() {
      dbExec(
        "DELETE FROM flights WHERE uid=(SELECT uid FROM users WHERE name='" +
          VIEW_USER +
          "')"
      );
      dbExec("DELETE FROM users WHERE name='" + VIEW_USER + "'");
    },
  },
];
