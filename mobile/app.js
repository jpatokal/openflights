/**
 * OpenFlights Mobile — a mobile-first viewer for flight logs.
 *
 * This app is a completely independent client. It reads user data through the
 * existing PHP endpoints under /php/ and, for the signed-in user's own log,
 * reuses submit.php/autocomplete.php to add and edit flights.
 *
 * Dependencies (loaded by index.html):
 *   - /js/ol.min.js              -> OpenLayers 10 global
 *   - /js/ol-layerswitcher.min.js -> LayerSwitcher control
 *   - /js/greatcircle.js         -> gcPath() for great-circle route geometry
 *   - /js/md5.min.js             -> MD5() for login/guest-password hashing
 *   - /js/flights.js             -> OpenFlights.parseFlights() for flight JSON
 *   - /js/map.js                 -> OpenFlights.parseMap() for map JSON
 *   - /js/mapview.js             -> OpenFlights.Maps map/layer/overlay helpers
 */
(function () {
  "use strict";

  // --------------------------------------------------------------------------
  // Constants
  // --------------------------------------------------------------------------
  const API = {
    MAP: "/php/map.php",
    FLIGHTS: "/php/flights.php",
    STATS: "/php/stats.php",
    LOGIN: "/php/login.php",
    LOGOUT: "/php/logout.php",
    SETTINGS: "/php/settings.php",
    RESETPW: "/help/resetpw.php",
    AUTOCOMPLETE: "/php/autocomplete.php",
    SUBMIT: "/php/submit.php",
    TRIPIT_STATUS: "/php/tripit_status.php",
    TRIPIT_IMPORT: "/php/tripit_import.php",
    TRIPIT_PROFILE: "/php/tripit_profile.php",
  };

  const KM_PER_MILE = 1.609344;
  // php/greatcircle.php defines its own truncated PI; match it so client-side
  // distance estimates equal what submit.php would calculate.
  const PHP_PI = 3.1415926;

  // Same palette and semantics used by openflights.js.
  const MODE_COLORS = {
    F: "#ee9900", // flight
    T: "#ee5555", // train
    R: "#9f6500", // road
    S: "#00ccff", // ship
  };
  const MODE_NAMES = { F: "Flight", T: "Train", S: "Ship", R: "Road" };
  // Material Design icons, in the same order as the mode keys above.
  const MODE_ICON_PATHS = {
    F: "M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16z",
    T: "M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2H18v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3.5-7H6V6h5v4zm5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm1-7h-5V6h5v4z",
    R: "M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z",
    S: "M20 21c-1.39 0-2.78-.47-4-1.32-2.44 1.71-5.56 1.71-8 0C6.78 20.53 5.39 21 4 21H2v2h2c1.38 0 2.74-.35 4-.99 2.52 1.29 5.48 1.29 8 0 1.26.65 2.62.99 4 .99h2v-2h-2zM3.95 19H4c1.6 0 3.02-.88 4-2 .98 1.12 2.4 2 4 2s3.02-.88 4-2c.98 1.12 2.4 2 4 2h.05l1.89-6.68c.08-.26.06-.54-.06-.78s-.34-.42-.6-.5L20 10.62V6c0-1.1-.9-2-2-2h-3V1H9v3H6c-1.1 0-2 .9-2 2v4.62l-1.29.42c-.26.08-.48.26-.6.5s-.14.52-.06.78L3.95 19zM6 6h12v3.97L12 8 6 9.97V6z",
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const CLASS_NAMES = {
    Y: "Economy",
    P: "Premium Economy",
    C: "Business",
    F: "First",
    "": "—",
  };
  const REASON_NAMES = {
    B: "Work",
    L: "Leisure",
    C: "Crew",
    O: "Other",
    "": "—",
  };
  const SEAT_NAMES = { W: "Window", A: "Aisle", M: "Middle", "": "—" };
  const PIE_COLORS = [
    "#656698",
    "#e8890c",
    "#458ca7",
    "#45a679",
    "#ba558f",
    "#dfa41f",
  ];
  // Reference distances for the "Distance in perspective" card.
  const DISTANCE_SCALES = {
    km: { rtw: 40075, moon: 384400, mars: 225000000 },
    mi: { rtw: 24901, moon: 238855, mars: 139800000 },
  };
  // Fallback colour when a cluster's busiest airport is unknown.
  const AIRPORT_COLOR = "#e8890c";
  // Six-tier pin colour scale by visit count, least to most: orange, coral,
  // plum, violet, blue, green. The top two keep the blue and green used by the
  // busiest airport icons in openflights.js.
  const AIRPORT_PIN_COLORS = [
    "#e8890c", // 0 · orange (least visited)
    "#dd643c", // 1 · coral
    "#ba558f", // 2 · plum
    "#666699", // 3 · violet
    "#458ca7", // 4 · blue
    "#45a679", // 5 · green (busiest)
  ];
  // Airport labels sit to the upper right of their pin. The view fit pads by
  // the widest possible label (a three-letter IATA code, plus "+" on a
  // cluster) so labels are not clipped when an airport sits on the fitted
  // extent's edge. Keep these in sync with airportStyle().
  const AIRPORT_LABEL_FONT =
    "bold 10px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  const AIRPORT_LABEL_MAX_TEXT = "AAA+";
  const AIRPORT_LABEL_OFFSET_X = 5;
  const AIRPORT_LABEL_OFFSET_Y = -2;
  const AIRPORT_PIN_MAX_RADIUS = 8;

  // --------------------------------------------------------------------------
  // State
  // --------------------------------------------------------------------------
  const state = {
    mode: "demo", // 'demo' | 'user' | 'self'
    username: "",
    guestpw: "",
    profileBaseline: "",
    unitsBaseline: "",
    authMode: "login", // 'login' | 'signup'
    // Elite level of the signed-in user and of the profile being viewed.
    // Codes: "" free, "S" silver, "G" gold, "P" platinum, "X" warning.
    selfElite: "",
    viewedElite: "",
    challenge: "",
    year: "0",
    carrier: "0",
    modeFilter: "0",
    class: "0",
    currentView: "overview",
    // Desktop layout: the optional lower pane ("flights" | "overview" | null).
    desktopLower: null,
    desktopLowerExpanded: false,
    flightsQuery: "",
    flightSortKey: "date",
    flightSortDir: "desc",
    airportFilter: null, // { apid, code, name }
    mapInitialized: false,
    loading: false,
    canViewFlights: true,
    statsError: "",
    airlineNames: new Map(), // alid -> name
    tripNames: new Map(), // trid -> name
    data: {
      mapStats: null,
      flightPairs: [],
      airports: [],
      airlines: [],
      years: [],
      modes: [],
      classes: [],
      flights: [],
      stats: null,
    },
    tripit: {
      checked: false,
      configured: false,
      linked: false,
      needsRelink: false,
      checking: false,
      statusPromise: null,
      lastChecked: 0,
      past: false,
      page: 1,
      maxPage: 1,
      trips: [],
      displayName: "",
      profilePending: false,
      profileLoading: false,
      dirty: false,
      loading: false,
      loadSeq: 0,
      busy: false,
    },
    editor: {
      fid: null,
      srcApid: "",
      srcCode: "",
      srcLon: null,
      srcLat: null,
      dstApid: "",
      dstCode: "",
      dstLon: null,
      dstLat: null,
      alid: "",
      airlineName: "",
      airlineAuto: false,
      mode: "F",
      lastNumberCode: "",
      numberTimer: null,
      distanceAuto: false,
      durationAuto: false,
      deleteArmed: false,
      deleteTimer: null,
    },
  };

  // Desktop layout breakpoint; keep in sync with the desktop rules in app.css
  // and the large-screen query in ads.js.
  const desktopQuery = window.matchMedia(
    "(min-width: 1024px) and (min-height: 700px)"
  );

  // --------------------------------------------------------------------------
  // DOM references
  // --------------------------------------------------------------------------
  const els = {
    overview: document.getElementById("view-overview"),
    overviewBody: document.getElementById("overview-body"),
    flights: document.getElementById("view-flights"),
    flightsBody: document.getElementById("flights-body"),
    mapView: document.getElementById("view-map"),
    paneViews: {
      map: document.getElementById("view-map"),
      flights: document.getElementById("view-flights"),
      overview: document.getElementById("view-overview"),
    },
    desktopLower: document.getElementById("desktop-lower"),
    desktopLowerClose: document.getElementById("desktop-lower-close"),
    desktopLowerExpand: document.getElementById("desktop-lower-expand"),
    desktopLowerTabs: document.querySelectorAll(
      "#desktop-lower-bar [data-lower]"
    ),
    sidebarAccountStatus: document.getElementById("sidebar-account-status"),
    sidebarLoginBtn: document.getElementById("sidebar-login-btn"),
    sidebarSignup: document.getElementById("sidebar-signup"),
    sidebarSegments: document.getElementById("sidebar-segments"),
    sidebarDistance: document.getElementById("sidebar-distance"),
    sidebarDistanceLabel: document.getElementById("sidebar-distance-label"),
    sidebarTime: document.getElementById("sidebar-time"),
    sidebarOverviewBtn: document.getElementById("sidebar-overview-btn"),
    sidebarAddFlight: document.getElementById("sidebar-add-flight"),
    sidebarFlightsBtn: document.getElementById("sidebar-flights-btn"),
    sidebarImport: document.getElementById("sidebar-import"),
    flightList: document.getElementById("flight-list"),
    flightCount: document.getElementById("flight-count"),
    flightSearch: document.getElementById("flight-search"),
    flightSort: document.getElementById("flight-sort"),
    flightSortDir: document.getElementById("flight-sort-dir"),
    airportFilter: document.getElementById("airport-filter"),
    airportFilterText: document.getElementById("airport-filter-text"),
    airportFilterClear: document.getElementById("airport-filter-clear"),
    flightsToolbar: document.querySelector(".flights-toolbar"),
    yearSelect: document.getElementById("year-select"),
    carrierSelect: document.getElementById("carrier-select"),
    modeSelect: document.getElementById("mode-select"),
    classSelect: document.getElementById("class-select"),
    clearFilters: document.getElementById("clear-filters"),
    filterToggle: document.getElementById("filter-toggle"),
    filterPanel: document.getElementById("filter-panel"),
    userChip: document.getElementById("user-chip"),
    sheet: document.getElementById("user-sheet"),
    sheetBackdrop: document.getElementById("sheet-backdrop"),

    sheetElite: document.getElementById("sheet-elite"),
    sheetEliteIcon: document.getElementById("sheet-elite-icon"),
    sheetEliteName: document.getElementById("sheet-elite-name"),
    sheetEliteNote: document.getElementById("sheet-elite-note"),
    sheetTitle: document.getElementById("user-sheet-title"),
    sheetClose: document.getElementById("sheet-close"),
    sheetDone: document.getElementById("sheet-done"),
    chooser: document.getElementById("airport-chooser"),
    chooserBackdrop: document.getElementById("chooser-backdrop"),
    chooserClose: document.getElementById("chooser-close"),
    chooserSubtitle: document.getElementById("chooser-subtitle"),
    chooserList: document.getElementById("chooser-list"),
    chooserZoom: document.getElementById("chooser-zoom"),
    loginForm: document.getElementById("login-form"),
    loginUsername: document.getElementById("login-username"),
    loginPassword: document.getElementById("login-password"),
    loginSignupBtn: document.getElementById("login-signup-btn"),
    loginError: document.getElementById("login-error"),
    loginErrorMessage: document.getElementById("login-error-text"),
    loginResetLink: document.getElementById("login-reset-link"),
    resetpwSheet: document.getElementById("resetpw-sheet"),
    resetpwBackdrop: document.getElementById("resetpw-backdrop"),
    resetpwClose: document.getElementById("resetpw-close"),
    resetpwForm: document.getElementById("resetpw-form"),
    resetpwEmail: document.getElementById("resetpw-email"),
    resetpwMessage: document.getElementById("resetpw-message"),
    signupForm: document.getElementById("signup-form"),
    signupUsername: document.getElementById("signup-username"),
    signupPassword: document.getElementById("signup-password"),
    signupPassword2: document.getElementById("signup-password2"),
    signupEmail: document.getElementById("signup-email"),
    logoutBtn: document.getElementById("logout-btn"),
    sheetProfile: document.getElementById("sheet-profile"),
    sheetUnits: document.getElementById("sheet-units"),
    profilePrivacy: Array.from(
      document.querySelectorAll('input[name="profile-privacy"]')
    ),
    profileUnits: Array.from(
      document.querySelectorAll('input[name="profile-units"]')
    ),
    profileOptionGuests: document.getElementById("profile-option-guests"),
    profileGuestsRadio: document.querySelector(
      'input[name="profile-privacy"][value="guests"]'
    ),
    profileGuestsLock: document.getElementById("profile-guests-lock"),
    profileGuestsNote: document.getElementById("profile-guests-note"),
    profileGuestpwField: document.getElementById("profile-guestpw-field"),
    profileGuestpw: document.getElementById("profile-guestpw"),
    profileGuestpwHint: document.getElementById("profile-guestpw-hint"),
    profileLink: document.getElementById("profile-link"),
    profileLinkAnchor: document.getElementById("profile-link-anchor"),
    profileLinkCopy: document.getElementById("profile-link-copy"),
    sheetSave: document.getElementById("sheet-save"),
    guestpwSheet: document.getElementById("guestpw-sheet"),
    guestpwBackdrop: document.getElementById("guestpw-backdrop"),
    guestpwStatus: document.getElementById("guestpw-status"),
    guestpwForm: document.getElementById("guestpw-form"),
    guestpwInput: document.getElementById("guestpw-input"),
    guestpwClose: document.getElementById("guestpw-close"),
    donateBtn: document.getElementById("donate-btn"),
    donatePrompt: document.getElementById("donate-prompt"),
    donatePromptBackdrop: document.getElementById("donate-prompt-backdrop"),
    donatePromptLink: document.getElementById("donate-prompt-link"),
    donatePromptClose: document.getElementById("donate-prompt-close"),
    donatePromptDismiss: document.getElementById("donate-prompt-dismiss"),
    sheetTripit: document.getElementById("sheet-tripit"),
    tripitCopy: document.getElementById("tripit-copy"),
    tripitUnlinked: document.getElementById("tripit-unlinked"),
    tripitLinked: document.getElementById("tripit-linked"),
    tripitConnect: document.getElementById("tripit-connect"),
    tripitOpen: document.getElementById("tripit-open"),
    tripitUnlink: document.getElementById("tripit-unlink"),
    tripitSheet: document.getElementById("tripit-sheet"),
    tripitBackdrop: document.getElementById("tripit-backdrop"),
    tripitClose: document.getElementById("tripit-close"),
    tripitFuture: document.getElementById("tripit-future"),
    tripitPast: document.getElementById("tripit-past"),
    tripitPager: document.getElementById("tripit-pager"),
    tripitPrev: document.getElementById("tripit-prev"),
    tripitNext: document.getElementById("tripit-next"),
    tripitPageLabel: document.getElementById("tripit-page-label"),
    tripitMessage: document.getElementById("tripit-message"),
    tripitList: document.getElementById("tripit-list"),
    loadingBar: document.getElementById("loading-bar"),
    toast: document.getElementById("toast"),
    addFlight: document.getElementById("add-flight"),
    editor: document.getElementById("flight-editor"),
    editorBackdrop: document.getElementById("editor-backdrop"),
    editorTitle: document.getElementById("flight-editor-title"),
    editorClose: document.getElementById("editor-close"),
    editorCancel: document.getElementById("editor-cancel"),
    editorDelete: document.getElementById("editor-delete"),
    editorError: document.getElementById("editor-error"),
    editorRoute: document.getElementById("editor-route"),
    editorForm: document.getElementById("flight-editor-form"),
    editorFrom: document.getElementById("editor-from"),
    editorTo: document.getElementById("editor-to"),
    editorDate: document.getElementById("editor-date"),
    editorTime: document.getElementById("editor-time"),
    editorMode: document.getElementById("editor-mode"),
    editorNumber: document.getElementById("editor-number"),
    editorAirline: document.getElementById("editor-airline"),
    editorPlane: document.getElementById("editor-plane"),
    editorSeat: document.getElementById("editor-seat"),
    editorSeatType: document.getElementById("editor-seat-type"),
    editorClass: document.getElementById("editor-class"),
    editorReason: document.getElementById("editor-reason"),
    editorDistance: document.getElementById("editor-distance"),
    editorDuration: document.getElementById("editor-duration"),
    editorRegistration: document.getElementById("editor-registration"),
    editorNote: document.getElementById("editor-note"),
    fromSuggestions: document.getElementById("from-suggestions"),
    toSuggestions: document.getElementById("to-suggestions"),
    airlineSuggestions: document.getElementById("airline-suggestions"),
    planeSuggestions: document.getElementById("plane-suggestions"),
  };

  // Autocomplete fields. "from"/"to" map to the same airport searchType but
  // keep separate selections and suggestion lists.
  const AUTO = {
    from: {
      type: "airport",
      input: els.editorFrom,
      list: els.fromSuggestions,
      timer: null,
      seq: 0,
    },
    to: {
      type: "airport",
      input: els.editorTo,
      list: els.toSuggestions,
      timer: null,
      seq: 0,
    },
    airline: {
      type: "airline",
      input: els.editorAirline,
      list: els.airlineSuggestions,
      timer: null,
      seq: 0,
    },
    plane: {
      type: "plane",
      input: els.editorPlane,
      list: els.planeSuggestions,
      timer: null,
      seq: 0,
    },
  };

  // --------------------------------------------------------------------------
  // Small DOM / string helpers
  // --------------------------------------------------------------------------
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        const v = attrs[key];
        if (key === "class") node.className = v;
        else if (key === "html") node.innerHTML = v;
        else if (key === "text") node.textContent = v == null ? "" : String(v);
        else if (key.startsWith("on") && typeof v === "function")
          node.addEventListener(key.slice(2), v);
        else if (v !== false && v != null && v !== "")
          node.setAttribute(key, v === true ? "" : v);
      }
    }
    if (children != null) {
      const kids = Array.isArray(children) ? children : [children];
      for (const c of kids) {
        if (c == null || c === false) continue;
        node.appendChild(
          typeof c === "string" || typeof c === "number"
            ? document.createTextNode(String(c))
            : c
        );
      }
    }
    return node;
  }

  function num(n) {
    const v = parseFloat(n);
    return isNaN(v) ? 0 : v;
  }

  function formatNumber(n) {
    return new Intl.NumberFormat("en-US").format(Math.round(num(n)));
  }

  function stripHtml(str) {
    const d = document.createElement("div");
    d.innerHTML = str || "";
    return d.textContent || "";
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function unitSuffix() {
    const u = state.data.stats && state.data.stats.distance_unit;
    return u === "km" ? "km" : "mi";
  }

  function formatDurationMin(min) {
    const m = Math.max(0, Math.floor(num(min)));
    const days = Math.floor(m / 1440);
    const hours = Math.floor((m % 1440) / 60);
    const mins = m % 60;
    const parts = [];
    if (days) parts.push(days + "d");
    if (hours || days) parts.push(hours + "h");
    parts.push(mins + "m");
    return parts.join(" ");
  }

  async function post(url, params) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      credentials: "same-origin",
      body: new URLSearchParams(params).toString(),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.text();
  }

  // --------------------------------------------------------------------------
  // Response parsers
  // --------------------------------------------------------------------------
  function parseStats(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  function parseError(text) {
    if (text.indexOf("Error;") === 0) {
      return stripHtml(text.slice("Error;".length));
    }
    return stripHtml(text);
  }

  // map.php returns the password prompt as HTML inside an Error; response.
  // Detect it before parseError() strips the markup.
  function isGuestPasswordError(text) {
    return (
      text.indexOf("Error;") === 0 &&
      (text.indexOf("id='guestpw'") !== -1 || /password-protected/i.test(text))
    );
  }

  // Read a shared profile link: /mobile/?user=NAME. This is the only entry point
  // for viewing another user's flight log (no in-app search).
  function applyUrlUser() {
    const params = new URLSearchParams(window.location.search);
    const user = (params.get("user") || "").trim();
    if (user && user !== "0") {
      state.mode = "user";
      state.username = user;
      state.guestpw = "";
    }
  }

  // Debug-only elite override for the headless suite. It is ignored unless the
  // app was loaded with ?mapdebug=1, so a normal visitor can never set it.
  function debugEliteOverride() {
    if (!/[?&]mapdebug=1\b/.test(window.location.search)) return "";
    const match = window.location.search.match(/[?&]elite=([SGPX])\b/);
    return match ? match[1] : "";
  }

  // --------------------------------------------------------------------------
  // Data loading
  // --------------------------------------------------------------------------
  function buildBaseParams() {
    const p = {};
    if (state.mode === "user" && state.username) {
      p.user = state.username;
      if (state.guestpw) p.guestpw = state.guestpw;
    } else {
      p.user = "0";
    }
    p.trid = "0";
    p.alid = state.carrier || "0";
    if (state.year && state.year !== "0") p.year = state.year;
    if (state.modeFilter && state.modeFilter !== "0") {
      p.fmode = state.modeFilter;
    }
    if (state.class && state.class !== "0") p.class = state.class;
    return p;
  }

  async function loadAll() {
    if (state.loading) return;
    state.loading = true;
    setLoading(true);
    try {
      // map.php must run first: when viewing a public user it seeds the
      // openuid session that flights.php relies on.
      const mapParams = Object.assign({}, buildBaseParams(), { param: "true" });
      const mapText = await post(API.MAP, mapParams);
      if (isGuestPasswordError(mapText)) {
        const hadPassword = !!state.guestpw;
        state.guestpw = "";
        state.loading = false;
        setLoading(false);
        openGuestPasswordPrompt(hadPassword);
        return;
      }
      if (mapText.indexOf("Error;") === 0 || mapText.indexOf("Signup") === 0) {
        throw new Error(parseError(mapText));
      }
      closeGuestPasswordPrompt();

      const mapData = OpenFlights.parseMap(mapText);
      state.data.mapStats = mapData.stats;
      state.data.flightPairs = mapData.flightPairs;
      state.data.airports = mapData.airports;
      state.data.airlines = mapData.airlines;
      state.data.years = mapData.years;
      state.data.modes = mapData.modes;
      state.data.classes = mapData.classes;
      state.challenge = mapData.stats.challenge;

      state.airlineNames = new Map();
      mapData.airlines.forEach(function (a) {
        state.airlineNames.set(a.alid, a.name);
      });
      state.tripNames = new Map();
      mapData.trips.forEach(function (t) {
        state.tripNames.set(t.trid, t.name);
      });

      // Reflect session login state.
      const loggedIn = mapData.stats.loggedIn;
      if (loggedIn && loggedIn !== "demo") {
        state.mode = "self";
        state.username = loggedIn;
      } else if (state.mode === "self") {
        // Session expired: fall back to demo.
        state.mode = "demo";
        state.username = "";
        state.guestpw = "";
        state.carrier = "0";
        state.modeFilter = "0";
        state.class = "0";
        state.airportFilter = null;
        resetTripitState();
      }

      // Elite level comes from the profile being viewed. For the signed-in
      // user that is also the correct badge for the header. A debug override
      // wins when the suite is exercising a tier it cannot assign to the shared
      // test account.
      const override = debugEliteOverride();
      state.viewedElite = mapData.stats.elite || "";
      if (override) {
        state.selfElite = override;
      } else if (state.mode === "self") {
        state.selfElite = mapData.stats.elite || "";
      } else if (state.mode === "demo") {
        state.selfElite = "";
      }

      // Detailed flights are revealed for "Open" profiles, own data, and
      // Private profiles unlocked with a valid guest password. Public profiles
      // only expose the map and summary stats.
      state.canViewFlights =
        state.mode !== "user" ||
        mapData.stats.public === "O" ||
        (mapData.stats.public === "N" && !!state.guestpw);

      const [flightsText, statsText] = await Promise.all([
        state.canViewFlights
          ? post(API.FLIGHTS, buildBaseParams())
          : Promise.resolve(""),
        post(API.STATS, buildBaseParams()),
      ]);

      state.data.flights = state.canViewFlights
        ? OpenFlights.parseFlights(flightsText)
        : [];

      const statsParsed = parseStats(statsText);
      if (statsParsed && statsParsed.error) {
        // Some profiles (e.g. guest-password protected) expose the map but not
        // the stats endpoint. Degrade gracefully instead of failing the load.
        state.data.stats = null;
        state.statsError = stripHtml(statsParsed.error);
      } else {
        state.data.stats = statsParsed;
        state.statsError = "";
      }
    } catch (err) {
      state.loading = false;
      setLoading(false);
      showError(err && err.message ? err.message : String(err));
      return;
    }
    state.loading = false;
    setLoading(false);

    renderUserChip();
    const yearValid = renderYearSelect();
    const carrierValid = renderCarrierSelect();
    const modeValid = renderModeSelect();
    const classValid = renderClassSelect();
    updateFilterToggle();
    renderOverview();
    renderSidebarSummary();
    renderFlightList();
    if (state.mapInitialized) drawMap();

    if (!yearValid || !carrierValid || !modeValid || !classValid) {
      // Reload now that a stale filter has been cleared.
      loadAll();
    }
  }

  function setLoading(on) {
    els.loadingBar.hidden = !on;
  }

  function showError(msg) {
    const clean = stripHtml(msg || "Something went wrong.");
    toast(clean);
    els.overviewBody.textContent = "";
    els.overviewBody.appendChild(
      el("div", { class: "error-card" }, [
        el("div", { text: clean }),
        el("div", { class: "error-card__actions" }, [
          el("button", {
            class: "btn",
            type: "button",
            text: "Retry",
            onclick: function () {
              loadAll();
            },
          }),
        ]),
      ])
    );
    els.flightCount.textContent = "";
    els.flightList.textContent = "";
  }

  // --------------------------------------------------------------------------
  // Overview rendering
  // --------------------------------------------------------------------------
  function heroItem(value, label) {
    return el("div", { class: "hero__item" }, [
      el("div", { class: "hero__label", text: label }),
      el("div", { class: "hero__value", text: value }),
    ]);
  }

  function card(title, content) {
    return el("section", { class: "card" }, [
      el("h2", { class: "card__title", text: title }),
      content,
    ]);
  }

  function tile(value, label) {
    return el("div", { class: "tile" }, [
      el("div", {
        class: "tile__value",
        text: value == null ? "—" : String(value),
      }),
      el("div", { class: "tile__label", text: label }),
    ]);
  }

  function recordRow(label, rec, unit) {
    const distance = formatNumber(rec.distance) + " " + unit;
    const route = (rec.src_code || "?") + " → " + (rec.dst_code || "?");
    return el("div", { class: "stat-row" }, [
      el("div", { class: "stat-row__label" }, [
        el("div", { class: "stat-row__name", text: label }),
        el("div", { class: "stat-row__sub", text: route }),
      ]),
      el("div", { class: "stat-row__value" }, [
        el("strong", { text: distance }),
        rec.duration
          ? el("div", { class: "stat-row__sub", text: rec.duration })
          : null,
      ]),
    ]);
  }

  function pieChart(data, key, labels) {
    const total = data.reduce(function (sum, d) {
      return sum + num(d.segments);
    }, 0);
    const size = 120;
    const center = size / 2;
    const radius = size / 2 - 2;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + size + " " + size);
    svg.setAttribute("class", "pie");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Share by " + key);

    if (!total) {
      const empty = document.createElementNS(SVG_NS, "circle");
      empty.setAttribute("cx", center);
      empty.setAttribute("cy", center);
      empty.setAttribute("r", radius);
      empty.setAttribute("fill", "#e4e7ec");
      svg.appendChild(empty);
      return svg;
    }

    let angle = -Math.PI / 2;
    data.forEach(function (d, i) {
      const value = num(d.segments);
      if (value <= 0) return;
      const color = PIE_COLORS[i % PIE_COLORS.length];
      const name = (labels && labels[d[key]]) || d[key] || "—";
      const sweep = (value / total) * Math.PI * 2;

      let shape;
      if (sweep >= Math.PI * 2 - 1e-6) {
        shape = document.createElementNS(SVG_NS, "circle");
        shape.setAttribute("cx", center);
        shape.setAttribute("cy", center);
        shape.setAttribute("r", radius);
      } else {
        const end = angle + sweep;
        const x1 = center + radius * Math.cos(angle);
        const y1 = center + radius * Math.sin(angle);
        const x2 = center + radius * Math.cos(end);
        const y2 = center + radius * Math.sin(end);
        const large = sweep > Math.PI ? 1 : 0;
        shape = document.createElementNS(SVG_NS, "path");
        shape.setAttribute(
          "d",
          "M" +
            center +
            "," +
            center +
            " L" +
            x1.toFixed(2) +
            "," +
            y1.toFixed(2) +
            " A" +
            radius +
            "," +
            radius +
            " 0 " +
            large +
            ",1 " +
            x2.toFixed(2) +
            "," +
            y2.toFixed(2) +
            " Z"
        );
        angle = end;
      }
      shape.setAttribute("fill", color);
      shape.setAttribute("stroke", "#ffffff");
      shape.setAttribute("stroke-width", "2");
      const tip = document.createElementNS(SVG_NS, "title");
      tip.textContent =
        name + ": " + value + " (" + Math.round((value / total) * 100) + "%)";
      shape.appendChild(tip);
      svg.appendChild(shape);
    });
    return svg;
  }

  function pieLegend(data, key, labels, unit) {
    return el(
      "div",
      { class: "pie-legend" },
      data.map(function (d, i) {
        const segments = num(d.segments);
        const distance = num(d.distance);
        const name = (labels && labels[d[key]]) || d[key] || "—";
        return el("div", { class: "pie-legend__row" }, [
          el("div", { class: "pie-legend__head" }, [
            el("span", {
              class: "pie-legend__dot",
              style: "background:" + PIE_COLORS[i % PIE_COLORS.length],
            }),
            el("span", { class: "pie-legend__label", text: name }),
          ]),
          el("div", {
            class: "pie-legend__value",
            text: segments + " · " + formatNumber(distance) + " " + unit,
          }),
        ]);
      })
    );
  }

  function breakdownCard(title, data, key, labels, unit) {
    // Show the biggest slice first, like a conventional pie chart.
    const ordered = data.slice().sort(function (a, b) {
      return num(b.segments) - num(a.segments);
    });
    return card(
      title,
      el("div", { class: "pie-wrap" }, [
        pieChart(ordered, key, labels),
        pieLegend(ordered, key, labels, unit),
      ])
    );
  }

  function formatTripCount(value) {
    if (!isFinite(value) || value <= 0) return "0";
    if (value >= 1000) return formatNumber(Math.round(value));
    if (value >= 100) return String(Math.round(value));
    if (value >= 10) return String(Math.round(value * 10) / 10);
    if (value >= 1) return String(Math.round(value * 100) / 100);
    return String(parseFloat(value.toPrecision(2)));
  }

  function totalDistanceValue() {
    const stats = state.data.stats;
    if (stats && stats.total && stats.total.distance != null) {
      return num(stats.total.distance);
    }
    const s = state.data.mapStats && state.data.mapStats.distanceStr;
    if (s) return num(String(s).replace(/,/g, ""));
    return 0;
  }

  // The extreme airport's latitude arrives in stats.php's `lon` field and its
  // longitude in `lat` (the same swap openflights.js handles). Show only the
  // coordinate that the direction refers to, to one decimal place.
  function extremeCoord(dir, ex) {
    if (!ex) return "";
    const value = Number(dir === "N" || dir === "S" ? ex.lon : ex.lat);
    if (!isFinite(value)) return "";
    return Math.abs(value).toFixed(1) + "°" + dir;
  }

  function summaryStats() {
    const mapStats = state.data.mapStats;
    if (!mapStats) return null;
    const stats = state.data.stats;
    const unit = unitSuffix();
    const segments = parseInt(mapStats.segments, 10) || 0;

    let distanceValue;
    let distanceLabel;
    if (stats && stats.total && stats.total.distance != null) {
      distanceValue = formatNumber(stats.total.distance);
      distanceLabel = unit;
    } else if (mapStats.distanceStr) {
      // Fall back to the pre-formatted total when stats aren't available.
      distanceValue = mapStats.distanceStr;
      distanceLabel = "Total";
    } else {
      distanceValue = "0";
      distanceLabel = unit;
    }

    return {
      segments: segments,
      distanceValue: distanceValue,
      distanceLabel: distanceLabel,
      durationMin: mapStats.durationMin || 0,
      unit: unit,
    };
  }

  function renderSidebarSummary() {
    if (!els.sidebarSegments) return;
    const summary = summaryStats();
    if (!summary) {
      els.sidebarSegments.textContent = "—";
      els.sidebarDistance.textContent = "—";
      els.sidebarDistanceLabel.textContent = "Distance";
      els.sidebarTime.textContent = "—";
      return;
    }
    els.sidebarSegments.textContent = formatNumber(summary.segments);
    els.sidebarDistance.textContent = summary.distanceValue;
    els.sidebarDistanceLabel.textContent =
      summary.distanceLabel === "Total"
        ? "Distance"
        : "Distance (" + summary.distanceLabel + ")";
    els.sidebarTime.textContent = formatDurationMin(summary.durationMin);
  }

  function renderOverview() {
    const view = els.overviewBody;
    view.textContent = "";

    const summary = summaryStats();
    if (!summary) {
      view.appendChild(el("div", { class: "empty", text: "Loading…" }));
      return;
    }

    if (state.mode === "user") {
      view.appendChild(
        el("div", {
          class: "empty",
          text: "Viewing " + state.username + "'s flight log (read-only).",
        })
      );
    }

    const stats = state.data.stats;
    const unit = summary.unit;
    const segments = summary.segments;
    const distanceValue = summary.distanceValue;
    const distanceLabel = summary.distanceLabel;
    const durationMin = summary.durationMin;

    view.appendChild(
      el("section", { class: "card overview-summary" }, [
        el("div", { class: "hero" }, [
          heroItem(String(segments), "Segments"),
          heroItem(distanceValue, distanceLabel),
          heroItem(formatDurationMin(durationMin), "Time"),
        ]),
      ])
    );

    const totalDistance = totalDistanceValue();
    if (totalDistance > 0) {
      const scale = DISTANCE_SCALES[unit] || DISTANCE_SCALES.mi;
      view.appendChild(
        card(
          "Distance in perspective",
          el("div", { class: "grid-tiles grid-tiles--3" }, [
            tile(
              formatTripCount(totalDistance / scale.rtw) + "x",
              "Round the world"
            ),
            tile(
              formatTripCount(totalDistance / scale.moon) + "x",
              "To the Moon"
            ),
            tile(
              formatTripCount((totalDistance / scale.mars) * 100) + "%",
              "To Mars"
            ),
          ])
        )
      );
    }

    if (!stats) {
      view.appendChild(
        el("div", {
          class: "empty",
          text: state.statsError || "Detailed statistics are unavailable.",
        })
      );
    }

    if (stats && stats.unique) {
      const u = stats.unique;
      view.appendChild(
        card(
          "Places",
          el("div", { class: "grid-tiles" }, [
            tile(u.airports, "Airports"),
            tile(u.countries, "Countries"),
            tile(u.carriers, "Carriers"),
            tile(u.vehicles, "Vehicles"),
          ])
        )
      );
    }

    if (stats && stats.longshort) {
      const ls = stats.longshort;
      const rows = [];
      if (ls.longest) rows.push(recordRow("Longest", ls.longest, unit));
      if (ls.shortest) rows.push(recordRow("Shortest", ls.shortest, unit));
      if (rows.length) {
        view.appendChild(
          card("Record segments", el("div", { class: "stat-list" }, rows))
        );
      }
    }

    if (stats && stats.extreme) {
      const dirs = ["N", "S", "E", "W"];
      const labels = { N: "North", S: "South", E: "East", W: "West" };
      const items = dirs.map(function (d) {
        const ex = stats.extreme[d];
        const coord = extremeCoord(d, ex);
        return el("div", { class: "extreme" }, [
          el("div", { class: "extreme__dir", text: labels[d] }),
          el("div", { class: "extreme__code", text: ex ? ex.code : "—" }),
          coord ? el("div", { class: "extreme__coord", text: coord }) : null,
        ]);
      });
      view.appendChild(
        card("Extremes", el("div", { class: "extreme-grid" }, items))
      );
    }

    const breakdowns = [
      {
        title: "By mode",
        data: stats && stats.by_mode,
        key: "mode",
        labels: MODE_NAMES,
      },
      {
        title: "By class",
        data: stats && stats.by_class,
        key: "class",
        labels: CLASS_NAMES,
      },
      {
        title: "By reason",
        data: stats && stats.by_reason,
        key: "reason",
        labels: REASON_NAMES,
      },
      {
        title: "By seat",
        data: stats && stats.by_seattype,
        key: "seattype",
        labels: SEAT_NAMES,
      },
    ];
    breakdowns.forEach(function (b) {
      if (b.data && b.data.length) {
        view.appendChild(breakdownCard(b.title, b.data, b.key, b.labels, unit));
      }
    });
  }

  // --------------------------------------------------------------------------
  // Flights rendering
  // --------------------------------------------------------------------------
  function isFuture(date) {
    if (!date) return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
    if (!m) return false;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]) > Date.now();
  }

  function airlineName(f) {
    if (state.airlineNames.has(f.alid)) return state.airlineNames.get(f.alid);
    return f.alCode || "";
  }

  function tripName(f) {
    if (f.trid && state.tripNames.has(f.trid)) {
      return state.tripNames.get(f.trid);
    }
    return "";
  }

  function displayFlightNo(f) {
    let code = f.code || "";
    if (!code) return "—";
    if (/^[0-9]+$/.test(code)) code = (f.alCode || "") + code;
    return code;
  }

  function vehicleLabel(f) {
    let v = f.plane || "";
    if (f.registration)
      v = v ? v + " (" + f.registration + ")" : f.registration;
    return v;
  }

  function flightSearchKey(f) {
    return [
      f.srcCode,
      f.dstCode,
      f.code,
      f.alCode,
      f.plane,
      f.registration,
      f.note,
      f.date,
      f.srcTime,
      airlineName(f),
      tripName(f),
      CLASS_NAMES[f.class] || "",
      REASON_NAMES[f.reason] || "",
      SEAT_NAMES[f.seatType] || "",
    ]
      .join(" ")
      .toLowerCase();
  }

  function dateKey(f) {
    return (f.date || "") + " " + (f.srcTime || "00:00");
  }

  // --------------------------------------------------------------------------
  // Flight sorting
  // --------------------------------------------------------------------------
  const SORT_COLUMN_LABELS = {
    date: "Date",
    from: "From",
    to: "To",
    number: "Nr.",
    distance: "Distance",
    time: "Time",
    carrier: "Carrier",
    vehicle: "Vehicle",
    seat: "Seat",
    class: "Class",
    reason: "Reason",
    trip: "Trip",
  };
  // Class has a meaningful domain order rather than alphabetical.
  const CLASS_ORDER = { "": 0, Y: 1, P: 2, C: 3, F: 4 };
  // Columns whose natural direction is descending (newest/longest first).
  const DESCENDING_SORT_KEYS = { date: true, distance: true, time: true };

  function defaultSortDir(key) {
    return DESCENDING_SORT_KEYS[key] ? "desc" : "asc";
  }

  function parseDurationMinutes(value) {
    const m = /^\s*(\d+):([0-5]\d)\s*$/.exec(String(value || ""));
    if (!m) return null;
    const minutes = +m[1] * 60 + +m[2];
    return minutes > 0 ? minutes : null;
  }

  function parseNumberOrNull(value) {
    if (value == null || value === "") return null;
    const n = parseFloat(value);
    return isNaN(n) ? null : n;
  }

  function textSort(value) {
    const text = String(value == null ? "" : value).trim();
    return { value: text, empty: !text };
  }

  // Extractors return { value, empty }. Empty values always sort last, so they
  // carry an explicit flag instead of relying on the value itself.
  const FLIGHT_SORT_KEYS = {
    date: function (f) {
      return { value: dateKey(f), empty: !f.date };
    },
    from: function (f) {
      return textSort(f.srcCode);
    },
    to: function (f) {
      return textSort(f.dstCode);
    },
    number: function (f) {
      const no = displayFlightNo(f);
      return textSort(no === "—" ? "" : no);
    },
    distance: function (f) {
      const n = parseNumberOrNull(f.distance);
      return { value: n == null ? 0 : n, empty: n == null };
    },
    time: function (f) {
      const n = parseDurationMinutes(f.duration);
      return { value: n == null ? 0 : n, empty: n == null };
    },
    carrier: function (f) {
      return textSort(airlineName(f));
    },
    vehicle: function (f) {
      return textSort(vehicleLabel(f));
    },
    seat: function (f) {
      return textSort(f.seat);
    },
    class: function (f) {
      const code = f.class || "";
      return { value: CLASS_ORDER[code] || 0, empty: !code };
    },
    reason: function (f) {
      return textSort(REASON_NAMES[f.reason] || f.reason || "");
    },
    trip: function (f) {
      return textSort(tripName(f));
    },
  };

  function compareSortValues(a, b) {
    if (typeof a === "number" && typeof b === "number") {
      return a === b ? 0 : a < b ? -1 : 1;
    }
    return String(a).localeCompare(String(b), undefined, {
      sensitivity: "base",
      numeric: true,
    });
  }

  function flightComparator() {
    const extract =
      FLIGHT_SORT_KEYS[state.flightSortKey] || FLIGHT_SORT_KEYS.date;
    const factor = state.flightSortDir === "asc" ? 1 : -1;
    return function (a, b) {
      const av = extract(a);
      const bv = extract(b);
      // Empties last in both directions.
      if (av.empty !== bv.empty) return av.empty ? 1 : -1;
      if (!av.empty) {
        const cmp = compareSortValues(av.value, bv.value);
        if (cmp) return cmp * factor;
      }
      // Tie-breaker: newest first, then fid for deterministic output.
      const dateCmp = dateKey(b).localeCompare(dateKey(a));
      if (dateCmp) return dateCmp;
      return num(a.fid) - num(b.fid);
    };
  }

  function flightSortDirectionLabel(key, dir) {
    const asc = dir === "asc";
    switch (key) {
      case "date":
        return asc ? "Oldest first" : "Newest first";
      case "distance":
      case "time":
        return asc ? "Shortest first" : "Longest first";
      case "class":
        return asc ? "Economy → First" : "First → Economy";
      default:
        return asc ? "A → Z" : "Z → A";
    }
  }

  function syncFlightSortControls() {
    const key = state.flightSortKey;
    const dir = state.flightSortDir;
    if (els.flightSort) els.flightSort.value = key;
    if (els.flightSortDir) {
      els.flightSortDir.textContent = dir === "asc" ? "↑" : "↓";
      const label = SORT_COLUMN_LABELS[key] || "column";
      const hint = "Sort " + label + ": " + flightSortDirectionLabel(key, dir);
      els.flightSortDir.setAttribute("aria-label", hint);
      els.flightSortDir.title = hint;
    }
  }

  function applyFlightSort(key, dir) {
    if (key && FLIGHT_SORT_KEYS[key]) state.flightSortKey = key;
    if (dir === "asc" || dir === "desc") state.flightSortDir = dir;
    syncFlightSortControls();
    renderFlightList();
  }

  function toggleFlightSortDirection() {
    applyFlightSort(
      state.flightSortKey,
      state.flightSortDir === "asc" ? "desc" : "asc"
    );
  }

  function sortFlightsByColumn(key) {
    if (!FLIGHT_SORT_KEYS[key]) return;
    const dir =
      key === state.flightSortKey
        ? state.flightSortDir === "asc"
          ? "desc"
          : "asc"
        : defaultSortDir(key);
    applyFlightSort(key, dir);
  }

  function getFilteredFlights() {
    let list = state.data.flights.slice();
    if (state.airportFilter) {
      list = list.filter(function (f) {
        if (state.airportFilter.apid) {
          return (
            f.srcApid === state.airportFilter.apid ||
            f.dstApid === state.airportFilter.apid
          );
        }
        return (
          f.srcCode === state.airportFilter.code ||
          f.dstCode === state.airportFilter.code
        );
      });
    }
    const q = state.flightsQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(function (f) {
        return flightSearchKey(f).indexOf(q) !== -1;
      });
    }
    list.sort(flightComparator());
    return list;
  }

  function modeIcon(mode) {
    const key = MODE_ICON_PATHS[mode] ? mode : "F";
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("class", "mode-icon");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", MODE_NAMES[key] || "Flight");
    svg.style.color = MODE_COLORS[key] || MODE_COLORS.F;

    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", MODE_ICON_PATHS[key]);
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
    return svg;
  }

  function flightHeader() {
    const columns = [
      { col: "mode", label: "" },
      { col: "from", label: "From", sort: "from" },
      { col: "to", label: "To", sort: "to" },
      { col: "no", label: "Nr.", sort: "number" },
      { col: "when", label: "Date", sort: "date" },
      { col: "dist", label: "Dist", sort: "distance" },
      { col: "duration", label: "Time", sort: "time" },
      { col: "carrier", label: "Carrier", sort: "carrier" },
      { col: "vehicle", label: "Vehicle", sort: "vehicle" },
      { col: "seat", label: "Seat", sort: "seat" },
      { col: "class", label: "Class", sort: "class" },
      { col: "reason", label: "Reason", sort: "reason" },
      { col: "trip", label: "Trip", sort: "trip" },
      { col: "note", label: "Note" },
    ];
    const row = el("div", { class: "flight-row flight-row--head" });
    row.setAttribute("role", "row");
    columns.forEach(function (column) {
      const classes = "flight-col flight-col--" + column.col;
      if (!column.sort) {
        const cell = el("span", {
          class: "flight-head " + classes,
          text: column.label,
        });
        cell.setAttribute("role", "columnheader");
        row.appendChild(cell);
        return;
      }
      const active = state.flightSortKey === column.sort;
      const cell = el("span", {
        class:
          "flight-head flight-head--sortable" +
          (active ? " is-active" : "") +
          " " +
          classes,
      });
      cell.setAttribute("role", "columnheader");
      cell.setAttribute(
        "aria-sort",
        active
          ? state.flightSortDir === "asc"
            ? "ascending"
            : "descending"
          : "none"
      );
      const button = el("button", {
        class: "flight-head__btn",
        type: "button",
        "data-sort": column.sort,
        "aria-label": "Sort by " + column.label,
      });
      button.appendChild(document.createTextNode(column.label));
      button.appendChild(
        el("span", {
          class: "sort-arrow",
          "aria-hidden": "true",
          text: active ? (state.flightSortDir === "asc" ? "▲" : "▼") : "",
        })
      );
      button.addEventListener("click", function () {
        sortFlightsByColumn(column.sort);
      });
      cell.appendChild(button);
      row.appendChild(cell);
    });
    return row;
  }

  function flightTextCell(column, text) {
    const cell = el("span", {
      class:
        "flight-card__cell flight-card__" +
        column +
        " flight-col flight-col--" +
        column,
      text: text == null ? "" : String(text),
    });
    cell.setAttribute("role", "cell");
    return cell;
  }

  function flightCard(f) {
    const future = isFuture(f.date);
    const editable = state.mode === "self";
    const cardNode = el("article", {
      class:
        "flight-card flight-row" +
        (editable ? " is-editable" : "") +
        (future ? " is-future" : ""),
    });
    cardNode.setAttribute("role", "row");
    if (editable) {
      cardNode.addEventListener("click", function () {
        openFlightEditor(f.fid);
      });
    }

    const mode = el(
      "span",
      {
        class:
          "flight-card__cell flight-card__mode flight-col flight-col--mode",
      },
      [modeIcon(f.mode)]
    );
    mode.setAttribute("role", "cell");
    cardNode.appendChild(mode);

    const from = el("span", {
      class: "flight-card__cell flight-card__from flight-col flight-col--from",
      text: f.srcCode,
    });
    from.setAttribute("role", "cell");
    const to = el("span", {
      class: "flight-card__cell flight-card__to flight-col flight-col--to",
      text: f.dstCode,
    });
    to.setAttribute("role", "cell");
    cardNode.appendChild(
      el("span", { class: "flight-card__route" }, [
        from,
        el("span", {
          class: "flight-card__sep",
          text: " → ",
          "aria-hidden": "true",
        }),
        to,
      ])
    );

    cardNode.appendChild(flightTextCell("no", displayFlightNo(f)));

    const date = el("span", {
      class: "flight-card__date" + (future ? " is-future" : ""),
      text: f.date || "",
    });
    const when = el(
      "span",
      {
        class:
          "flight-card__cell flight-card__when flight-col flight-col--when",
      },
      [
        date,
        f.srcTime
          ? el("span", { class: "flight-card__dep", text: f.srcTime })
          : null,
      ]
    );
    when.setAttribute("role", "cell");
    cardNode.appendChild(when);

    cardNode.appendChild(
      el("span", { class: "flight-row__break", "aria-hidden": "true" })
    );

    cardNode.appendChild(
      flightTextCell("dist", formatNumber(f.distance) + " " + unitSuffix())
    );
    cardNode.appendChild(flightTextCell("duration", f.duration || ""));
    cardNode.appendChild(flightTextCell("carrier", airlineName(f)));
    cardNode.appendChild(flightTextCell("vehicle", vehicleLabel(f)));

    const seat = el(
      "span",
      {
        class:
          "flight-card__cell flight-card__seat flight-col flight-col--seat",
      },
      [
        f.seat
          ? el("span", { class: "flight-card__seat-label", text: "Seat " })
          : null,
        f.seat || null,
      ]
    );
    seat.setAttribute("role", "cell");
    cardNode.appendChild(seat);

    cardNode.appendChild(
      flightTextCell("class", CLASS_NAMES[f.class] || f.class || "")
    );
    cardNode.appendChild(
      flightTextCell("reason", REASON_NAMES[f.reason] || f.reason || "")
    );
    cardNode.appendChild(flightTextCell("trip", tripName(f)));

    // Notes are private annotations: only the owner sees them.
    if (editable) {
      const note = el("span", {
        class:
          "flight-card__cell flight-card__note flight-col flight-col--note",
        text: f.note || "",
      });
      note.setAttribute("role", "cell");
      cardNode.appendChild(note);
    }

    return cardNode;
  }

  function renderFlightList() {
    if (!state.canViewFlights) {
      els.flightsToolbar.hidden = true;
      els.airportFilter.hidden = true;
      els.flightCount.textContent = "";
      els.flightList.textContent = "";
      els.flightList.appendChild(
        el("div", {
          class: "empty",
          text: "Flight details are not public for this user.",
        })
      );
      return;
    }
    els.flightsToolbar.hidden = false;

    if (state.airportFilter) {
      els.airportFilter.hidden = false;
      els.airportFilterText.textContent =
        state.airportFilter.code || state.airportFilter.name || "Airport";
      els.airportFilter.title = state.airportFilter.name || "";
    } else {
      els.airportFilter.hidden = true;
    }

    const list = getFilteredFlights();
    els.flightCount.textContent =
      list.length === state.data.flights.length
        ? formatNumber(list.length) + " flights"
        : formatNumber(list.length) +
          " of " +
          formatNumber(state.data.flights.length) +
          " flights";
    els.flightList.textContent = "";

    if (!list.length) {
      if (state.airportFilter) {
        els.flightList.appendChild(
          el("div", {
            class: "empty",
            text: "No flights for this airport.",
          })
        );
      } else if (state.data.flights.length) {
        els.flightList.appendChild(
          el("div", {
            class: "empty",
            text: "No flights match your search.",
          })
        );
      } else if (state.mode === "self") {
        const empty = el("div", {
          class: "empty",
          text: "No flights found. ",
        });
        const addLink = el("a", {
          href: "#",
          text: "Add a flight?",
        });
        addLink.addEventListener("click", function (evt) {
          evt.preventDefault();
          openFlightEditor(null);
        });
        empty.appendChild(addLink);
        els.flightList.appendChild(empty);
      } else {
        els.flightList.appendChild(
          el("div", { class: "empty", text: "No flights found." })
        );
      }
      return;
    }

    const table = el("div", {
      class: "flight-table",
      role: "table",
      "aria-label": "Flights",
    });
    table.appendChild(flightHeader());
    const frag = document.createDocumentFragment();
    list.forEach(function (f) {
      frag.appendChild(flightCard(f));
    });
    table.appendChild(frag);
    els.flightList.appendChild(table);
  }

  // --------------------------------------------------------------------------
  // Map rendering (OpenLayers 10 via OpenFlights.Maps)
  // --------------------------------------------------------------------------
  let map = null;
  let mapCtx = null;
  let airportOverlay = null;
  let airportPopupElement = null;
  let airportPopupVisible = false;

  function buildMapControls() {
    const controls = [
      new ol.control.Zoom(),
      new ol.control.ScaleLine(),
      new ol.control.Attribution(),
    ];
    if (typeof LayerSwitcher !== "undefined") {
      controls.push(new LayerSwitcher({ activationMode: "click" }));
    }
    return controls;
  }

  function initMap() {
    if (
      state.mapInitialized ||
      typeof ol === "undefined" ||
      typeof OpenFlights.Maps === "undefined"
    ) {
      return;
    }

    // The keys below are domain-restricted to openflights.org (copied from
    // openflights.js); substitute your own if hosting elsewhere.
    mapCtx = OpenFlights.Maps.createMap("map", {
      politicalUrl:
        "https://basemaps.cartocdn.com/rastertiles/light_nolabels/{z}/{x}/{y}.png?key=cb1_2a0y_1_fe421b625bae1ce78e571f5a",
      politicalAttribution:
        "Map tiles © <a href='https://carto.com/' target='_blank' rel='noopener'>CARTO</a> (CC BY 3.0), data © <a href='https://www.openstreetmap.org' target='_blank' rel='noopener'>OSM</a> (ODbL)",
      satelliteUrl:
        "https://api.tiles.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}.png?access_token=pk.eyJ1IjoianBhdG9rYWwiLCJhIjoiY2lyNmFyZThqMDBiNWcybTFlOWdkZGk1MiJ9.6_VWU3skRwM68ASapMLIQg",
      satelliteAttribution:
        "Map tiles © <a href='https://www.mapbox.com/maps/satellite' target='_blank' rel='noopener'>Mapbox</a>",
      minZoom: 2,
      maxZoom: 19,
      clusterDistance: 16,
      controls: buildMapControls(),
    });
    map = mapCtx.map;

    mapCtx.flightLayer.setStyle(flightStyle);
    mapCtx.airportLayer.setStyle(airportStyle);

    OpenFlights.Maps.createSelection(
      mapCtx,
      onAirportSelect,
      onAirportUnselect
    );

    airportPopupElement = document.createElement("div");
    airportPopupElement.className = "airport-popup-shell";
    airportOverlay = OpenFlights.Maps.createOverlay(
      mapCtx,
      airportPopupElement,
      {
        positioning: "bottom-center",
        offset: [0, -10],
      }
    );

    // Keep clicks inside the popup away from the map, otherwise they would
    // deselect the airport and immediately close the popup again.
    ["mousedown", "click", "dblclick", "touchstart", "touchend"].forEach(
      function (type) {
        airportPopupElement.addEventListener(
          type,
          function (evt) {
            evt.stopPropagation();
          },
          false
        );
      }
    );

    // Label colours adapt to the (dark) satellite basemap.
    mapCtx.satellite.on("change:visible", function () {
      styleCache.clear();
      mapCtx.airportLayer.changed();
    });

    state.mapInitialized = true;

    // Read-only handle for the headless test suite (test/mobile). Only exposed
    // when the app is loaded with ?mapdebug=1.
    if (/[?&]mapdebug=1\b/.test(window.location.search)) {
      window.__openflightsMap = mapCtx;
      window.__openflightsDebug = {
        state: state,
        openSheet: openSheet,
        refreshTripitStatus: refreshTripitStatus,
        openTripitSheet: openTripitSheet,
        afterLogin: function () {
          if (shouldPromptDonate()) openDonatePrompt();
        },
      };
    }
  }

  function makeLineFeatures(x1, y1, x2, y2, count, color, future) {
    const width = Math.floor(Math.sqrt(count) + 0.5);
    const dash = future === "Y";

    const paths = [gcPath({ x: x1, y: y1 }, { x: x2, y: y2 })];
    // Wrap copies so routes crossing the date line render correctly.
    if (x1 > 0 || x2 > 0) {
      paths.push(gcPath({ x: x1 - 360, y: y1 }, { x: x2 - 360, y: y2 }));
    }
    if (x1 < 0 || x2 < 0) {
      paths.push(gcPath({ x: x1 + 360, y: y1 }, { x: x2 + 360, y: y2 }));
    }

    return paths
      .filter(function (points) {
        return points.length > 1;
      })
      .map(function (points) {
        const coordinates = points.map(function (point) {
          return ol.proj.fromLonLat([point.x, point.y]);
        });
        return new ol.Feature({
          geometry: new ol.geom.LineString(coordinates),
          color: color,
          width: width,
          dash: dash,
        });
      });
  }

  function flightStyle(feature) {
    return new ol.style.Style({
      stroke: new ol.style.Stroke({
        color: hexToRgba(feature.get("color"), 0.9),
        width: feature.get("width"),
        lineDash: feature.get("dash") ? [6, 4] : undefined,
      }),
    });
  }

  function airportRadius(count, max) {
    if (max <= 0) return 4;
    return 3 + Math.round((count / max) * 5);
  }

  // Tier airports by visit count, mirroring the six airport icon tiers in
  // openflights.js. Airports with two or fewer flights always take the lowest
  // tier; the busiest airport always takes the highest.
  function airportVisitColor(count, max) {
    if (max <= 0) return AIRPORT_PIN_COLORS[0];
    let tier = Math.floor((count / max) * 6) + 1;
    if (count <= 2) tier = 0;
    if (count > 2) tier = Math.max(1, tier);
    if (tier >= 6) tier = 5;
    return AIRPORT_PIN_COLORS[tier];
  }

  function airportClusterRadius() {
    // Match the footprint of a selected cluster: OL10 clusters don't grow with
    // their member count.
    return 6;
  }

  // The airport with the most flights in a cluster. Used for the "SIN+" label
  // and to tint the cluster with its busiest airport's pin colour.
  function largestAirportFeature(members) {
    let best = null;
    members.forEach(function (feature) {
      const aCount = parseInt(feature.get("count"), 10) || 0;
      const bCount = best ? parseInt(best.get("count"), 10) || 0 : -1;
      if (
        !best ||
        aCount > bCount ||
        (aCount === bCount &&
          (feature.get("code") || "") < (best.get("code") || ""))
      ) {
        best = feature;
      }
    });
    return best;
  }

  function hexToRgba(color, alpha) {
    if (
      typeof color !== "string" ||
      color.charAt(0) !== "#" ||
      color.length !== 7
    ) {
      return color;
    }
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }

  const styleCache = new Map();

  function airportStyle(feature) {
    const members = OpenFlights.Maps.clusterMembers(feature);
    const clustered = members.length > 1;
    const top = clustered ? largestAirportFeature(members) : members[0];
    if (!top) return null;

    const dark = Boolean(mapCtx && mapCtx.satellite.getVisible());
    const radius = clustered ? airportClusterRadius() : top.get("radius");
    const color = top.get("color") || AIRPORT_COLOR;
    const code = top.get("code") || "";
    const label = clustered ? (code ? code + "+" : "") : code;
    const key = [clustered ? 1 : 0, radius, color, label, dark ? 1 : 0].join(
      "|"
    );

    let style = styleCache.get(key);
    if (!style) {
      style = new ol.style.Style({
        image: new ol.style.Circle({
          radius: radius,
          fill: new ol.style.Fill({ color: hexToRgba(color, 0.85) }),
          stroke: new ol.style.Stroke({ color: "#ffffff", width: 1.5 }),
        }),
        text: label
          ? new ol.style.Text({
              text: label,
              font: AIRPORT_LABEL_FONT,
              textAlign: "left",
              textBaseline: "bottom",
              offsetX: AIRPORT_LABEL_OFFSET_X,
              offsetY: AIRPORT_LABEL_OFFSET_Y,
              fill: new ol.style.Fill({
                color: dark ? "#ffffff" : "#1a1c1e",
              }),
              stroke: new ol.style.Stroke({
                color: dark ? "#000000" : "#ffffff",
                width: 2,
              }),
              overflow: true,
            })
          : undefined,
      });
      styleCache.set(key, style);
    }
    return style;
  }

  function drawMap() {
    if (!state.mapInitialized || !mapCtx) return;
    // The features are about to be rebuilt; any popup anchored to them is stale.
    closeAirportPopup(true);
    closeAirportChooser(false);
    mapCtx.flightSource.clear();
    mapCtx.airportSource.clear();

    const lineFeatures = [];
    state.data.flightPairs.forEach(function (p) {
      const color = MODE_COLORS[p.mode] || MODE_COLORS.F;
      lineFeatures.push.apply(
        lineFeatures,
        makeLineFeatures(
          p.srcLon,
          p.srcLat,
          p.dstLon,
          p.dstLat,
          p.count,
          color,
          p.future
        )
      );
    });
    mapCtx.flightSource.addFeatures(lineFeatures);

    const maxCount =
      state.data.airports.reduce(function (m, a) {
        return Math.max(m, a.count);
      }, 0) || 1;

    const airportFeatures = state.data.airports.map(function (a) {
      return new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([a.lon, a.lat])),
        radius: airportRadius(a.count, maxCount),
        color: airportVisitColor(a.count, maxCount),
        code: a.code,
        name: a.name,
        city: a.city,
        country: a.country,
        count: a.count,
        apid: a.apid,
        lon: a.lon,
        lat: a.lat,
      });
    });
    mapCtx.airportSource.addFeatures(airportFeatures);
    styleCache.clear();
    fitMap();
  }

  // Width and height (CSS px) of the widest airport label, measured with the
  // same font the map renders it in. Cached: it only depends on the font.
  let labelMetrics = null;
  function airportLabelMetrics() {
    if (!labelMetrics) {
      let width = 0;
      let height = 10;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.font = AIRPORT_LABEL_FONT;
        const measured = ctx.measureText(AIRPORT_LABEL_MAX_TEXT);
        width = measured.width;
        if (measured.fontBoundingBoxAscent != null) {
          height =
            measured.fontBoundingBoxAscent +
            (measured.fontBoundingBoxDescent || 0);
        }
      }
      labelMetrics = { width: width, height: height };
    }
    return labelMetrics;
  }

  // Padding (top, right, bottom, left in CSS px) for the view fit: room for a
  // pin's footprint on every side, and for the label above and to its right.
  function mapFitPadding() {
    const label = airportLabelMetrics();
    const margin = 4;
    return [
      Math.ceil(
        Math.max(
          AIRPORT_PIN_MAX_RADIUS,
          -AIRPORT_LABEL_OFFSET_Y + label.height
        ) + margin
      ),
      Math.ceil(AIRPORT_LABEL_OFFSET_X + label.width + margin),
      Math.ceil(AIRPORT_PIN_MAX_RADIUS + margin),
      Math.ceil(AIRPORT_PIN_MAX_RADIUS + margin),
    ];
  }

  function fitMap() {
    if (!mapCtx) return;
    const size = mapCtx.map.getSize();
    // A hidden map reports a zero size. Fitting then has no visible result and
    // a padding larger than the (empty) box would leave the view at max zoom.
    // Leave the view alone; it keeps the last fit made while visible.
    if (!size || !size[0] || !size[1]) return;
    let padding = mapFitPadding();
    if (
      size[0] <= padding[1] + padding[3] ||
      size[1] <= padding[0] + padding[2]
    ) {
      padding = [0, 0, 0, 0];
    }
    OpenFlights.Maps.fitToSource(mapCtx, mapCtx.airportSource, { padding });
  }

  // --------------------------------------------------------------------------
  // Airport popup
  // --------------------------------------------------------------------------
  // Number of flights to or from this airport in the data currently shown on
  // the map: the logged-in user's own log, or the demo data when logged out.
  function airportFlightCount(apid) {
    let count = 0;
    state.data.flights.forEach(function (f) {
      if (f.srcApid === apid || f.dstApid === apid) count++;
    });
    return count;
  }

  function closeAirportPopup(unselect) {
    airportPopupVisible = false;
    if (airportOverlay) airportOverlay.setPosition(undefined);
    if (airportPopupElement) airportPopupElement.innerHTML = "";
    if (unselect) OpenFlights.Maps.clearSelection(mapCtx);
  }

  function onAirportSelect(feature) {
    const members = OpenFlights.Maps.clusterMembers(feature);
    if (members.length > 1) {
      openAirportChooser(feature, members);
    } else {
      showAirportPopup(members[0] || feature);
    }
  }

  function onAirportUnselect() {
    closeAirportPopup(false);
    closeAirportChooser(false);
  }

  function showAirportPopup(feature) {
    if (!mapCtx || !airportOverlay || !airportPopupElement) return;
    closeAirportPopup(false);

    const attrs = {
      apid: feature.get("apid") || "",
      code: feature.get("code") || "",
      name: feature.get("name") || feature.get("code") || "Airport",
      city: feature.get("city") || "",
      country: feature.get("country") || "",
    };
    const apid = attrs.apid;
    const code = attrs.code;
    const name = attrs.name;
    const place = [attrs.city, attrs.country].filter(Boolean).join(", ");
    const meta = [code, place].filter(Boolean).join(" · ");

    // Count the flights currently shown on the map: the signed-in user's own
    // log, or the demo data when nobody is logged in.
    let extraHtml = "";
    if (state.canViewFlights) {
      const flightCount = airportFlightCount(apid);
      const countText =
        formatNumber(flightCount) +
        (flightCount === 1 ? " flight" : " flights");
      extraHtml =
        '<button type="button" class="btn btn--primary airport-popup__btn" ' +
        'id="airport-popup-flights">' +
        escapeHtml(countText) +
        "</button>";
    }

    airportPopupElement.innerHTML =
      '<div class="airport-popup">' +
      '<button type="button" class="airport-popup__close" ' +
      'id="airport-popup-close" aria-label="Close">✕</button>' +
      '<div class="airport-popup__name">' +
      escapeHtml(name) +
      "</div>" +
      (meta
        ? '<div class="airport-popup__meta">' + escapeHtml(meta) + "</div>"
        : "") +
      extraHtml +
      "</div>";

    airportOverlay.setPosition(feature.getGeometry().getCoordinates());
    airportPopupVisible = true;

    const closeBtn = airportPopupElement.querySelector("#airport-popup-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        closeAirportPopup(true);
      });
    }
    const flightsBtn = airportPopupElement.querySelector(
      "#airport-popup-flights"
    );
    if (flightsBtn) {
      flightsBtn.addEventListener("click", function () {
        applyAirportFilter(attrs);
      });
    }
  }

  // --------------------------------------------------------------------------
  // Airport chooser (for overlapping airports)
  // --------------------------------------------------------------------------
  let chooserCluster = null;
  let chooserOverlay = null;

  function airportFlightCounts() {
    const counts = new Map();
    state.data.flights.forEach(function (f) {
      if (f.srcApid) counts.set(f.srcApid, (counts.get(f.srcApid) || 0) + 1);
      if (f.dstApid && f.dstApid !== f.srcApid) {
        counts.set(f.dstApid, (counts.get(f.dstApid) || 0) + 1);
      }
    });
    return counts;
  }

  function openAirportChooser(clusterFeature, clusterMembers) {
    closeAirportPopup(false);
    closeAirportChooser(false);
    chooserCluster = clusterFeature;

    const counts = airportFlightCounts();
    const members = clusterMembers.slice().sort(function (a, b) {
      const ca = counts.get(a.get("apid")) || 0;
      const cb = counts.get(b.get("apid")) || 0;
      if (cb !== ca) return cb - ca;
      return (a.get("code") || "").localeCompare(b.get("code") || "");
    });

    els.chooserList.textContent = "";
    members.forEach(function (feature) {
      const a = {
        apid: feature.get("apid") || "",
        code: feature.get("code") || "",
        name: feature.get("name") || feature.get("code") || "Airport",
        city: feature.get("city") || "",
        country: feature.get("country") || "",
      };
      const code = a.code;
      const name = a.name || code || "Airport";
      const place = [a.city, a.country].filter(Boolean).join(", ");
      els.chooserList.appendChild(
        el(
          "button",
          {
            class: "chooser-row",
            type: "button",
            onclick: function () {
              chooseAirport(feature);
            },
          },
          [
            el("span", { class: "chooser-row__main" }, [
              el("span", {
                class: "chooser-row__name",
                text: code ? code + " — " + name : name,
              }),
              place
                ? el("span", { class: "chooser-row__sub", text: place })
                : null,
            ]),
            el("span", {
              class: "chooser-row__count",
              text: formatNumber(counts.get(a.apid) || 0),
            }),
          ]
        )
      );
    });

    els.chooserSubtitle.textContent =
      formatNumber(members.length) + " airports in this area";
    els.chooserZoom.hidden = members.length <= 8;

    if (desktopAvailable()) {
      // Anchor the chooser to the cluster instead of using a bottom sheet.
      placeChooserOverlay(clusterFeature);
      els.chooserBackdrop.hidden = true;
    } else {
      ensureChooserInBody();
      els.chooserBackdrop.hidden = false;
      els.chooser.hidden = false;
    }
  }

  // Large screens anchor the chooser to the clicked cluster; small screens use
  // the bottom sheet.
  function placeChooserOverlay(feature) {
    if (!mapCtx || !mapCtx.map) return;
    if (!chooserOverlay) {
      chooserOverlay = OpenFlights.Maps.createOverlay(mapCtx, els.chooser, {
        positioning: "top-center",
        offset: [0, 12],
      });
    } else {
      chooserOverlay.setElement(els.chooser);
    }

    // Unhide before positioning so the overlay can measure and auto-pan.
    els.chooser.hidden = false;

    const coordinate = feature.getGeometry().getCoordinates();
    const size = mapCtx.map.getSize();
    const pixel = mapCtx.map.getPixelFromCoordinate(coordinate);
    const openAbove = !!(size && pixel && pixel[1] > size[1] / 2);
    chooserOverlay.setPositioning(openAbove ? "bottom-center" : "top-center");
    chooserOverlay.setOffset(openAbove ? [0, -12] : [0, 12]);
    chooserOverlay.setPosition(coordinate);
  }

  function ensureChooserInBody() {
    if (els.chooser && els.chooser.parentElement !== document.body) {
      document.body.appendChild(els.chooser);
    }
  }

  function closeAirportChooser(unselect) {
    if (els.chooser) {
      els.chooser.hidden = true;
      els.chooserBackdrop.hidden = true;
      els.chooserList.textContent = "";
    }
    if (chooserOverlay) chooserOverlay.setPosition(undefined);
    chooserCluster = null;
    if (unselect) OpenFlights.Maps.clearSelection(mapCtx);
  }

  function chooseAirport(feature) {
    // Keep the cluster selected so a click elsewhere still closes the popup.
    closeAirportChooser(false);
    showAirportPopup(feature);
  }

  function zoomToCluster() {
    if (!chooserCluster || !mapCtx) return;
    const center = ol.extent.getCenter(
      chooserCluster.getGeometry().getExtent()
    );
    const view = mapCtx.view;
    const nextZoom = Math.min((view.getZoom() || 0) + 1, view.getMaxZoom());
    closeAirportChooser(true);
    view.setCenter(center);
    view.setZoom(nextZoom);
  }

  function applyAirportFilter(attrs) {
    state.airportFilter = {
      apid: attrs.apid || "",
      code: attrs.code || "",
      name: attrs.name || "",
    };
    closeAirportPopup(true);
    showView("flights");
    // Show the airport's flights, not whatever search was previously typed.
    state.flightsQuery = "";
    els.flightSearch.value = "";
    const scroller = desktopAvailable() ? els.flightsBody : els.flights;
    scroller.scrollTop = 0;
    renderFlightList();
  }

  // --------------------------------------------------------------------------
  // Flight editor (add / edit, signed-in users only)
  // --------------------------------------------------------------------------
  function todayISO() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  // Great-circle distance in miles, matching php/greatcircle.php gcPointDistance.
  function greatCircleMiles(lon1, lat1, lon2, lat2) {
    if (lon1 === lon2 && lat1 === lat2) return 0;
    const rad = PHP_PI / 180;
    const p1 = lat1 * rad;
    const p2 = lat2 * rad;
    const theta = (lon2 - lon1) * rad;
    let d = Math.acos(
      Math.sin(p1) * Math.sin(p2) +
        Math.cos(p1) * Math.cos(p2) * Math.cos(theta)
    );
    if (d < 0) d += PHP_PI;
    return Math.floor(d * 6371.2 * 0.621);
  }

  // Duration estimate as HH:MM, matching php/helper.php gcDuration().
  function gcDurationString(miles) {
    const rawtime = Math.floor(30 + (miles / 500) * 60);
    const h = Math.floor(rawtime / 60);
    const m = rawtime % 60;
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }

  // Coordinates of a known airport from the loaded map data. The airports on a
  // user's own flights are always present in state.data.airports.
  function airportCoords(apid) {
    if (!apid) return null;
    const a = state.data.airports.find(function (x) {
      return String(x.apid) === String(apid);
    });
    if (!a || isNaN(a.lon) || isNaN(a.lat)) return null;
    return { lon: a.lon, lat: a.lat };
  }

  // Fill distance/duration once both endpoints have known coordinates, without
  // clobbering values the user typed by hand.
  function maybeAutoFillDistance() {
    const e = state.editor;
    if (
      e.srcLon == null ||
      e.srcLat == null ||
      e.dstLon == null ||
      e.dstLat == null
    ) {
      return;
    }
    const miles = greatCircleMiles(e.srcLon, e.srcLat, e.dstLon, e.dstLat);
    if (!els.editorDistance.value.trim() || e.distanceAuto) {
      els.editorDistance.value = String(miles);
      e.distanceAuto = true;
    }
    if (!els.editorDuration.value.trim() || e.durationAuto) {
      els.editorDuration.value = gcDurationString(miles);
      e.durationAuto = true;
    }
  }

  // Leading airline code of a flight number, e.g. "JQ123" -> "JQ".
  function flightNumberAirlineCode(number) {
    const m = /^\s*([A-Za-z]{2,3})/.exec(number || "");
    return m ? m[1].toUpperCase() : "";
  }

  function handleFlightNumberInput() {
    clearTimeout(state.editor.numberTimer);
    state.editor.numberTimer = setTimeout(lookupAirlineFromNumber, 300);
  }

  // Resolve the airline from the flight-number prefix (e.g. JQ -> Jetstar) and
  // fill the airline field, unless the user picked one by hand.
  async function lookupAirlineFromNumber() {
    const e = state.editor;
    // Only flights use IATA/ICAO airline codes; other modes have no such code.
    if (e.mode !== "F") return;
    const code = flightNumberAirlineCode(els.editorNumber.value);
    if (code.length < 2) return;
    const manual = !e.airlineAuto && els.editorAirline.value.trim() !== "";
    if (manual) return;
    if (code === e.lastNumberCode && e.alid) return;

    let items = [];
    try {
      items = JSON.parse(
        await post(API.AUTOCOMPLETE, {
          searchType: "airline",
          searchText: code,
          mode: e.mode,
          quick: "true",
        })
      );
    } catch (err) {
      items = [];
    }
    // The number may have changed while the request was in flight.
    if (flightNumberAirlineCode(els.editorNumber.value) !== code) return;

    if (!items || !items.length) {
      if (e.airlineAuto) {
        e.alid = "";
        e.airlineName = "";
        els.editorAirline.value = "";
        e.airlineAuto = false;
      }
      return;
    }

    e.alid = String(items[0].value || "");
    e.airlineName = items[0].label || "";
    els.editorAirline.value = items[0].label || "";
    e.airlineAuto = true;
    e.lastNumberCode = code;
    clearAirlineError();
  }

  function markAirlineError() {
    els.editorAirline.classList.add("input--invalid");
  }

  function clearAirlineError() {
    els.editorAirline.classList.remove("input--invalid");
  }

  function showEditorError(msg) {
    els.editorError.textContent = msg;
    els.editorError.hidden = false;
  }

  function hideEditorError() {
    els.editorError.hidden = true;
    els.editorError.textContent = "";
  }

  function renderEditorRoute() {
    const src = state.editor.srcCode;
    const dst = state.editor.dstCode;
    if (src && dst) {
      els.editorRoute.textContent = "✈ " + src + " → " + dst;
    } else if (src || dst) {
      els.editorRoute.textContent = "✈ " + (src || "?") + " → " + (dst || "?");
    } else {
      els.editorRoute.textContent = "";
    }
  }

  function setEditorMode(mode) {
    if (state.editor.mode !== mode) {
      // Airlines/operators are mode-scoped, so a stored selection no longer applies.
      state.editor.alid = "";
      state.editor.airlineName = "";
      state.editor.airlineAuto = false;
      state.editor.lastNumberCode = "";
      els.editorAirline.value = "";
      clearAirlineError();
      hideSuggestions("airline");
    }
    state.editor.mode = mode;
    document.querySelectorAll(".segmented__btn").forEach(function (b) {
      b.classList.toggle("is-active", b.dataset.mode === mode);
    });
  }

  function openFlightEditor(fid) {
    const f = fid
      ? state.data.flights.find(function (x) {
          return String(x.fid) === String(fid);
        })
      : null;

    // Adding a flight opens the flight list in the lower pane behind the sheet.
    if (!f && desktopAvailable()) openLowerPane("flights");

    state.editor.fid = f ? String(f.fid) : null;
    state.editor.srcApid = f ? f.srcApid : "";
    state.editor.srcCode = f ? f.srcCode : "";
    state.editor.dstApid = f ? f.dstApid : "";
    state.editor.dstCode = f ? f.dstCode : "";
    state.editor.alid = f ? f.alid : "";
    state.editor.airlineName = f ? airlineName(f) : "";
    state.editor.airlineAuto = false;
    state.editor.lastNumberCode = "";
    state.editor.mode = f ? f.mode || "F" : "F";
    state.editor.distanceAuto = false;
    state.editor.durationAuto = false;
    clearTimeout(state.editor.numberTimer);

    // Keep coordinates for the prefilled endpoints so editing just one airport
    // can still recompute distance/duration.
    const srcCoords = f ? airportCoords(f.srcApid) : null;
    const dstCoords = f ? airportCoords(f.dstApid) : null;
    state.editor.srcLon = srcCoords ? srcCoords.lon : null;
    state.editor.srcLat = srcCoords ? srcCoords.lat : null;
    state.editor.dstLon = dstCoords ? dstCoords.lon : null;
    state.editor.dstLat = dstCoords ? dstCoords.lat : null;

    els.editorTitle.textContent = f ? "Edit flight" : "Add flight";
    els.editorFrom.value = f ? f.srcCode : "";
    els.editorTo.value = f ? f.dstCode : "";
    els.editorDate.value = f ? f.date : todayISO();
    els.editorTime.value = f && f.srcTime ? f.srcTime.slice(0, 5) : "";
    els.editorNumber.value = f ? f.code || "" : "";
    els.editorAirline.value = f ? airlineName(f) : "";
    els.editorPlane.value = f ? f.plane || "" : "";
    els.editorSeat.value = f ? f.seat || "" : "";
    els.editorSeatType.value = f ? f.seatType || "" : "";
    els.editorClass.value = f ? f.class || "" : "";
    els.editorReason.value = f ? f.reason || "" : "";

    // The API stores distance in miles; convert the read-back value if the
    // user's profile displays kilometres.
    const displayUnit =
      (state.data.stats && state.data.stats.distance_unit) || "mi";
    let distance = f ? num(f.distance) : 0;
    if (displayUnit === "km") distance = distance / KM_PER_MILE;
    els.editorDistance.value =
      f && distance ? String(Math.round(distance)) : "";
    els.editorDuration.value = f ? f.duration || "" : "";
    // Treat prefilled estimates as auto values, so changing an endpoint in an
    // edit recomputes them (a hand edit clears the flag again).
    state.editor.distanceAuto = !!(f && distance);
    state.editor.durationAuto = !!(f && f.duration);
    els.editorRegistration.value = f ? f.registration || "" : "";
    els.editorNote.value = f ? f.note || "" : "";

    setEditorMode(state.editor.mode);
    renderEditorRoute();
    hideAllSuggestions();
    clearAirlineError();
    hideEditorError();

    // Delete is only meaningful for an existing entry.
    els.editorDelete.hidden = !f;
    els.editorDelete.disabled = false;
    setDeleteArmed(false);

    els.editorBackdrop.hidden = false;
    els.editor.hidden = false;
    setTimeout(function () {
      els.editorFrom.focus();
    }, 60);
  }

  function closeFlightEditor() {
    els.editor.hidden = true;
    els.editorBackdrop.hidden = true;
    clearTimeout(state.editor.numberTimer);
    setDeleteArmed(false);
    hideAllSuggestions();
  }

  function hideSuggestions(field) {
    const cfg = AUTO[field];
    cfg.list.hidden = true;
    cfg.list.textContent = "";
  }

  function hideAllSuggestions() {
    Object.keys(AUTO).forEach(hideSuggestions);
  }

  function scheduleAutocomplete(field) {
    const cfg = AUTO[field];
    clearTimeout(cfg.timer);
    cfg.timer = setTimeout(function () {
      fetchAutocomplete(field);
    }, 250);
  }

  async function fetchAutocomplete(field) {
    const cfg = AUTO[field];
    const text = cfg.input.value.trim();
    if (text.length < 2) {
      hideSuggestions(field);
      return;
    }

    const req = ++cfg.seq;
    const params = {
      searchType: cfg.type,
      searchText: text,
      quick: "false",
    };
    // Airlines are scoped to the currently selected travel mode.
    if (cfg.type === "airline") params.mode = state.editor.mode;

    let items = [];
    try {
      items = JSON.parse(await post(API.AUTOCOMPLETE, params));
    } catch (e) {
      items = [];
    }
    if (req !== cfg.seq) return;
    renderSuggestions(field, items || []);
  }

  function renderSuggestions(field, items) {
    const cfg = AUTO[field];
    const list = cfg.list;
    list.textContent = "";

    if (!items.length) {
      list.appendChild(
        el("div", { class: "autocomplete__empty", text: "No matches" })
      );
      list.hidden = false;
      return;
    }

    items.forEach(function (item) {
      list.appendChild(
        el(
          "button",
          {
            class: "autocomplete__item",
            type: "button",
            onclick: function () {
              selectAutocomplete(field, item);
            },
          },
          el("span", {
            class: "autocomplete__item--main",
            text: item.label || item.value || "",
          })
        )
      );
    });
    list.hidden = false;
  }

  function selectAutocomplete(field, item) {
    const cfg = AUTO[field];
    if (field === "from" || field === "to") {
      // value format: CODE:apid:x:y:timezone:dst
      const parts = String(item.value || "").split(":");
      const code = parts[0] || "";
      const apid = parts[1] || "";
      const lon = num(parts[2]);
      const lat = num(parts[3]);
      if (field === "from") {
        state.editor.srcApid = apid;
        state.editor.srcCode = code;
        state.editor.srcLon = lon;
        state.editor.srcLat = lat;
      } else {
        state.editor.dstApid = apid;
        state.editor.dstCode = code;
        state.editor.dstLon = lon;
        state.editor.dstLat = lat;
      }
      cfg.input.value = item.label || code;
    } else if (field === "airline") {
      state.editor.alid = String(item.value || "");
      state.editor.airlineName = item.label || "";
      state.editor.airlineAuto = false;
      cfg.input.value = item.label || "";
      clearAirlineError();
    } else if (field === "plane") {
      // submit.php matches/creates planes by name, so the label is enough.
      cfg.input.value = item.label || item.value || "";
    }
    hideSuggestions(field);
    renderEditorRoute();
    if (field === "from" || field === "to") maybeAutoFillDistance();
  }

  function handleAutocompleteInput(field) {
    // Typing replaces any previously selected value with free text, which we
    // only accept once the user picks a suggestion (airports/airlines).
    if (field === "from") {
      state.editor.srcApid = "";
      state.editor.srcCode = "";
      state.editor.srcLon = null;
      state.editor.srcLat = null;
    } else if (field === "to") {
      state.editor.dstApid = "";
      state.editor.dstCode = "";
      state.editor.dstLon = null;
      state.editor.dstLat = null;
    } else if (field === "airline") {
      state.editor.alid = "";
      state.editor.airlineName = "";
      // A hand-typed airline should no longer be overwritten from the number.
      state.editor.airlineAuto = false;
      clearAirlineError();
    }
    renderEditorRoute();
    scheduleAutocomplete(field);
  }

  async function saveFlight() {
    hideEditorError();
    if (!state.editor.srcApid || !state.editor.dstApid) {
      showEditorError("Select both From and To airports.");
      return;
    }
    const date = els.editorDate.value.trim();
    if (!date) {
      showEditorError("Enter a date.");
      return;
    }

    // An airline typed but not selected from the suggestions is unknown; refuse
    // to save rather than silently logging it as "Unknown".
    const airlineText = els.editorAirline.value.trim();
    if (airlineText && (!state.editor.alid || state.editor.alid === "0")) {
      markAirlineError();
      showEditorError(
        "Unknown airline. Pick one from the suggestions or clear the field."
      );
      els.editorAirline.focus();
      return;
    }
    clearAirlineError();

    const params = {
      param: state.editor.fid ? "EDIT" : "ADD",
      fid: state.editor.fid || "",
      src_apid: state.editor.srcApid,
      dst_apid: state.editor.dstApid,
      src_date: date,
      src_time: els.editorTime.value.trim(),
      mode: state.editor.mode,
      number: els.editorNumber.value.trim(),
      alid: state.editor.alid || "",
      plane: els.editorPlane.value.trim(),
      seat: els.editorSeat.value.trim(),
      type: els.editorSeatType.value,
      class: els.editorClass.value,
      reason: els.editorReason.value,
      distance: els.editorDistance.value.trim(),
      duration: els.editorDuration.value.trim(),
      registration: els.editorRegistration.value.trim(),
      note: els.editorNote.value,
      trid: "NULL",
    };

    const submitBtn = document.querySelector(
      "#flight-editor-form .btn--primary"
    );
    if (submitBtn) submitBtn.disabled = true;

    let text;
    try {
      text = await post(API.SUBMIT, params);
    } catch (e) {
      if (submitBtn) submitBtn.disabled = false;
      showEditorError("Could not save. Try again.");
      return;
    }
    if (submitBtn) submitBtn.disabled = false;

    // submit.php returns "1;Added." / "2;Edited." on success and "0;…" or
    // "Error;…" on failure.
    if (/^[12];/.test(text || "")) {
      closeFlightEditor();
      toast(state.editor.fid ? "Flight updated." : "Flight added.");
      state.airportFilter = null;
      await loadAll();
    } else {
      showEditorError(parseError(text) || "Could not save.");
    }
  }

  // Deleting is a two-step action: the first tap arms it so a stray tap in the
  // editor footer cannot remove a flight, the second tap deletes.
  function setDeleteArmed(armed) {
    clearTimeout(state.editor.deleteTimer);
    state.editor.deleteArmed = armed;
    state.editor.deleteTimer = null;
    els.editorDelete.classList.toggle("is-armed", armed);
    els.editorDelete.textContent = armed ? "Confirm delete" : "Delete";
    if (armed) {
      state.editor.deleteTimer = setTimeout(function () {
        setDeleteArmed(false);
      }, 4000);
    }
  }

  async function deleteFlight() {
    if (!state.editor.fid) return;
    if (!state.editor.deleteArmed) {
      setDeleteArmed(true);
      return;
    }

    clearTimeout(state.editor.deleteTimer);
    state.editor.deleteTimer = null;
    state.editor.deleteArmed = false;
    els.editorDelete.disabled = true;
    hideEditorError();

    let text;
    try {
      text = await post(API.SUBMIT, {
        param: "DELETE",
        fid: state.editor.fid,
        mode: state.editor.mode,
      });
    } catch (e) {
      els.editorDelete.disabled = false;
      setDeleteArmed(false);
      showEditorError("Could not delete. Try again.");
      return;
    }
    els.editorDelete.disabled = false;

    // submit.php returns "100;…" for a successful delete, "0;…" or "Error;…"
    // otherwise.
    if (/^100;/.test(text || "")) {
      const label = MODE_NAMES[state.editor.mode] || "Entry";
      closeFlightEditor();
      toast(label + " deleted.");
      state.airportFilter = null;
      await loadAll();
    } else {
      setDeleteArmed(false);
      showEditorError(parseError(text) || "Could not delete.");
    }
  }

  // --------------------------------------------------------------------------
  // Navigation
  // --------------------------------------------------------------------------
  function desktopAvailable() {
    return desktopQuery.matches;
  }

  function ensureMapReady() {
    if (state.mapInitialized) return true;
    if (typeof ol === "undefined" || typeof OpenFlights.Maps === "undefined") {
      return false;
    }
    initMap();
    return true;
  }

  function renderDesktop() {
    const desktop = desktopAvailable();
    document.body.classList.toggle("desktop-layout", desktop);
    renderSidebarAccount();

    if (!desktop) {
      els.desktopLower.classList.remove("is-open");
      document.body.classList.remove("desktop-lower-expanded");
      return;
    }

    const lower = state.desktopLower;
    const expanded = !!lower && state.desktopLowerExpanded;
    els.desktopLower.classList.toggle("is-open", !!lower);
    document.body.classList.toggle("desktop-lower-expanded", expanded);
    els.desktopLowerExpand.setAttribute(
      "aria-pressed",
      expanded ? "true" : "false"
    );
    const expandLabel = expanded ? "Restore the map" : "Expand lower pane";
    els.desktopLowerExpand.setAttribute("aria-label", expandLabel);
    els.desktopLowerExpand.setAttribute("title", expandLabel);
    els.paneViews.flights.classList.toggle("is-active", lower === "flights");
    els.paneViews.overview.classList.toggle("is-active", lower === "overview");
    els.desktopLowerTabs.forEach(function (tab) {
      const active = tab.dataset.lower === lower;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });

    const wasInitialized = state.mapInitialized;
    if (ensureMapReady() && !wasInitialized) {
      map.updateSize();
      drawMap();
    }
    requestAnimationFrame(function () {
      if (map) map.updateSize();
    });
  }

  function openLowerPane(view) {
    if (!desktopAvailable()) return;
    if (view !== "flights" && view !== "overview") return;
    state.desktopLower = view;
    state.currentView = view;
    renderDesktop();
  }

  function closeLowerPane() {
    if (!desktopAvailable()) return;
    state.desktopLower = null;
    state.desktopLowerExpanded = false;
    state.currentView = "map";
    renderDesktop();
  }

  function toggleLowerExpand() {
    if (!desktopAvailable() || !state.desktopLower) return;
    state.desktopLowerExpanded = !state.desktopLowerExpanded;
    renderDesktop();
  }

  function showView(view) {
    if (desktopAvailable()) {
      if (view === "flights" || view === "overview") {
        openLowerPane(view);
      } else {
        closeLowerPane();
      }
      return;
    }

    // Small screens keep the tabbed, single-view layout.
    renderDesktop();

    document.querySelectorAll(".view").forEach(function (v) {
      v.classList.toggle("is-active", v.id === "view-" + view);
    });
    document.querySelectorAll(".tabbar__tab").forEach(function (t) {
      const active = t.dataset.view === view;
      t.classList.toggle("is-active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
    state.currentView = view;
    updateFab();

    // Switching tabs always collapses the filter pane.
    setFilterPanelOpen(false);
    updateFilterToggle();

    // The popup/chooser live on the map, so they make no sense once it is hidden.
    if (view !== "map") {
      closeAirportPopup(true);
      closeAirportChooser(false);
    }

    if (view === "map") {
      const wasInitialized = state.mapInitialized;
      if (ensureMapReady()) {
        if (!wasInitialized) {
          map.updateSize();
          drawMap();
        }
      } else {
        const container = document.getElementById("map");
        if (container) {
          container.innerHTML = "";
          container.appendChild(
            el("div", {
              class: "empty",
              text: "The map library could not be loaded.",
            })
          );
        }
      }
      requestAnimationFrame(function () {
        if (map) map.updateSize();
      });
    }
  }

  // --------------------------------------------------------------------------
  // User context (demo / login)
  // --------------------------------------------------------------------------
  const ELITE_META = {
    S: {
      name: "silver",
      src: "/img/elite-chip-silver.svg",
      alt: "Silver Elite",
      label: "Silver Elite",
      note: "No full-page ads.",
      title: "Silver Elite — no full-page ads",
    },
    G: {
      name: "gold",
      src: "/img/elite-chip-gold.svg",
      alt: "Gold Elite",
      label: "Gold Elite",
      note: "No ads at all. Thanks for your support.",
      title: "Gold Elite — thanks for your support",
    },
    P: {
      name: "platinum",
      src: "/img/elite-chip-platinum.svg",
      alt: "Platinum Elite",
      label: "Platinum Elite",
      note: "No ads and priority support. Thanks for your support.",
      title: "Platinum Elite — thanks for your support",
    },
    X: {
      name: "warning",
      src: "/img/icon-warning.png",
      alt: "Account warning",
      label: "Account warning",
      note: "Your free account has over 100 flights! We're glad you're enjoying OpenFlights, but please consider donating to support the site and unlock features.",
      title: "Free account over 100 flights — consider supporting OpenFlights",
    },
  };

  // Silver/Gold/Platinum are paid tiers; the Donate call to action only makes
  // sense for everyone else (free accounts and the over-100-flights warning).
  const ELITE_TIERS = { S: true, G: true, P: true };
  function isEliteLevel(code) {
    return ELITE_TIERS[code] === true;
  }

  // Guest passwords are a Gold/Platinum feature (matching legacy settings).
  function isGoldPlus(code) {
    return code === "G" || code === "P";
  }

  function eliteChip(code) {
    const meta = ELITE_META[code];
    if (!meta) return null;
    return el("img", {
      class: "elite-chip elite-chip--" + meta.name,
      src: meta.src,
      alt: meta.alt,
      title: meta.title,
      width: 18,
      height: 18,
    });
  }

  function renderSidebarAccount() {
    const self = state.mode === "self";
    document.body.classList.toggle("is-desktop-signed-out", !self);
    if (els.sidebarAccountStatus) {
      els.sidebarAccountStatus.hidden = self;
      if (state.mode === "user") {
        els.sidebarAccountStatus.textContent =
          "Viewing " + state.username + "'s flight log.";
      } else {
        els.sidebarAccountStatus.textContent =
          "Not signed in — showing demo data.";
      }
    }
    if (els.sidebarSignup) els.sidebarSignup.hidden = self;
    [els.sidebarAddFlight, els.sidebarImport].forEach(function (btn) {
      if (btn) btn.hidden = !self;
    });
    if (els.loginForm) els.loginForm.hidden = self;
  }

  function renderUserChip() {
    const self = state.mode === "self";
    els.userChip.textContent = "";
    els.userChip.appendChild(
      el("span", {
        class: "chip__label",
        text: self ? state.username || "Me" : "Login",
      })
    );
    const chip = eliteChip(state.selfElite);
    if (chip) els.userChip.appendChild(chip);
    els.userChip.classList.toggle("chip--self", self);
    els.userChip.classList.toggle("chip--login", !self);
    renderSidebarAccount();
    syncAds();
    updateFab();
    if (!els.sheet.hidden) renderSheetStatus();
  }

  // Advertising is owned by ads.js: this only forwards the state it needs.
  function syncAds() {
    if (typeof window.OpenFlightsAds === "undefined") return;
    window.OpenFlightsAds.setElite(state.selfElite || "");
    window.OpenFlightsAds.refresh();
    // Mounting or removing the banner changes the workspace height.
    requestAnimationFrame(function () {
      if (map && state.mapInitialized) map.updateSize();
    });
  }

  // On desktop adding a flight lives in the sidebar control panel; the FAB is
  // only for the small-screen tab layout.
  function updateFab() {
    if (desktopAvailable()) {
      els.addFlight.hidden = true;
      return;
    }
    const visible =
      state.currentView === "map" || state.currentView === "flights";
    els.addFlight.hidden = !(state.mode === "self" && visible);
  }

  function renderYearSelect() {
    const sel = els.yearSelect;
    sel.textContent = "";
    sel.appendChild(new Option("All years", "0"));
    let found = !state.year || state.year === "0";
    state.data.years.forEach(function (y) {
      sel.appendChild(new Option(y.label, y.year));
      if (y.year === state.year) found = true;
    });
    if (!found) {
      // The chosen year isn't in the new list (e.g. a newly selected carrier
      // didn't fly then); clear it and reload with the stale filter removed.
      state.year = "0";
      sel.value = "0";
      return false;
    }
    sel.value = state.year || "0";
    return true;
  }

  function renderModeSelect() {
    const sel = els.modeSelect;
    sel.textContent = "";
    sel.appendChild(new Option("All modes", "0"));
    let found = !state.modeFilter || state.modeFilter === "0";
    state.data.modes.forEach(function (m) {
      sel.appendChild(
        new Option(m.label || MODE_NAMES[m.code] || m.code, m.code)
      );
      if (m.code === state.modeFilter) found = true;
    });
    if (!found) {
      state.modeFilter = "0";
      sel.value = "0";
      return false;
    }
    sel.value = state.modeFilter || "0";
    return true;
  }

  function renderClassSelect() {
    const sel = els.classSelect;
    sel.textContent = "";
    sel.appendChild(new Option("All classes", "0"));
    let found = !state.class || state.class === "0";
    state.data.classes.forEach(function (c) {
      sel.appendChild(
        new Option(c.label || CLASS_NAMES[c.code] || c.code, c.code)
      );
      if (c.code === state.class) found = true;
    });
    if (!found) {
      state.class = "0";
      sel.value = "0";
      return false;
    }
    sel.value = state.class || "0";
    return true;
  }

  function activeFilterCount() {
    let count = 0;
    if (state.year && state.year !== "0") count++;
    if (state.carrier && state.carrier !== "0") count++;
    if (state.modeFilter && state.modeFilter !== "0") count++;
    if (state.class && state.class !== "0") count++;
    return count;
  }

  function setFilterPanelOpen(open) {
    els.filterPanel.hidden = !open;
    els.filterPanel.style.display = open ? "grid" : "none";
    els.filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function updateFilterToggle() {
    const count = activeFilterCount();
    els.filterToggle.textContent = count ? "Filter (" + count + ")" : "Filter";
    els.filterToggle.classList.toggle("is-active", count > 0);
    els.filterToggle.setAttribute(
      "aria-expanded",
      els.filterPanel.hidden ? "false" : "true"
    );
  }

  function renderCarrierSelect() {
    const sel = els.carrierSelect;
    sel.textContent = "";
    sel.appendChild(new Option("All carriers", "0"));
    let found = !state.carrier || state.carrier === "0";
    state.data.airlines.forEach(function (a) {
      sel.appendChild(new Option(a.name || a.alid, a.alid));
      if (a.alid === state.carrier) found = true;
    });
    if (!found) {
      // The chosen carrier didn't fly during the selected year; clear it so
      // the map and flights aren't filtered by a carrier missing from the list.
      state.carrier = "0";
      sel.value = "0";
      return false;
    }
    sel.value = state.carrier || "0";
    return true;
  }

  function setAuthMode(mode) {
    state.authMode = mode === "signup" ? "signup" : "login";
    if (!els.sheet.hidden) renderSheetStatus();
    else renderAuthMode();
  }

  function renderAuthMode() {
    const loggedIn = state.mode === "self";
    const signup = !loggedIn && state.authMode === "signup";
    els.loginForm.hidden = loggedIn || signup;
    els.signupForm.hidden = loggedIn || !signup;
  }

  function openSheet(mode) {
    if (els.profileGuestpw) els.profileGuestpw.value = "";
    clearLoginError();
    state.authMode = mode === "signup" ? "signup" : "login";
    renderSheetStatus();
    els.sheet.hidden = false;
    els.sheetBackdrop.hidden = false;
  }

  function clearLoginError() {
    if (!els.loginError) return;
    els.loginError.hidden = true;
    els.loginErrorMessage.textContent = "";
  }

  function showLoginError(message) {
    if (!els.loginError) return;
    els.loginErrorMessage.textContent = message;
    els.loginError.hidden = false;
  }

  function showResetPasswordMessage(message, isError) {
    if (!els.resetpwMessage) return;
    els.resetpwMessage.textContent = message;
    els.resetpwMessage.classList.toggle("is-error", !!isError);
    els.resetpwMessage.hidden = false;
  }

  function openResetPassword() {
    if (!els.resetpwSheet) return;
    els.resetpwEmail.value = "";
    els.resetpwMessage.textContent = "";
    els.resetpwMessage.classList.remove("is-error");
    els.resetpwMessage.hidden = true;
    els.resetpwSheet.hidden = false;
    els.resetpwBackdrop.hidden = false;
    els.resetpwEmail.focus();
  }

  function closeResetPassword() {
    if (!els.resetpwSheet) return;
    els.resetpwSheet.hidden = true;
    els.resetpwBackdrop.hidden = true;
  }

  function parseResetPasswordMessage(text) {
    try {
      const doc = new DOMParser().parseFromString(text, "text/html");
      const paragraph = doc.querySelector("#contexthelp p");
      if (paragraph && paragraph.textContent.trim()) {
        return paragraph.textContent.replace(/\s+/g, " ").trim();
      }
    } catch (e) {
      // Fall through to plain text stripping.
    }
    return stripHtml(text).trim() || "Could not request a password reset.";
  }

  async function requestPasswordReset() {
    const email = els.resetpwEmail.value.trim();
    if (!email) {
      showResetPasswordMessage("Enter your e-mail address.", true);
      els.resetpwEmail.focus();
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      showResetPasswordMessage(
        'Invalid e-mail address, it should be "user@example.domain"',
        true
      );
      els.resetpwEmail.focus();
      return;
    }

    const submitBtn = els.resetpwForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    let text = "";
    try {
      text = await post(API.RESETPW, { email: email });
    } catch (e) {
      if (submitBtn) submitBtn.disabled = false;
      showResetPasswordMessage(
        "Could not reach the server. Try again later.",
        true
      );
      return;
    }
    if (submitBtn) submitBtn.disabled = false;
    const message = parseResetPasswordMessage(text);
    showResetPasswordMessage(message, !/mailed to/i.test(message));
  }

  // The Import flights control has one deterministic entry point: wait for a
  // pending status check, then open the TripIt listing only when the account is
  // configured and linked. Otherwise it falls back to the account dialog.
  async function openImportFlights() {
    if (state.mode !== "self") {
      openSheet();
      return;
    }
    if (!state.tripit.checked) {
      await refreshTripitStatus(false);
    }
    const t = state.tripit;
    if (state.mode === "self" && t.checked && t.configured && t.linked) {
      openTripitSheet();
    } else {
      openSheet();
    }
  }

  function closeSheet() {
    els.sheet.hidden = true;
    els.sheetBackdrop.hidden = true;
  }

  function currentFlightCount() {
    return parseInt(state.data.mapStats && state.data.mapStats.count, 10) || 0;
  }

  function shouldPromptDonate() {
    if (state.mode !== "self") return false;
    if (state.selfElite === "X") return true;
    if (isEliteLevel(state.selfElite)) return false;
    return currentFlightCount() >= 100;
  }

  function openDonatePrompt() {
    if (!els.donatePrompt) return;
    els.donatePrompt.hidden = false;
    els.donatePromptBackdrop.hidden = false;
  }

  function closeDonatePrompt() {
    if (!els.donatePrompt) return;
    els.donatePrompt.hidden = true;
    els.donatePromptBackdrop.hidden = true;
  }

  function openGuestPasswordPrompt(retry) {
    if (!els.guestpwSheet) return;
    els.guestpwStatus.textContent = retry
      ? "Incorrect guest password. Try again."
      : "This user's flight log is password-protected. Enter the guest password to view it.";
    els.guestpwStatus.classList.toggle("is-error", !!retry);
    els.guestpwInput.value = "";
    els.guestpwSheet.hidden = false;
    els.guestpwBackdrop.hidden = false;
    els.guestpwInput.focus();
  }

  function closeGuestPasswordPrompt() {
    if (!els.guestpwSheet) return;
    els.guestpwSheet.hidden = true;
    els.guestpwBackdrop.hidden = true;
  }

  function cancelGuestPasswordPrompt() {
    closeGuestPasswordPrompt();
    if (state.mode === "user") {
      showError("This user's flights are password-protected.");
    }
  }

  function renderSheetStatus() {
    const loggedIn = state.mode === "self";
    els.sheetTitle.textContent = loggedIn
      ? "Account"
      : state.authMode === "signup"
      ? "Sign up"
      : "Login";

    renderAuthMode();
    els.logoutBtn.hidden = !loggedIn;
    const actions = els.logoutBtn.closest(".sheet__section--actions");
    if (actions) actions.hidden = !loggedIn;
    els.donateBtn.hidden = !loggedIn || isEliteLevel(state.selfElite);
    renderSheetElite(loggedIn);
    renderSheetUnits(loggedIn);
    renderSheetProfile(loggedIn);
    renderTripitSection();
    if (loggedIn) ensureTripitStatus();
  }

  function selectedProfilePrivacy() {
    const selected = els.profilePrivacy.find(function (input) {
      return input.checked;
    });
    return selected ? selected.value : "";
  }

  function profileUrl() {
    return (
      "https://openflights.org/user/" + encodeURIComponent(state.username || "")
    );
  }

  function updateProfileLink() {
    if (!els.profileLink) return;
    const selected = selectedProfilePrivacy();
    const show = state.mode === "self" && !!selected && selected !== "private";
    els.profileLink.hidden = !show;
    if (!show) return;
    const url = profileUrl();
    els.profileLinkAnchor.href = url;
    els.profileLinkAnchor.textContent = url.replace(/^https?:\/\//, "");
  }

  function syncProfileOptionState() {
    if (!els.profileGuestpwField) return;
    const gold = isGoldPlus(state.selfElite);
    els.profileGuestpwField.hidden = !(
      gold && selectedProfilePrivacy() === "guests"
    );
    updateProfileLink();
  }

  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    if (!ok) throw new Error("Copy failed");
  }

  async function copyProfileLink() {
    const url = profileUrl();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        fallbackCopy(url);
      }
      toast("Profile link copied.");
    } catch (e) {
      try {
        fallbackCopy(url);
        toast("Profile link copied.");
      } catch (e2) {
        toast("Could not copy the profile link.");
      }
    }
  }

  function selectedUnits() {
    const selected = els.profileUnits.find(function (input) {
      return input.checked;
    });
    return selected ? selected.value : "";
  }

  function currentUnitsCode() {
    return state.data.stats && state.data.stats.distance_unit === "km"
      ? "K"
      : "M";
  }

  function renderSheetUnits(loggedIn) {
    if (!els.sheetUnits) return;
    els.sheetUnits.hidden = !loggedIn;
    if (!loggedIn) {
      state.unitsBaseline = "";
      return;
    }
    const units = currentUnitsCode();
    state.unitsBaseline = units;
    els.profileUnits.forEach(function (input) {
      input.checked = input.value === units;
    });
  }

  function isSheetDirty() {
    if (state.mode !== "self") return false;
    const selected = selectedProfilePrivacy();
    if (selected !== state.profileBaseline) return true;
    if (selected === "guests" && !!els.profileGuestpw.value) return true;
    return selectedUnits() !== state.unitsBaseline;
  }

  function updateSheetActions() {
    const dirty = isSheetDirty();
    if (els.sheetSave) els.sheetSave.hidden = !dirty;
    if (els.sheetDone) {
      els.sheetDone.textContent = dirty ? "Cancel changes" : "Close";
    }
  }

  function sheetSettingChanged() {
    syncProfileOptionState();
    updateSheetActions();
  }

  function renderSheetProfile(loggedIn) {
    if (!els.sheetProfile) return;
    els.sheetProfile.hidden = !loggedIn;
    if (!loggedIn) {
      state.profileBaseline = "";
      updateSheetActions();
      return;
    }

    const mapStats = state.data.mapStats || {};
    const publicValue = mapStats.profilePublic || "";
    let privacy = "";
    if (publicValue === "N") {
      privacy = mapStats.guestpwSet ? "guests" : "private";
    } else if (publicValue === "Y") {
      privacy = "public";
    } else if (publicValue === "O") {
      privacy = "open";
    }
    state.profileBaseline = privacy;
    els.profilePrivacy.forEach(function (input) {
      input.checked = input.value === privacy;
    });

    const gold = isGoldPlus(state.selfElite);
    if (els.profileGuestsRadio) els.profileGuestsRadio.disabled = !gold;
    if (els.profileOptionGuests) {
      els.profileOptionGuests.classList.toggle("is-locked", !gold);
    }
    if (els.profileGuestsLock) els.profileGuestsLock.hidden = gold;
    if (els.profileGuestsNote) els.profileGuestsNote.hidden = gold;

    const guestpwSet = !!mapStats.guestpwSet;
    if (els.profileGuestpwHint) {
      els.profileGuestpwHint.textContent = guestpwSet
        ? "A guest password is set. Leave this empty to keep it, or enter a new one to replace it."
        : "Visitors will need this password to view your flight log.";
    }
    syncProfileOptionState();
    updateSheetActions();
  }

  async function saveProfileVisibility() {
    if (state.mode !== "self") return;
    const selected = selectedProfilePrivacy();
    if (!selected) {
      toast("Choose a profile visibility.");
      return;
    }

    const mapStats = state.data.mapStats || {};
    const units = selectedUnits();
    if (units !== "M" && units !== "K") {
      toast("Choose distance units.");
      return;
    }
    const params = { type: "EDIT", units: units };
    if (selected === "guests") {
      params.privacy = "N";
      if (!isGoldPlus(state.selfElite)) {
        if (!mapStats.guestpwSet) {
          toast("Guest passwords are a Gold Elite feature.");
          return;
        }
        // Keep the existing guest password for an account that still has one.
      } else if (els.profileGuestpw.value) {
        params.guestpw = MD5(
          els.profileGuestpw.value + state.username.toLowerCase()
        );
      } else if (!mapStats.guestpwSet) {
        toast("Enter a guest password.");
        els.profileGuestpw.focus();
        return;
      }
    } else if (selected === "private") {
      params.privacy = "N";
      params.guestpw = "";
    } else if (selected === "public") {
      params.privacy = "Y";
      params.guestpw = "";
    } else if (selected === "open") {
      params.privacy = "O";
      params.guestpw = "";
    } else {
      toast("Choose a profile visibility.");
      return;
    }

    els.sheetSave.disabled = true;
    let text = "";
    try {
      text = await post(API.SETTINGS, params);
    } catch (e) {
      els.sheetSave.disabled = false;
      toast("Could not save profile visibility.");
      return;
    }
    els.sheetSave.disabled = false;

    if (text.indexOf("2;") === 0) {
      els.profileGuestpw.value = "";
      state.profileBaseline = selected;
      state.unitsBaseline = units;
      closeSheet();
      toast("Settings updated.");
      await loadAll();
    } else {
      toast(parseError(text));
    }
  }

  // Larger version of the header badge, shown in the account sheet. The bar
  // also hosts the Donate call to action, so free accounts (which have no
  // elite badge) still see it with a simple "Free account" label.
  function renderSheetElite(loggedIn) {
    if (!loggedIn) {
      els.sheetElite.hidden = true;
      return;
    }
    const meta = ELITE_META[state.selfElite];
    const showDonate = !isEliteLevel(state.selfElite);
    els.sheetElite.hidden = !meta && !showDonate;
    els.sheetEliteIcon.hidden = !meta;
    els.sheetEliteName.textContent = meta ? meta.label : "Free account";
    els.sheetEliteNote.textContent = meta ? meta.note : "";
    if (meta) {
      els.sheetEliteIcon.src = meta.src;
      els.sheetEliteIcon.alt = meta.alt;
      els.sheetEliteIcon.title = meta.title;
    } else {
      els.sheetEliteIcon.removeAttribute("src");
      els.sheetEliteIcon.alt = "";
      els.sheetEliteIcon.title = "";
    }
  }

  // --------------------------------------------------------------------------
  // TripIt import
  // --------------------------------------------------------------------------
  function resetTripitState() {
    const t = state.tripit;
    t.checked = false;
    t.configured = false;
    t.linked = false;
    t.needsRelink = false;
    t.checking = false;
    t.statusPromise = null;
    t.lastChecked = 0;
    t.past = false;
    t.page = 1;
    t.maxPage = 1;
    t.trips = [];
    t.displayName = "";
    t.profilePending = false;
    t.profileLoading = false;
    t.dirty = false;
    t.loading = false;
    t.busy = false;
    closeTripitSheet();
    renderTripitSection();
  }

  function tripitTripsLink(text) {
    return el("a", {
      href: "https://www.tripit.com/app/trips",
      target: "_blank",
      rel: "noopener",
      text: text,
    });
  }

  function renderTripitSection() {
    if (!els.sheetTripit) return;
    const t = state.tripit;
    const show = state.mode === "self" && t.checked && t.configured;
    els.sheetTripit.hidden = !show;
    if (!show) return;

    els.tripitLinked.hidden = !t.linked;
    els.tripitUnlinked.hidden = t.linked;
    els.tripitCopy.textContent = "";
    if (t.needsRelink) {
      els.tripitCopy.textContent =
        "Your TripIt link expired. Connect again to keep importing.";
    } else if (t.linked) {
      if (t.displayName) {
        els.tripitCopy.appendChild(document.createTextNode("Connected as "));
        els.tripitCopy.appendChild(tripitTripsLink(t.displayName));
      } else {
        els.tripitCopy.appendChild(tripitTripsLink("Connected"));
      }
      els.tripitCopy.appendChild(document.createTextNode("."));
    } else {
      els.tripitCopy.textContent =
        "Link your TripIt account to import flights from TripIt.";
    }
  }

  function ensureTripitStatus() {
    if (state.mode !== "self") {
      renderTripitSection();
      return;
    }
    if (!state.tripit.checked && !state.tripit.checking) {
      refreshTripitStatus(false);
    }
  }

  async function refreshTripitStatus(force) {
    if (state.mode !== "self") {
      renderTripitSection();
      return;
    }
    const t = state.tripit;
    const now = Date.now();
    if (t.checking) return t.statusPromise || undefined;
    if (!force && t.checked) return;
    if (force && now - t.lastChecked < 4000) {
      return t.statusPromise || undefined;
    }

    t.checking = true;
    t.lastChecked = now;
    const run = (async function () {
      try {
        const res = await fetch(API.TRIPIT_STATUS, {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        t.configured = !!data.configured;
        t.needsRelink = !!data.needs_relink;
        t.linked = !!data.linked && !t.needsRelink;
        t.displayName =
          t.linked && typeof data.display_name === "string"
            ? data.display_name.trim()
            : "";
        t.profilePending = t.linked && !!data.profile_pending && !t.displayName;
        t.checked = true;
        if (!t.linked) {
          t.displayName = "";
          t.profilePending = false;
          closeTripitSheet();
        }
      } catch (e) {
        t.checked = false;
        t.configured = false;
        t.linked = false;
        t.needsRelink = false;
        t.displayName = "";
        t.profilePending = false;
      } finally {
        t.checking = false;
        t.statusPromise = null;
        renderTripitSection();
        if (t.linked && !t.displayName && t.profilePending) {
          loadTripitProfile();
        }
      }
    })();
    t.statusPromise = run;
    return run;
  }

  async function loadTripitProfile() {
    const t = state.tripit;
    if (
      state.mode !== "self" ||
      !t.linked ||
      t.displayName ||
      t.profileLoading ||
      !t.profilePending
    ) {
      return;
    }

    t.profileLoading = true;
    try {
      const res = await fetch(API.TRIPIT_PROFILE, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.needs_relink) {
        t.linked = false;
        t.needsRelink = true;
        t.displayName = "";
        t.profilePending = false;
        closeTripitSheet();
        return;
      }
      if (data.configured === false || data.linked === false) {
        t.linked = false;
        t.displayName = "";
        t.profilePending = false;
        closeTripitSheet();
        return;
      }
      t.displayName =
        typeof data.display_name === "string" ? data.display_name.trim() : "";
      t.profilePending = !!data.profile_pending && !t.displayName;
    } catch (e) {
      // Keep the generic "Connected" fallback and let the server's attempt
      // timestamp prevent a retry storm.
    } finally {
      t.profileLoading = false;
      renderTripitSection();
    }
  }

  function tripitReturnPath() {
    return window.location.pathname + window.location.search;
  }

  function connectTripit() {
    const url =
      "/php/tripit_rendezvous_start.php?return=" +
      encodeURIComponent(tripitReturnPath());
    const tab = window.open(url, "_blank", "noopener");
    if (tab) tab.opener = null;
    toast("Finish connecting TripIt in the new tab.");
  }

  async function unlinkTripit() {
    if (state.tripit.busy) return;
    state.tripit.busy = true;
    els.tripitUnlink.disabled = true;
    try {
      const text = await post(API.TRIPIT_STATUS, { action: "unlink" });
      const data = JSON.parse(text);
      if (!data.ok) throw new Error(data.message || "Could not disconnect.");
      state.tripit.linked = false;
      state.tripit.needsRelink = false;
      state.tripit.trips = [];
      closeTripitSheet();
      toast("TripIt disconnected.");
    } catch (e) {
      toast(stripHtml(e.message || "Could not disconnect TripIt."));
    } finally {
      state.tripit.busy = false;
      els.tripitUnlink.disabled = false;
      renderTripitSection();
    }
  }

  function openTripitSheet() {
    if (state.mode !== "self" || !state.tripit.linked) return;
    // The account sheet is only the entry point; the import sheet replaces it.
    closeSheet();
    state.tripit.past = false;
    state.tripit.page = 1;
    state.tripit.maxPage = 1;
    state.tripit.trips = [];
    updateTripitTabs();
    updateTripitPager();
    els.tripitSheet.hidden = false;
    els.tripitBackdrop.hidden = false;
    loadTripitListing();
  }

  function closeTripitSheet() {
    if (!els.tripitSheet) return;
    const wasOpen = !els.tripitSheet.hidden;
    els.tripitSheet.hidden = true;
    els.tripitBackdrop.hidden = true;
    // Imports update the listing locally. Refresh the map, flight list and
    // stats once when the import sheet closes, not after every flight.
    if (wasOpen && state.tripit.dirty) {
      state.tripit.dirty = false;
      loadAll();
    }
  }

  function updateTripitTabs() {
    const past = state.tripit.past;
    els.tripitFuture.classList.toggle("is-active", !past);
    els.tripitPast.classList.toggle("is-active", past);
    els.tripitFuture.setAttribute("aria-selected", past ? "false" : "true");
    els.tripitPast.setAttribute("aria-selected", past ? "true" : "false");
  }

  function setTripitPeriod(past) {
    if (state.tripit.past === past) return;
    state.tripit.past = past;
    state.tripit.page = 1;
    // Reset immediately so a slow response from the other tab cannot leave its
    // page count on screen while this tab loads.
    state.tripit.maxPage = 1;
    state.tripit.trips = [];
    updateTripitTabs();
    updateTripitPager();
    loadTripitListing();
  }

  function setTripitMessage(msg, error) {
    els.tripitMessage.hidden = !msg;
    els.tripitMessage.textContent = msg || "";
    els.tripitMessage.classList.toggle("is-error", !!error);
  }

  async function loadTripitListing() {
    const seq = ++state.tripit.loadSeq;
    state.tripit.loading = true;
    setTripitMessage("Loading TripIt trips…");
    els.tripitList.textContent = "";
    try {
      const url =
        API.TRIPIT_IMPORT +
        "?past=" +
        (state.tripit.past ? "1" : "0") +
        "&page=" +
        state.tripit.page;
      const res = await fetch(url, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (seq !== state.tripit.loadSeq) return;
      if (res.status === 401) {
        closeTripitSheet();
        toast("Please log in again to import from TripIt.");
        return;
      }
      const data = await res.json();
      if (seq !== state.tripit.loadSeq) return;
      if (data.configured === false) {
        state.tripit.configured = false;
        state.tripit.checked = true;
        closeTripitSheet();
        renderTripitSection();
        return;
      }
      if (data.needs_relink) {
        state.tripit.linked = false;
        state.tripit.needsRelink = true;
        closeTripitSheet();
        renderTripitSection();
        toast("Reconnect TripIt to continue importing.");
        return;
      }
      if (data.linked === false) {
        state.tripit.linked = false;
        closeTripitSheet();
        renderTripitSection();
        return;
      }
      if (!data.ok) {
        setTripitMessage(data.message || "Could not load TripIt trips.", true);
        return;
      }

      state.tripit.linked = true;
      state.tripit.page = data.page || 1;
      state.tripit.maxPage = data.max_page || 1;
      state.tripit.trips = Array.isArray(data.trips) ? data.trips : [];
      setTripitMessage("");
      renderTripitListings();
    } catch (e) {
      if (seq !== state.tripit.loadSeq) return;
      setTripitMessage("Could not load TripIt trips. Try again.", true);
    } finally {
      if (seq === state.tripit.loadSeq) {
        state.tripit.loading = false;
      }
    }
  }

  function updateTripitPager() {
    const show = state.tripit.maxPage > 1;
    els.tripitPager.hidden = !show;
    if (!show) {
      els.tripitPageLabel.textContent = "";
      return;
    }
    els.tripitPageLabel.textContent =
      "Page " + state.tripit.page + " of " + state.tripit.maxPage;
    els.tripitPrev.disabled = state.tripit.page <= 1;
    els.tripitNext.disabled = state.tripit.page >= state.tripit.maxPage;
  }

  function tripitPage(delta) {
    const next = state.tripit.page + delta;
    if (next < 1 || next > state.tripit.maxPage) return;
    state.tripit.page = next;
    // Update the label and arrow state before the request resolves; the list is
    // cleared by loadTripitListing() anyway.
    updateTripitPager();
    loadTripitListing();
  }

  function renderTripitListings() {
    els.tripitList.textContent = "";
    updateTripitPager();
    if (!state.tripit.trips.length) {
      els.tripitList.appendChild(
        el("p", { class: "empty", text: "No trips on this page." })
      );
      return;
    }
    state.tripit.trips.forEach(function (trip) {
      els.tripitList.appendChild(tripitTripCard(trip));
    });
  }

  function tripitImportable(segment) {
    return !!(segment && segment.valid && !segment.duplicate);
  }

  function tripitTripCard(trip) {
    const segments = Array.isArray(trip.segments) ? trip.segments : [];
    const importable = segments.filter(tripitImportable);
    const card = el("article", { class: "tripit-trip" });
    const header = el("div", { class: "tripit-trip__header" });
    const text = el("div", {}, [
      el("div", {
        class: "tripit-trip__title",
        text: trip.name || "Trip",
      }),
      el("div", {
        class: "tripit-trip__meta",
        text: trip.start_date || "",
      }),
    ]);
    header.appendChild(text);

    if (importable.length) {
      const actions = el("div", { class: "tripit-trip__actions" });
      const button = el("button", {
        class: "btn btn--white",
        type: "button",
        text: "Import all",
      });
      button.addEventListener("click", function () {
        importTripitSegments(importable, button);
      });
      actions.appendChild(button);
      header.appendChild(actions);
    }

    card.appendChild(header);
    if (!segments.length) {
      card.appendChild(
        el("div", { class: "tripit-segment" }, [
          el("div", {
            class: "tripit-segment__meta",
            text: "No flight segments in this trip.",
          }),
        ])
      );
    }
    segments.forEach(function (segment) {
      card.appendChild(tripitSegmentRow(segment));
    });
    return card;
  }

  function tripitSegmentRow(segment) {
    const imported = !!segment.duplicate && !segment.ambiguous;
    const row = el("div", {
      class: "tripit-segment" + (imported ? " is-imported" : ""),
      "data-segment-id": segment.id || "",
    });
    const main = el("div", { class: "tripit-segment__main" });
    const route = (segment.src_code || "?") + " → " + (segment.dst_code || "?");
    main.appendChild(
      el("div", {
        class: "tripit-segment__route",
        text: route + (segment.number ? " · " + segment.number : ""),
      })
    );

    const meta = [];
    if (segment.date) {
      meta.push(segment.date + (segment.time ? " " + segment.time : ""));
    }
    if (segment.duration) meta.push(segment.duration);
    if (segment.airline) meta.push(segment.airline);
    if (segment.plane) meta.push(segment.plane);
    if (segment.class) meta.push(CLASS_NAMES[segment.class] || segment.class);
    if (segment.pax) meta.push(segment.pax);
    main.appendChild(
      el("div", { class: "tripit-segment__meta", text: meta.join(" · ") })
    );

    const status = el("div", { class: "tripit-segment__status" });
    if (!segment.valid) {
      status.textContent = "Cannot import: unknown airport or date.";
    } else if (segment.duplicate && segment.ambiguous) {
      status.textContent = "Matches more than one logged flight; not imported.";
    }
    main.appendChild(status);
    row.appendChild(main);

    const action = el("div", { class: "tripit-segment__action" });
    const canImport = tripitImportable(segment);
    const button = el("button", {
      class: "btn btn--white",
      type: "button",
      text: segment.duplicate ? "Imported" : "Import",
    });
    button.disabled = !canImport || state.tripit.busy;
    if (canImport) {
      button.addEventListener("click", function () {
        importTripitSegments([segment], button);
      });
    }
    action.appendChild(button);
    row.appendChild(action);
    return row;
  }

  function tripitSegmentNode(segmentId) {
    const safe = String(segmentId || "").replace(/[^0-9A-Za-z_-]/g, "");
    if (!safe) return null;
    return els.tripitList.querySelector('[data-segment-id="' + safe + '"]');
  }

  function tripitImportParams(segment) {
    return {
      param: "ADD",
      mode: "F",
      src_date: segment.date || "",
      src_time: segment.time || "",
      duration: segment.duration || "",
      src_apid: segment.src_apid == null ? "" : String(segment.src_apid),
      dst_apid: segment.dst_apid == null ? "" : String(segment.dst_apid),
      number: segment.number || "",
      alid: segment.alid == null ? "" : String(segment.alid),
      plane: segment.plane || "",
      class: segment.class || "Y",
      reason: "B",
      tripit_segment_id: segment.id || "",
      tripit_trip_id: segment.trip_id || "",
    };
  }

  async function importTripitSegments(segments, button) {
    const candidates = segments.filter(tripitImportable);
    if (state.tripit.busy || !candidates.length) return;
    state.tripit.busy = true;
    if (button) {
      button.disabled = true;
      button.textContent = "Importing…";
    }

    let added = 0;
    const errors = [];
    for (const segment of candidates) {
      const row = tripitSegmentNode(segment.id);
      const status = row ? row.querySelector(".tripit-segment__status") : null;
      if (status) {
        status.textContent = "Importing…";
        status.classList.remove("is-error", "is-ok");
      }

      try {
        const text = await post(API.SUBMIT, tripitImportParams(segment));
        if (/^1;/.test(text)) {
          added++;
          segment.duplicate = true;
          segment.ambiguous = false;
          if (status) {
            status.textContent = "Imported.";
            status.classList.add("is-ok");
          }
          const rowButton = row ? row.querySelector("button") : null;
          if (rowButton) {
            rowButton.disabled = true;
            rowButton.textContent = "Imported";
          }
        } else {
          const message = parseError(text) || "Could not import.";
          errors.push(message);
          if (status) {
            status.textContent = message;
            status.classList.add("is-error");
          }
        }
      } catch (e) {
        const message = "Could not import. Try again.";
        errors.push(message);
        if (status) {
          status.textContent = message;
          status.classList.add("is-error");
        }
      }
    }

    state.tripit.busy = false;
    if (button) {
      button.disabled = false;
      button.textContent = button.closest(".tripit-trip__actions")
        ? "Import all"
        : "Import";
    }
    if (added) {
      state.tripit.dirty = true;
      toast(
        added === 1 ? "Imported 1 flight." : "Imported " + added + " flights."
      );
      // Re-render from the updated local state: imported rows are disabled and
      // a trip-level "Import all" disappears when nothing importable remains.
      renderTripitListings();
    }
    if (errors.length) toast(errors[0]);
  }

  function consumeTripitReturn() {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("tripit");
    if (!status) return;
    const reason = params.get("reason");

    params.delete("tripit");
    params.delete("reason");
    const query = params.toString();
    const clean =
      window.location.pathname +
      (query ? "?" + query : "") +
      window.location.hash;
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, "", clean);
    }

    if (status === "linked") {
      state.tripit.checked = false;
      state.tripit.lastChecked = 0;
      toast("TripIt connected.");
      refreshTripitStatus(true);
    } else if (status === "error") {
      let message = "Could not connect TripIt.";
      if (reason === "denied") {
        message = "TripIt access was not granted.";
      } else if (reason === "session") {
        message = "The TripIt connection expired. Try again.";
      } else if (reason === "unavailable") {
        message = "Could not reach TripIt. Try again later.";
      }
      toast(message);
    }
  }

  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("is-visible");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      els.toast.classList.remove("is-visible");
    }, 3200);
  }

  async function login(username, password) {
    clearLoginError();
    const name = (username || "").trim();
    const pw = password || "";
    if (!name || !pw) {
      toast("Enter username and password.");
      return;
    }
    if (!state.challenge) {
      // Establish a session and obtain a challenge string first.
      await loadAll();
    }
    if (!state.challenge) {
      toast("Could not start a session.");
      return;
    }

    const hash = MD5(state.challenge + MD5(pw + name.toLowerCase()));
    const legacyHash = MD5(state.challenge + MD5(pw + name));

    let resp = null;
    try {
      const text = await post(API.LOGIN, {
        name: name,
        pw: hash,
        lpw: legacyHash,
        challenge: state.challenge,
      });
      resp = JSON.parse(text);
    } catch (e) {
      resp = null;
    }

    if (resp && (resp.status === 1 || resp.status === 2)) {
      state.mode = "self";
      state.username = resp.name || name;
      state.selfElite = resp.elite || "";
      state.guestpw = "";
      state.year = "0";
      state.carrier = "0";
      state.modeFilter = "0";
      state.class = "0";
      state.airportFilter = null;
      els.yearSelect.value = "0";
      els.carrierSelect.value = "0";
      els.modeSelect.value = "0";
      els.classSelect.value = "0";
      closeSheet();
      resetTripitState();
      toast("Logged in as " + state.username + ".");
      await loadAll();
      // Free accounts over the flight limit (and the legacy "X" warning
      // level) get a dedicated donation prompt as soon as they sign in.
      // Check after loadAll() because map.php re-reads elite and the count.
      if (shouldPromptDonate()) {
        openDonatePrompt();
      }
    } else {
      let msg =
        resp && resp.message ? stripHtml(resp.message) : "Login failed.";
      if (/^Login failed\./i.test(msg)) msg = "Login failed.";
      showLoginError(msg);
    }
  }

  async function signup() {
    const name = els.signupUsername.value.trim();
    const pw = els.signupPassword.value;
    const pw2 = els.signupPassword2.value;
    const email = els.signupEmail.value.trim();
    if (!name) {
      toast("Enter a username.");
      els.signupUsername.focus();
      return;
    }
    if (!pw) {
      toast("Enter a password.");
      els.signupPassword.focus();
      return;
    }
    if (pw !== pw2) {
      toast("Your passwords don't match, please try again.");
      els.signupPassword2.focus();
      return;
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast('Invalid e-mail address, it should be "user@example.domain"');
      els.signupEmail.focus();
      return;
    }

    const submitBtn = els.signupForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    let text = "";
    try {
      text = await post(API.SETTINGS, {
        type: "NEW",
        name: name,
        pw: MD5(pw + name.toLowerCase()),
        email: email,
        privacy: "Y",
        editor: "B",
        locale: "en_US",
        units: "M",
      });
    } catch (e) {
      if (submitBtn) submitBtn.disabled = false;
      toast("Could not create the account. Try again.");
      return;
    }
    if (submitBtn) submitBtn.disabled = false;

    if (text.indexOf("1;") !== 0) {
      toast(parseError(text) || "Could not create the account.");
      return;
    }

    // settings.php logs new accounts in immediately.
    state.mode = "self";
    state.username = name;
    state.selfElite = "";
    state.guestpw = "";
    state.year = "0";
    state.carrier = "0";
    state.modeFilter = "0";
    state.class = "0";
    state.airportFilter = null;
    els.yearSelect.value = "0";
    els.carrierSelect.value = "0";
    els.modeSelect.value = "0";
    els.classSelect.value = "0";
    els.signupUsername.value = "";
    els.signupPassword.value = "";
    els.signupPassword2.value = "";
    els.signupEmail.value = "";
    closeSheet();
    resetTripitState();
    toast("Account created. You are now logged in.");
    await loadAll();
  }

  async function logout() {
    try {
      await post(API.LOGOUT, {});
    } catch (e) {
      // Ignore; still reset local state.
    }
    state.mode = "demo";
    state.username = "";
    state.selfElite = "";
    state.viewedElite = "";
    state.guestpw = "";
    state.year = "0";
    state.carrier = "0";
    state.modeFilter = "0";
    state.class = "0";
    state.airportFilter = null;
    els.yearSelect.value = "0";
    els.classSelect.value = "0";
    closeSheet();
    resetTripitState();
    toast("Logged out.");
    await loadAll();
  }

  // --------------------------------------------------------------------------
  // Wiring
  // --------------------------------------------------------------------------
  function wireEvents() {
    document.querySelectorAll(".tabbar__tab").forEach(function (t) {
      t.addEventListener("click", function () {
        showView(t.dataset.view);
      });
    });

    // Shared lower-pane tab bar and close button (desktop only).
    els.desktopLowerTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        openLowerPane(tab.dataset.lower);
      });
    });
    els.desktopLowerClose.addEventListener("click", closeLowerPane);
    els.desktopLowerExpand.addEventListener("click", toggleLowerExpand);

    // Sidebar controls (desktop only).
    els.sidebarLoginBtn.addEventListener("click", function () {
      openSheet("login");
    });
    els.sidebarSignup.addEventListener("click", function () {
      openSheet("signup");
    });
    els.sidebarOverviewBtn.addEventListener("click", function () {
      openLowerPane("overview");
    });
    els.sidebarFlightsBtn.addEventListener("click", function () {
      openLowerPane("flights");
    });
    els.sidebarAddFlight.addEventListener("click", function () {
      openFlightEditor(null);
    });
    els.sidebarImport.addEventListener("click", openImportFlights);

    // Re-layout when the window crosses the desktop breakpoint.
    function handleDesktopChange() {
      closeAirportPopup(true);
      closeAirportChooser(true);
      ensureChooserInBody();
      if (desktopAvailable()) {
        state.desktopLowerExpanded = false;
        state.desktopLower =
          state.currentView === "flights" || state.currentView === "overview"
            ? state.currentView
            : null;
        state.currentView = state.desktopLower || "map";
        renderDesktop();
      } else {
        const chosen =
          state.desktopLower === "flights" || state.desktopLower === "overview"
            ? state.desktopLower
            : state.currentView === "flights" ||
              state.currentView === "overview"
            ? state.currentView
            : "map";
        state.desktopLower = null;
        state.desktopLowerExpanded = false;
        state.currentView = chosen;
        showView(chosen);
      }
      syncAds();
      updateFab();
    }
    if (typeof desktopQuery.addEventListener === "function") {
      desktopQuery.addEventListener("change", handleDesktopChange);
    } else if (typeof desktopQuery.addListener === "function") {
      desktopQuery.addListener(handleDesktopChange);
    }

    // Keep the map sized correctly when the browser is resized, a tablet is
    // rotated, or a hidden tab becomes visible again.
    let resizePending = false;
    window.addEventListener("resize", function () {
      if (resizePending) return;
      resizePending = true;
      requestAnimationFrame(function () {
        resizePending = false;
        if (map && state.mapInitialized) {
          map.updateSize();
        }
        syncAds();
        updateFab();
      });
    });

    els.userChip.addEventListener("click", openSheet);
    els.sheetClose.addEventListener("click", closeSheet);
    els.sheetDone.addEventListener("click", function () {
      if (state.mode === "self") {
        els.profileGuestpw.value = "";
        renderSheetUnits(true);
        renderSheetProfile(true);
      }
      closeSheet();
    });
    els.sheetBackdrop.addEventListener("click", closeSheet);
    els.sheetSave.addEventListener("click", saveProfileVisibility);
    els.profileLinkCopy.addEventListener("click", copyProfileLink);
    els.profilePrivacy.forEach(function (input) {
      input.addEventListener("change", sheetSettingChanged);
    });
    els.profileUnits.forEach(function (input) {
      input.addEventListener("change", sheetSettingChanged);
    });
    els.profileGuestpw.addEventListener("input", sheetSettingChanged);

    els.guestpwClose.addEventListener("click", cancelGuestPasswordPrompt);
    els.guestpwBackdrop.addEventListener("click", cancelGuestPasswordPrompt);

    els.donatePromptClose.addEventListener("click", closeDonatePrompt);
    els.donatePromptDismiss.addEventListener("click", closeDonatePrompt);
    els.donatePromptBackdrop.addEventListener("click", closeDonatePrompt);
    els.donatePromptLink.addEventListener("click", closeDonatePrompt);
    els.guestpwForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const value = els.guestpwInput.value;
      if (!value) {
        toast("Enter the guest password.");
        return;
      }
      state.guestpw = MD5(value + state.username.toLowerCase());
      closeGuestPasswordPrompt();
      await loadAll();
    });

    els.tripitConnect.addEventListener("click", connectTripit);
    els.tripitOpen.addEventListener("click", openTripitSheet);
    els.tripitUnlink.addEventListener("click", unlinkTripit);
    els.tripitClose.addEventListener("click", closeTripitSheet);
    els.tripitBackdrop.addEventListener("click", closeTripitSheet);
    els.tripitFuture.addEventListener("click", function () {
      setTripitPeriod(false);
    });
    els.tripitPast.addEventListener("click", function () {
      setTripitPeriod(true);
    });
    els.tripitPrev.addEventListener("click", function () {
      tripitPage(-1);
    });
    els.tripitNext.addEventListener("click", function () {
      tripitPage(1);
    });

    // The OAuth callback finishes in another tab. Re-check when this window
    // regains focus or becomes visible; refreshTripitStatus() throttles itself.
    let tripitFocusTimer = null;
    function scheduleTripitStatusCheck() {
      if (state.mode !== "self") return;
      clearTimeout(tripitFocusTimer);
      tripitFocusTimer = setTimeout(function () {
        refreshTripitStatus(true);
      }, 250);
    }
    window.addEventListener("focus", scheduleTripitStatusCheck);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) scheduleTripitStatusCheck();
    });

    els.chooserClose.addEventListener("click", function () {
      closeAirportChooser(true);
    });
    els.chooserBackdrop.addEventListener("click", function () {
      closeAirportChooser(true);
    });
    els.chooserZoom.addEventListener("click", zoomToCluster);

    // Clicks inside the chooser must not reach the document-level handler that
    // dismisses the airport popup (the row click opens that popup).
    ["click", "mousedown", "touchstart", "touchend"].forEach(function (type) {
      els.chooser.addEventListener(
        type,
        function (evt) {
          evt.stopPropagation();
        },
        false
      );
    });

    els.loginForm.addEventListener("submit", function (e) {
      e.preventDefault();
      login(els.loginUsername.value, els.loginPassword.value);
    });
    els.loginSignupBtn.addEventListener("click", function () {
      clearLoginError();
      setAuthMode("signup");
    });
    els.loginResetLink.addEventListener("click", function (e) {
      e.preventDefault();
      openResetPassword();
    });
    els.resetpwClose.addEventListener("click", closeResetPassword);
    els.resetpwBackdrop.addEventListener("click", closeResetPassword);
    els.resetpwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      requestPasswordReset();
    });
    els.signupForm.addEventListener("submit", function (e) {
      e.preventDefault();
      signup();
    });
    els.logoutBtn.addEventListener("click", logout);

    els.filterToggle.addEventListener("click", function () {
      setFilterPanelOpen(els.filterPanel.hidden);
      updateFilterToggle();
    });

    function collapseFilters() {
      setFilterPanelOpen(false);
    }

    els.clearFilters.addEventListener("click", function () {
      state.year = "0";
      state.carrier = "0";
      state.modeFilter = "0";
      state.class = "0";
      collapseFilters();
      updateFilterToggle();
      loadAll();
    });

    els.yearSelect.addEventListener("change", function () {
      state.year = els.yearSelect.value;
      collapseFilters();
      loadAll();
    });

    els.carrierSelect.addEventListener("change", function () {
      state.carrier = els.carrierSelect.value;
      collapseFilters();
      loadAll();
    });

    els.modeSelect.addEventListener("change", function () {
      state.modeFilter = els.modeSelect.value;
      collapseFilters();
      loadAll();
    });

    els.classSelect.addEventListener("change", function () {
      state.class = els.classSelect.value;
      collapseFilters();
      loadAll();
    });

    els.airportFilterClear.addEventListener("click", function () {
      state.airportFilter = null;
      renderFlightList();
    });

    // Tapping outside the map or popup also dismisses the airport popup.
    document.addEventListener("click", function (evt) {
      if (!airportPopupVisible || !airportPopupElement) return;
      if (airportPopupElement.contains(evt.target)) return;
      const mapEl = document.getElementById("map");
      if (mapEl && mapEl.contains(evt.target)) return;
      closeAirportPopup(true);
    });

    els.flightSearch.addEventListener("input", function () {
      state.flightsQuery = els.flightSearch.value;
      renderFlightList();
    });
    els.flightSort.addEventListener("change", function () {
      applyFlightSort(els.flightSort.value, state.flightSortDir);
    });
    els.flightSortDir.addEventListener("click", toggleFlightSortDirection);

    // Flight editor
    Object.keys(MODE_NAMES).forEach(function (m) {
      els.editorMode.appendChild(
        el("button", {
          class: "segmented__btn",
          type: "button",
          "data-mode": m,
          text: MODE_NAMES[m],
          onclick: function () {
            setEditorMode(m);
          },
        })
      );
    });

    els.addFlight.addEventListener("click", function () {
      openFlightEditor(null);
    });
    els.editorClose.addEventListener("click", closeFlightEditor);
    els.editorCancel.addEventListener("click", closeFlightEditor);
    els.editorDelete.addEventListener("click", deleteFlight);
    els.editorBackdrop.addEventListener("click", closeFlightEditor);
    els.editorForm.addEventListener("submit", function (e) {
      e.preventDefault();
      saveFlight();
    });

    Object.keys(AUTO).forEach(function (field) {
      AUTO[field].input.addEventListener("input", function () {
        handleAutocompleteInput(field);
      });
    });

    // Flight number drives the airline; distance/duration stop auto-filling
    // once the user edits them by hand.
    els.editorNumber.addEventListener("input", handleFlightNumberInput);
    els.editorDistance.addEventListener("input", function () {
      state.editor.distanceAuto = false;
    });
    els.editorDuration.addEventListener("input", function () {
      state.editor.durationAuto = false;
    });

    // Close any open suggestion list when tapping outside its field.
    document.addEventListener("click", function (evt) {
      Object.keys(AUTO).forEach(function (field) {
        const cfg = AUTO[field];
        if (
          !cfg.list.hidden &&
          !cfg.input.contains(evt.target) &&
          !cfg.list.contains(evt.target)
        ) {
          cfg.list.hidden = true;
        }
      });
    });
  }

  async function init() {
    applyUrlUser();
    wireEvents();
    syncFlightSortControls();
    // The map is the default tab; show it first so it initialises against a
    // visible, correctly-sized container, then load data (which redraws it).
    showView("map");
    await loadAll();
    consumeTripitReturn();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
