# TripIt import for mobile — implementation plan

_Status: **Phase 1 implemented** (link/unlink, JSON listing, in-app import,
`tripit_imported` mapping and backfill). **Phase 2 remains a plan.** Researched
2026-12-01 against the code in this tree and the official TripIt v1 /
Notification API docs._

Scope: the mobile client in `mobile/`, the PHP endpoints it calls under `php/`,
and the server-side infrastructure available to this install.

---

## Summary

- **Phase 1 (parity)** is a UI + JSON-listing job, not a new import engine. The
  write half already exists: `submit.php` accepts the exact `param=ADD` payload
  legacy uses. What is missing is a JSON view of the TripIt listing, a link-status
  check, and an Account-dialog section for logged-in users.
- **Phase 1 should also record which TripIt segment produced which flight.** A
  small `tripit_imported` table is the difference between a usable Phase 2 and a
  sync that re-adds flights the user deliberately deleted.
- **Phase 2 (automated imports)** should default to a **scheduled server-side
  pull using the existing cron mechanism** (`tools/nightly.sh` or a sibling
  cron entry), with `modified_since` deltas and a periodic full resync. There is
  no queue or worker in this stack; do not pretend otherwise.
- The **Notification API is viable but should be optional**. It requires a
  manually registered, app-wide HTTPS callback URL (email `api-support@tripit.com`),
  which does not work for arbitrary self-hosted installs, and it has no
  documented signature scheme. Use it as a freshness hint, not as the source of
  truth.
- **There is no published TripIt quota.** Status 409 (rate limited) is real but
  absent from the official status-code list; community reports put the failure
  point around ~16 create requests/minute. Design conservatively, measure, and
  never parallelise per-app calls blindly.

Recommended rollout: **1 → 2a (cron, opt-in, import-only) → optionally 2b
(notifications, updates/deletes)**.

---

## What exists today

### Legacy web flow

| Piece           | Where                                         | Notes                                                                                                                                                                                               |
| --------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OAuth start     | `php/tripit_rendezvous_start.php`             | Gets a request token, stores it in `$_SESSION["tripit_rendezvous"]`, redirects to `www.tripit.com/oauth/authorize` with `oauth_callback=https://<host>/php/tripit_link.php`.                        |
| OAuth callback  | `php/tripit_link.php`                         | Exchanges the request token for an access token, disables old rows, inserts a new `tripit_tokens` row, redirects to the listing page. Forces `$OF_SAMESITE_LAX = true` before starting the session. |
| Token storage   | `sql/create.sql:210-217`                      | `tripit_tokens(uid, auth_token, auth_token_secret, active)`; MyISAM, no primary key.                                                                                                                |
| Listing         | `php/tripit_list_trips.php`                   | Calls `list_trip` with `traveler=true`, `include_objects=true`, `past`, `page_num` (`:40-45`). Builds trip → segments from `$trips->AirObject` (`:80-105`).                                         |
| Segment mapping | `php/tripit_list_trips.php:175-530`           | `resolve_airport`, `resolve_airline` (prefers operating over marketing), `detect_class`, `is_duplicate_segment`, `display_segment`.                                                                 |
| Import write    | `js/tripit.js:18-34`, `php/submit.php:85-150` | Each segment is a form POST to `submit.php` with `param=ADD`, `mode=F`, dates, airports, flight number, airline, plane, class, reason.                                                              |
| Unlink          | `php/tripit_unlink.php`                       | Sets `active='N'` and redirects to the listing page.                                                                                                                                                |
| Config          | `php/secrets.php` (gitignored)                | `$tripit_app_id`, `$tripit_app_secret`; see `INSTALL:72-78`. Feature is optional; missing config must hide the entry point.                                                                         |

Known sharp edges in the legacy code:

1. `is_duplicate_segment()` (`php/tripit_list_trips.php:311-327`) takes a flight
   number but **does not use it**. It matches only the user, date, ordered
   airports and direction (`opp`). That is coarser than it looks: two flights on
   the same route on the same day are “duplicates”, including a same-day
   out-and-back. Keep this for parity, but do not build Phase 2 idempotency on it
   alone.
2. `resolve_airport()` / `resolve_airline()` return `htmlentities(...)` strings.
   That is fine for legacy HTML, but would double-escape names in a JSON API.
   The shared extraction layer must return raw values and let each renderer
   escape.
3. `handle_tripit_response()` (`php/tripit_common.php:54-74`) deactivates tokens
   on error `106.1` and redirects. It depends on `$_SESSION` and `header()`, so
   it cannot be reused from a CLI sync script.
4. `TripIt::_do_request()` sets `CURLOPT_SSL_VERIFYPEER` and
   `CURLOPT_SSL_VERIFYHOST` to `false` (`php/tripit_api.php:274-277`). Fix this
   before unattended syncing.

### Mobile today

- `mobile/app.js` has a single API map (`:22-30`) pointing at map/flights/stats/
  login/logout/autocomplete/submit. There is no TripIt endpoint.
- `saveFlight()` (`:2481-2553`) builds the same ADD/EDIT payload legacy uses and
  already handles `1;…` / `2;…` / `0;…`.
- The Account dialog is `#user-sheet` (`mobile/index.html:516-586`), populated by
  `renderSheetStatus()` (`mobile/app.js:3137-3150`). It already hides login-only
  vs. account-only sections based on `state.mode === "self"`.
- `post()` (`mobile/app.js:377-…`) uses same-origin fetch, so PHP session cookies
  are available to new JSON endpoints.

### Infrastructure reality

- `docker-compose.yml` has only `db` (MySQL 8.4) and `php8`. **No queue, worker,
  or cron container.**
- Production installs already run a nightly cron job: `tools/nightly.sh`, invoked
  from `tools/crontab.example` / `INSTALL:90-97`. That is the natural place for a
  scheduled sync, or a sibling cron entry.
- Tables are **MyISAM** (`sql/create.sql`), so there are no transactions and no
  foreign keys. Design for idempotent, per-row writes.

---

## Phase 1 — parity: link once, import on demand

**Goal:** a logged-in mobile user can connect their TripIt account once, then
review past/future trips and import individual segments or a whole trip, without
leaving the app. Match legacy semantics; do not silently improve them.

### Scope

In scope:

- Account-dialog entry point, visible only when `state.mode === "self"`.
- Link/unlink TripIt, with status reflected in the dialog.
- JSON listing of trips and flight segments, with duplicate/invalid state.
- Import one segment or all importable segments in a trip.
- Past/future toggle and page navigation.
- Clean hiding when TripIt is not configured on the server.

Out of scope:

- Non-flight segments (hotels, cars, rail). Legacy ignores them; match that.
- Editing TripIt data from OpenFlights.
- Notifications, background sync, or “keep in sync” (that is Phase 2).

### UX in the Account dialog

Add a `TripIt` section between the elite block and the actions, inside
`#user-sheet`. It has four states:

| State                 | What the user sees                                       |
| --------------------- | -------------------------------------------------------- |
| Server not configured | Nothing. Do not render the section at all.               |
| Not logged in         | Nothing. The section is tied to `state.mode === "self"`. |
| Logged in, not linked | Short explanation + **Connect TripIt** button.           |
| Logged in, linked     | “Connected as …” + **Import flights** + **Disconnect**.  |

Flow — connect:

1. User taps **Connect TripIt**.
2. The app opens `/php/tripit_rendezvous_start.php?return=<current app path>` in a
   new tab with `noopener`.
3. TripIt asks the user to authorize OpenFlights.
4. The callback (`tripit_link.php`) exchanges the token, stores it, and redirects
   back to the mobile app path (with a `?tripit=linked` marker, or `#account`).
5. The mobile app re-checks link status on `focus`/`visibilitychange` (throttled
   to one check per few seconds) and shows “TripIt connected.”

The OAuth round-trip cannot complete inside the SPA: TripIt redirects the
_browser_, not the fetch controller. A new tab is the honest model; do not try to
hide it in an iframe.

Flow — import:

1. User taps **Import flights**. Open a full-height sheet (`#tripit-sheet`) or a
   dedicated view; the Account sheet is too small for a trip list.
2. Load `GET /php/tripit_import.php?past=<0|1>&page=<n>`.
3. Render trips as cards, each with its segments. A segment shows date, route,
   flight number, airline, class and duration. Duplicates and invalid segments
   are visible but disabled with a short reason.
4. **Import** on a segment, **Import all** on the trip. Post accepted segments to
   the existing `API.SUBMIT`, then refresh the flight list/map.
5. Show per-segment status (`1;Added.`, `0;…`) rather than one global spinner.
6. After a successful import, refresh the listing so the imported segment is now
   marked duplicate/disabled.

Flow — disconnect:

- **Disconnect** calls a small JSON action (see below), then refreshes the status
  to “not linked.” Do not navigate the SPA to `tripit_unlink.php`; that page
  redirects to the legacy HTML listing.

### Server changes

#### 1. Extract shared segment logic

Create `php/tripit_segments.php` (session-free) and move/adapt the pure parts of
`tripit_list_trips.php` into it:

- `tripit_date_to_datetime()`
- `resolve_airport()` / `resolve_airline()` — return raw names, plus `apid`/`alid`.
- `detect_class()`
- `tripit_trip_segments($trips)` — build the trip → segments map from
  `$trips->AirObject` / `$ticket->Segment`.
- `tripit_segment_to_flight($segment, $uid)` — returns a normalised array:
  `src_date`, `src_time`, `duration`, `src_apid`, `dst_apid`, `number`, `alid`,
  `plane`, `class`, `valid`, `duplicate`, `tripit_segment_id`, `tripit_trip_id`.
- `tripit_is_duplicate($dbh, $uid, $date, $from, $to, $number)` — same query as
  `is_duplicate_segment()`, but takes `$uid` instead of reading `$_SESSION`.

Then update `tripit_list_trips.php` to include the shared file. Keep its
`display_segment()` HTML as the legacy renderer, but have it use the shared
resolution and duplicate functions. This is the key anti-drift move: the mobile
API, the legacy page, and the Phase 2 CLI must all classify a segment the same
way.

Be explicit about the timezone behaviour: `tripit_date_to_datetime()` currently
builds a `DateTime` from the TripIt `date` + `time` + `GMT<offset>`, then
returns a new `DateTime` from the same string. Preserve that output in Phase 1
rather than “fixing” timezones mid-migration.

#### 2. Configuration and status endpoint

Add `tripit_is_configured()` that returns false when `php/secrets.php` is absent
or the two variables are empty. `tripit_common.php` currently `require_once`s
`secrets.php` unconditionally, so the status endpoint must guard before
including it (or `tripit_common.php` must be made tolerant of a missing file).

`php/tripit_status.php`:

- `GET` → `{ "configured": true, "linked": false, "needs_relink": false }`
- `POST` with `action=unlink` → deactivate the user’s active tokens, return
  `{ "linked": false }`.

Requirements:

- Return `403`/`401` JSON for a missing session, not an HTML redirect.
- Never return `auth_token` or `auth_token_secret`.
- Only expose `linked` for the _current_ session user.
- If configured but the user has no active token, `linked: false`.

Using a POST action for unlink avoids a state-changing GET and avoids navigating
the SPA to the legacy redirect page.

#### 3. JSON listing endpoint

`GET /php/tripit_import.php?past=0&page=1`

- `past` defaults to `0` (future trips), matching `tripit_list_trips.php`.
- `page` defaults to `1`; clamp to `1..max_page`.
- Requires a session and an active link. If unlinked, return `linked: false`
  rather than redirecting.
- Calls `list_trip` with `traveler=true`, `include_objects=true`,
  `past=<0|1>`, `page_num=<page>`. Keep TripIt’s response as XML so the existing
  SimpleXML field access can be reused; the JSON conversion is _our_ response
  shape, not TripIt’s.
- Pagination is real: default `page_size` is 5 trips (25 objects). Return the
  TripIt `page_num` / `max_page` values.
- Calls `handle_tripit_response`-equivalent logic in JSON form:
  - `106.1` / HTTP 401 → deactivate tokens, return `needs_relink: true`.
  - HTTP 403 → “TripIt account not confirmed.”
  - HTTP 409 → `rate_limited: true`, retryable.
  - HTTP 5xx / network → `retryable: true`.
  - HTTP 404 → skip the object/trip and continue.

Example response:

```json
{
  "ok": true,
  "configured": true,
  "linked": true,
  "past": false,
  "page": 1,
  "max_page": 2,
  "trips": [
    {
      "id": "770827",
      "name": "SFO to Tokyo",
      "start_date": "2026-12-10",
      "url": "https://www.tripit.com/trip/show/id/770827",
      "segments": [
        {
          "id": "123456789",
          "trip_id": "770827",
          "date": "2026-12-10",
          "time": "11:30",
          "end_date": "2026-12-11",
          "end_time": "15:45",
          "duration": "11:15",
          "src_apid": 3372,
          "src_code": "SFO",
          "src_name": "San Francisco International Airport",
          "dst_apid": 2359,
          "dst_code": "HND",
          "dst_name": "Tokyo Haneda",
          "number": "UA875",
          "alid": 401,
          "airline": "United Airlines",
          "plane": "Boeing 777",
          "class": "Y",
          "valid": true,
          "duplicate": false,
          "pax": "Jane Doe"
        }
      ]
    }
  ],
  "error": null
}
```

Notes:

- `duplicate` is computed server-side with the same query as legacy.
- `valid` is false when either airport cannot be resolved or the start date is
  missing.
- Never send TripIt tokens; never proxy arbitrary TripIt URLs.
- `pax` is informational; the import still belongs to the session user, exactly
  as legacy does.

#### 4. Import action

**Phase 1, minimum (recommended first):** reuse `API.SUBMIT` exactly like
legacy. The client posts one segment at a time with the same fields as
`saveFlight()`:

```
param=ADD
mode=F
src_date=<YYYY-MM-DD>
src_time=<H:MM>
duration=<HH:MM>
src_apid=<apid>
dst_apid=<apid>
number=<operating or marketing flight number>
alid=<alid>
plane=<aircraft_display_name>
class=<Y|P|C|F>
reason=<B|L|C|O>
tripit_segment_id=<segment id>
tripit_trip_id=<trip id>
```

Add the two `tripit_*` fields to `submit.php`’s ADD branch. After the insert,
look up `lastInsertId()` and, when both IDs are numeric, insert a mapping row
(see the schema below). Unknown fields are ignored today, so this is backward
compatible.

Why this is enough for parity:

- It uses the endpoint mobile already writes through, so error parsing and
  session handling are already proven.
- `submit.php` already computes missing distance/duration from the airport pair,
  so the client does not have to.
- It matches legacy’s trust model: a logged-in user can only add flights to
  their own `uid`.

**Phase 1.5 hardening (optional, but do it before Phase 2):** add a server-side
bulk action, e.g. `POST /php/tripit_import.php` with
`action=import&past=…&page=…&segment_ids[]=…`. The endpoint re-fetches the same
TripIt page, filters to the requested segment IDs, re-checks duplicates at write
time, and inserts through a shared `add_flight()` function extracted from
`submit.php`. This removes the “listing said not duplicate, then a concurrent
insert landed first” race and gives one place to write the mapping. It also
avoids trusting client-supplied airport/airline IDs, although that is not a new
privilege boundary.

Do **not** build a client-side duplicate detector. It would drift from
`orderAirports()` and the existing row query immediately.

#### 5. OAuth callback return path

`tripit_rendezvous_start.php` should accept `return=<relative path>` and store it
in `$_SESSION["tripit_rendezvous"]["return"]`. `tripit_link.php` should redirect
there on success (and on handled failure, with a short reason code).

Validation rules for `return`:

- Must start with `/`.
- Must not start with `//` (protocol-relative).
- Reject anything containing a scheme or host. A simple allow-list of paths
  beginning `/mobile/` is even safer.
- Default to `/mobile/`.

Failure redirects should carry a whitelisted code (`tripit=error&reason=session`,
`reason=denied`, `reason=unavailable`) and never echo arbitrary TripIt text.

**SameSite warning:** `php/locale.php:2-8` starts the session with
`SameSite=Strict` unless `$OF_SAMESITE_LAX` is set. `tripit_link.php` sets it,
but that affects the cookie it sends, not whether the browser sent the Strict
cookie _to_ the callback. Before relying on the mobile link flow, verify the
callback actually sees `$_SESSION["uid"]` on a cross-site navigation from
tripit.com. If it does not, set `$OF_SAMESITE_LAX = true` in
`tripit_rendezvous_start.php` as well so the session cookie is reissued as Lax
before the user leaves the site. This is a real-browser check, not something to
assume.

#### 6. Unlink

Prefer the `POST /php/tripit_status.php` action above. If you keep
`tripit_unlink.php`, add the same validated `return` parameter so it does not
dump the user on the legacy desktop listing. Do not trigger it with a GET from
the SPA.

### Error and empty states

| Condition                         | Mobile behaviour                                                        |
| --------------------------------- | ----------------------------------------------------------------------- |
| Server not configured             | Hide the TripIt section entirely.                                       |
| Not linked                        | Show the Connect CTA.                                                   |
| Token invalid (`106.1` / 401)     | Show “Reconnect TripIt”; mark `needs_relink`; do not retry the listing. |
| Account not confirmed (403)       | Explain that the TripIt account must be confirmed by email.             |
| Rate limited (409)                | “TripIt is busy; try again in a minute.” No automatic retry storm.      |
| TripIt 5xx / network              | Retry button; keep the dialog open.                                     |
| No trips on this page             | Empty state with past/future toggle and page 1 link.                    |
| Trip has no flight segments       | “No flight segments in this trip.”                                      |
| Segment invalid (unknown airport) | Disabled with reason; do not offer Import.                              |
| Segment duplicate                 | Disabled and labelled “Already imported.”                               |
| Import returns `0;…`              | Show the server message inline; keep the segment enabled.               |
| Import returns `1;…`              | Mark imported immediately, then refresh the listing.                    |

### Security and privacy

- All endpoints require the existing PHP session; return JSON errors, not HTML.
- Never expose tokens to the client or logs.
- Keep the TripIt listing server-side; the client only receives normalised
  flight fields.
- Validate the `return` path to prevent an open redirect.
- The import action writes only to the session user’s `uid`; `submit.php` already
  enforces this for delete and scopes inserts by `$_SESSION["uid"]`.
- Fix `CURLOPT_SSL_VERIFYPEER`/`VERIFYHOST` before Phase 2, ideally before
  shipping Phase 1.
- Do not log full TripIt responses; they contain passenger names and itineraries.

### Tests

Add `test/mobile/tests/tripit.js` and register it in `test/mobile/run-tests.js`.
The suite is end-to-end against a running stack, so use Puppeteer request
interception (`page.setRequestInterception(true)` plus a `request` handler) to
serve canned responses for:

- `**/php/tripit_status.php` → configured/unconfigured, linked/unlinked.
- `**/php/tripit_import.php**` → a fixed trip/segment fixture, duplicate and
  invalid variants, a 409, and a `needs_relink` response.
- `**/php/submit.php` → `1;Added.` and `0;…` responses.

This keeps the tests hermetic and guarantees they never call `api.tripit.com`.
Cover at least:

1. Section hidden when logged out.
2. Section hidden when server reports `configured: false`.
3. Connect button opens the expected URL in a new tab (stub `window.open`).
4. Status re-check on focus updates linked state.
5. Listing renders trips/segments; duplicate and invalid rows are disabled.
6. Import posts the expected form fields, including `tripit_segment_id`.
7. Import-all only posts importable segments.
8. Pagination and past/future toggle request the right params.
9. 409/needs-relink error states render without crashing.
10. Unlink posts and returns the section to the unlinked state.

Also run the existing checks:

```sh
node --check mobile/app.js
npx prettier --check .
cd test/mobile && node run-tests.js
```

`mobile/index.html` is outside Prettier’s scope; hand-format the new markup with
two-space indentation, matching the file.

### Acceptance

- A logged-in user with TripIt configured sees the section; everyone else does
  not.
- Connecting TripIt returns to the mobile app and flips the section to linked.
- Past and future trips page correctly; segments that cannot be imported are
  visibly disabled with a reason.
- Imported segments appear in the flight list and map immediately.
- Duplicate detection is server-side and matches legacy.
- With TripIt secrets absent, no TripIt request is made and no broken control is
  shown.
- Tests never contact TripIt.

### Effort

| Piece                                                        | Effort |
| ------------------------------------------------------------ | ------ |
| Shared `tripit_segments.php` extraction + legacy page update | M      |
| Status/unlink endpoint + config guard                        | S      |
| JSON listing endpoint                                        | M      |
| Account-dialog section + link/status flow                    | S–M    |
| TripIt import sheet + import/import-all                      | M      |
| `tripit_imported` mapping + `submit.php` hooks               | S      |
| Tests                                                        | M      |

Phase 1 is roughly **1–2 weeks** for one developer familiar with the code, with
the shared extraction and the import sheet as the two biggest pieces.

---

## Phase 2 — automated imports

**Goal:** keep a linked user’s OpenFlights log up to date without them tapping
Import, and without re-adding flights they deleted.

### Options considered

| Option                       | How it works                                                                                                                                | Pros                                                                                                                  | Cons                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Scheduled pull (cron)** | A CLI script iterates active tokens, calls `list_trip` with `modified_since`, imports new flight segments, and does a periodic full resync. | Works on every self-hosted install; no external registration; predictable, resumable; uses the existing cron pattern. | Not real-time; full resync is expensive; one bad user can slow the run.                                                                                                                               |
| **B. Notification API push** | After linking, call `/v1/subscribe?type=trip`; TripIt POSTs changes to an app-wide HTTPS callback; a job table + cron drains it.            | Near-real-time; reports `deleted`, `merged`, `plans_*`; no polling for quiet users.                                   | Callback URL is registered manually by emailing `api-support@tripit.com`; app-wide, so not portable across self-hosted installs; no documented signature; still needs a worker/cron to do the import. |
| **C. Lazy sync**             | On login or when the Account/Import sheet opens, sync the current user if it has been more than N minutes.                                  | Zero infrastructure; freshest when the user actually looks.                                                           | Not unattended; spiky; users who do not open the app never sync.                                                                                                                                      |
| **D. Hybrid**                | A as the baseline, C as an opportunistic top-up, B later for freshness.                                                                     | Best coverage/effort ratio.                                                                                           | More code paths to reason about.                                                                                                                                                                      |

Non-API alternatives evaluated and rejected:

- **TripIt calendar/iCal feed**: convenient, but it is a feed rather than a
  supported import API, carries less structured data (no reliable flight number
  / class), and would still require parsing and dedupe. Treat as a fallback, not
  the plan.
- **Email forwarding / confirmation-email parsing**: out of scope and fragile.
- **Web scraping with the user’s TripIt password**: violates the spirit of the
  OAuth contract, breaks on 2FA/login changes, and is a security liability.
- **TripIt CRS API**: for corporate travel systems, not consumer accounts.

**Recommendation: D, implemented in order A → C → B.** A is the only option that
works for every install. C is a cheap freshness win. B is justified only if the
canonical deployment registers a callback and users need minute-level freshness.

### Scheduling and deployment

Production already has cron:

- `tools/nightly.sh` runs at 02:00 via `tools/crontab.example` and `INSTALL:90-97`.
- It wraps steps with `set -euo pipefail` and optional Cronitor telemetry.
- Do **not** bolt a network-dependent TripIt step into `nightly.sh` as-is: a
  TripIt outage would fail the whole nightly job (expiry mail, Top 10, demo
  refresh). Use a separate cron entry and wrapper, e.g.
  `tools/tripit-sync.sh`, with its own Cronitor monitor and its own failure
  semantics.

Suggested schedule:

- **Delta sync:** every 6 hours, or hourly if the user base is small.
- **Full resync:** weekly, staggered by `uid % 7` across weekdays so every user
  gets one full pass per week without a thundering herd.
- **Notification drain:** every 1–5 minutes, only if option B is enabled.

Docker/dev:

- `docker-compose.yml` has no cron service and the `Dockerfile` does not install
  `cron`/`supercronic`. For local development, run the script manually:
  `docker compose exec php8 php tools/tripit-sync.php` (verify the CLI package
  is present).
- If scheduled sync is wanted in Compose, add a small `cron` service built from
  the same image with `cron` installed, mounting the repo read-only, or use host
  cron against `docker compose exec`. Document whichever is chosen; do not
  assume a scheduler exists.

The script must be runnable as the web user and able to read `php/config.php`
and `php/secrets.php`. It should refuse to run under a web SAPI:

```php
if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "CLI only\n");
    exit(1);
}
```

### Suggested module layout

- `php/tripit_segments.php` — shared, session-free extraction/classification
  (from Phase 1).
- `php/tripit_sync_lib.php` — fetch, paginate, retry/backoff, import, cursor
  updates. No `$_SESSION`, no `header()`.
- `tools/tripit-sync.php` — CLI entry point: select users, lock, call the library,
  print a summary, set exit status.
- `tools/tripit-sync.sh` — cron wrapper with flock, logging and optional Cronitor.
- `php/tripit_notify.php` — optional Notification API callback (Phase 2b).

Refactor `handle_tripit_response()` into a non-redirecting helper that returns a
classification, and let the web endpoints decide whether to redirect. The CLI
must never call `header()`.

### Sync algorithm

```
for each active token with sync_enabled = 'Y':
    if NOT GET_LOCK('tripit:sync:<uid>', 0): skip  # another run owns this user
    try:
        full = last_full_sync_at IS NULL OR last_full_sync_at < now - 7 days

        # Future trips
        page = 1
        do:
            params = {traveler: true, include_objects: true, past: false, page_num: page}
            if NOT full AND sync_cursor: params.modified_since = sync_cursor
            resp = list_trip(params)
            handle status/backoff
            import_flight_segments(resp, uid)
            page++
        while page <= resp.max_page AND page <= MAX_PAGES_PER_RUN

        # Past trips: delta on every run, full pass on full resync
        page = 1
        do:
            params = {traveler: true, include_objects: true, past: true, page_num: page}
            if NOT full AND sync_cursor: params.modified_since = sync_cursor
            resp = list_trip(params)
            handle status/backoff
            import_flight_segments(resp, uid)
            page++
        while page <= resp.max_page AND page <= MAX_PAGES_PER_RUN

        if full:
            mark_missing_imports(uid)       # active mapping rows not seen this pass
            last_full_sync_at = run_started_at

        sync_cursor = min(server_timestamps_seen) or run_started_at
        last_sync_at = now
        sync_status = 'ok'
    finally:
        RELEASE_LOCK('tripit:sync:<uid>')
```

Important details:

- **Use TripIt’s `<timestamp>` as the cursor**, not local wall-clock time. The
  docs explicitly say the response timestamp may be stored and replayed as
  `modified_since`. If future and past responses have different timestamps, keep
  the **minimum** seen, so a clock skew or a slow page cannot skip changes.
- `modified_since` returns **updated and created** objects only; **deletions are
  not reported**. A full resync is mandatory. The Notification API is the only
  way to hear about deletions promptly.
- Full resyncs can span minutes. Record `run_started_at` before the first request
  and use it as the next delta floor if the server timestamps are unavailable;
  duplicates are harmless because imports are idempotent.
- Cap pages per run and leave the cursor unchanged if the cap is hit, so the next
  run resumes. Never advance the cursor past work you did not finish.
- `traveler=true` matches legacy. Do not switch to `all` silently.
- Keep trip/segment ordering the same as legacy (trips by start date; segments by
  start time).

### Idempotency: the mapping table is the foundation

Add `tripit_imported` in Phase 1 (or before Phase 2 goes live):

```sql
CREATE TABLE `tripit_imported` (
  `uid` int(11) NOT NULL,
  `tripit_segment_id` varchar(32) NOT NULL,
  `tripit_trip_id` varchar(32) DEFAULT NULL,
  `fid` int(11) DEFAULT NULL,
  `status` enum('active','deleted','missing') NOT NULL DEFAULT 'active',
  `imported_at` datetime DEFAULT NULL,
  `last_seen_at` datetime DEFAULT NULL,
  PRIMARY KEY (`uid`, `tripit_segment_id`),
  KEY `fid` (`fid`),
  KEY `status` (`status`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8;
```

Use it as follows:

- On import, insert/refresh a row with the new `fid` and `status='active'`.
- On sync, skip a segment whose mapping is `active` (already imported) or
  `deleted` (the user removed it; respect that).
- On a full resync, set `last_seen_at` for every segment seen. After the pass,
  mark `active` rows not seen as `missing`.
- On user delete (`submit.php` DELETE), if a mapping points at that `fid`, set
  `status='deleted'` before deleting the flight. Otherwise the next sync re-adds
  a flight the user intentionally removed.
- Do **not** auto-delete flights when TripIt says `missing` or sends a
  `deleted` notification. Mark them and, at most, surface “no longer in TripIt”
  in the UI. A user may have edited a flight after import; deleting it silently
  is destructive.

Also extend `tripit_tokens`:

```sql
ALTER TABLE `tripit_tokens`
  ADD COLUMN `sync_enabled` enum('N','Y') NOT NULL DEFAULT 'N',
  ADD COLUMN `last_sync_at` datetime DEFAULT NULL,
  ADD COLUMN `last_full_sync_at` datetime DEFAULT NULL,
  ADD COLUMN `sync_cursor` int(11) DEFAULT NULL,
  ADD COLUMN `sync_status` enum('ok','error','relink') NOT NULL DEFAULT 'ok',
  ADD COLUMN `sync_error` text,
  ADD COLUMN `subscribed` enum('N','Y') NOT NULL DEFAULT 'N';
```

`sync_enabled` defaults to `N` on purpose. Automated import adds trips without a
per-flight action; make it an explicit opt-in in the Account dialog (“Keep my log
in sync with TripIt”) and explain that it imports flight segments only. Legacy
users who only linked in the past can opt in later; no forced migration.

Because the table is MyISAM, there is no transaction around “insert flight +
insert mapping.” Order the writes so a crash is recoverable:

1. Look up/skip via mapping.
2. Insert the flight.
3. Insert/update the mapping.

If the process dies between 2 and 3, the next run’s duplicate check finds the
flight and can write the mapping to the existing `fid`. Alternatively, record
the mapping as `status='pending'` first and reconcile; either way, document the
chosen order and make the reconciliation idempotent.

### Updates and deletions (what Phase 2 should _not_ do initially)

- **Import-only first.** Do not rewrite an existing flight when TripIt changes a
  segment. The user may have corrected the class, seat, airline or date locally;
  silently overwriting that is worse than a stale import.
- **Do not delete imports.** Mark them `missing` and leave the flight alone.
- If updates are wanted later, add an explicit per-user “update imported flights”
  option and only touch rows whose `fid` mapping is still `active` and whose
  `upd_time` has not changed since import. That is a separate design.
- `merged` notifications should be treated as “trip changed”; re-fetch the trip
  rather than trying to interpret the merge client-side.

### Rate limits, backoff and quotas

What the docs say:

- OAuth requests must have a timestamp within ±3 hours (HTTP 401 otherwise).
- Standard status codes are 200, 400, 401, 403, 404, 500, 503. **409 is not in
  the official list** and there is no published rate or quota number.
- `modified_since` exists precisely so clients do not re-fetch everything, and
  the docs require periodic full resyncs because deletions are not reported.

What is known from the field:

- Community reports (TripIt API issue tracker, `tripit/api#278`) describe bursts
  around ~16 create requests/minute producing 409s, with retries succeeding.
  That is evidence, not a contract. Read endpoints may have different limits;
  do not assume reads are unlimited.

Design rules:

- **One in-flight TripIt request per app process.** Process users sequentially;
  do not fan out with curl_multi or parallel workers.
- Insert a deliberate delay between requests (start at 250–500 ms; tune from
  observed 409s). This is a chosen budget, not a TripIt-published limit.
- On 409: exponential backoff with jitter (e.g. 2 s, 4 s, 8 s), at most 3
  attempts, then stop that user for this run and leave the cursor intact.
- On 5xx/503: same backoff, then stop the user; the next scheduled run retries.
- On 401 / `106.1`: deactivate the token, set `sync_status='relink'`, stop that
  user, continue with the next. Do not retry auth failures.
- On 403: set `sync_status='error'` with “TripIt account not confirmed”; try
  again tomorrow.
- On 404: skip the object/trip and continue.
- Cap total requests per run and log the count. If the cap is reached, stop
  cleanly and resume next run.
- Full resyncs are the expensive path. Stagger them by `uid % 7` over the week
  and keep them out of the same hour as the delta runs if possible.
- If the user base grows, shard the sync by `uid` across multiple cron slots
  rather than shortening the delay.

Do **not** invent a quota number in code comments or user-facing text. Log
observed 409/5xx rates and revisit the budget when there is production data.

### Notification API (Phase 2b)

Official behaviour, from `https://tripit.github.io/api/doc/v1/notification.html`:

- Subscribe with `GET /v1/subscribe?type=trip`, authenticated with the user’s
  OAuth token. The only valid `type` is `trip`.
- Unsubscribe with `/v1/unsubscribe?type=trip` (or no `type` to remove all).
- The callback URL is **registered manually** by emailing `api-support@tripit.com`
  with the application name, the registration email, and the desired URL. It is
  app-wide, not per user.
- The callback must be **HTTPS**, must not contain `?` or `&`, must not redirect,
  and must return HTTP 200 on success.
- TripIt POSTs: `type` (currently always `trip`), `id` (TripIt object ID),
  `change`, and one or more `oauth_token_key` parameters identifying the user(s)
  affected.
- `change` values include `created`, `updated`, `merged`, `deleted`,
  `plans_created`, `plans_updated`, `plans_deleted`, `plans_moved`,
  `plans_copied`, `comment_created`, `comment_deleted`, `invitations_created`.
- After the first edit/delete on a trip, further changes to that trip are
  suppressed for the next 10 minutes to prevent callback floods.

How to use it safely:

Add thin `TripIt::subscribe()` / `TripIt::unsubscribe()` wrappers around the
existing `_parse_command()`; the current client only exposes named `get_*` /
`list_*` methods, so there is no way to call `/v1/subscribe` yet.

1. On successful link, if `subscribed='N'`, call `/v1/subscribe?type=trip` and set
   `subscribed='Y'`. On unlink, unsubscribe before deactivating the token.
2. `php/tripit_notify.php` should do almost nothing: validate the POST shape,
   ignore unknown `type`/`change` values, insert a row into a `tripit_jobs` table
   keyed by `(uid, tripit_id, change_type)` with a dedupe window, and return
   `200` immediately.
3. A cron drain (every 1–5 minutes) processes jobs by calling the same sync
   library for the affected user/trip. Do not import directly inside the
   callback.
4. **Treat the callback as an untrusted hint.** The docs do not describe a
   signature or mutual TLS. Never import based on the payload; always re-fetch
   authoritative data with the user’s token. Match `oauth_token_key` against
   stored tokens to find the user; do not log the full body.
5. Because the callback URL is app-wide and manually registered, this option is
   only realistic for the canonical hosted deployment. Self-hosted installs
   should keep using cron and treat notifications as unavailable.

`tripit_jobs` sketch:

```sql
CREATE TABLE `tripit_jobs` (
  `jid` int(11) NOT NULL AUTO_INCREMENT,
  `uid` int(11) NOT NULL,
  `tripit_id` varchar(32) DEFAULT NULL,
  `change_type` varchar(32) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `processed_at` datetime DEFAULT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `last_error` text,
  PRIMARY KEY (`jid`),
  KEY `uid_processed` (`uid`, `processed_at`),
  KEY `created_at` (`created_at`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8;
```

### Observability and failure handling

Log a single summary line per run, plus per-user failures:

```
tripit-sync: users=42 ok=40 relink=1 error=1 imported=17 skipped=230
requests=58 rate_limited=2 duration=93s
```

Track:

- users selected / processed
- segments seen / imported / skipped as duplicate / skipped as invalid
- 401/403/409/5xx counts
- page-cap hits and cursor stalls
- total request count and wall time

If Cronitor is configured, ping `run` / `complete` / `fail` from the wrapper,
like `nightly.sh` does. Add an alert if `rate_limited` or `relink` counts rise.

### Rollout plan for Phase 2

1. **Shadow mode:** run the sync with `sync_enabled='Y'` for test accounts only,
   log what would be imported, write nothing.
2. **Opt-in, import-only:** add the Account-dialog toggle and the mapping table;
   enable for volunteers. Do not auto-delete or auto-update.
3. **Cron in production:** enable the delta schedule; keep full resyncs weekly
   and staggered. Watch 409/5xx and total runtime.
4. **Notifications (optional):** register the callback, add subscribe/unsubscribe,
   and drain jobs. Keep cron as the fallback.
5. **Only then** consider updates of changed segments, with an explicit user
   setting and a conservative “do not overwrite manual edits” rule.

### Effort

| Piece                                                             | Effort |
| ----------------------------------------------------------------- | ------ |
| Cursor/schema migration + `tripit_imported` hooks in `submit.php` | S–M    |
| Session-free sync library (fetch, paginate, retry, import)        | M–L    |
| CLI entry point + cron wrapper + deployment docs                  | S      |
| Shadow mode + summary logging                                     | S      |
| Opt-in UI in the Account dialog                                   | S      |
| Full-resync missing detection                                     | M      |
| Notification callback + job table + drain                         | M–L    |
| Update/merge semantics (deferred)                                 | L      |

Phase 2a (cron, opt-in, import-only) is roughly **1–2 weeks** after Phase 1.
Phase 2b (notifications) is another **1–2 weeks** plus the external registration
lead time.

---

## Open questions and risks

1. **TripIt API access/approval.** Confirm the install’s consumer key is still
   valid and that new app registrations are being accepted. The docs describe
   deactivated consumers returning 401, but not the approval process.
2. **Quotas are unknown.** There is no published number. The 409 behaviour is
   real but community-reported. Budget conservatively and measure.
3. **Notification callback registration is manual and app-wide.** Decide whether
   the canonical deployment wants to own that operational burden. Self-hosted
   installs cannot use it without their own TripIt app and registration.
4. **No callback signature.** The Notification API gives no documented
   authenticity mechanism beyond the OAuth token keys in the POST body. Treat
   callbacks as hints and always re-fetch.
5. **SameSite/OAuth callback.** Verify the existing Strict session cookie is
   actually sent to `tripit_link.php` on the cross-site redirect. If not, reissue
   it as Lax in `tripit_rendezvous_start.php` (see Phase 1).
6. **TLS verification is disabled** in `php/tripit_api.php`. Fix before
   unattended syncing; it is a MITM risk for tokens and itinerary data.
7. **User intent around automation.** Automated imports add flights without a
   per-flight tap. Make it opt-in, import-only, and non-destructive for deletes
   and edits. Do not silently “fix” a user’s manual corrections.
8. **Today’s duplicate check is coarse.** It matches date + route + direction,
   not flight number. Phase 1 should match legacy; Phase 2 should use
   `tripit_imported` as the primary key, with the legacy check only as a
   fallback for flights imported outside mobile.
9. **TripIt ToS/attribution.** Confirm the current API terms allow storing
   imported data and scheduled access, and follow any required “imported from
   TripIt” attribution or branding rules before shipping.
10. **XML vs JSON from TripIt.** Keeping TripIt’s response as XML reuses the
    legacy SimpleXML field access and reduces drift. If payload size becomes a
    problem, switch to `format=json&gzip` later; do not change both the transport
    and the parser in the same step.

---

## References

Repo:

- `php/tripit_api.php` — OAuth 1.0a client, `TripIt::list_trip()` (`:501-503`),
  token exchange (`:529-551`), cURL request (`:245-300`).
- `php/tripit_common.php` — token lookup (`:31-47`), `106.1` handling (`:54-74`).
- `php/tripit_rendezvous_start.php`, `php/tripit_link.php`,
  `php/tripit_unlink.php` — link lifecycle.
- `php/tripit_list_trips.php` — listing (`:40-45`), segment map (`:80-105`),
  resolution (`:175-211`), class detection (`:218-302`), duplicate check
  (`:311-327`), segment rendering (`:371-530`).
- `php/submit.php` — ADD branch (`:85-150`), DELETE (`:188-204`).
- `sql/create.sql` — `flights` (`:105-139`), `tripit_tokens` (`:210-217`).
- `tools/nightly.sh`, `tools/crontab.example`, `INSTALL:65-97` — existing cron.
- `mobile/app.js` — API map (`:22-30`), `saveFlight()` (`:2481-2553`),
  `renderSheetStatus()` (`:3137-3150`), `post()` (`:377-…`).
- `mobile/index.html` — `#user-sheet` (`:516-586`).
- `js/tripit.js` — legacy import POST (`:18-34`), import-all (`:128-157`).

TripIt docs:

- API v1: <https://tripit.github.io/api/doc/v1/>
- Notification API: <https://tripit.github.io/api/doc/v1/notification.html>
- `list/trip` filters (`past`, `modified_since`, `include_objects`, `page_num`,
  `page_size`), pagination defaults, status codes (200/400/401/403/404/500/503),
  and the “deleted objects are not reported by `modified_since`” warning.
- Community rate-limit report: `tripit/api#278` (409s under burst; no official
  quota published).
