import { ENDPOINTS, STORAGE_KEYS, setStored } from "./config.js";
import { apiFetch, logout } from "./api.js";

const $ = (id) => document.getElementById(id);

function show(view) {
  for (const v of ["loading", "authed", "unauthed"]) {
    $(v).classList.toggle("hidden", v !== view);
  }
}

function openLoginPage(query = "") {
  chrome.tabs.create({ url: chrome.runtime.getURL("src/login.html" + query) });
  window.close();
}

async function whoami() {
  try {
    const res = await apiFetch(ENDPOINTS.whoami);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

async function init() {
  show("loading");
  const who = await whoami(); // always re-check auth on open
  if (!who) return show("unauthed");
  await setStored({ [STORAGE_KEYS.employee]: who });
  $("avatar").textContent = (who.full_name || "?").trim().charAt(0).toUpperCase();
  $("name").textContent = who.full_name;
  $("company").textContent = who.company;
  show("authed");
}

// Both open the full login page; "?sso=1" auto-starts the Messenger Analytics session sign-in there.
$("ssoLogin").addEventListener("click", () => openLoginPage("?sso=1"));
$("pwLogin").addEventListener("click", () => openLoginPage());
$("logout").addEventListener("click", async () => {
  await logout();
  show("unauthed");
});

init();
