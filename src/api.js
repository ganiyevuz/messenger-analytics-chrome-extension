// Authenticated fetch to the Messenger Analytics backend with one automatic JWT refresh on 401.
import { ENDPOINTS, STORAGE_KEYS, getBaseUrl, getStored, setStored } from "./config.js";

export async function login(baseUrl, username, password) {
  const res = await fetch(baseUrl.replace(/\/+$/, "") + ENDPOINTS.token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error("login_failed");
  const data = await res.json();
  await setStored({
    [STORAGE_KEYS.baseUrl]: baseUrl.replace(/\/+$/, ""),
    [STORAGE_KEYS.access]: data.access,
    [STORAGE_KEYS.refresh]: data.refresh,
  });
  return data;
}

export async function logout() {
  await setStored({
    [STORAGE_KEYS.access]: "",
    [STORAGE_KEYS.refresh]: "",
    [STORAGE_KEYS.employee]: null,
  });
}

async function refreshAccess() {
  const base = await getBaseUrl();
  const { [STORAGE_KEYS.refresh]: refresh } = await getStored(STORAGE_KEYS.refresh);
  if (!refresh) return null;
  const res = await fetch(base + ENDPOINTS.tokenRefresh, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  await setStored({ [STORAGE_KEYS.access]: data.access });
  return data.access;
}

// Returns the Response; throws "unauthenticated" if even a refreshed token is rejected.
export async function apiFetch(path, options = {}, retry = true) {
  const base = await getBaseUrl();
  const { [STORAGE_KEYS.access]: access } = await getStored(STORAGE_KEYS.access);
  const res = await fetch(base + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (res.status === 401 && retry) {
    const fresh = await refreshAccess();
    if (fresh) return apiFetch(path, options, false);
    throw new Error("unauthenticated");
  }
  return res;
}
