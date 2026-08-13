// Instagram Web adapter (instagram.com/direct/…).
//
// TWO capture paths, network first:
//
// 1. NETWORK (precise) — `ig-net.js` runs in the page world and observes the DM API
//    responses Instagram already fetches. Those carry what the DOM hides: `item_id`
//    (message id), `thread_id`, participant **IGSIDs**, `item_type` and microsecond
//    timestamps. The IGSID is the same identifier the Meta webhook stores as the
//    customer, so it becomes an exact join key on the backend instead of text guessing.
// 2. DOM (fallback) — composer/bubble scraping. Used only while the network path is
//    quiet, so an Instagram API change degrades to the old behaviour instead of going
//    silent.
//
// Read-only throughout: we observe, never send.
const { log, sendEvent, onInvalidated } = window.MessengerAnalyticsCapture;

const NET_TAG = "__msganalytics_ig_net__";
// A message older than this is history being rendered (opening a thread replays it) —
// it feeds the thread map but must never be emitted as "just sent".
const LIVE_WINDOW_MS = 2 * 60 * 1000;
// While the network path is producing live messages, the DOM path stays out of the way.
const NET_TRUST_MS = 10 * 60 * 1000;

// Instagram item_type → our RawMessage.Type vocabulary.
const ITEM_TYPES = {
  text: "text",
  voice_media: "voice",
  media: "image",
  raven_media: "image",
  clip: "video",
  felix_share: "video",
  animated_media: "sticker",
  media_share: "other",
  story_share: "other",
  link: "other",
  location: "location",
};

const threads = new Map(); // thread_id -> {id, username, name}
const seenItems = new Set();
let viewerId = "";
let lastNetLiveAt = 0;

log("instagram capture loaded on", location.href);

// --- network path ---------------------------------------------------------------

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== NET_TAG) return;
  try {
    if (data.viewer_id) viewerId = data.viewer_id;
    (data.threads || []).forEach(rememberThread);
    (data.messages || []).forEach(handleNetMessage);
  } catch (err) {
    log("IG net handler failed:", err && err.message);
  }
});

function rememberThread(thread) {
  const peer = (thread.users || []).find((u) => u.id && u.id !== viewerId);
  if (thread.thread_id && peer) {
    threads.set(thread.thread_id, peer);
  }
}

function handleNetMessage(message) {
  if (!message.item_id || seenItems.has(message.item_id)) return;
  const age = Date.now() - message.sent_at_ms;
  if (!(age < LIVE_WINDOW_MS && age > -LIVE_WINDOW_MS)) return; // history replay
  seenItems.add(message.item_id);
  if (seenItems.size > 5000) seenItems.clear();

  const outgoing = viewerId ? message.user_id === viewerId : false;
  const peer = threads.get(message.thread_id);
  // The peer is the other participant; for our own message the sender is us.
  const peerId = outgoing ? (peer && peer.id) || "" : message.user_id;
  const chatId = message.thread_id || (peer && peer.id) || "";
  if (!chatId && !peerId) return;

  lastNetLiveAt = Date.now();
  log("IG net message", message.item_type, outgoing ? "out" : "in", message.item_id);
  sendEvent("instagram", {
    direction: outgoing ? "outbound" : "inbound",
    chat_id: chatId,
    peer_id: peerId,
    message_id: message.item_id,
    message_type: ITEM_TYPES[message.item_type] || "other",
    text: message.text || "",
    sent_at: new Date(message.sent_at_ms).toISOString(),
  });
}

function netIsLive() {
  return Date.now() - lastNetLiveAt < NET_TRUST_MS;
}

// --- DOM fallback ---------------------------------------------------------------

// A media send renders as a placeholder row ("You sent a voice message."). We can't read
// media content in the DOM (the server webhook + STT handle that), but we CAN record its
// type + direction. "You sent …" is outbound; "<name> sent …" inbound.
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

// Instagram labels your own rows with a "You:" prefix (localised). That prefix is a far
// stronger direction signal than geometry — and the row is a duplicate of what the
// composer already captured, so it must never be re-emitted as inbound.
const OWN_PREFIX = /^(you|siz|sen|вы|ты)\s*:\s*/i;

function isOwnRow(text) {
  if (OWN_PREFIX.test(text)) return true;
  const lastSent = lastKey.slice(lastKey.indexOf(":") + 1);
  return !!lastSent && (text === lastSent || text.endsWith(lastSent));
}

// True system chrome (not a message at all) — reactions, receipts, typing, calls.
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

// The peer's @username, read from the profile link in the thread header. This is the
// bridge to the server: Instagram Web's thread id is NOT Meta's thread id, but the Graph
// API lists each thread's participants by username + IGSID.
const RESERVED_PATHS = new Set([
  "direct", "explore", "reels", "stories", "accounts", "p", "tv", "about", "legal",
  "privacy", "terms", "emails", "challenge", "settings", "your_activity", "s",
]);

function peerUsername() {
  for (const link of document.querySelectorAll("a[href^='/']")) {
    const match = (link.getAttribute("href") || "").match(/^\/([A-Za-z0-9._]{1,30})\/$/);
    if (!match) continue;
    const name = match[1];
    if (RESERVED_PATHS.has(name.toLowerCase())) continue;
    const rect = link.getBoundingClientRect();
    if (rect.top >= 0 && rect.top < 200 && rect.width > 0) return name; // header region
  }
  return "";
}

// instagram.com/direct/t/<thread_id>/ — the stable conversation id.
function threadId() {
  const m = location.pathname.match(/\/direct\/t\/(\d+)/);
  return m ? m[1] : "";
}

const INPUT =
  "textarea[placeholder], div[contenteditable='true'][role='textbox'], div[aria-label='Message']";

function composerText() {
  for (const sel of INPUT.split(",")) {
    const el = document.querySelector(sel.trim());
    if (el) return (el.value ?? el.innerText ?? el.textContent ?? "").trim();
  }
  return "";
}

let lastKey = "";
let lastAt = 0;

function report(text, via) {
  if (netIsLive()) return; // the network path already reported this, with ids
  const tid = threadId();
  if (!tid || !text) return;
  const key = tid + ":" + text;
  const now = Date.now();
  if (key === lastKey && now - lastAt < 1500) return;
  lastKey = key;
  lastAt = now;
  const peer = threads.get(tid);
  log("IG dom send (network quiet)", via);
  sendEvent("instagram", {
    direction: "outbound",
    chat_id: tid,
    peer_id: (peer && peer.id) || "",
    peer_username: peerUsername(),
    sent_at: new Date().toISOString(),
    text,
    message_type: "text",
  });
}

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const input = e.target.closest && e.target.closest(INPUT);
    if (!input) return;
    report(composerText(), "enter");
  },
  true
);

document.addEventListener(
  "click",
  (e) => {
    const btn = e.target.closest && e.target.closest("div[role='button'], button");
    if (!btn) return;
    const label = (btn.textContent || btn.getAttribute("aria-label") || "").toLowerCase();
    if (!label.includes("send")) return;
    report(composerText(), "click");
  },
  true
);

// Inbound DOM fallback: watch the thread for new rows, classifying direction by
// horizontal alignment (incoming = left). Only used while the network path is quiet.
const seenInbound = new Set();

function looksIncoming(row) {
  const rect = row.getBoundingClientRect?.();
  if (!rect || !rect.width) return false;
  const parent = row.closest?.("[role='grid'], [aria-label], div")?.getBoundingClientRect?.();
  if (!parent || !parent.width) return false;
  return rect.left + rect.width / 2 < parent.left + parent.width / 2;
}

let inboundObserver = null;

function armInboundObserver() {
  const container = document.querySelector("[role='grid'], main [aria-label]");
  if (!container) return false;
  const armedAt = Date.now();
  inboundObserver = new MutationObserver((mutations) => {
    if (Date.now() - armedAt < 2000 || netIsLive()) return;
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        const text = (node.textContent || "").trim();
        if (!text || text.length > 4000) continue;
        const tid = threadId();
        if (!tid) continue;
        const key = tid + ":" + text;
        if (seenInbound.has(key)) continue;
        const peer = threads.get(tid);
        const base = { chat_id: tid, peer_id: (peer && peer.id) || "",
                       peer_username: peerUsername(),
                       sent_at: new Date().toISOString() };

        const media = parseMediaPlaceholder(text);
        if (media) {
          seenInbound.add(key);
          sendEvent("instagram", { ...base, direction: media.direction,
                                   message_type: media.type });
          continue;
        }
        // Our own message echoed back into the thread — the composer already reported it.
        if (isOwnRow(text)) continue;
        if (isSkippable(text)) continue;
        if (!looksIncoming(node)) continue;
        seenInbound.add(key);
        if (seenInbound.size > 2000) seenInbound.clear();
        sendEvent("instagram", { ...base, direction: "inbound", text,
                                 message_type: "text" });
      }
    }
  });
  inboundObserver.observe(container, { childList: true, subtree: true });
  log("IG inbound observer armed (fallback)");
  return true;
}

let armTimer = null;
if (!armInboundObserver()) {
  armTimer = setInterval(() => armInboundObserver() && clearInterval(armTimer), 1500);
  setTimeout(() => clearInterval(armTimer), 30000);
}

// Reloading the extension orphans this script; stop observing instead of throwing
// "Extension context invalidated" on every DOM mutation Instagram makes.
onInvalidated(() => {
  clearInterval(armTimer);
  inboundObserver?.disconnect();
  inboundObserver = null;
});
