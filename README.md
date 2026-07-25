# Kotib Attribution Extension

Chrome/Edge (Manifest V3) extension for **attribution mode 3**. Each sales employee
installs it and logs in with their Kotib dashboard account. While they work in **Telegram
Web** or **Instagram Web**, the extension captures the whole conversation — **both the
messages they send (outbound) and the customer's (inbound)** — and streams them to the
backend, which ingests them into the employee's dedicated *extension account* and stamps
each outbound conversation with the employee. So the extension is a **self-contained
capture channel**: conversations are built entirely from the web client, no server-side
runner required.

> **One source per account.** Use the extension **or** the server-side runner/webhook for
> a given real account — not both. They write to different `Account` rows, so double
> coverage duplicates conversations.

**Read-only toward Telegram/Instagram.** It observes the DOM/URL and (on Instagram) the API
responses the page already fetches — it never issues a request, sends, edits, or marks
messages, so it cannot disturb the monitored account. Messages sent
*without* the extension running produce no event and stay `attribution_missing` (excluded
from the employee's KPI), by design.

## How it works

```
Telegram Web  ─┐ capture-telegram.js ┐  in + out
Instagram Web ─┘ capture-instagram.js ┘─▶ capture-core.js ─▶ background.js (batch/queue)
   │                                                                │ JWT
   │                                        POST /api/v1/integrations/attribution/events
   ▼                                                                ▼
(employee logs in with dashboard account)   backend record_capture(): ingest_raw_message
                                             into the employee's extension account;
                                             outbound → Conversation.employee = them
                                             (attribution_source=mode_3_extension)
```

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

**Instagram Web** — two paths, network first.

1. **Network (opportunistic).** `src/ig-net.js` runs in the **page world**
   (`"world": "MAIN"`, `document_start` — a content script can't patch the page's `fetch`)
   and passively observes DM-related responses. When a build exposes JSON it yields
   `item_id`, `thread_id`, participant **IGSIDs**, `item_type` and microsecond timestamps.
   **In practice, current Instagram delivers realtime DMs over
   `wss://gateway.instagram.com/ws/realtime` as binary MQTT/Thrift**, which we deliberately
   do **not** decode — it would be fragile, CPU-heavy and could break on any release. The
   socket is still watched for JSON text frames; binary frames are only counted.
   Set `localStorage.kotib_ig_debug = 1` to log every observed endpoint (`[Kotib/net]`).
2. **DOM (fallback).** The old composer/bubble scraping, used only while the network path
   is quiet (10-minute trust window), so an Instagram API change degrades instead of going
   silent.

Strictly passive: it wraps `fetch`/`XHR` to read responses the page requested anyway —
never issues a request, never reads request bodies (they carry tokens), never writes.
History replayed when opening a thread feeds the thread→IGSID map but is **not** emitted as
new activity (only messages within a 2-minute live window are). Note `"world": "MAIN"`
requires Chrome/Edge 111+.

**Where the peer id really comes from.** Because the page can't hand us the customer's
IGSID, the backend resolves it from the **official Graph API**: `GET
/{ig-user-id}/conversations` returns each thread with its participants, and Meta's
conversation id encodes the same numeric thread id the web URL uses (base64 of
`ig_thread:<id>`). So a DOM-only event carrying just the thread id still resolves to the
right customer — see `apps/integrations/meta/threads.py`. The result is cached and written
back onto the event, so a thread costs at most one lookup.

Instagram's `item_id` is a different namespace from the webhook's `mid`, so it is used for
dedup/audit rather than direct id matching — the IGSID does the joining.

## Install (unpacked, for the pilot)

1. Point it at your backend: set the **Backend URL** in the popup, and make sure that
   origin is in `manifest.json` → `host_permissions` (defaults include
   `http://localhost:8000`; replace `https://api.kotib.example` with your domain).
2. `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select this
   `extension/` folder. (Edge: `edge://extensions`.)
3. Click the toolbar icon and sign in one of two ways:
   - **Sign in with Kotib** (SSO) — opens the Kotib web app; if you're already logged in
     there, the extension adopts that session automatically (no password). The Kotib site
     URL lives under "Kotib site URL" on the login page (defaults to `localhost:5173`).
   - **Use a password** — enter Backend URL + dashboard username/password.
   The popup then shows "Connected" with your name + company.
4. Open Telegram Web (web.telegram.org) and/or Instagram Web (instagram.com/direct) and
   work normally.

### Sign in with Kotib (SSO)

`src/bridge-kotib.js` runs on the Kotib web app and reads its stored session token
(JWT) from `localStorage`, handing it to the extension — so an already-signed-in Kotib
session signs the extension in too. Clicking **Sign in with Kotib** opens the site (in case
it isn't open) and the login page polls until the session is adopted. If your SPA stores
tokens under non-default keys, adjust the key list at the top of `bridge-kotib.js` (or have
the SPA write `localStorage["kotib.auth"] = JSON.stringify({ access, refresh, apiBase })`).
Keep the frontend domain in the manifest's content-script match + `host_permissions`.

### Auth-required flow

Sign-in is always enforced on the capture sites. If you open Telegram/Instagram Web while
signed out (or your session expired), the extension **opens the login page in a new tab**
and shows a small in-page banner ("Kotib · sign in to record your messages"). Capture keeps
running in the background — events queue and flush the moment you log in, and the banner
clears itself — so nothing is lost while you authenticate. (If the backend is merely
unreachable, it won't nag: your token is kept and the flush retries.)

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest, permissions, per-host content-script matches |
| `src/capture-core.js` | Shared: `KotibCapture.sendEvent`, dedupe, background messaging |
| `src/capture-telegram.js` | Telegram Web capture (bubble attributes, wait-for-send) |
| `src/capture-instagram.js` | Instagram Web capture (network events + DOM fallback) |
| `src/ig-net.js` | Page-world DM API observer (message ids, IGSIDs, types) |
| `src/background.js` | Batching queue + periodic flush (survives brief outages) |
| `src/api.js` | Authenticated fetch with one-shot JWT refresh |
| `src/popup.{html,js}` | Status / launcher UI (opens the login page when signed out) |
| `src/login.{html,js}` | Full-page sign-in — SSO + password (incl. the auth-required flow) |
| `src/bridge-kotib.js` | Reads the signed-in Kotib web session token for "Sign in with Kotib" |
| `src/config.js` | Endpoints + storage keys |
| `icons/` | Toolbar / store icons (16/32/48/128 px) |

## Debugging

Set `DEBUG = true` (default) and filter on `[Kotib]`:

- **Capture** (page console, F12 on the Telegram/Instagram tab): `... capture loaded`,
  and per send `CAPTURED send {channel, chat_id, ...}` or a `skip:` reason.
- **Flush** (`chrome://extensions` → this extension → **service worker** → Inspect):
  `queued event`, `flushing N events`, `POST /events -> 201`.

## Known limitations

- **Selectors are web-client-specific** (top of each `capture-*.js`). A Telegram/Instagram
  redesign can break capture; the selectors are centralized for quick fixes. This fragility
  is inherent to web-client capture and is why the server side stays the source of truth for
  message *content* — the extension only adds *who*.
- Telegram: only the **"K" client** (web.telegram.org, the default); only user DMs.
- Instagram: precise while the network path works; the DOM fallback remains text+time only.
- Toolbar/store icons live in `icons/` (16/32/48/128 px, regenerate with the Pillow
  snippet in the repo if you rebrand).
