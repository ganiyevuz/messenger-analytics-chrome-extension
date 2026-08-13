// Background service worker: buffers captured send-events and flushes them to the
// backend in batches, retrying on failure so a brief outage never loses attribution.
import { ENDPOINTS, STORAGE_KEYS, getFrontendUrl, getStored, setStored } from "./config.js";
import { apiFetch } from "./api.js";

const FLUSH_ALARM = "msganalytics_flush";
const FLUSH_MINUTES = 0.25; // ~15s
const MAX_BATCH = 100;

// Trace the flush side in the service-worker console: chrome://extensions → this
// extension → "service worker" (Inspect). Filter on "[MessengerAnalytics]".
const DEBUG = true;
const log = (...a) => DEBUG && console.log("[MessengerAnalytics]", ...a);

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: FLUSH_MINUTES });
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: FLUSH_MINUTES });
});

// Messages from content scripts (captured sends) and pages (auth).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "attribution_event" && msg.event) {
    log("queued event", msg.event);
    enqueue(msg.event).then(() => {
      sendResponse({ ok: true });
      flush();
    });
    return true; // keep the port open for the async sendResponse
  }
  if (msg.type === "require_auth") {
    // A capture site loaded — make sure the employee is signed in, else prompt.
    authState().then((state) => {
      if (state === "anon") openLoginPage();
      sendResponse({ authenticated: state !== "anon" });
    });
    return true;
  }
  if (msg.type === "open_login") {
    openLoginPage();
    sendResponse({ ok: true });
    return true;
  }
  // The bridge (running on the Messenger Analytics web app) found a signed-in session — adopt it.
  if (msg.type === "msganalytics_session" && msg.access) {
    const patch = { [STORAGE_KEYS.access]: msg.access };
    if (msg.refresh) patch[STORAGE_KEYS.refresh] = msg.refresh;
    if (msg.baseUrl) patch[STORAGE_KEYS.baseUrl] = msg.baseUrl.replace(/\/+$/, "");
    setStored(patch).then(() => {
      log("adopted Messenger Analytics web session");
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === "msganalytics_sso") {
    getFrontendUrl().then((url) => {
      chrome.tabs.create({ url });
      sendResponse({ ok: true });
    });
    return true;
  }
});

// 'ok' = valid session, 'anon' = no/expired token (prompt login), 'unknown' = backend
// unreachable (don't nag — we have a token, the flush will retry).
async function authState() {
  const { [STORAGE_KEYS.access]: access } = await getStored(STORAGE_KEYS.access);
  if (!access) return "anon";
  try {
    const res = await apiFetch(ENDPOINTS.whoami);
    if (res.ok) return "ok";
    return res.status === 401 ? "anon" : "unknown";
  } catch {
    return "unknown";
  }
}

let lastLoginPrompt = 0;
function openLoginPage() {
  const now = Date.now();
  if (now - lastLoginPrompt < 15000) return; // don't spam tabs
  lastLoginPrompt = now;
  chrome.tabs.create({ url: chrome.runtime.getURL("src/login.html") });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FLUSH_ALARM) flush();
});

async function enqueue(event) {
  const { [STORAGE_KEYS.queue]: queue = [] } = await getStored(STORAGE_KEYS.queue);
  queue.push(event);
  await setStored({ [STORAGE_KEYS.queue]: queue });
}

let flushing = false;

async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    const { [STORAGE_KEYS.queue]: queue = [], [STORAGE_KEYS.access]: access } =
      await getStored([STORAGE_KEYS.queue, STORAGE_KEYS.access]);
    if (!queue.length) return;
    if (!access) {
      log("flush skipped: not logged in (", queue.length, "queued)");
      return;
    }

    const batch = queue.slice(0, MAX_BATCH);
    log("flushing", batch.length, "events");
    let res;
    try {
      res = await apiFetch(ENDPOINTS.events, {
        method: "POST",
        body: JSON.stringify({ events: batch }),
      });
    } catch (e) {
      log("flush failed (kept for retry):", e.message);
      return; // network error or auth lost — keep the queue for the next flush
    }
    log("POST /events ->", res.status);
    if (res.ok) {
      const { [STORAGE_KEYS.queue]: current = [] } = await getStored(STORAGE_KEYS.queue);
      await setStored({ [STORAGE_KEYS.queue]: current.slice(batch.length) });
    }
    // Non-OK (e.g. 400 for a since-unlinked employee): drop this batch so it can't wedge
    // the queue forever — the events are low-value and the sweep won't match them anyway.
    else if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      const { [STORAGE_KEYS.queue]: current = [] } = await getStored(STORAGE_KEYS.queue);
      await setStored({ [STORAGE_KEYS.queue]: current.slice(batch.length) });
    }
  } finally {
    flushing = false;
  }
}
