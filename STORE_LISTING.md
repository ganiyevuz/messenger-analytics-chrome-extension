# Chrome Web Store submission notes

Everything the review form asks for, with the answers grounded in what the **production
build** (`node build.js`) actually contains. Read `PRIVACY.md` alongside this.

> Submit the artefact from `dist/`, never the source tree — the source tree is the dev
> build and contains localhost origins, console logging and the Instagram page-world
> network observer.

## Account

| Field | Answer |
|---|---|
| Trader status (EEA) | **Trader** — published for business purposes by XCDM Digital Product Studio |
| Category | Workflow & Planning |
| Visibility | **Unlisted** or **Private (domain-restricted)** — this is B2B software, not a consumer product |
| Privacy policy URL | the hosted copy of `PRIVACY.md` |

Trader status requires a publicly displayed legal name, address, phone and email, and
Google verifies them. Start that early — it gates publication in the EEA.

## Single purpose

> Kotib Attribution records the business conversations an employee holds with customers on
> Telegram Web and Instagram Web, and reports them to that employer's Messenger Analytics
> account so the conversation can be attributed to the employee who handled it.

One purpose, one data flow, one destination.

## Permission justifications

**`storage`** — keeps the employee's sign-in token, the configured Kotib server address,
and a short queue of captured events that have not yet been uploaded. The queue exists so a
brief network outage does not lose attribution data; it is emptied on upload.

**`alarms`** — wakes the service worker roughly every 15 seconds to flush that queue.
MV3 service workers are terminated when idle, so a periodic alarm is the only reliable way
to retry delivery.

**Host `https://web.telegram.org/*`** — one of the two messaging sites the employer's staff
use with customers. The content script reads the messages being sent and received in the
open conversation so they can be attributed.

**Host `https://*.instagram.com/*`** — the second messaging site, same purpose. The
wildcard is required because Instagram serves the direct-messages interface from more than
one subdomain.

**Host `https://monitoring.jakhongir.dev/*`** — the employer's Kotib backend and web
dashboard, which share one origin. Two uses, both first-party:

- It is the **sole destination of captured data** and the endpoint that authenticates the
  employee.
- A content script reads the existing signed-in dashboard session so the employee can
  enable the extension with one click instead of retyping credentials. It reads only its
  own product's session token, on its own domain.

**Remote code** — none. All logic ships inside the package; there is no `eval`, no
`new Function`, and nothing is fetched and executed.

## Data disclosure

Declare collected: **Personally identifiable information** (employee name, customer
@username), **Authentication information** (the Kotib session token), and
**Personal communications** (message text).

Then certify all three Limited Use statements — accurate for this extension:
- data is used only for the single purpose above;
- it is not sold, and is transferred only to the employer's own Kotib backend, or as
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

## Pre-submission checklist

- [ ] `node build.js --api <prod-api> --app <prod-app>` run; submit `dist/`
- [ ] `PRIVACY.md` published at a stable HTTPS URL, `[CONFIRM]` placeholders resolved
- [ ] Retention period decided and stated in the policy
- [ ] Trader details verified with Google
- [ ] Screenshots: popup signed-out, popup connected, the in-page sign-in banner
- [ ] Version bumped in `manifest.json`
