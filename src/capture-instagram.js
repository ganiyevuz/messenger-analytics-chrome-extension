// Instagram Web adapter (instagram.com/direct/…). Funnels sends through
// window.KotibCapture.sendEvent("instagram", …).
//
// Instagram's DM DOM is obfuscated and exposes NO clean message id or peer id (unlike
// Telegram's data-mid/data-peer-id). So we capture what's reliable — the thread id from the
// URL, the message text from the composer, and the send time — and the backend correlates
// on tenant + time-window + text (not an exact id). This is inherent to Instagram Web and
// is why server-side stays the source of truth for message content.
//
// FRAGILE: selectors track Instagram Web's current DOM; inspect + update here if capture
// stops. Debug in the page console (F12), filter "[Kotib]".
const { log, sendEvent } = window.KotibCapture;

const INPUT =
  "textarea[placeholder], div[contenteditable='true'][role='textbox'], div[aria-label='Message']";

log("instagram capture loaded on", location.href);

// A media send shows up as a placeholder row ("You sent a voice message." /
// "Aziz sent a photo."). We can't read media content in the DOM (the server webhook + STT
// handle that), but we CAN record its type + direction and let the backend match it to the
// real message by chat id + timestamp. "You sent …" is outbound; "<name> sent …" inbound.
// Anchored to the WHOLE row text so a real message that merely mentions "sent a photo"
// isn't mistaken for a placeholder.
function parseMediaPlaceholder(text) {
  let m = text.match(/^you sent (?:a|an) (.+?)\.?$/i);
  if (m) return { direction: "outbound", type: mediaType(m[1]) };
  m = text.match(/^.+? (?:sent|shared) (?:a|an) (.+?)\.?$/i);
  if (m) return { direction: "inbound", type: mediaType(m[1]) };
  return null;
}

function mediaType(s) {
  s = s.toLowerCase();
  if (s.includes("voice") || s.includes("audio")) return "voice";
  if (s.includes("photo") || s.includes("image")) return "image";
  if (s.includes("video") || s.includes("reel") || s.includes("clip")) return "video";
  if (s.includes("sticker") || s.includes("gif")) return "sticker";
  return "file";
}

// True system chrome (not a message at all) — reactions, receipts, typing, calls. Skipped.
const IG_SKIP = [
  /^.+ reacted .* to (your|a) message$/i,
  /^liked (a|your) message$/i,
  /^.+ unsent a message$/i,
  /^(seen|delivered|sent|sending)$/i,
  /^active (now|\d).*/i,
  /^.+ is typing\b.*/i,
  /^.+ (missed|started|ended) (a )?(video |voice |audio )?call$/i,
  /^.+ mentioned you\b.*/i,
];

function isSkippable(text) {
  if (!text || text.length > 4000) return true;
  return IG_SKIP.some((re) => re.test(text));
}

// instagram.com/direct/t/<thread_id>/ — the stable conversation id (not the peer's IGSID).
function threadId() {
  const m = location.pathname.match(/\/direct\/t\/(\d+)/);
  return m ? m[1] : "";
}

function composerText() {
  for (const sel of INPUT.split(",")) {
    const el = document.querySelector(sel.trim());
    if (el) return (el.value ?? el.innerText ?? el.textContent ?? "").trim();
  }
  return "";
}

// De-dupe the Enter and send-button paths for one send (thread + text within 1.5s). With
// no message id to key on, rapid identical texts collapse — an accepted Instagram limit.
let lastKey = "";
let lastAt = 0;

function report(text, via) {
  const tid = threadId();
  if (!tid) {
    log("skip: not in a DM thread", { via });
    return;
  }
  if (!text) {
    log("skip: empty/media send (no text to correlate)", { via });
    return;
  }
  const key = tid + ":" + text;
  const now = Date.now();
  if (key === lastKey && now - lastAt < 1500) {
    log("skip: duplicate send within 1.5s", { via });
    return;
  }
  lastKey = key;
  lastAt = now;
  sendEvent("instagram", {
    direction: "outbound", chat_id: tid, sent_at: new Date().toISOString(),
    text, message_type: "text",
  });
}

// Enter (without Shift) sends. Capture the text BEFORE the composer clears.
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const input = e.target.closest && e.target.closest(INPUT);
    if (!input) return;
    const text = composerText();
    log("IG Enter in composer, text:", JSON.stringify(text));
    if (text) report(text, "enter");
  },
  true
);

// Send-button click. Instagram renders it as a role=button / button whose label is "Send".
document.addEventListener(
  "click",
  (e) => {
    const btn = e.target.closest && e.target.closest("div[role='button'], button");
    if (!btn) return;
    const label = (btn.textContent || btn.getAttribute("aria-label") || "").toLowerCase();
    if (!label.includes("send")) return;
    const text = composerText();
    log("IG send button clicked, text:", JSON.stringify(text));
    if (text) report(text, "click");
  },
  true
);

// Best-effort inbound capture. Instagram's DM DOM is obfuscated with no direction/id
// attributes, so we watch the thread for new incoming message rows and classify by
// horizontal alignment (incoming = left, outgoing = right). Text we just sent is skipped
// so an outgoing row is never double-counted as inbound. Less reliable than Telegram —
// see docs/ARCHITECTURE.md.
const seenInbound = new Set();

function looksIncoming(row) {
  // Outgoing bubbles sit on the right; incoming on the left. Compare the row's content box
  // centre to the thread's centre. Heuristic, but stable across Instagram's class churn.
  const rect = row.getBoundingClientRect?.();
  if (!rect || !rect.width) return false;
  const parent = row.closest?.("[role='grid'], [aria-label], div")?.getBoundingClientRect?.();
  if (!parent || !parent.width) return false;
  return rect.left + rect.width / 2 < parent.left + parent.width / 2;
}

function armInboundObserver() {
  const container = document.querySelector("[role='grid'], main [aria-label]");
  if (!container) return false;
  const armedAt = Date.now();
  new MutationObserver((mutations) => {
    if (Date.now() - armedAt < 2000) return; // ignore the history render burst
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        const text = (node.textContent || "").trim();
        if (!text || text.length > 4000) continue;
        const tid = threadId();
        if (!tid) continue;
        const key = tid + ":" + text;
        if (seenInbound.has(key)) continue;

        // A media send: record its type + direction (no content — server side has it).
        const media = parseMediaPlaceholder(text);
        if (media) {
          seenInbound.add(key);
          if (seenInbound.size > 2000) seenInbound.clear();
          log("IG media placeholder:", media.direction, media.type);
          sendEvent("instagram", {
            direction: media.direction, chat_id: tid, sent_at: new Date().toISOString(),
            message_type: media.type,
          });
          continue;
        }

        if (isSkippable(text)) continue; // reaction / receipt / typing — not a message
        if (text === lastText()) continue; // our own just-sent text (composer already sent it)
        if (!looksIncoming(node)) continue; // outbound text handled by the composer path

        seenInbound.add(key);
        if (seenInbound.size > 2000) seenInbound.clear();
        log("IG inbound text row");
        sendEvent("instagram", {
          direction: "inbound", chat_id: tid, sent_at: new Date().toISOString(),
          text, message_type: "text",
        });
      }
    }
  }).observe(container, { childList: true, subtree: true });
  log("IG inbound observer armed");
  return true;
}

function lastText() {
  return lastKey.includes(":") ? lastKey.slice(lastKey.indexOf(":") + 1) : "";
}

if (!armInboundObserver()) {
  const iv = setInterval(() => armInboundObserver() && clearInterval(iv), 1500);
  setTimeout(() => clearInterval(iv), 30000);
}
