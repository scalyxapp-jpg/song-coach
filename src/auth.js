/** Bring Your Own Pollen: device flow, no app key and no secret in this repo. */

const ENTER = "https://enter.pollinations.ai";
const STORAGE_KEY = "song-coach:key";
const SCOPE = "generate keys usage";

/** The visitor's scoped key lives in this tab only. */
export function readKey() {
  try {
    return sessionStorage.getItem(STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveKey(key) {
  try {
    sessionStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Private browsing can block storage; the key still works for this session.
  }
}

export function forgetKey() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

async function post(path, fields) {
  const response = await fetch(`${ENTER}${path}`, {
    method: "POST",
    body: new URLSearchParams(fields),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok && !body.error) {
    throw new Error(
      body.error_description || `Request failed (${response.status})`,
    );
  }
  return body;
}

/** Ask Enter for a short user code the visitor approves in their browser. */
export async function requestDeviceCode() {
  const data = await post("/api/device/code", { scope: SCOPE });
  if (!data.device_code || !data.user_code || !data.verification_uri_complete) {
    throw new Error("Pollinations did not return a device code.");
  }
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    url: data.verification_uri_complete,
    interval: Number(data.interval) || 5,
    expiresIn: Number(data.expires_in) || 1800,
  };
}

/**
 * Poll until the visitor approves the code.
 * @returns {Promise<{key: string}>}
 */
export async function connect(onCode) {
  const start = await requestDeviceCode();
  onCode({ code: start.userCode, url: start.url });
  const deadline = Date.now() + start.expiresIn * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) =>
      setTimeout(resolve, (start.interval + 1) * 1000),
    );
    const data = await post("/api/device/token", {
      device_code: start.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (data.access_token) return { key: data.access_token };
    if (
      data.error &&
      !["authorization_pending", "slow_down"].includes(data.error)
    ) {
      throw new Error(data.error_description || data.error);
    }
  }
  throw new Error("The sign-in code expired. Try again.");
}
