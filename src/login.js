import {
  DEFAULT_BASE_URL, ENDPOINTS, STORAGE_KEYS,
  getBaseUrl, getFrontendUrl, getStored, setStored,
} from "./config.js";
import { apiFetch, login } from "./api.js";

const $ = (id) => document.getElementById(id);

function status(el, msg, kind) {
  el.textContent = msg || "";
  el.className = "status" + (msg ? " show " + kind : "");
}

async function whoami() {
  try {
    const res = await apiFetch(ENDPOINTS.whoami);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

function showDone(who) {
  $("signin").classList.add("hidden");
  $("loginHint").classList.add("hidden");
  $("doneName").textContent = who.full_name;
  $("doneCompany").textContent = who.company;
  $("done").classList.remove("hidden");
  setStored({ [STORAGE_KEYS.employee]: who });
}

async function init() {
  $("baseUrl").value = await getBaseUrl();
  $("frontendUrl").value = await getFrontendUrl();
  const who = await whoami();
  if (who) return showDone(who); // already signed in
  if (new URLSearchParams(location.search).get("sso") === "1") startSso();
}

// --- Sign in with Messenger Analytics (SSO) ---------------------------------------------------------

let ssoPolling = false;

async function startSso() {
  if (ssoPolling) return;
  ssoPolling = true;
  await setStored({ [STORAGE_KEYS.frontendUrl]: ($("frontendUrl").value || "").trim() });
  status($("ssoStatus"), "Opening Messenger Analytics… sign in there if asked, then come back.", "ok");
  $("ssoBtn").disabled = true;
  chrome.runtime.sendMessage({ type: "msganalytics_sso" });

  let n = 0;
  const iv = setInterval(async () => {
    const who = await whoami();
    if (who) {
      clearInterval(iv);
      showDone(who);
    } else if (++n > 180) {
      clearInterval(iv);
      ssoPolling = false;
      $("ssoBtn").disabled = false;
      status($("ssoStatus"), "Couldn't detect a Messenger Analytics session. Make sure you're logged into the Messenger Analytics site.", "err");
    }
  }, 1000);
}

// The bridge stores the token via the background — react the instant it lands.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEYS.access] && changes[STORAGE_KEYS.access].newValue) {
    whoami().then((who) => who && showDone(who));
  }
});

$("ssoBtn").addEventListener("click", startSso);

// --- Password sign-in -----------------------------------------------------------------

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  status($("status"), "");
  const baseUrl = ($("baseUrl").value || DEFAULT_BASE_URL).trim();
  const username = $("username").value.trim();
  const password = $("password").value;
  if (!username || !password) return status($("status"), "Enter your username and password.", "err");

  $("submit").disabled = true;
  $("submit").textContent = "Signing in…";
  try {
    await login(baseUrl, username, password);
    const who = await whoami();
    if (who) showDone(who);
    else status($("status"), "Signed in, but your account has no employee profile.", "err");
  } catch {
    status($("status"), "Login failed. Check the URL and credentials.", "err");
  } finally {
    $("submit").disabled = false;
    $("submit").textContent = "Log in";
  }
});

init();
