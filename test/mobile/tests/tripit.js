"use strict";

/**
 * TripIt import, driven entirely against stubbed JSON. The suite must never
 * contact api.tripit.com; these tests only exercise the mobile UI and the
 * request payload it sends to submit.php.
 */

const h = require("../lib/harness");

function jsonResponse(body) {
  return {
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  };
}

function listing() {
  return {
    ok: true,
    configured: true,
    linked: true,
    needs_relink: false,
    past: false,
    page: 1,
    max_page: 2,
    trips: [
      {
        id: "9001",
        name: "SFO to Tokyo",
        start_date: "2026-12-10",
        url: "https://www.tripit.com/trip/show/id/9001",
        segments: [
          {
            id: "111",
            trip_id: "9001",
            date: "2026-12-10",
            time: "11:30",
            duration: "11:15",
            src_apid: 3372,
            src_code: "SFO",
            src_name: "San Francisco International Airport",
            dst_apid: 2359,
            dst_code: "HND",
            dst_name: "Tokyo Haneda",
            number: "UA875",
            alid: 401,
            airline: "United Airlines",
            plane: "Boeing 777",
            class: "Y",
            valid: true,
            duplicate: true,
            ambiguous: false,
            pax: "Jane Doe",
          },
          {
            id: "222",
            trip_id: "9001",
            date: "2026-12-11",
            time: "09:05",
            duration: "02:10",
            src_apid: 3372,
            src_code: "SFO",
            src_name: "San Francisco International Airport",
            dst_apid: 3484,
            dst_code: "LAX",
            dst_name: "Los Angeles International Airport",
            number: "UA123",
            alid: 401,
            airline: "United Airlines",
            plane: "Airbus A320",
            class: "C",
            valid: true,
            duplicate: false,
            ambiguous: false,
            pax: "Jane Doe",
          },
          {
            id: "333",
            trip_id: "9001",
            date: "",
            time: "",
            duration: "",
            src_apid: null,
            src_code: "",
            src_name: "",
            dst_apid: null,
            dst_code: "",
            dst_name: "",
            number: "",
            alid: null,
            airline: "",
            plane: "",
            class: "Y",
            valid: false,
            duplicate: false,
            ambiguous: false,
            pax: "Jane Doe",
          },
        ],
      },
    ],
  };
}

module.exports = [
  {
    name: "tripit: link, review, import, paginate and unlink (stubbed)",
    async run({ page }) {
      let status = {
        ok: true,
        configured: true,
        linked: false,
        needs_relink: false,
      };
      const data = listing();
      const submitted = [];
      const listingUrls = [];
      let unlinkSeen = false;
      let delayPast = 0;
      let delayProfile = 0;
      let profileRequests = 0;
      let mapRequests = 0;

      await page.setRequestInterception(true);
      const handler = (request) => {
        const url = request.url();
        if (url.includes("/php/tripit_status.php")) {
          const body = String(request.postData() || "");
          if (request.method() === "POST" && body.includes("action=unlink")) {
            unlinkSeen = true;
            status = Object.assign({}, status, { linked: false });
          }
          return request.respond(jsonResponse(status));
        }
        if (url.includes("/php/tripit_profile.php")) {
          profileRequests++;
          const respondProfile = () => {
            status = Object.assign({}, status, {
              display_name: "Andy Denmark",
              profile_pending: false,
            });
            return request.respond(
              jsonResponse({
                ok: true,
                configured: true,
                linked: true,
                display_name: "Andy Denmark",
                screen_name: "denmark",
                profile_pending: false,
                needs_relink: false,
                error: null,
              })
            );
          };
          if (delayProfile) {
            const delay = delayProfile;
            delayProfile = 0;
            setTimeout(respondProfile, delay);
            return;
          }
          return respondProfile();
        }
        if (url.includes("/php/tripit_import.php")) {
          listingUrls.push(url);
          const past = /[?&]past=1\b/.test(url);
          const pageMatch = url.match(/[?&]page=(\d+)/);
          const page = pageMatch ? Number(pageMatch[1]) : 1;
          const payload = Object.assign({}, data, {
            past,
            page,
            // Deliberately different page counts so a stale past response is
            // easy to spot in the upcoming tab.
            max_page: past ? 21 : 1,
            trips: page === 1 ? data.trips : [],
          });
          const respond = () => request.respond(jsonResponse(payload));
          if (past && delayPast) {
            const delay = delayPast;
            delayPast = 0;
            setTimeout(respond, delay);
            return;
          }
          return respond();
        }
        if (url.includes("/php/submit.php")) {
          submitted.push(String(request.postData() || ""));
          return request.respond({
            status: 200,
            contentType: "text/plain",
            body: "1;Added.",
          });
        }
        if (url.includes("/php/map.php")) {
          mapRequests++;
          return request.continue();
        }
        return request.continue();
      };
      page.on("request", handler);

      try {
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])", {
          timeout: 10000,
        });
        await page.waitForSelector("#sheet-tripit:not([hidden])", {
          timeout: 10000,
        });

        h.assert(
          await page.$eval("#tripit-connect", (el) => !el.hidden),
          "connect button visible when unlinked"
        );
        h.assertEqual(
          (await page.$eval("#tripit-copy", (el) => el.textContent)).trim(),
          "Link your TripIt account to import flights from TripIt.",
          "unlinked copy mentions importing from TripIt"
        );
        h.assert(
          await page.$eval("#tripit-linked", (el) => el.hidden),
          "linked actions hidden when unlinked"
        );
        h.assertEqual(
          await page.$eval(
            "#tripit-linked",
            (el) => getComputedStyle(el).display
          ),
          "none",
          "linked actions are visually hidden when unlinked"
        );
        const connectClass = await page.$eval(
          "#tripit-connect",
          (el) => el.className
        );
        h.assert(
          !/\bbtn--(primary|danger)\b/.test(connectClass),
          "connect uses the normal button style"
        );

        await page.evaluate(() => {
          window.__tripitOpened = "";
          window.__tripitOriginalOpen = window.open;
          window.open = (url) => {
            window.__tripitOpened = String(url);
            return null;
          };
        });
        await h.click(page, "#tripit-connect");
        const opened = await page.evaluate(() => window.__tripitOpened);
        h.assertIncludes(
          opened,
          "tripit_rendezvous_start.php",
          "connect opens the OAuth start page"
        );
        h.assertIncludes(opened, "return=", "connect passes a return path");

        status = {
          ok: true,
          configured: true,
          linked: true,
          needs_relink: false,
          display_name: null,
          profile_pending: true,
        };
        delayProfile = 200;
        const fallbackState = await page.evaluate(async () => {
          window.__openflightsDebug.state.tripit.lastChecked = 0;
          await window.__openflightsDebug.refreshTripitStatus(true);
          const link = document.querySelector("#tripit-copy a");
          return {
            text: link ? link.textContent : "",
            href: link ? link.href : "",
            target: link ? link.target : "",
            rel: link ? link.rel : "",
            copy: document.getElementById("tripit-copy").textContent.trim(),
          };
        });
        await page.waitForSelector("#tripit-linked:not([hidden])", {
          timeout: 10000,
        });

        // The fallback is shown immediately; the on-demand profile fetch
        // replaces it with the linked name.
        h.assertEqual(fallbackState.text, "Connected", "fallback link text");
        h.assertEqual(
          fallbackState.href,
          "https://www.tripit.com/app/trips",
          "TripIt link href"
        );
        h.assertEqual(
          fallbackState.target,
          "_blank",
          "TripIt link opens a tab"
        );
        h.assertIncludes(
          fallbackState.rel,
          "noopener",
          "TripIt link rel=noopener"
        );
        h.assertEqual(
          fallbackState.copy,
          "Connected.",
          "fallback copy while the profile loads"
        );

        await page.waitForFunction(
          () => {
            const link = document.querySelector("#tripit-copy a");
            return link && link.textContent === "Andy Denmark";
          },
          { timeout: 10000 }
        );
        h.assertEqual(
          (await page.$eval("#tripit-copy", (el) => el.textContent)).trim(),
          "Connected as Andy Denmark.",
          "copy uses the TripIt display name"
        );
        h.assertEqual(profileRequests, 1, "profile fetched once");
        h.assertEqual(
          await page.$eval(
            "#tripit-unlinked",
            (el) => getComputedStyle(el).display
          ),
          "none",
          "connect actions are visually hidden when linked"
        );
        const openClass = await page.$eval(
          "#tripit-open",
          (el) => el.className
        );
        h.assert(
          !/\bbtn--(primary|danger)\b/.test(openClass),
          "import flights uses the normal button style"
        );
        h.assertEqual(
          await page.$eval(
            "#tripit-open",
            (el) => getComputedStyle(el).backgroundColor
          ),
          "rgb(255, 255, 255)",
          "import flights is white"
        );
        const unlinkClass = await page.$eval(
          "#tripit-unlink",
          (el) => el.className
        );
        h.assert(
          /\bbtn--danger\b/.test(unlinkClass),
          "disconnect uses the danger button style"
        );

        await h.click(page, "#tripit-open");
        await page.waitForSelector("#tripit-sheet:not([hidden])", {
          timeout: 10000,
        });
        h.assert(
          await page.$eval("#user-sheet", (el) => el.hidden),
          "account dialog closes when the import dialog opens"
        );
        await page.waitForSelector(".tripit-trip", { timeout: 10000 });

        const listText = await page.$eval(
          "#tripit-list",
          (el) => el.textContent
        );
        h.assertIncludes(listText, "SFO → HND", "route rendered");
        h.assertIncludes(listText, "UA875", "flight number rendered");
        h.assert(
          !listText.includes("Already imported."),
          "imported segments have no duplicate note"
        );
        h.assert(
          await page.$eval('.tripit-segment[data-segment-id="111"]', (el) =>
            el.classList.contains("is-imported")
          ),
          "imported segment is marked gray"
        );
        h.assertEqual(
          await page.$eval(
            '.tripit-segment[data-segment-id="111"] .tripit-segment__status',
            (el) => el.textContent.trim()
          ),
          "",
          "imported segment has no status note"
        );
        h.assertEqual(
          await page.$eval(
            '.tripit-segment[data-segment-id="111"]',
            (el) => getComputedStyle(el).backgroundColor
          ),
          "rgb(248, 249, 251)",
          "imported segment has the gray background"
        );

        h.assert(
          await page.$eval(
            '.tripit-segment[data-segment-id="111"] button',
            (el) => el.disabled
          ),
          "duplicate segment disabled"
        );
        h.assert(
          await page.$eval(
            '.tripit-segment[data-segment-id="333"] button',
            (el) => el.disabled
          ),
          "invalid segment disabled"
        );

        const importAllClass = await page.$eval(
          ".tripit-trip__actions button",
          (el) => el.className
        );
        h.assert(
          !/\bbtn--(primary|danger)\b/.test(importAllClass),
          "import all uses the normal button style"
        );
        const segmentClass = await page.$eval(
          '.tripit-segment[data-segment-id="222"] button',
          (el) => el.className
        );
        h.assert(
          !/\bbtn--(primary|danger)\b/.test(segmentClass),
          "segment import uses the normal button style"
        );

        const mapBeforeImport = mapRequests;
        const listingsBeforeImport = listingUrls.length;
        await h.click(page, '.tripit-segment[data-segment-id="222"] button');
        await page.waitForFunction(
          () => {
            const t = window.__openflightsDebug.state.tripit;
            return (
              !t.busy &&
              t.dirty &&
              document.querySelectorAll("#tripit-list .tripit-trip").length > 0
            );
          },
          { timeout: 15000 }
        );

        h.assertEqual(submitted.length, 1, "one submit request");
        h.assertIncludes(submitted[0], "param=ADD", "import is an ADD");
        h.assertIncludes(
          submitted[0],
          "tripit_segment_id=222",
          "segment id sent"
        );
        h.assertIncludes(submitted[0], "tripit_trip_id=9001", "trip id sent");
        h.assertIncludes(submitted[0], "src_apid=3372", "source airport sent");
        h.assertIncludes(submitted[0], "class=C", "class sent");
        h.assertIncludes(submitted[0], "reason=B", "default reason sent");

        h.assert(
          await page.evaluate(
            () => window.__openflightsDebug.state.tripit.dirty
          ),
          "import marks the listing dirty"
        );
        h.assertEqual(
          await page.$eval(
            '.tripit-segment[data-segment-id="222"] .tripit-segment__status',
            (el) => el.textContent.trim()
          ),
          "",
          "imported segment has no status note"
        );
        h.assert(
          await page.$eval('.tripit-segment[data-segment-id="222"]', (el) =>
            el.classList.contains("is-imported")
          ),
          "newly imported segment is marked gray"
        );
        h.assert(
          !(await page.$eval("#tripit-list", (el) => el.textContent)).includes(
            "Already imported."
          ),
          "no duplicate note after a local import"
        );
        h.assert(
          await page.$eval(
            '.tripit-segment[data-segment-id="222"] button',
            (el) => el.disabled
          ),
          "imported segment disabled locally"
        );
        h.assertEqual(
          await page.$$eval(
            ".tripit-trip__actions button",
            (els) => els.length
          ),
          0,
          "import all removed when nothing is importable"
        );
        h.assertEqual(
          mapRequests,
          mapBeforeImport,
          "import does not refresh the map/flights/stats"
        );
        h.assertEqual(
          listingUrls.length,
          listingsBeforeImport,
          "import does not reload the TripIt listing"
        );

        await page.waitForSelector("#tripit-pager", { timeout: 10000 });
        h.assert(
          await page.$eval("#tripit-pager", (el) => el.hidden),
          "pager hidden when upcoming has one page"
        );
        h.assertEqual(
          await page.$eval(
            "#tripit-pager",
            (el) => getComputedStyle(el).display
          ),
          "none",
          "pager icons are visually hidden for one-page upcoming"
        );
        h.assertEqual(
          await page.$eval("#tripit-page-label", (el) => el.textContent.trim()),
          "",
          "no page label for one-page upcoming"
        );

        // A slow past response must not overwrite the upcoming tab's page
        // count. Start Past, switch back to Upcoming before it resolves, then
        // let the stale response arrive.
        delayPast = 300;
        await h.click(page, "#tripit-past");
        h.assert(
          await page.$eval("#tripit-pager", (el) => el.hidden),
          "pager resets immediately when switching tabs"
        );
        await h.click(page, "#tripit-future");
        await h.sleep(450);
        h.assert(
          await page.$eval("#tripit-pager", (el) => el.hidden),
          "stale past response does not restore its page count"
        );
        h.assertEqual(
          await page.$eval(
            "#tripit-pager",
            (el) => getComputedStyle(el).display
          ),
          "none",
          "pager icons stay hidden after a stale past response"
        );
        h.assert(
          !(
            await page.$eval("#tripit-page-label", (el) => el.textContent)
          ).includes("21"),
          "upcoming does not show the past page count"
        );
        h.assertEqual(
          await page.$eval("#tripit-page-label", (el) => el.textContent.trim()),
          "",
          "past page label is cleared for upcoming"
        );

        // Past really does have many pages.
        await h.click(page, "#tripit-past");
        await page.waitForSelector("#tripit-pager:not([hidden])", {
          timeout: 10000,
        });
        h.assertEqual(
          await page.$eval("#tripit-page-label", (el) => el.textContent.trim()),
          "Page 1 of 21",
          "past pager label"
        );
        delayPast = 300;
        await h.click(page, "#tripit-next");
        h.assertEqual(
          await page.$eval("#tripit-page-label", (el) => el.textContent.trim()),
          "Page 2 of 21",
          "page label updates immediately on next"
        );
        await h.sleep(450);
        h.assert(
          listingUrls.some(
            (url) => /[?&]past=1\b/.test(url) && /[?&]page=2\b/.test(url)
          ),
          "next page requested for past trips"
        );

        const mapBeforeClose = mapRequests;
        await h.click(page, "#tripit-close");
        await page.waitForFunction(
          () => !window.__openflightsDebug.state.loading,
          { timeout: 15000 }
        );
        h.assert(
          mapRequests > mapBeforeClose,
          "closing the import sheet refreshes map/flights/stats"
        );
        h.assertEqual(
          await page.evaluate(
            () => window.__openflightsDebug.state.tripit.dirty
          ),
          false,
          "dirty flag cleared after the deferred refresh"
        );
        await page.waitForSelector("#tripit-sheet[hidden]", {
          timeout: 10000,
        });

        // The sidebar Import control waits for an unresolved status check and
        // opens the TripIt listing directly when the account is linked.
        await page.setViewport({ width: 1280, height: 900 });
        await page.waitForFunction(
          () => document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
        await page.evaluate(() => {
          const t = window.__openflightsDebug.state.tripit;
          t.checked = false;
          t.lastChecked = 0;
        });
        await h.click(page, "#sidebar-import");
        await page.waitForSelector("#tripit-sheet:not([hidden])", {
          timeout: 10000,
        });
        h.assert(
          await page.$eval("#user-sheet", (el) => el.hidden),
          "Import flights opens the TripIt listing once status resolves"
        );
        await page.waitForSelector(".tripit-trip", { timeout: 10000 });
        await h.click(page, "#tripit-close");
        await page.waitForSelector("#tripit-sheet[hidden]", {
          timeout: 10000,
        });
        await page.waitForFunction(
          () => !window.__openflightsDebug.state.loading,
          { timeout: 15000 }
        );
        await page.setViewport({ width: 390, height: 844 });
        await page.waitForFunction(
          () => !document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
        // The import sheet replaced the account sheet, so reopen it to unlink.
        await h.click(page, "#user-chip");
        await page.waitForSelector("#user-sheet:not([hidden])", {
          timeout: 10000,
        });
        await h.click(page, "#tripit-unlink");
        await page.waitForFunction(
          () => {
            const unlinked = document.getElementById("tripit-unlinked");
            return unlinked && !unlinked.hidden;
          },
          { timeout: 10000 }
        );
        h.assert(unlinkSeen, "unlink POST seen");
        h.assert(
          await page.$eval("#tripit-linked", (el) => el.hidden),
          "linked actions hidden after unlink"
        );
        h.assertEqual(
          await page.$eval(
            "#tripit-linked",
            (el) => getComputedStyle(el).display
          ),
          "none",
          "linked actions are visually hidden after unlink"
        );
        h.assert(
          (await page.$eval(
            "#tripit-unlinked",
            (el) => getComputedStyle(el).display
          )) !== "none",
          "connect actions visible after unlink"
        );
      } finally {
        await page
          .evaluate(() => {
            if (window.__tripitOriginalOpen) {
              window.open = window.__tripitOriginalOpen;
            }
            delete window.__tripitOriginalOpen;
            delete window.__tripitOpened;
            const tripit = document.getElementById("tripit-sheet");
            const account = document.getElementById("user-sheet");
            if (tripit) tripit.hidden = true;
            if (account) account.hidden = true;
            const tripitBackdrop = document.getElementById("tripit-backdrop");
            const accountBackdrop = document.getElementById("sheet-backdrop");
            if (tripitBackdrop) tripitBackdrop.hidden = true;
            if (accountBackdrop) accountBackdrop.hidden = true;
          })
          .catch(() => {});
        page.off("request", handler);
        await page.setRequestInterception(false).catch(() => {});
      }
    },
  },
];
