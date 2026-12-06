import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import * as Schema from "effect/Schema";
import { AppState, Platform } from "react-native";
import { HubCredential, HubStatus, hubOrigin } from "./protocol";

import { addAgentLiveActivityPushTokenListener } from "../agent-awareness/agentLiveActivity";
import {
  loadPersonalLiveActivityEnabled,
  savePersonalLiveActivityEnabled,
  syncPersonalLiveActivity,
} from "./liveActivity";

export const personalPushAvailable =
  Platform.OS === "ios" && Constants.expoConfig?.extra?.iosForkProductionPush === true;
const storageKey = "personal-notification-hub";
type State = {
  readonly liveActivity: boolean;
  readonly liveActivityError: "unavailable" | "connection" | null;
  readonly configured: boolean;
  readonly busy: boolean;
  readonly preview: boolean;
  readonly alerts: boolean;
  readonly error: "permission" | "registration" | "connection" | null;
  readonly status: HubStatus | null;
};
let state: State = {
  liveActivity: false,
  liveActivityError: null,
  configured: false,
  busy: false,
  preview: true,
  alerts: true,
  error: null,
  status: null,
};
const listeners = new Set<() => void>();
let serial = Promise.resolve();
let activitySerial = Promise.resolve();
// iOS reports the token to listeners on every request, including the app's own.
let knownDeviceToken: string | null = null;
let knownStartToken: string | null | undefined;
export const getPersonalPushState = () => state;
export function subscribePersonalPush(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
const decodeHubCredential = Schema.decodeUnknownSync(HubCredential);
const decodeHubStatus = Schema.decodeUnknownSync(HubStatus);
async function readCredential(): Promise<HubCredential | null> {
  const value = await SecureStore.getItemAsync(storageKey);
  if (!value) return null;
  try {
    return decodeHubCredential(JSON.parse(value));
  } catch {
    await savePersonalLiveActivityEnabled(false);
    await syncPersonalLiveActivity(async () => {});
    await SecureStore.deleteItemAsync(storageKey);
    knownStartToken = undefined;
    update({ liveActivity: false, configured: false, status: null, error: "registration" });
    return null;
  }
}
async function request(
  credential: HubCredential,
  method: "POST" | "DELETE",
  body?: unknown,
  path = "/register",
) {
  const response = await fetch(`${hubOrigin(credential.origin)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${credential.credential}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(
      response.status === 401 || response.status === 400 ? "registration" : "connection",
    );
  return method === "POST" ? decodeHubStatus(await response.json()) : null;
}
function enqueue(operation: () => Promise<void>) {
  const next = serial.then(async () => {
    update({ busy: true });
    try {
      await operation();
    } catch (error) {
      update({
        error:
          error instanceof Error && error.message === "permission"
            ? "permission"
            : error instanceof Error && error.message === "registration"
              ? "registration"
              : "connection",
      });
    } finally {
      update({ busy: false });
    }
  });
  serial = next;
  return next;
}
async function register(credential: HubCredential) {
  const alerts = credential.alerts !== false;
  update({ configured: true, preview: credential.preview, alerts });
  // Remote registration works without alert permission, which only chat alerts need.
  if (alerts && !(await Notifications.getPermissionsAsync()).granted) {
    await syncActivityRegistration();
    throw new Error("permission");
  }
  const token = await Notifications.getDevicePushTokenAsync();
  if (token.type !== "ios" || typeof token.data !== "string") throw new Error("registration");
  knownDeviceToken = token.data;
  const status = await request(credential, "POST", {
    deviceId: credential.deviceId,
    token: token.data,
    preview: credential.preview,
    alerts,
  });
  update({ error: null, status });
  await syncActivityRegistration();
}
function postActivity<T>(
  body: { token?: string | null; startToken?: string | null },
  read: (status: HubStatus | null) => T,
  fallback: T,
) {
  const next = activitySerial.then(async () => {
    const token = body.token ?? body.startToken;
    if (token && !(await loadPersonalLiveActivityEnabled())) return fallback;
    const current = await readCredential();
    return current ? read(await request(current, "POST", body, "/activity")) : fallback;
  });
  activitySerial = next.then(
    () => update({ liveActivityError: null }),
    () => update({ liveActivityError: "connection" }),
  );
  return next;
}
async function syncActivityRegistration() {
  try {
    await syncPersonalLiveActivity(
      (token) => postActivity({ token }, (status) => status?.activityBusy === true, false),
      async (startToken) => {
        if (startToken === knownStartToken) return;
        await postActivity({ startToken }, () => undefined, undefined);
        knownStartToken = startToken;
      },
    );
    update({ liveActivityError: null });
  } catch (error) {
    update({
      liveActivityError:
        error instanceof Error && error.message === "liveActivityUnavailable"
          ? "unavailable"
          : "connection",
    });
  }
  update({ liveActivity: await loadPersonalLiveActivityEnabled() });
}
export function setPersonalLiveActivity(enabled: boolean) {
  return enqueue(async () => {
    await savePersonalLiveActivityEnabled(enabled);
    const credential = await readCredential();
    if (credential) await syncActivityRegistration();
  });
}
export function refreshPersonalPush() {
  return enqueue(async () => {
    const credential = await readCredential();
    if (credential) await register(credential);
  });
}
export function connectPersonalPush(invitation: string) {
  return enqueue(async () => {
    const link = new URL(invitation.trim());
    const origin = hubOrigin(link.origin);
    const code = new URLSearchParams(link.hash.slice(1)).get("t3-notifications");
    if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error("registration");
    const previous = await readCredential();
    if (previous) throw new Error("registration");
    const permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: true },
    });
    if (!permission.granted) throw new Error("permission");
    const credential = { origin, credential: code, deviceId: Crypto.randomUUID(), preview: true };
    // Persist before the one-use invitation is consumed; retries must retain the same device identity.
    await SecureStore.setItemAsync(storageKey, JSON.stringify(credential), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    await register(credential);
  });
}
export function setPersonalPushAlerts(alerts: boolean) {
  return enqueue(async () => {
    const credential = await readCredential();
    if (!credential) return;
    const next = { ...credential, alerts };
    if (alerts && !(await Notifications.getPermissionsAsync()).granted) {
      const permission = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: true },
      });
      if (!permission.granted) throw new Error("permission");
    }
    await SecureStore.setItemAsync(storageKey, JSON.stringify(next), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    await register(next);
  });
}
export function setPersonalPushPreview(preview: boolean) {
  return enqueue(async () => {
    const credential = await readCredential();
    if (!credential) return;
    const next = { ...credential, preview };
    await SecureStore.setItemAsync(storageKey, JSON.stringify(next), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    await register(next);
  });
}
export function disconnectPersonalPush() {
  return enqueue(async () => {
    const credential = await readCredential();
    if (credential) {
      try {
        await request(credential, "DELETE");
      } catch (error) {
        if (!(error instanceof Error && error.message === "registration")) throw error;
      }
    }
    await savePersonalLiveActivityEnabled(false);
    await syncPersonalLiveActivity(async () => {});
    await SecureStore.deleteItemAsync(storageKey);
    knownStartToken = undefined;
    update({ liveActivity: false, configured: false, error: null, status: null });
  });
}
export function forgetPersonalPush() {
  return enqueue(async () => {
    await savePersonalLiveActivityEnabled(false);
    await syncPersonalLiveActivity(async () => {});
    await SecureStore.deleteItemAsync(storageKey);
    knownStartToken = undefined;
    update({ liveActivity: false, configured: false, error: null, status: null });
  });
}
export function installPersonalPushRegistration() {
  if (!personalPushAvailable) return () => {};
  void refreshPersonalPush();
  const active = AppState.addEventListener("change", (value) => {
    if (value === "active") void refreshPersonalPush();
  });
  // Registered at launch, so a card iOS starts while the app is in the background still
  // reports the token the hub needs to update and end it.
  const activityToken = addAgentLiveActivityPushTokenListener((token) => {
    void postActivity({ token }, () => undefined, undefined).catch(() => {});
  });
  const token = Notifications.addPushTokenListener(({ data }) => {
    if (data === knownDeviceToken) return;
    knownDeviceToken = typeof data === "string" ? data : null;
    void refreshPersonalPush();
  });
  return () => {
    active.remove();
    activityToken.remove();
    token.remove();
  };
}
