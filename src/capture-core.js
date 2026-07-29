// Shared capture core, injected on every supported host before the host adapter.
// Exposes window.KotibCapture.{log, sendEvent}. The per-host adapters (capture-telegram.js,
// capture-instagram.js) read the DOM their own way and funnel captured sends through here.
window.KotibCapture = (() => {
  const DEBUG = true;
  const log = (...a) => DEBUG && console.log("[Kotib]", ...a);

  // De-dupe by channel + message id: distinct messages are all captured; one message is
  // never counted twice. Events without a message id (e.g. Instagram) carry no key here —
  // the adapters de-dupe those locally.
  const seen = new Set();

  // Reloading/updating the extension orphans the content scripts already running in open
  // tabs: their chrome.runtime handle dies, and every call throws "Extension context
  // invalidated". Uncaught inside a MutationObserver that fires on each DOM change, that
  // is an endless console flood. Detect it once, tear the adapters down, and tell the
  // employee what to do — a tab reload re-injects the current script.
  let invalidated = false;
  const teardown = [];

  const contextAlive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch (_) {
      return false;
    }
  };

  function markInvalidated() {
    if (invalidated) return;
    invalidated = true;
    console.warn("[Kotib] extension was reloaded — reload this tab to resume capture");
    while (teardown.length) {
      try {
        teardown.pop()();
      } catch (_) {
        /* nothing useful to do while tearing down */
      }
    }
    try {
      hideBanner();
      showBanner({
        title: "Kotib was updated",
        body: "Reload this tab to resume recording — messages sent meanwhile aren't captured.",
        action: "reload",
      });
    } catch (_) {
      /* banner is best-effort */
    }
  }

  // Adapters register their observers/intervals so capture stops cleanly on invalidation.
  function onInvalidated(fn) {
    teardown.push(fn);
  }

  function sendEvent(channel, ev) {
    if (invalidated) return;
    if (!contextAlive()) {
      markInvalidated();
      return;
    }
    if (!ev.chat_id) {
      log("skip: no chat id", { channel, ev });
      return;
    }
    if (ev.message_id) {
      const key = channel + ":" + ev.message_id;
      if (seen.has(key)) {
        log("skip: already captured", key);
        return;
      }
      seen.add(key);
      if (seen.size > 2000) seen.clear();
    }
    const event = { channel, ...ev };
    log("CAPTURED send", event);
    try {
      chrome.runtime.sendMessage({ type: "attribution_event", event }, () => {
        if (chrome.runtime.lastError) log("sendMessage error:", chrome.runtime.lastError.message);
        else log("handed to background");
      });
    } catch (err) {
      // Throws synchronously once the context is gone — never let it escape into the
      // MutationObserver callback that called us.
      markInvalidated();
    }
  }

  // On a capture site, confirm the employee is signed in. If not, the background opens
  // the login page and we show an in-page banner until they authenticate. Capture keeps
  // running meanwhile — events queue and flush once they log in — so nothing is lost.
  function requireAuth() {
    try {
      chrome.runtime.sendMessage({ type: "require_auth" }, (resp) => {
        if (chrome.runtime.lastError) return;
        if (resp && resp.authenticated === false) showBanner();
        else hideBanner();
      });
    } catch (_) {
      /* extension context not ready */
    }
  }

  function el(tag, style, text) {
    const n = document.createElement(tag);
    n.setAttribute("style", style);
    if (text) n.textContent = text;
    return n;
  }

  function showBanner(opts) {
    const title = (opts && opts.title) || "Sign in to Kotib";
    const body =
      (opts && opts.body) || "Your Telegram & Instagram messages aren't being recorded yet.";
    const action = opts && opts.action; // omitted -> the default "Sign in" button
    if (document.getElementById("kotib-auth-banner")) return;
    if (!document.getElementById("kotib-auth-style")) {
      const st = document.createElement("style");
      st.id = "kotib-auth-style";
      st.textContent =
        "@keyframes kotib-drop{from{opacity:0;transform:translate(-50%,-22px)}" +
        "to{opacity:1;transform:translate(-50%,0)}}";
      document.documentElement.appendChild(st);
    }

    const bar = el(
      "div",
      "position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:2147483647;" +
        "display:flex;align-items:center;gap:15px;min-width:440px;max-width:calc(100vw - 32px);" +
        "padding:15px 16px;border-radius:16px;color:#fff;" +
        "font-family:-apple-system,system-ui,'Segoe UI',sans-serif;" +
        "background:linear-gradient(180deg,#211f33,#17162a);" +
        "box-shadow:0 20px 55px rgba(0,0,0,.42),0 0 0 1px rgba(255,255,255,.06);" +
        "animation:kotib-drop .3s cubic-bezier(.2,.85,.25,1)"
    );
    bar.id = "kotib-auth-banner";

    const logo = el(
      "div",
      "width:42px;height:42px;flex:0 0 auto;border-radius:12px;display:grid;place-items:center;" +
        "font:800 21px system-ui;color:#fff;background:linear-gradient(145deg,#8a72ff,#6b4eff);" +
        "box-shadow:0 6px 16px rgba(107,78,255,.55)",
      "K"
    );

    const txt = el("div", "flex:1 1 auto;line-height:1.4");
    txt.append(
      el("div", "font-weight:700;font-size:15px;letter-spacing:-.2px", title),
      el("div", "color:#bcbbd0;font-size:12.5px;margin-top:2px", body)
    );

    const btn = el(
      "button",
      "flex:0 0 auto;border:0;border-radius:11px;padding:11px 20px;cursor:pointer;color:#fff;" +
        "font:700 13.5px system-ui;background:linear-gradient(145deg,#8a72ff,#6b4eff);" +
        "box-shadow:0 8px 20px rgba(107,78,255,.5)",
      action === "reload" ? "Reload" : "Log in"
    );
    btn.addEventListener("click", () => {
      // The reload variant must not touch chrome.runtime — that is exactly what is dead.
      if (action === "reload") return location.reload();
      chrome.runtime.sendMessage({ type: "open_login" });
    });

    const close = el(
      "button",
      "flex:0 0 auto;border:0;background:transparent;color:#8f8ea8;font-size:20px;line-height:1;" +
        "cursor:pointer;padding:2px 4px;margin-left:-6px",
      "×"
    );
    close.addEventListener("click", hideBanner);

    bar.append(logo, txt, btn, close);
    (document.body || document.documentElement).appendChild(bar);
  }

  function hideBanner() {
    const b = document.getElementById("kotib-auth-banner");
    if (b) b.remove();
  }

  // Re-check when the token appears (they just logged in) so the banner clears live.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.accessToken) {
        if (changes.accessToken.newValue) hideBanner();
        else showBanner();
      }
    });
  } catch (_) {
    /* no storage access */
  }

  requireAuth();

  return { log, sendEvent, requireAuth, onInvalidated };
})();
