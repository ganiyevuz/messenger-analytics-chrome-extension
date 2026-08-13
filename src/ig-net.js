// Instagram network observer — runs in the PAGE (MAIN) world at document_start.
//
// Instagram Web's DOM exposes no message ids, but the DM API responses the page already
// fetches do: item_id, thread_id, participant IGSIDs, item_type and microsecond
// timestamps. We passively read those responses and hand the useful fields to the
// isolated content script via postMessage.
//
// STRICTLY PASSIVE: we wrap fetch/XHR to *observe* responses the page requested anyway.
// We never issue a request, never touch request bodies (they can carry tokens/CSRF), and
// never write anything back to Instagram — the read-only invariant holds.
//
// A content script can't patch the page's fetch (isolated world), which is why this file
// is injected with "world": "MAIN" in the manifest.
(function () {
  const TAG = "__msganalytics_ig_net__";
  // Broad on purpose: we cannot know which endpoint carries DMs on a given Instagram
  // build, so we look at anything plausibly messaging-related and let harvest() decide.
  const INTERESTING = /direct|graphql|threads|inbox|messag|mqtt|realtime|api\/v1/i;
  // Pure telemetry — never contains messages, and often ad-blocked anyway.
  const NOISE = /\/ajax\/(bz|qm)\b|\/logging|\/rsrc\.php|graph\.facebook/i;
  const MAX_DEPTH = 14;
  // Flip to true (or set window.__msganalyticsIgDebug = true) to log every observed endpoint —
  // that is how we discover where a given Instagram build puts its DM payloads.
  let DEBUG = false;
  try {
    DEBUG = !!window.localStorage.getItem("msganalytics_ig_debug");
  } catch (_) { /* storage blocked */ }
  const dbg = (...a) => (DEBUG || window.__msganalyticsIgDebug) && console.log("[MessengerAnalytics/net]", ...a);

  function post(payload) {
    try {
      window.postMessage({ source: TAG, ...payload }, window.location.origin);
    } catch (_) {
      /* never break the page */
    }
  }

  // Instagram sometimes prefixes JSON with an anti-JSON-hijack guard.
  function parseJson(text) {
    if (!text || typeof text !== "string") return null;
    const body = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/, "").trim();
    if (!body || (body[0] !== "{" && body[0] !== "[")) return null;
    try {
      return JSON.parse(body);
    } catch (_) {
      return null;
    }
  }

  function userOf(u) {
    const id = u && (u.pk || u.pk_id || u.id || u.igsid);
    return id ? { id: String(id), username: u.username || "", name: u.full_name || "" } : null;
  }

  /**
   * Deep-scan a response for the two shapes we care about. Written structurally rather
   * than per-endpoint so an Instagram API change degrades instead of breaking:
   *   thread  = { thread_id, users: [...] }
   *   message = { item_id, user_id, timestamp }
   */
  function harvest(root) {
    const threads = [];
    const messages = [];
    let viewerId = "";

    (function walk(node, depth, threadId) {
      if (!node || typeof node !== "object" || depth > MAX_DEPTH) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1, threadId);
        return;
      }

      if (!viewerId && (node.viewer_id || node.viewerId)) {
        viewerId = String(node.viewer_id || node.viewerId);
      }

      const tid = node.thread_id || node.thread_v2_id;
      if (tid) {
        threadId = String(tid);
        if (Array.isArray(node.users)) {
          const users = node.users.map(userOf).filter(Boolean);
          if (users.length) threads.push({ thread_id: threadId, users });
        }
      }

      if (node.item_id && node.timestamp && node.user_id !== undefined) {
        messages.push({
          item_id: String(node.item_id),
          thread_id: threadId || "",
          user_id: String(node.user_id),
          // Instagram timestamps are microseconds since epoch.
          sent_at_ms: Math.round(Number(node.timestamp) / 1000),
          item_type: node.item_type || "text",
          text: typeof node.text === "string" ? node.text : "",
        });
      }

      for (const key in node) {
        if (key === "users") continue; // already handled above
        walk(node[key], depth + 1, threadId);
      }
    })(root, 0, "");

    if (threads.length || messages.length || viewerId) {
      dbg("harvested", { threads: threads.length, messages: messages.length, viewerId });
      post({ threads, messages, viewer_id: viewerId });
    }
  }

  function observe(url, text, via) {
    if (NOISE.test(url || "")) return;
    if (!INTERESTING.test(url || "")) return;
    const data = parseJson(text);
    dbg(via, (url || "").slice(0, 120), data ? "json ✓" : "not json", (text || "").length + "b");
    if (data) harvest(data);
  }

  // --- fetch ---------------------------------------------------------------------
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function (...args) {
      const promise = originalFetch.apply(this, args);
      try {
        const input = args[0];
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (INTERESTING.test(url)) {
          promise
            .then((response) => {
              // clone() so the page still consumes its own body untouched.
              response.clone().text().then((text) => observe(url, text, "fetch")).catch(() => {});
            })
            .catch(() => {});
        }
      } catch (_) {
        /* observation must never affect the request */
      }
      return promise;
    };
  }

  // --- XMLHttpRequest ------------------------------------------------------------
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__msganalyticsUrl = url;
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (INTERESTING.test(this.__msganalyticsUrl || "")) {
        this.addEventListener("load", () => {
          try {
            if (this.responseType === "" || this.responseType === "text") {
              observe(this.__msganalyticsUrl, this.responseText, "xhr");
            }
          } catch (_) {
            /* ignore */
          }
        });
      }
    } catch (_) {
      /* ignore */
    }
    return originalSend.apply(this, args);
  };

  // --- WebSocket ------------------------------------------------------------------
  // Instagram's realtime DMs arrive on wss://gateway.instagram.com/ws/realtime as BINARY
  // MQTT/Thrift frames — Meta's proprietary framing, not JSON. We deliberately do not try
  // to decode it: it would be fragile, CPU-heavy and could break on any Instagram release.
  // The one field the page can't give us — the thread's customer IGSID — is instead
  // resolved server-side from the official Graph API (integrations/meta/threads.py).
  //
  // We still watch the socket because it costs nothing: some builds send JSON text frames,
  // and if one does we harvest it. Binary frames are only counted, for diagnostics.
  let binaryFrames = 0;
  const OriginalWebSocket = window.WebSocket;

  if (typeof OriginalWebSocket === "function") {
    // A Proxy keeps `new`, the prototype chain and statics intact; subclassing would not.
    window.WebSocket = new Proxy(OriginalWebSocket, {
      construct(target, args) {
        const socket = new target(...args);
        const url = String(args[0] || "");
        dbg("ws open", url.slice(0, 120));
        try {
          socket.addEventListener("message", (event) => {
            try {
              if (typeof event.data === "string") {
                const data = parseJson(event.data);
                if (data) {
                  dbg("ws text frame — parsing");
                  harvest(data);
                }
              } else if (++binaryFrames % 50 === 1) {
                dbg("ws binary frames:", binaryFrames, "(MQTT — not decoded by design)");
              }
            } catch (_) {
              /* never break the page */
            }
          });
        } catch (_) {
          /* ignore */
        }
        return socket;
      },
    });
  }
})();
