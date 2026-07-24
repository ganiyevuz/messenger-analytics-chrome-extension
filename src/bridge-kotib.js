// Bridge content script — runs on the Kotib web app. Reads the already-signed-in session
// token from the SPA's localStorage and hands it to the extension, so "Sign in with Kotib"
// needs no password. It only reads its own origin's storage and sends it to our background;
// it never touches the page otherwise.
//
// If your SPA stores tokens under different keys, add them below (or have it write a single
// blob: localStorage["kotib.auth"] = JSON.stringify({ access, refresh, apiBase })).
(function () {
  const ACCESS_KEYS = ["access", "accessToken", "kotib_access", "kotib.access"];
  const REFRESH_KEYS = ["refresh", "refreshToken", "kotib_refresh", "kotib.refresh"];
  const BLOB_KEYS = ["kotib.auth", "auth", "authTokens", "tokens"];

  function fromBlob() {
    for (const k of BLOB_KEYS) {
      try {
        const v = JSON.parse(localStorage.getItem(k) || "null");
        const access = v && (v.access || v.accessToken);
        if (access) {
          return { access, refresh: v.refresh || v.refreshToken || "", baseUrl: v.apiBase || v.baseUrl || "" };
        }
      } catch (_) {
        /* not JSON */
      }
    }
    return null;
  }

  function readTokens() {
    const blob = fromBlob();
    if (blob) return blob;
    let access = "";
    let refresh = "";
    for (const k of ACCESS_KEYS) {
      const v = localStorage.getItem(k);
      if (v) { access = v; break; }
    }
    for (const k of REFRESH_KEYS) {
      const v = localStorage.getItem(k);
      if (v) { refresh = v; break; }
    }
    return access ? { access, refresh, baseUrl: "" } : null;
  }

  function push() {
    const t = readTokens();
    if (t && t.access) {
      try {
        chrome.runtime.sendMessage({ type: "kotib_session", ...t });
      } catch (_) {
        /* extension gone */
      }
      return true;
    }
    return false;
  }

  // Grab it now; if the user isn't logged into the site yet, watch until they are.
  if (!push()) {
    let n = 0;
    const iv = setInterval(() => {
      if (push() || ++n > 240) clearInterval(iv); // up to ~2 min
    }, 500);
    window.addEventListener("storage", push);
  }
})();
