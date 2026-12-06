import { expect, it, vi } from "vite-plus/test";
import * as SecureStore from "expo-secure-store";
import {
  connectPersonalPush,
  disconnectPersonalPush,
  forgetPersonalPush,
  getPersonalPushState,
  installPersonalPushRegistration,
  setPersonalLiveActivity,
  setPersonalPushAlerts,
  refreshPersonalPush,
} from "./registration";
import * as Notifications from "expo-notifications";
import * as agentLiveActivity from "../agent-awareness/agentLiveActivity";

vi.mock("./liveActivity", () => ({
  loadPersonalLiveActivityEnabled: vi.fn(async () => false),
  savePersonalLiveActivityEnabled: vi.fn(),
  syncPersonalLiveActivity: vi.fn(),
}));

vi.mock("../agent-awareness/agentLiveActivity", () => ({
  addAgentLiveActivityPushTokenListener: vi.fn(() => ({ remove() {} })),
}));

vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { iosForkProductionPush: true } } },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-0000-0000-000000000001" }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: "private",
}));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: vi.fn(async () => ({ granted: true })),
  requestPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: vi.fn(async () => ({ type: "ios", data: "a".repeat(64) })),
  addPushTokenListener: vi.fn(() => ({ remove() {} })),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove() {} }) },
}));

it("can forget an unreachable hub and pair a replacement without reinstalling", async () => {
  let saved: string | null = null;
  vi.mocked(SecureStore.getItemAsync).mockImplementation(async () => saved);
  vi.mocked(SecureStore.setItemAsync).mockImplementation(async (_key, value) => {
    saved = value;
  });
  vi.mocked(SecureStore.deleteItemAsync).mockImplementation(async () => {
    saved = null;
  });
  using request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  const code = "a".repeat(43);
  await connectPersonalPush(`https://retired.tail123.ts.net/#t3-notifications=${code}`);
  expect(getPersonalPushState()).toMatchObject({ configured: true, error: "connection" });
  await disconnectPersonalPush();
  expect(getPersonalPushState().configured).toBe(true);
  await forgetPersonalPush();
  expect(saved).toBeNull();
  expect(getPersonalPushState()).toMatchObject({ configured: false, error: null });
  request.mockResolvedValue(
    new Response(JSON.stringify({ environments: [], deliveryError: null }), { status: 200 }),
  );
  await connectPersonalPush(`https://replacement.tail123.ts.net/#t3-notifications=${code}`);
  expect(getPersonalPushState()).toMatchObject({ configured: true, error: null });
  expect(saved).toContain("replacement.tail123.ts.net");
  await disconnectPersonalPush();
});

it("registers the activity update token separately from the alert token and unregisters on disable", async () => {
  const live = await import("./liveActivity");
  vi.mocked(SecureStore.getItemAsync).mockResolvedValue(
    JSON.stringify({
      origin: "https://hub.tail123.ts.net",
      deviceId: "00000000-0000-0000-0000-000000000001",
      credential: "a".repeat(43),
      preview: true,
    }),
  );
  let rotate: ((token: string | null) => Promise<boolean | void>) | undefined;
  vi.mocked(live.loadPersonalLiveActivityEnabled).mockResolvedValue(true);
  vi.mocked(live.syncPersonalLiveActivity).mockImplementation(async (register) => {
    rotate = register;
    await register("b".repeat(64));
  });
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () =>
        new Response(JSON.stringify({ environments: [], deliveryError: null }), { status: 200 }),
    );
  await setPersonalLiveActivity(true);
  expect(request.mock.calls.at(-1)).toMatchObject([
    "https://hub.tail123.ts.net/activity",
    { method: "POST", body: JSON.stringify({ token: "b".repeat(64) }) },
  ]);
  // A card iOS started from a push reports its token while the app stays in the background.
  const uninstall = installPersonalPushRegistration();
  vi.mocked(agentLiveActivity.addAgentLiveActivityPushTokenListener).mock.calls.at(-1)?.[0](
    "e".repeat(64),
  );
  await refreshPersonalPush();
  uninstall();
  expect(request.mock.calls.map(([, init]) => init?.body)).toContain(
    JSON.stringify({ token: "e".repeat(64) }),
  );
  request.mockRejectedValueOnce(new Error("offline"));
  await expect(rotate!("c".repeat(64))).rejects.toThrow("offline");
  expect(getPersonalPushState()).toMatchObject({ error: null, liveActivityError: "connection" });
  vi.mocked(live.loadPersonalLiveActivityEnabled).mockResolvedValue(false);
  vi.mocked(live.syncPersonalLiveActivity).mockImplementation(async (register) => {
    await register(null);
  });
  await setPersonalLiveActivity(false);
  expect(request.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify({ token: null }));
  vi.mocked(live.syncPersonalLiveActivity).mockRejectedValue(new Error("liveActivityUnavailable"));
  await refreshPersonalPush();
  expect(getPersonalPushState()).toMatchObject({
    error: null,
    status: { deliveryError: null },
    liveActivityError: "unavailable",
  });
  vi.mocked(live.syncPersonalLiveActivity).mockImplementation(async (register) => {
    await register("b".repeat(64));
  });
  vi.mocked(live.loadPersonalLiveActivityEnabled).mockResolvedValue(true);
  request.mockImplementation(
    async (url) =>
      new Response(JSON.stringify({ environments: [], deliveryError: null }), {
        status: String(url).endsWith("/activity") ? 503 : 200,
      }),
  );
  await refreshPersonalPush();
  expect(getPersonalPushState()).toMatchObject({ error: null, liveActivityError: "connection" });
});

it("registers once more, not forever, when iOS reports the same token on every request", async () => {
  vi.mocked(SecureStore.getItemAsync).mockResolvedValue(
    JSON.stringify({
      origin: "https://hub.tail123.ts.net",
      deviceId: "00000000-0000-0000-0000-000000000001",
      credential: "a".repeat(43),
      preview: true,
    }),
  );
  let onToken: ((token: Notifications.DevicePushToken) => void) | undefined;
  vi.mocked(Notifications.addPushTokenListener).mockImplementation((listener) => {
    onToken = listener;
    return { remove() {} };
  });
  // iOS answers every token request through the listener as well.
  vi.mocked(Notifications.getDevicePushTokenAsync).mockImplementation(async () => {
    const token = { type: "ios" as const, data: "d".repeat(64) };
    onToken?.(token);
    return token;
  });
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () =>
        new Response(JSON.stringify({ environments: [], deliveryError: null }), { status: 200 }),
    );
  const uninstall = installPersonalPushRegistration();
  await refreshPersonalPush();
  await refreshPersonalPush();
  const registrations = () =>
    request.mock.calls.filter(([url]) => String(url).endsWith("/register")).length;
  const settled = registrations();
  await refreshPersonalPush();
  uninstall();
  expect(registrations() - settled).toBe(1);
  expect(getPersonalPushState().busy).toBe(false);
});

it("keeps the Live Activity registration without alert permission once chat alerts are off", async () => {
  let saved: string | null = JSON.stringify({
    origin: "https://hub.tail123.ts.net",
    deviceId: "00000000-0000-0000-0000-000000000001",
    credential: "a".repeat(43),
    preview: true,
  });
  vi.mocked(SecureStore.getItemAsync).mockImplementation(async () => saved);
  vi.mocked(SecureStore.setItemAsync).mockImplementation(async (_key, value) => {
    saved = value;
  });
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ granted: false } as never);
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () =>
        new Response(JSON.stringify({ environments: [], deliveryError: null }), { status: 200 }),
    );
  await refreshPersonalPush();
  expect(getPersonalPushState().error).toBe("permission");
  await setPersonalPushAlerts(false);
  const registration = request.mock.calls.find(([url]) => String(url).endsWith("/register"));
  expect(JSON.parse(String(registration?.[1]?.body))).toMatchObject({ alerts: false });
  expect(getPersonalPushState()).toMatchObject({ alerts: false, error: null });
});
