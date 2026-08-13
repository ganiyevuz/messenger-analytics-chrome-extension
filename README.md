# Messenger Analytics Extension

Chrome/Edge (Manifest V3) extension for **attribution mode 3**. Each sales employee
installs it and logs in with their Messenger Analytics dashboard account. While they work in **Telegram
Web** or **Instagram Web**, it captures who sent what, and posts those signals to the
backend so each conversation can be attributed to the employee who handled it.

> **The extension is NOT a message source.** It answers *who*, never *what*. Its POSTs
> create `AttributionEvent` rows only — no `RawMessage`, no `Conversation`. Messages
> themselves must arrive from a server-side channel (the Telegram runner, the Meta
> webhook, or the web widget); correlation then matches an event to the stored message
> and stamps `Conversation.employee` (`attribution_source=mode_3_extension`).
>
> **So the extension alone produces nothing visible.** With no runner session and no
> webhook connected, events pile up as `pending` and no conversation ever appears. This
> matches PHASE1_SPEC §5.2 mode 3: "the backend correlates with the server-side message
> on chat_id + timestamp".

**Read-only toward Telegram/Instagram.** It observes the rendered page and URL — it never
issues a request, sends, edits, or marks messages, so it cannot disturb the monitored
account. (The dev build additionally observes responses the page already fetched; that is
not shipped to production.) Messages sent
*without* the extension running produce no event and stay `attribution_missing` (excluded
from the employee's KPI), by design.

## How it works

```
Telegram Web  ─┐ capture-telegram.js ┐  in + out
Instagram Web ─┘ capture-instagram.js ┘─▶ capture-core.js ─▶ background.js (batch/queue)
   │                                                                │ JWT
   │                                        POST /api/v1/integrations/attribution/events
   ▼                                                                ▼
(employee logs in with dashboard account)   AttributionEvent rows (status=pending)
                                                        │
              correlate_attribution_events (Celery beat, every 2 min, in `worker`)
                                                        ▼
                                  matched to the RawMessage the RUNNER/WEBHOOK stored
                                  → Conversation.employee (attribution_source=mode_3_extension)
```

Debugging where it stopped:

| Symptom | Look at |
|---|---|
| Nothing posted | extension service worker console (`chrome://extensions` → service worker) |
| Posted but rejected | `docker compose logs -f backend` — 4xx, plus `attribution.accepted` on success |
| Accepted, still no conversation | no server-side message to match: check the runner/webhook, and `AttributionEvent.status` (`pending` = nothing to correlate with yet) |

Auth is a normal dashboard login: the popup calls `/api/v1/auth/token`, stores the JWT,
and the background worker posts events with `Authorization: Bearer`. Because the request
is authenticated as the employee's user, the backend trusts *who* sent — the extension
carries no separate secret. The employee's `User` must be linked to an `Employee`
(`Employee.user`) or the endpoint returns `no_employee_profile`. Each event carries its own
`channel`, so having a Telegram and an Instagram tab open at once is fine.

## Per-channel capture & correlation

**Telegram Web** — precise. Once a send confirms, the outgoing bubble carries everything,
so values come from Telegram itself rather than being guessed:

- `data-peer-id` → the chat peer (the customer for a DM) → `chat_id`
- `data-mid` → the message id → **exact** match to the runner's `RawMessage.external_id`
- `data-timestamp` → server send time (unix seconds) → `sent_at`

A message still uploading/sending carries a **temp float id** (`data-mid="1113.0001"`, class
`is-sending`); the extension only accepts a plain **integer** `data-mid`. While the bubble is
still `is-sending` it **waits** — however long the upload takes — for the float to become the
real integer, then emits with peer id + mid + timestamp. It emits without a mid only if the
send finishes without a readable id (rare) or the bubble is cancelled. Backend prefers the
exact `message_id`, falling back to peer + timestamp + text window.

Inbound (customer) bubbles are captured too — their `data-mid` is already the real server
id, so they're emitted immediately with peer id + mid + timestamp + text read from the
bubble.

**Instagram Web** — the DOM path is what ships. (A second, network-based path exists in the
dev build only; see "Dev vs production builds" below.)

1. **Network (dev build only).** `src/ig-net.js` runs in the **page world**
   (`"world": "MAIN"`, `document_start` — a content script can't patch the page's `fetch`)
   and passively observes DM-related responses. When a build exposes JSON it yields
   `item_id`, `thread_id`, participant **IGSIDs**, `item_type` and microsecond timestamps.
   **In practice, current Instagram delivers realtime DMs over
   `wss://gateway.instagram.com/ws/realtime` as binary MQTT/Thrift**, which we deliberately
   do **not** decode — it would be fragile, CPU-heavy and could break on any release. The
   socket is still watched for JSON text frames; binary frames are only counted.
   Set `localStorage.msganalytics_ig_debug = 1` to log every observed endpoint (`[MessengerAnalytics/net]`).
2. **DOM (the production path).** Composer/bubble scraping plus the peer's `@username`
   from the thread header. In dev it yields to the network path while that is live
   (10-minute trust window); in production it is the only path, since `ig-net.js` is not
   shipped.

Strictly passive: it wraps `fetch`/`XHR` to read responses the page requested anyway —
never issues a request, never reads request bodies (they carry tokens), never writes.
History replayed when opening a thread feeds the thread→IGSID map but is **not** emitted as
new activity (only messages within a 2-minute live window are). Note `"world": "MAIN"`
requires Chrome/Edge 111+.

**Where the peer id really comes from — the @username.** Verified against a live account:
Instagram Web's URL thread id (`/direct/t/18042929471521064/`) is **not** Meta's thread id
(the Graph API uses a 128-bit `ig_dm:340282366841710301244261452912879489402`), so thread
ids cannot bridge the two sides. What does is the **username**: the extension reads the
peer's `@username` from the DM header, and the backend maps it to the customer's IGSID via
`GET /{ig-user-id}/conversations`, which lists each thread's participants by username *and*
IGSID — see `apps/integrations/meta/threads.py`. The result is cached and written back onto
the event, so a thread costs at most one lookup.

Instagram's `item_id` (dev-only, from the network path) is a different namespace from the
webhook's `mid`, so it is never used for id matching — the IGSID does the joining.

## Dev vs production builds

The source tree **is** the dev build: console logging on, `localhost` origins, and the
Instagram page-world network observer (`src/ig-net.js`) enabled. Load `extension/`
unpacked and everything works.

The production package is generated — never ship the source tree:

```bash
node build.js                    # defaults to --api/--app https://monitoring.jakhongir.dev
cd dist && zip -r ../messenger-analytics-0.3.3.zip .
```

Pass `--api` / `--app` explicitly to target another deployment. Both default to
`https://monitoring.jakhongir.dev`; the API and the SPA share one host
(`FRONTEND_OAUTH_REDIRECT_URL` in `.env.prod` is on the same domain). The zip name should
match `manifest.json` → `version`, which `build.js` echoes at the end of a successful run.

| | dev (`extension/`) | prod (`dist/`) |
|---|---|---|
| Console logging | on | **off** (would print message text) |
| Origins | localhost + prod | **prod only** |
| `src/ig-net.js` (page-world network observer) | included | **excluded** |

**Why production drops `ig-net.js`:** it wraps `fetch`/`XHR`/`WebSocket` inside
instagram.com, which is the biggest Chrome-review and Instagram-ToS risk. It is no longer
needed — the customer's IGSID is resolved server-side from their @username via Meta's
official Graph API (`apps/integrations/meta/threads.py`). `capture-instagram.js` degrades
to its DOM path automatically: with no observer, its network listener simply never fires.

The build fails loudly if a dev origin or an enabled debug flag survives into the package.
See `STORE_LISTING.md` for review answers and `PRIVACY.md` for the data policy.

## Install (unpacked, for the pilot)

1. Point it at your backend: set the **Backend URL** in the popup, and make sure that
   origin is in `manifest.json` → `host_permissions`. It already lists
   `http://localhost:8000`, `http://localhost:5173` and `https://monitoring.jakhongir.dev`
   — add your own host if you deploy elsewhere. Note the extension appends `/api/v1/...`
   itself, so the Backend URL is the bare origin (`https://monitoring.jakhongir.dev`), not
   a path.
2. `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select this
   `extension/` folder. (Edge: `edge://extensions`.)
3. Click the toolbar icon and sign in one of two ways:
   - **Sign in with Messenger Analytics** (SSO) — opens the Messenger Analytics web app; if you're already logged in
     there, the extension adopts that session automatically (no password). The dashboard
     origin lives under **Dashboard URL** on the login page (defaults to `localhost:5173`).
   - **Use a password** — enter Backend URL + dashboard username/password.
   The popup then shows "Connected" with your name + company.
4. Open Telegram Web (web.telegram.org) and/or Instagram Web (instagram.com/direct) and
   work normally.

### Sign in with Messenger Analytics (SSO)

`src/bridge-session.js` runs on the Messenger Analytics web app and reads its stored session token
(JWT) from `localStorage`, handing it to the extension — so an already-signed-in Messenger Analytics
session signs the extension in too. Clicking **Sign in with Messenger Analytics** opens the site (in case
it isn't open) and the login page polls until the session is adopted. If your SPA stores
tokens under non-default keys, adjust the key list at the top of `bridge-session.js` (or have
the SPA write `localStorage["msganalytics.auth"] = JSON.stringify({ access, refresh, apiBase })`).
Keep the frontend domain in the manifest's content-script match + `host_permissions`.

### Auth-required flow

Sign-in is always enforced on the capture sites. If you open Telegram/Instagram Web while
signed out (or your session expired), the extension **opens the login page in a new tab**
and shows a small in-page banner ("Sign in to Messenger Analytics"). Capture keeps
running in the background — events queue and flush the moment you log in, and the banner
clears itself — so nothing is lost while you authenticate. (If the backend is merely
unreachable, it won't nag: your token is kept and the flush retries.)

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest, permissions, per-host content-script matches |
| `src/capture-core.js` | Shared: `MessengerAnalyticsCapture.sendEvent`, dedupe, background messaging |
| `src/capture-telegram.js` | Telegram Web capture (bubble attributes, wait-for-send) |
| `src/capture-instagram.js` | Instagram Web capture (network events + DOM fallback) |
| `src/ig-net.js` | Page-world DM API observer — **dev only**, excluded from prod |
| `build.js` | Produces the production package in `dist/` |
| `src/background.js` | Batching queue + periodic flush (survives brief outages) |
| `src/api.js` | Authenticated fetch with one-shot JWT refresh |
| `src/popup.{html,js}` | Status / launcher UI (opens the login page when signed out) |
| `src/login.{html,js}` | Full-page sign-in — SSO + password (incl. the auth-required flow) |
| `src/bridge-session.js` | Reads the signed-in Messenger Analytics web session token for "Sign in with Messenger Analytics" |
| `src/config.js` | Endpoints + storage keys |
| `icons/` | Toolbar / store icons (16/32/48/128 px); `icon.svg` is the source, `build-icons.sh` re-renders the PNGs |

## Debugging

Set `DEBUG = true` (default) and filter on `[MessengerAnalytics]`:

- **Capture** (page console, F12 on the Telegram/Instagram tab): `... capture loaded`,
  and per send `CAPTURED send {channel, chat_id, ...}` or a `skip:` reason.
- **Flush** (`chrome://extensions` → this extension → **service worker** → Inspect):
  `queued event`, `flushing N events`, `POST /events -> 201`.

## Known limitations

- **Selectors are web-client-specific** (top of each `capture-*.js`). A Telegram/Instagram
  redesign can break capture; the selectors are centralized for quick fixes. This fragility
  is inherent to web-client capture and is why the server side stays the source of truth for
  message *content* — the extension only adds *who*.
- Telegram: only the **"K" client** (web.telegram.org, the default); only user DMs. Group
  chats are out of scope on the server side too, so there is nothing to attribute there.
- Instagram (production): DOM path only, so an event carries the peer `@username` +
  timestamp + text rather than a message id. The join to the customer is the **IGSID
  resolved server-side from that username** via the Graph API, not an id match — accurate,
  but it costs one cached `GET /{ig-user-id}/conversations` lookup per new thread. The
  dev-only network path yields ids directly; it is not shipped (see above).
- Correlation is **best-effort inline plus a sweep every 2 minutes**, and an event stays
  `pending` until the server-side message it belongs to exists. An employee working a
  channel that has no runner session or webhook connected will generate events that never
  correlate.
- Toolbar/store icons live in `icons/` (16/32/48/128 px, regenerate with the Pillow
  snippet in the repo if you rebrand).
