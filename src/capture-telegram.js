// Telegram Web adapter (web.telegram.org, "K"/"A" clients). Reads the authoritative
// bubble attributes and funnels sends through window.MessengerAnalyticsCapture.sendEvent("telegram", …).
//
// Send detection is layered so a selector change can't silently break capture:
//   1) composer Enter key / send-button click (primary)
//   2) a MutationObserver on new outgoing bubbles (fallback)
// FRAGILE: selectors track Telegram Web's current DOM — inspect + update here if capture
// stops. Debug in the page console (F12), filter "[MessengerAnalytics]".
const { log, sendEvent, onInvalidated } = window.MessengerAnalyticsCapture;

const SELECTORS = {
  input: ".input-message-input, div[contenteditable='true'][data-tab], .composer_rich_textarea",
  sendButton: "button.send, .btn-send, button.btn-send, button[aria-label='Send Message']",
  messagesContainer: ".bubbles, .messages-container, .MessageList, .custom-scroll",
  outgoingBubble: ".bubble.is-out, .message.is-out, .Message.own",
  incomingBubble: ".bubble.is-in",
  // Elements to strip when reading an inbound bubble's plain text.
  bubbleNoise: ".time, .bubble-tail, .reactions, .document-size, .document-ico, .name, .peer-title",
};

log("telegram capture loaded on", location.href);

// Open peer id from the URL hash (#123456789 user / #-100… chat); falls back to the DOM
// (bubbles carry data-peer-id) when the chat was opened by username (#@name).
function currentChatId() {
  const hash = decodeURIComponent(location.hash || "");
  const m = hash.match(/-?\d{5,}/);
  if (m) return m[0];
  const el = document.querySelector(
    ".bubbles [data-peer-id], .bubble[data-peer-id], .messages-container [data-peer-id], [data-peer-id]"
  );
  const domId = el && el.getAttribute("data-peer-id");
  return domId && /^-?\d+$/.test(domId) ? domId : "";
}

function composerText() {
  for (const sel of SELECTORS.input.split(",")) {
    const el = document.querySelector(sel.trim());
    if (el) return (el.innerText || el.textContent || "").trim();
  }
  return "";
}

let pending = null;

function stashPending(text, via) {
  pending = { chatId: currentChatId(), text, at: Date.now(), via };
  log("pending send", pending);
  setTimeout(() => {
    if (pending && Date.now() - pending.at >= 1400) {
      const p = pending;
      pending = null;
      if (p.chatId) emit(p, "", "");
      else log("drop: no chat id and no bubble resolved");
    }
  }, 1500);
}

// data-peer-id -> chat_id, data-mid -> message id, data-timestamp -> sent time. A message
// still sending carries a TEMP float mid ("1113.0001"); we accept only a plain integer.
function bubbleData(node) {
  const el =
    (node.matches?.("[data-mid]") && node) ||
    node.querySelector?.("[data-mid]") ||
    node.closest?.("[data-mid]") ||
    node;
  const mid = el?.getAttribute?.("data-mid") || "";
  const tsAttr = el?.getAttribute?.("data-timestamp") || "";
  const peerEl = el?.closest?.("[data-peer-id]") || el?.querySelector?.("[data-peer-id]");
  const peerId = peerEl?.getAttribute?.("data-peer-id") || "";
  return {
    mid: /^\d+$/.test(mid) ? mid : "",
    peerId: /^-?\d+$/.test(peerId) ? peerId : "",
    tsIso: /^\d+$/.test(tsAttr) ? new Date(parseInt(tsAttr, 10) * 1000).toISOString() : "",
  };
}

// Coarse media type from a bubble's classes (informational; the server side is
// authoritative). Text is the default.
function bubbleMessageType(node) {
  const b = node.closest?.(".bubble") || node;
  const cl = (b.className || "") + " " + (node.className || "");
  if (/\bvoice\b|audio/i.test(cl) || node.querySelector?.("[class*='voice'], .audio")) return "voice";
  if (/round|video/i.test(cl) || node.querySelector?.("video, .media-video")) return "video";
  if (/sticker/i.test(cl)) return "sticker";
  if (/photo|media-photo/i.test(cl) || node.querySelector?.(".media-photo, img.media-photo")) return "image";
  if (/document|file/i.test(cl)) return "file";
  if (/geo|location/i.test(cl)) return "location";
  return "text";
}

function emit(p, messageId, tsIso) {
  if (!p.chatId) return;
  sendEvent("telegram", {
    direction: "outbound",
    chat_id: p.chatId,
    sent_at: tsIso || new Date(p.at || Date.now()).toISOString(),
    text: p.text || "",
    message_type: p.messageType || "text",
    ...(messageId ? { message_id: messageId } : {}),
  });
}

// Plain text of an inbound bubble (strip time / status / name noise).
function bubbleText(node) {
  const src = node.querySelector?.(".message") || (node.matches?.(".message") ? node : node);
  if (!src) return "";
  const clone = src.cloneNode(true);
  clone.querySelectorAll(SELECTORS.bubbleNoise).forEach((n) => n.remove());
  return (clone.textContent || "").trim();
}

// An inbound (customer) message: its data-mid is already the real server id, so emit at
// once with peer id + mid + timestamp + text read straight from the bubble.
function emitInbound(node) {
  const { mid, peerId, tsIso } = bubbleData(node);
  const chatId = peerId || currentChatId();
  if (!chatId) return;
  sendEvent("telegram", {
    direction: "inbound",
    chat_id: chatId,
    sent_at: tsIso || new Date().toISOString(),
    text: bubbleText(node),
    message_type: bubbleMessageType(node),
    ...(mid ? { message_id: mid } : {}),
  });
}

function isSending(node) {
  const bubble = node.closest?.(".bubble") || node;
  return !!(bubble.classList?.contains("is-sending") || node.querySelector?.(".is-sending"));
}

// Wait — however long the upload takes — for the temp float mid to become the real integer
// the server assigns, then emit. Emit without a mid only if the send finishes without a
// readable id, or a safety cap; a detached bubble is left to the main observer.
function completeWithBubble(node) {
  const p = pending || { chatId: "", text: composerText(), at: Date.now(), via: "observer" };
  p.messageType = bubbleMessageType(node); // text unless the bubble is media
  pending = null;
  let done = false;
  const started = Date.now();
  const HARD_CAP_MS = 10 * 60 * 1000;

  const finishWithMid = () => {
    if (done) return false;
    const { mid, peerId, tsIso } = bubbleData(node);
    if (!mid) return false;
    done = true;
    emit({ ...p, chatId: peerId || p.chatId || currentChatId() }, mid, tsIso);
    return true;
  };
  const bestEffort = (reason) => {
    if (done) return;
    done = true;
    const { peerId, tsIso } = bubbleData(node);
    log("emit without mid:", reason);
    emit({ ...p, chatId: peerId || p.chatId || currentChatId() }, "", tsIso);
  };

  if (finishWithMid()) return;

  const stop = () => {
    mo.disconnect();
    clearInterval(iv);
  };
  const mo = new MutationObserver(() => {
    if (finishWithMid()) stop();
  });
  mo.observe(node, { attributes: true, attributeFilter: ["data-mid", "class"], subtree: true });

  const iv = setInterval(() => {
    if (done || finishWithMid()) return stop();
    if (!document.body.contains(node)) {
      log("bubble detached before mid resolved");
      return stop();
    }
    if (!isSending(node)) {
      stop();
      return bestEffort("send finished, no integer mid");
    }
    if (Date.now() - started > HARD_CAP_MS) {
      stop();
      return bestEffort("hard cap while still sending");
    }
  }, 500);
}

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const input = e.target.closest && e.target.closest(SELECTORS.input);
    if (!input) return;
    const text = composerText();
    log("Enter in composer, text:", JSON.stringify(text));
    if (text) stashPending(text, "enter");
  },
  true
);

document.addEventListener(
  "click",
  (e) => {
    const btn = e.target.closest && e.target.closest(SELECTORS.sendButton);
    if (!btn) return;
    log("send button clicked");
    stashPending(composerText(), "click");
  },
  true
);

let observerArmedAt = 0;
let observer = null;
let observedContainer = null;

function liveContainer() {
  return (
    SELECTORS.messagesContainer
      .split(",")
      .map((s) => document.querySelector(s.trim()))
      .find(Boolean) || null
  );
}

// Every bubble matching `selector` inside an added subtree. Telegram appends several in
// one mutation batch (a burst of messages, a group re-render), so stopping at the first
// match silently dropped the rest.
function bubblesIn(node, selector) {
  const found = [];
  if (node.matches?.(selector)) found.push(node);
  node.querySelectorAll?.(selector).forEach((n) => found.push(n));
  return found;
}

function armObserver() {
  const container = liveContainer();
  if (!container) return false;
  if (container === observedContainer && observer) return true;

  observer?.disconnect();
  observedContainer = container;
  observerArmedAt = Date.now();
  observer = new MutationObserver((mutations) => {
    if (Date.now() - observerArmedAt < 2000) return; // ignore the history render burst
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        const outgoing = bubblesIn(node, SELECTORS.outgoingBubble);
        if (outgoing.length) {
          log("observer: outgoing bubble added");
          completeWithBubble(outgoing[0]);
          continue; // not `return`: other bubbles in this batch still need handling
        }
        for (const bubble of bubblesIn(node, SELECTORS.incomingBubble)) {
          log("observer: incoming bubble added");
          emitInbound(bubble);
        }
      }
    }
  });
  observer.observe(container, { childList: true, subtree: true });
  log("observer armed on", container.className);
  return true;
}

// Telegram REPLACES the whole message container when you switch chats, which left this
// observer bound to a detached node: outbound kept working (its listeners live on
// `document`) while inbound silently stopped after the first chat switch. Re-arm
// whenever the live container is no longer the one being observed.
armObserver();
const rearmTimer = setInterval(() => {
  if (
    !observedContainer ||
    !document.contains(observedContainer) ||
    liveContainer() !== observedContainer
  ) {
    armObserver();
  }
}, 1000);

// Stop cleanly if the extension is reloaded out from under this tab.
onInvalidated(() => {
  clearInterval(rearmTimer);
  observer?.disconnect();
  observer = null;
});
