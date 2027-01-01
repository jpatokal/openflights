"use strict";

/**
 * Tests that exercise the app in demo (logged out) mode. These do not touch
 * the database and run before the signed-in suite.
 */

const h = require("../lib/harness");

// Assert a rendered column is ordered, with empty values always at the end.
function assertEmptyLast(values, ascending, label) {
  let seenEmpty = false;
  let prev = null;
  values.forEach(function (value, index) {
    if (value === "") {
      seenEmpty = true;
      return;
    }
    h.assert(
      !seenEmpty,
      label + ": non-empty value after empty at row " + index
    );
    if (prev !== null) {
      const cmp = prev.localeCompare(value, undefined, {
        sensitivity: "base",
        numeric: true,
      });
      if (ascending) {
        h.assert(cmp <= 0, label + ": out of ascending order at row " + index);
      } else {
        h.assert(cmp >= 0, label + ": out of descending order at row " + index);
      }
    }
    prev = value;
  });
}

async function ensureSortDir(page, dir) {
  const want = dir === "asc" ? "↑" : "↓";
  const current = await page.$eval("#flight-sort-dir", (el) =>
    el.textContent.trim()
  );
  if (current !== want) await h.click(page, "#flight-sort-dir");
  await page.waitForFunction(
    (glyph) =>
      document.getElementById("flight-sort-dir").textContent.trim() === glyph,
    { timeout: 5000 },
    want
  );
}

module.exports = [
  {
    name: "boot: app shell renders in demo mode",
    async run({ page }) {
      h.assertEqual(await page.title(), "OpenFlights", "document title");

      const logo = await page.$eval(".brand__img", (el) =>
        el.getAttribute("src")
      );
      h.assertIncludes(logo, "img/openflights-logo.png", "brand logo");

      const about = await page.$eval("#about-link", (el) => ({
        href: el.getAttribute("href"),
        target: el.getAttribute("target"),
        text: el.textContent.trim(),
        parent: el.parentElement.className,
        previous: el.previousElementSibling
          ? el.previousElementSibling.className
          : "",
      }));
      h.assertEqual(about.text, "About", "about link label");
      h.assertEqual(about.href, "/about", "about link destination");
      h.assertEqual(about.target, "_blank", "about opens outside the app");
      h.assertEqual(
        about.parent,
        "app-header__leading",
        "about sits in the header"
      );
      h.assertIncludes(
        about.previous,
        "brand",
        "about sits next to the brand logo"
      );

      const tabs = await page.$$eval(".tabbar__tab", (els) => els.length);
      h.assertEqual(tabs, 3, "tab count");

      const loginStyle = await page.$eval("#user-chip", (el) => ({
        text: el.textContent.trim(),
        background: getComputedStyle(el).backgroundColor,
        color: getComputedStyle(el).color,
        primary: el.classList.contains("chip--login"),
      }));
      h.assertEqual(loginStyle.text, "Login", "user chip");
      h.assertEqual(
        loginStyle.background,
        "rgb(101, 102, 152)",
        "login chip uses OpenFlights purple"
      );
      h.assertEqual(
        loginStyle.color,
        "rgb(255, 255, 255)",
        "login chip label is white"
      );
      h.assert(loginStyle.primary, "login chip has primary styling");

      h.assert(
        await page.$eval("#add-flight", (el) => el.hidden),
        "add-flight FAB is hidden when logged out"
      );
      h.assert(
        await page.$eval("#filter-panel", (el) => el.hidden),
        "filter panel starts closed"
      );
    },
  },
  {
    name: "boot: demo flight data loads",
    async run({ page }) {
      const count = await page.$eval("#flight-count", (el) =>
        el.textContent.trim()
      );
      h.assertMatch(count, /^\d+\s+flights$/, "flight count");

      const cards = await page.$$eval(
        "#flight-list .flight-card",
        (els) => els.length
      );
      h.assert(cards > 0, "expected at least one demo flight card");
    },
  },
  {
    name: "navigation: tabs switch the active view",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="overview"]');
      h.assert(
        await page.$eval("#view-overview", (el) =>
          el.classList.contains("is-active")
        ),
        "overview view active"
      );
      h.assertEqual(
        await page.$eval('.tabbar__tab[data-view="overview"]', (el) =>
          el.getAttribute("aria-selected")
        ),
        "true",
        "overview tab selected"
      );

      await h.click(page, '.tabbar__tab[data-view="flights"]');
      h.assert(
        await page.$eval("#view-flights", (el) =>
          el.classList.contains("is-active")
        ),
        "flights view active"
      );

      await h.click(page, '.tabbar__tab[data-view="map"]');
      h.assert(
        await page.$eval("#view-map", (el) =>
          el.classList.contains("is-active")
        ),
        "map view active"
      );
      h.assert(
        !(await page.$eval("#view-overview", (el) =>
          el.classList.contains("is-active")
        )),
        "overview view inactive"
      );
    },
  },
  {
    name: "overview: hero, perspective, extremes and pies render",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="overview"]');
      await page.waitForSelector("#view-overview.is-active");

      const titles = await page.$$eval("#view-overview .card__title", (els) =>
        els.map((el) => el.textContent.trim())
      );
      [
        "Distance in perspective",
        "Places",
        "Record segments",
        "Extremes",
        "By mode",
        "By class",
        "By reason",
        "By seat",
      ].forEach((title) =>
        h.assert(titles.includes(title), "missing card: " + title)
      );

      const heroLayout = await page.evaluate(() => {
        const hero = document.querySelector("#view-overview .hero");
        return {
          direction: getComputedStyle(hero).flexDirection,
          items: Array.from(hero.querySelectorAll(".hero__item")).map(
            (item) => ({
              label: item.querySelector(".hero__label").textContent.trim(),
              value: item.querySelector(".hero__value").textContent.trim(),
            })
          ),
        };
      });
      h.assertEqual(heroLayout.direction, "column", "hero stacks vertically");
      h.assertEqual(heroLayout.items.length, 3, "hero stats");
      h.assert(
        heroLayout.items.every((item) => item.label && item.value),
        "hero rows have a label and value"
      );
      h.assert(
        heroLayout.items.some((item) => item.label === "Segments"),
        "hero counts segments, not flights"
      );

      const perspective = await page.evaluate(() => {
        const card = Array.from(
          document.querySelectorAll("#view-overview .card")
        ).find(
          (candidate) =>
            candidate.querySelector(".card__title") &&
            candidate.querySelector(".card__title").textContent.trim() ===
              "Distance in perspective"
        );
        if (!card) return null;
        return {
          values: Array.from(card.querySelectorAll(".tile__value")).map((el) =>
            el.textContent.trim()
          ),
          labels: Array.from(card.querySelectorAll(".tile__label")).map((el) =>
            el.textContent.trim()
          ),
        };
      });
      h.assert(perspective, "distance in perspective card");
      h.assertEqual(perspective.values.length, 3, "perspective values");
      h.assertMatch(
        perspective.values[0],
        /^[\d.]+x$/,
        "round-the-world multiplier"
      );
      h.assertMatch(perspective.values[1], /^[\d.]+x$/, "moon multiplier");
      h.assertMatch(perspective.values[2], /^[\d.]+%$/, "mars percentage");
      h.assert(
        perspective.labels.includes("Round the world"),
        "round-the-world label"
      );
      h.assert(perspective.labels.includes("To the Moon"), "moon label");
      h.assert(perspective.labels.includes("To Mars"), "mars label");

      const coords = await page.$$eval(
        "#view-overview .extreme__coord",
        (els) => els.map((el) => el.textContent.trim())
      );
      h.assertEqual(coords.length, 4, "extreme coordinates");
      coords.forEach((coord) =>
        h.assertMatch(coord, /^\d+(\.\d+)?°[NSEW]$/, "extreme coordinate")
      );

      const pies = await page.$$eval(
        "#view-overview svg.pie",
        (els) => els.length
      );
      h.assertEqual(pies, 4, "pie charts");
      const slices = await page.$$eval(
        "#view-overview svg.pie path, #view-overview svg.pie circle",
        (els) => els.length
      );
      h.assert(slices >= 4, "pie slices rendered");

      const classLegend = await page.evaluate(() => {
        const card = Array.from(
          document.querySelectorAll("#view-overview .card")
        ).find(
          (candidate) =>
            candidate.querySelector(".card__title") &&
            candidate.querySelector(".card__title").textContent.trim() ===
              "By class"
        );
        if (!card) return null;
        const label = card.querySelector(".pie-legend__label");
        const style = label ? getComputedStyle(label) : null;
        return {
          rows: Array.from(card.querySelectorAll(".pie-legend__row")).map(
            (row) => ({
              label:
                row.querySelector(".pie-legend__label")?.textContent.trim() ||
                "",
              value:
                row.querySelector(".pie-legend__value")?.textContent.trim() ||
                "",
              hasHead: Boolean(row.querySelector(".pie-legend__head")),
              valueIsSibling:
                row.querySelector(".pie-legend__value")?.parentElement === row,
            })
          ),
          whiteSpace: style ? style.whiteSpace : "",
          textOverflow: style ? style.textOverflow : "",
        };
      });
      h.assert(classLegend && classLegend.rows.length > 0, "class pie legend");
      h.assert(
        classLegend.rows.every(
          (row) => row.hasHead && row.label && row.value && row.valueIsSibling
        ),
        "pie legend rows have a label and a separate mileage line"
      );
      h.assert(
        classLegend.rows.some((row) => row.label === "Economy"),
        "class labels are not truncated"
      );
      h.assert(
        classLegend.rows.some((row) => row.label === "Premium Economy"),
        "premium economy label is spelled out"
      );
      h.assert(
        classLegend.rows.every(
          (row) => /\d/.test(row.value) && /\b(mi|km)\b/.test(row.value)
        ),
        "pie legend shows mileage"
      );
      h.assert(
        classLegend.whiteSpace !== "nowrap" &&
          classLegend.textOverflow !== "ellipsis",
        "pie legend labels should wrap instead of truncating"
      );
    },
  },
  {
    name: "flights: list, search and sort",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="flights"]');
      await page.waitForSelector("#view-flights.is-active");

      const searchUi = await page.evaluate(() => {
        const input = document.getElementById("flight-search");
        const icon = document.querySelector(".search-field__icon");
        const rect = icon ? icon.getBoundingClientRect() : null;
        return {
          placeholder: input.getAttribute("placeholder"),
          ariaLabel: input.getAttribute("aria-label"),
          hasIcon: Boolean(icon) && rect.width > 0 && rect.height > 0,
        };
      });
      h.assert(
        !searchUi.placeholder,
        "search field uses an icon instead of a text placeholder"
      );
      h.assertEqual(
        searchUi.ariaLabel,
        "Search flights",
        "search field keeps its accessible label"
      );
      h.assert(searchUi.hasIcon, "magnifying glass search icon is visible");

      const before = await page.$$eval(
        "#flight-list .flight-card",
        (els) => els.length
      );
      h.assert(before > 0, "flight cards rendered");

      // Derive a search term from the first card so at least one match exists.
      const firstRoute = await page.$eval(".flight-card__route", (el) =>
        el.textContent.trim()
      );
      const match = /([A-Z]{3})\s*→\s*([A-Z]{3})/.exec(firstRoute);
      h.assert(match, "first card shows a route");
      const code = match[2];

      // The list is filtered a moment after the last keystroke. A term that
      // matches nothing empties it, which shows that the filter has run.
      await h.setInputValue(page, "#flight-search", "zzqq no such flight");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#flight-list .flight-card").length === 0,
        { timeout: 10000 }
      );

      await h.setInputValue(page, "#flight-search", code);
      await page.waitForFunction(
        () => document.querySelectorAll("#flight-list .flight-card").length > 0,
        { timeout: 10000 }
      );

      const after = await page.$$eval(
        "#flight-list .flight-card",
        (els) => els.length
      );
      h.assert(after > 0 && after <= before, "search narrows the list");

      await h.setInputValue(page, "#flight-search", "");
      await page.waitForFunction(
        (expected) =>
          document.querySelectorAll("#flight-list .flight-card").length >=
          expected,
        { timeout: 10000 },
        before
      );

      // Date sorting uses the column select plus the direction toggle. Ensure
      // the toolbar starts on Date/newest-first, then flip to ascending.
      await page.select("#flight-sort", "date");
      await page.waitForFunction(
        () => document.getElementById("flight-sort").value === "date"
      );
      if (
        (await page.$eval("#flight-sort-dir", (el) =>
          el.textContent.trim()
        )) !== "↓"
      ) {
        await h.click(page, "#flight-sort-dir");
      }
      await page.waitForFunction(() => {
        const dates = Array.from(
          document.querySelectorAll(".flight-card__date")
        ).map((el) => el.textContent.trim().slice(0, 10));
        if (dates.length === 0) return false;
        for (let i = 1; i < dates.length; i++) {
          if (dates[i] > dates[i - 1]) return false;
        }
        return true;
      });

      await h.click(page, "#flight-sort-dir");
      await page.waitForFunction(() => {
        const dates = Array.from(
          document.querySelectorAll(".flight-card__date")
        ).map((el) => el.textContent.trim().slice(0, 10));
        if (dates.length === 0) return false;
        for (let i = 1; i < dates.length; i++) {
          if (dates[i] < dates[i - 1]) return false;
        }
        return true;
      });
    },
  },
  {
    name: "flights: desktop column headers sort both ways",
    async run({ page }) {
      const NARROW = { width: 390, height: 844 };
      // Leave room for the 300px sidebar and the 1050px flight table.
      const WIDE = { width: 1440, height: 900 };
      try {
        await h.showFlightsView(page);
        await page.setViewport(WIDE);
        // Entering desktop layout keeps the current view open in the lower
        // pane; Flights then fills the wide container so the sticky header row
        // is rendered.
        await page.waitForFunction(
          () =>
            document.body.classList.contains("desktop-layout") &&
            document
              .getElementById("view-flights")
              .classList.contains("is-active"),
          { timeout: 20000 }
        );
        await page.waitForFunction(
          () => {
            const list = document.getElementById("flight-list");
            return list && list.getBoundingClientRect().width >= 1050;
          },
          { timeout: 20000 }
        );

        // Mode and Note are not sortable and must not be buttons.
        const plain = await page.evaluate(() => {
          const mode = document.querySelector("#flight-list .flight-col--mode");
          const note = document.querySelector("#flight-list .flight-col--note");
          return {
            modeTag: mode && mode.tagName,
            noteTag: note && note.tagName,
            modeSort: mode && mode.hasAttribute("data-sort"),
            noteSort: note && note.hasAttribute("data-sort"),
          };
        });
        h.assertEqual(plain.modeTag, "SPAN", "Mode header is not a button");
        h.assertEqual(plain.noteTag, "SPAN", "Note header is not a button");
        h.assert(
          !plain.modeSort && !plain.noteSort,
          "Mode and Note have no sort key"
        );

        const codes = () =>
          page.$$eval("#flight-list .flight-card__from", (els) =>
            els.map((el) => el.textContent.trim())
          );

        await h.click(page, '#flight-list [data-sort="from"]');
        await page.waitForFunction(() => {
          const head = document.querySelector(
            '#flight-list [data-sort="from"]'
          );
          const cell = head && head.closest('[role="columnheader"]');
          return cell && cell.getAttribute("aria-sort") === "ascending";
        });
        const asc = await codes();
        h.assert(asc.length > 1, "enough rows to sort by From");
        for (let i = 1; i < asc.length; i++) {
          h.assert(
            asc[i - 1] <= asc[i],
            "From ascending at row " + i + ": " + asc[i - 1] + ", " + asc[i]
          );
        }

        await h.click(page, '#flight-list [data-sort="from"]');
        await page.waitForFunction(() => {
          const head = document.querySelector(
            '#flight-list [data-sort="from"]'
          );
          const cell = head && head.closest('[role="columnheader"]');
          return cell && cell.getAttribute("aria-sort") === "descending";
        });
        const desc = await codes();
        for (let i = 1; i < desc.length; i++) {
          h.assert(
            desc[i - 1] >= desc[i],
            "From descending at row " + i + ": " + desc[i - 1] + ", " + desc[i]
          );
        }
      } finally {
        await page.setViewport(NARROW);
        await page.waitForFunction(
          () => !document.body.classList.contains("desktop-layout"),
          { timeout: 10000 }
        );
      }
    },
  },
  {
    name: "flights: class sorts in domain order",
    async run({ page }) {
      await h.showFlightsView(page);
      await page.select("#flight-sort", "class");
      await ensureSortDir(page, "asc");

      const labels = await page.$$eval(
        "#flight-list .flight-card__class",
        (els) => els.map((el) => el.textContent.trim())
      );
      const order = {
        Economy: 1,
        "Premium Economy": 2,
        Business: 3,
        First: 4,
      };
      let last = 0;
      labels.forEach(function (label, index) {
        h.assert(
          order[label],
          "known class label at row " + index + ": " + label
        );
        h.assert(
          order[label] >= last,
          "Class domain order at row " + index + ": " + label
        );
        last = order[label];
      });
    },
  },
  {
    name: "flights: empty values sort last in both directions",
    async run({ page }) {
      await h.showFlightsView(page);
      const seats = () =>
        page.$$eval("#flight-list .flight-card__seat", (els) =>
          els.map((el) =>
            el.textContent
              .trim()
              .replace(/^Seat\s*/, "")
              .trim()
          )
        );

      await page.select("#flight-sort", "seat");
      await ensureSortDir(page, "asc");
      const ascending = await seats();
      h.assert(
        ascending.some((value) => value === ""),
        "demo data has an empty seat"
      );
      h.assert(
        ascending.some((value) => value !== ""),
        "demo data has a non-empty seat"
      );
      assertEmptyLast(ascending, true, "Seat ascending");

      await ensureSortDir(page, "desc");
      const descending = await seats();
      assertEmptyLast(descending, false, "Seat descending");

      // Leave the log on its default ordering for later tests.
      await page.select("#flight-sort", "date");
      await ensureSortDir(page, "desc");
    },
  },
  {
    name: "flights: cards are read-only in demo mode",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="flights"]');
      await page.waitForSelector("#view-flights.is-active");
      await h.click(page, "#flight-list .flight-card");
      await h.sleep(300);
      h.assert(
        await page.$eval("#flight-editor", (el) => el.hidden),
        "editor must not open for demo data"
      );

      // Notes are private: they exist in the demo data but must not be shown
      // on public/demo cards.
      const notes = await page.evaluate(async () => {
        const res = await fetch("/php/flights.php", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "",
        });
        const flights = await res.json();
        return {
          inData: Array.isArray(flights) && flights.some((f) => f.note),
          rendered: document.querySelectorAll("#flight-list .flight-card__note")
            .length,
        };
      });
      h.assert(notes.inData, "demo data should contain at least one note");
      h.assertEqual(notes.rendered, 0, "notes must be hidden in demo mode");
    },
  },
  {
    name: "filters: toggle, apply, cross-count and clear",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="flights"]');

      await h.click(page, "#filter-toggle");
      await page.waitForSelector("#filter-panel:not([hidden])");
      h.assertEqual(
        await page.$eval("#filter-toggle", (el) =>
          el.getAttribute("aria-expanded")
        ),
        "true",
        "filter expanded"
      );

      const year = await page.$$eval("#year-select option", (options) =>
        options.map((option) => option.value).find((value) => value !== "0")
      );
      h.assert(year, "a year option exists");
      await page.select("#year-select", year);
      await page.waitForFunction(() =>
        /^Filter \(\d+\)$/.test(
          document.getElementById("filter-toggle").textContent.trim()
        )
      );
      h.assertEqual(
        await page.$eval("#filter-toggle", (el) => el.textContent.trim()),
        "Filter (1)",
        "one filter active"
      );
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
      h.assert(
        await page.$eval("#filter-panel", (el) => el.hidden),
        "filter panel closes after a change"
      );

      // The carrier list is reloaded for the chosen year; pick one of its
      // remaining options and confirm it counts as a second filter.
      await page.waitForFunction(() => {
        const select = document.getElementById("carrier-select");
        return (
          select &&
          Array.from(select.options).some((option) => option.value !== "0")
        );
      });
      const carrier = await page.$$eval("#carrier-select option", (options) =>
        options.map((option) => option.value).find((value) => value !== "0")
      );
      h.assert(carrier, "a carrier option exists for the chosen year");
      await page.select("#carrier-select", carrier);
      await page.waitForFunction(
        () =>
          document.getElementById("filter-toggle").textContent.trim() ===
          "Filter (2)"
      );
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );

      await h.click(page, "#clear-filters");
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
      // Clearing triggers a reload that rebuilds the selects; wait for it to
      // settle before asserting their values.
      await page.waitForFunction(
        () =>
          document.getElementById("year-select").value === "0" &&
          document.getElementById("carrier-select").value === "0"
      );
      h.assertEqual(
        await page.$eval("#filter-toggle", (el) => el.textContent.trim()),
        "Filter",
        "filters cleared"
      );
      h.assertEqual(
        await page.$eval("#year-select", (el) => el.value),
        "0",
        "year reset"
      );
      h.assertEqual(
        await page.$eval("#carrier-select", (el) => el.value),
        "0",
        "carrier reset"
      );
    },
  },
  {
    name: "filters: mode and class constrain results",
    async run({ page }) {
      await h.click(page, '.tabbar__tab[data-view="flights"]');

      await h.click(page, "#filter-toggle");
      await page.waitForSelector("#filter-panel:not([hidden])");
      const mode = await page.$$eval("#mode-select option", (options) =>
        options.map((option) => option.value).find((value) => value !== "0")
      );
      h.assert(mode, "a mode option exists");
      await page.select("#mode-select", mode);
      await page.waitForFunction(
        () =>
          document.getElementById("filter-toggle").textContent.trim() ===
          "Filter (1)"
      );
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
      await h.click(page, "#clear-filters");
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );

      await h.click(page, "#filter-toggle");
      await page.waitForSelector("#filter-panel:not([hidden])");
      await page.waitForFunction(() => {
        const select = document.getElementById("class-select");
        return (
          select &&
          Array.from(select.options).some((option) => option.value !== "0")
        );
      });
      const clazz = await page.$$eval("#class-select option", (options) =>
        options.map((option) => option.value).find((value) => value !== "0")
      );
      h.assert(clazz, "a class option exists");
      await page.select("#class-select", clazz);
      await page.waitForFunction(
        () =>
          document.getElementById("filter-toggle").textContent.trim() ===
          "Filter (1)"
      );
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
      await h.click(page, "#clear-filters");
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
    },
  },
  {
    name: "filters: switching tabs collapses the filter pane",
    async run({ page }) {
      const assertClosed = async (view) => {
        await page.waitForSelector(`#view-${view}.is-active`);
        await page.waitForFunction(
          () => document.getElementById("filter-panel").hidden
        );
        h.assert(
          await page.$eval("#filter-panel", (el) => el.hidden),
          `filter pane hidden after switching to ${view}`
        );
        h.assertEqual(
          await page.$eval("#filter-toggle", (el) =>
            el.getAttribute("aria-expanded")
          ),
          "false",
          `filter toggle collapsed after switching to ${view}`
        );
      };

      const reopen = async () => {
        await h.click(page, "#filter-toggle");
        await page.waitForSelector("#filter-panel:not([hidden])");
        h.assertEqual(
          await page.$eval("#filter-toggle", (el) =>
            el.getAttribute("aria-expanded")
          ),
          "true",
          "filter toggle expanded"
        );
      };

      // Open on Flights, then every tab change must close the pane.
      await h.click(page, '.tabbar__tab[data-view="flights"]');
      await page.waitForSelector("#view-flights.is-active");
      await reopen();

      for (const view of ["map", "overview", "flights"]) {
        await h.click(page, `.tabbar__tab[data-view="${view}"]`);
        await assertClosed(view);
        await reopen();
      }

      // Leave the panel closed for subsequent tests.
      await h.click(page, "#clear-filters");
      await page.waitForFunction(
        () => document.getElementById("filter-panel").hidden
      );
    },
  },
];
