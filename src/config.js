// Shared config + storage helpers. The backend base URL and JWT tokens live in
// chrome.storage.local, set from the popup. Keep host_permissions in manifest.json in
// sync with whatever base URL you point this at.
export const DEFAULT_BASE_URL = "http://localhost:8000";
// The Messenger Analytics web app (SPA). "Sign in with Messenger Analytics" opens it so the bridge content script can
// read the already-signed-in session token. Keep in sync with the manifest content-script
// match + host_permissions for the frontend.
export const DEFAULT_FRONTEND_URL = "http://localhost:5173";

export const STORAGE_KEYS = {
  baseUrl: "baseUrl",
  frontendUrl: "frontendUrl",
  access: "accessToken",
  refresh: "refreshToken",
  employee: "employee", // {employee_id, full_name, company}
  queue: "eventQueue",
};

export async function getStored(keys) {
  return chrome.storage.local.get(keys);
}

export async function setStored(obj) {
  return chrome.storage.local.set(obj);
}

export async function getBaseUrl() {
  const { [STORAGE_KEYS.baseUrl]: baseUrl } = await getStored(STORAGE_KEYS.baseUrl);
  return (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export async function getFrontendUrl() {
  const { [STORAGE_KEYS.frontendUrl]: url } = await getStored(STORAGE_KEYS.frontendUrl);
  return (url || DEFAULT_FRONTEND_URL).replace(/\/+$/, "");
}

export const ENDPOINTS = {
  token: "/api/v1/auth/token",
  tokenRefresh: "/api/v1/auth/token/refresh",
  whoami: "/api/v1/integrations/attribution/me",
  events: "/api/v1/integrations/attribution/events",
};
