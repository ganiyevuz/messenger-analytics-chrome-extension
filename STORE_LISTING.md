# Chrome Web Store submission notes

Everything the review form asks for, with the answers grounded in what the **production
build** (`node build.js`) actually contains. Read `PRIVACY.md` alongside this.

> Submit the artefact from `dist/`, never the source tree — the source tree is the dev
> build and contains localhost origins, console logging and the Instagram page-world
> network observer.

## Listing copy

| Field | Value |
|---|---|
| Name | **Messenger Analytics** |
| Short description (132 char max) | Attributes messages you send on Telegram Web and Instagram Web to your employee profile. Read-only: never alters messages. |

The short description is the `description` field in `manifest.json` and Chrome rejects the
upload above 132 characters — keep them identical and keep counting before you edit it.

> ⚠️ **Trademark risk on the name.** "Messenger" is a Meta product name, and this extension
> operates on Instagram, another Meta property. Chrome's Impersonation and Trademark policy
> rejects listings that imply an affiliation the publisher does not have. Open the detailed
> description with the disclaimer below, and be ready to rename (e.g. *Team Message
> Analytics*, *Sales Chat Analytics*) if the reviewer objects.

Put this line at the top of the detailed description, and repeat it in the listing footer:

> Messenger Analytics is an independent workplace tool from XCDM Digital Product Studio. It
> is not affiliated with, endorsed by, or sponsored by Meta Platforms, Instagram, Facebook
> Messenger, or Telegram.

## Account

| Field | Answer |
|---|---|
| Trader status (EEA) | **Trader** — published for business purposes by XCDM Digital Product Studio |
| Category | Workflow & Planning |
| Visibility | **Unlisted** or **Private (domain-restricted)** — this is B2B software, not a consumer product |
| Privacy policy URL | `https://monitoring.jakhongir.dev/privacy/extension` — served by the backend from `PRIVACY.md`, public and unauthenticated |

Trader status requires a publicly displayed legal name, address, phone and email, and
Google verifies them. Start that early — it gates publication in the EEA.

### Settings page — account-level, blocks publish

Two of the publish blockers are not on the item at all; they live on the **account Settings**
page and have to be done by hand in the dashboard:

1. **Contact email** — Developer Dashboard → *Settings* (left nav, account level, not the
   item) → *Contact email*. It is shown publicly on the listing, so use a monitored
   role address rather than a personal one.
2. **Verify that email** — same page, *Verify* next to the address. Google sends a
   confirmation link; publishing stays blocked until it is clicked. If nothing arrives,
   check spam and re-send from that page.

Both are one-time per developer account, not per item, so later submissions skip them.

## Privacy practices tab — paste-ready answers

Every block below is plain text sized for the dashboard's 1000-character fields. Paste them
verbatim; each one describes what the **production** package does, so a reviewer diffing the
text against the code will find them accurate. Do not paste the markdown headings.

### Single purpose description

```text
Messenger Analytics is workplace software that records the business conversations an employee holds with customers on Telegram Web and Instagram Web, and reports them to the employer's own backend so that each conversation can be attributed to the employee who handled it.

That one purpose accounts for every permission requested: the extension reads the open conversation on those two messaging sites, and uploads what it read to a single destination the employer controls. It is read-only and never sends, edits or deletes a message, and it collects nothing at all until the employee has signed in.
```

### Justification: `storage`

```text
The extension keeps four things in chrome.storage.local, all of them required for its single purpose.

1. The signed-in employee's access and refresh tokens, so they are not forced to log in again on every browser restart. Both are cleared on sign-out.
2. The employer's backend URL and dashboard URL. The extension is deployed by different companies against their own servers, so an administrator configures these once.
3. The employee's own profile as returned by the backend at sign-in (internal id, full name, company), cached so the popup can show who is connected without a network round trip. It is cleared on sign-out.
4. A short queue of captured conversation events not yet uploaded. The queue exists so that a brief network outage, or a service worker suspended by the browser, does not lose attribution data. Entries are deleted as soon as the upload succeeds.

Nothing is written before the employee signs in, and nothing is stored for any other purpose.
```

### Justification: `alarms`

```text
The extension uses a single periodic alarm to flush its upload queue.

Captured events are buffered in chrome.storage.local and delivered to the employer's backend in batches roughly every 15 seconds. Under Manifest V3 the service worker is terminated whenever it goes idle, so chrome.alarms is the only reliable way to wake it and retry delivery after a network failure, a suspension or a browser restart. Without the alarm, queued events would sit undelivered until the employee happened to trigger another capture.

The alarm handler does nothing else: it calls the flush routine and returns.
```

### Justification: host permissions

```text
The extension requests three host permissions and accesses no other origin.

https://web.telegram.org/* and https://*.instagram.com/* are the two messaging sites the employer's staff use to talk to customers. A content script reads the messages in the open conversation so they can be attributed to the employee who handled them. The extension cannot perform its single purpose without these two origins. The Instagram wildcard is required because Instagram serves its direct-messages interface from more than one subdomain.

https://monitoring.jakhongir.dev/* is the employer's own backend and web dashboard, which share one origin. It is the sole destination of captured data and the endpoint that authenticates the employee. A content script there also reads the dashboard session the employee already holds, so they can enable the extension in one click instead of retyping credentials — only our own token, on our own domain.
```

### Remote code

Answer **"No, I am not using remote code."** If a text box appears, paste:

```text
No remote code is used. Every line of JavaScript the extension executes ships inside the uploaded package. There is no eval(), no new Function(), no script element pointing at an external URL, no module loaded from a CDN, and nothing fetched and executed at runtime. The extension's only network traffic is JSON sent to, and received from, the employer's configured backend API.
```

### Certification

Tick all three Limited Use statements and the Developer Program Policies certification — see
*Data disclosure* below for why each one is accurate here.

## Data disclosure

This form is published on the item's detail page, so it has to match the code. The captured
event payload is the source of truth — Telegram sends `{direction, chat_id, sent_at, text,
message_type, message_id}` and Instagram adds `{peer_id, peer_username}`.

| Category | Tick? | Why |
|---|---|---|
| Personally identifiable information | **Yes** | `peer_username` / `peer_id` identify the customer; the cached profile holds the employee's id, full name and company |
| Health information | No | Never collected as a category |
| Financial and payment information | No | No payment field exists; free-form message text is declared under Personal communications instead |
| Authentication information | **Yes** | JWT access and refresh tokens are stored and sent |
| Personal communications | **Yes** | The full `text` of every message, inbound and outbound |
| Location | No | No geolocation API, no coordinates, no IP. `ITEM_TYPES` maps a shared-location DM to the *label* `"location"` — a message-type string, not a position |
| Web history | No | No navigation or page-visit history; the extension only runs on two origins and records messages, not visits |
| User activity | **Yes** | Send detection hooks composer `keydown` and send-button `click`, and every event carries a `sent_at` timestamp — a record of when staff acted |
| Website content | **Yes** | Message text is extracted from the rendered DOM (`bubbleText()`), and `message_type` labels image/video/voice/sticker content |

The last two are the ones a first pass tends to miss. Tick them: the send-detection listeners
and DOM text extraction are plainly visible in the source, and a reviewer who finds them
undeclared reads it as concealment.

All three certifications can be given truthfully: the data serves only the single purpose,
it is transferred solely to the employer's own backend (never sold), and it is never used
for creditworthiness or lending.

Then certify all three Limited Use statements — accurate for this extension:
- data is used only for the single purpose above;
- it is not sold, and is transferred only to the employer's own Messenger Analytics backend, or as
  required by law / for security;
- it is not used for advertising, creditworthiness, or lending.

**Expect a reviewer question about collecting message content.** The answer:

> The extension is workplace software deployed by an employer on its own staff's devices,
> and records conversations held on the employer's own business messaging accounts — the
> employer is a participant in every conversation captured. It is overt, not covert: the
> employee must sign in before anything is collected, a persistent in-page banner appears
> while signed out, and the popup shows the active recording state. Nothing is collected on
> any other site, and messages are never sent, altered or deleted.

## What the production build deliberately excludes

`src/ig-net.js` — a page-world (`"world": "MAIN"`) observer that wraps `fetch`/`XHR`/
`WebSocket` inside instagram.com to read DM API responses. It is **not** in the production
package. It was used during development to obtain the customer's Instagram user id; that id
is now resolved server-side from the customer's @username through Meta's official Graph API
(`GET /{ig-user-id}/conversations`), so the interception is unnecessary. The Instagram
content script falls back to reading the rendered page and works unchanged without it.

Also excluded from production: console logging (it would otherwise print message text into
a page console) and all `localhost` origins.

## Screenshots

Ready to upload in `store-assets/` — 1280×800, 24-bit PNG, no alpha channel (Chrome
rejects screenshots carrying one). Up to five are allowed; these four are ordered so the
first doubles as the listing tile.

| File | Shows |
|---|---|
| `01-attribution.png` | Popup connected — employee, company, live capture indicator |
| `02-signed-out.png` | Popup signed out — nothing is captured until sign-in |
| `03-in-page-banner.png` | The real in-page banner over a messaging workspace |
| `04-sign-in.png` | Full-page sign-in — dashboard SSO and password fallback |

They are rendered from the actual extension pages, not mocked up, so re-render them
whenever the popup or login UI changes. The messaging workspace behind shot 3 is a neutral
stand-in on purpose: shipping a screenshot of the real Telegram or Instagram interface puts
their trademarks in your listing.

## Packaging

Zip from **inside** `dist/`, so `manifest.json` sits at the archive root — Chrome rejects a
package whose manifest is nested under a folder. Exclude macOS resource forks too; a
Finder-created archive carries `__MACOSX/._*` entries that the store flags.

```bash
node build.js --api https://monitoring.jakhongir.dev --app https://monitoring.jakhongir.dev
cd dist && zip -rq ../messenger-analytics-<version>.zip . -x '.*' -x '__MACOSX/*'
```

## Pre-submission checklist

- [x] Version bumped in `manifest.json` (0.4.0 — the Messenger Analytics rebrand)
- [x] `node build.js …` run and packaged per the command above; submit the zip, never `src/`
- [x] Short description ≤ 132 characters and identical to the manifest `description`
- [ ] Trademark disclaimer pasted into the detailed description (see *Listing copy*)
- [x] `PRIVACY.md` published at a stable HTTPS URL — `/privacy/extension`, rendered by
      `shared/legal.py`; confirm it answers on the deployed host before submitting
- [ ] Retention period decided and stated in the policy
- [ ] Trader details verified with Google
- [x] Screenshots rendered to `store-assets/` at 1280×800, 24-bit PNG, no alpha
- [ ] 128×128 store icon uploaded (`icons/icon128.png`)
