# Privacy Policy — Messenger Analytics (browser extension)

**Effective:** 2026-07-26 · **Applies to:** the "Messenger Analytics" Chrome/Edge extension

<!-- internal:start -->
> **Maintainer note, not served publicly.** The backend renders this file at
> `/privacy/extension` — that is the URL for the Chrome Web Store listing and customer
> contracts. Everything between the `internal:start` / `internal:end` markers is stripped
> before rendering, so keep private notes and any unresolved **[CONFIRM]** items inside
> them. Edit this file and the published page follows on the next deploy.
<!-- internal:end -->

## 1. What this extension is

Messenger Analytics is **workplace software**, installed by an employer on the devices of its
own sales staff. It records the business conversations those employees hold with customers
on Telegram Web and Instagram Web, so the employer's Messenger Analytics account can attribute
each conversation to the employee who handled it and score the quality of service.

It is **not** a consumer product and is not intended for personal use.

**Roles.** The **employer** (the company that deploys Messenger Analytics) is the *data controller* and
decides what is collected, why, and for how long. **JakhongirDev**
operates the Messenger Analytics backend as a *data processor* acting on the employer's instructions, or
the employer self-hosts it, in which case no data reaches us at all.

## 2. What the extension collects

Only on `web.telegram.org` and `instagram.com`, and only while an employee is signed in:

**Message data**

- The **text** of messages sent and received in direct conversations
- Message **type** (text, voice, image, video, file, sticker, location)
- **Direction** (sent by the employee, or received from the customer)
- **Timestamps** of sending
- Platform **message identifiers** (Telegram `data-mid`, Instagram `item_id`)

**Conversation participants**

- The chat / thread identifier
- The customer's platform identifier (Telegram peer id, Instagram IGSID) and **@username**

**Employee identity**

- The Messenger Analytics account the employee signed in with, and the employee profile it maps to

**Technical / auth**

- Messenger Analytics access and refresh tokens, the configured Messenger Analytics server address, and a short-lived
  local queue of not-yet-uploaded events

Because messages are recorded, **the customer's messages are collected too**. The employer
is a participant in those conversations — this is the employer recording its own business
correspondence, not interception of conversations it is not party to. Employers remain
responsible for meeting any local notice or consent obligations toward customers.

## 3. What it explicitly does NOT do

- **Never sends, edits, deletes, forwards or reacts** to any message; it cannot reply on
  anyone's behalf. It does not mark messages read or send typing indicators.
- **Never issues its own requests** to Telegram or Instagram. On Instagram it passively
  observes responses the page has already loaded; it never reads outgoing request bodies
  (which can contain tokens or CSRF values).
- **Never reads your browsing history**, and collects nothing on any site other than the
  two messaging sites and your own Messenger Analytics server.
- **No advertising, no analytics SDKs, no third-party trackers, no fingerprinting.**
- **Never sells or rents data**, and never shares it for advertising or credit purposes.
- Collects nothing at all while the employee is signed out.

## 4. Where the data goes

Captured events are sent over **HTTPS**, authenticated with the employee's own Messenger Analytics token,
to a **single destination: the Messenger Analytics backend configured by the employer** — either
self-hosted by that employer or operated on their behalf. There are no other recipients.

Data may be disclosed to third parties only where legally required (valid legal process),
or to protect against fraud, abuse or a security incident.

## 5. Storage and retention

**In the browser**, using `chrome.storage.local`: the Messenger Analytics server address, the access and
refresh tokens, the employee's name/company for display, and a queue of events not yet
uploaded. The queue is emptied as soon as events are delivered (about every 15 seconds).
Signing out clears the tokens and the cached profile; removing the extension deletes all of
it.

## 6. Security

Traffic uses HTTPS. Tokens are held in extension-local storage, isolated from web pages, and
are never sent to Telegram, Instagram, or any party other than the configured Messenger Analytics server.
Channel credentials on the server (Telegram sessions, Instagram tokens) are encrypted at
rest. The extension contains no remote-code execution: all logic ships inside the package.

## 7. Choices and rights

- **Employees** can sign out at any time from the extension popup, which stops all
  collection immediately, or uninstall the extension. Note that an employer may deploy it
  under enterprise policy, in which case removal is controlled by the employer.
- **Employees and customers** may exercise access, correction and deletion rights by
  contacting the employer (the controller). Where **Messenger Analytics** processes data on the
  employer's behalf, we will assist the employer in responding.
- Employers should notify staff that monitoring is in place; Messenger Analytics requires the employer to
  confirm employee awareness before monitoring a personal messaging account.

## 8. Children

Not directed at children and not for use by anyone under 16.

## 9. Chrome Web Store Limited Use compliance

Use of information received from the extension adheres to the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use),
including the Limited Use requirements. Specifically, data is used **only** to provide the
conversation-attribution and quality-analysis features described here; it is not
transferred except to the employer's own Messenger Analytics backend, as required by law, or as needed
for security; it is never used for advertising; and it is not read by humans except with
the employer's explicit permission, for security purposes, to comply with law, or in
aggregated/anonymised form.

## 10. Changes

Material changes will be reflected in the effective date above and communicated to
deploying employers before taking effect.

## 11. Contact

JakhongirDev — info@jakhongir.dev · https://monitoring.jakhongir.dev
