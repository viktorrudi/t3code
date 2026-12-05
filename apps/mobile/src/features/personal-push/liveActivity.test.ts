import { expect, it, vi } from "vite-plus/test";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { AppState } from "react-native";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  addAgentLiveActivityStartTokenListener,
  getAgentLiveActivities,
  startAgentLiveActivity,
} from "../agent-awareness/agentLiveActivity";
import { syncPersonalLiveActivity, savePersonalLiveActivityEnabled } from "./liveActivity";

vi.mock("expo-constants", () => ({ default: { expoConfig: { scheme: "t3code-personal" } } }));
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("../../state/preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.success({ personalLiveActivityEnabled: false })),
    saveMobilePreferences: { run: vi.fn(() => Effect.void) },
  };
});
vi.mock("../agent-awareness/agentLiveActivity", () => ({
  addAgentLiveActivityStartTokenListener: vi.fn(() => ({ remove: vi.fn() })),
  getAgentLiveActivities: vi.fn(),
  startAgentLiveActivity: vi.fn(),
}));

it("defaults off, starts only in foreground, observes token rotation, resumes after end and cleans up on disable", async () => {
  appAtomRegistry.set(
    mobilePreferencesAtom as Atom.Writable<
      AsyncResult.AsyncResult<{ personalLiveActivityEnabled: boolean }>
    >,
    AsyncResult.success({ personalLiveActivityEnabled: false }),
  );
  vi.mocked(getAgentLiveActivities).mockReturnValue([]);
  const register = vi.fn(async (_token: string | null) => true);
  const registerStart = vi.fn(async (_token: string | null) => {});
  await syncPersonalLiveActivity(register, registerStart);
  expect(startAgentLiveActivity).not.toHaveBeenCalled();
  appAtomRegistry.set(
    mobilePreferencesAtom as Atom.Writable<
      AsyncResult.AsyncResult<{ personalLiveActivityEnabled: boolean }>
    >,
    AsyncResult.success({ personalLiveActivityEnabled: true }),
  );
  AppState.currentState = "background";
  await syncPersonalLiveActivity(register, registerStart);
  expect(startAgentLiveActivity).not.toHaveBeenCalled();
  const startListener = vi.mocked(addAgentLiveActivityStartTokenListener).mock.calls[0]?.[0];
  startListener?.("start-token");
  expect(registerStart).toHaveBeenLastCalledWith("start-token");
  // A card the hub started while the app was closed reports its token from the background.
  const pushed = {
    getId: () => "pushed",
    getPushToken: async () => "pushed-token",
    addPushTokenListener: vi.fn(() => ({ remove: vi.fn() })),
    end: vi.fn(async () => {}),
  };
  vi.mocked(getAgentLiveActivities).mockReturnValueOnce([pushed as never]);
  await syncPersonalLiveActivity(register, registerStart);
  expect(register).toHaveBeenLastCalledWith("pushed-token");
  expect(startAgentLiveActivity).not.toHaveBeenCalled();
  AppState.currentState = "active";
  register.mockResolvedValue(false);
  await syncPersonalLiveActivity(register);
  expect(startAgentLiveActivity).not.toHaveBeenCalled();
  register.mockResolvedValue(true);
  const remove = vi.fn();
  const activity = {
    getId: () => "activity",
    getPushToken: async () => "initial",
    addPushTokenListener: vi.fn((_listener: (event: { pushToken: string }) => void) => ({
      remove,
    })),
    end: vi.fn(async () => {}),
  };
  vi.mocked(startAgentLiveActivity).mockReturnValue(activity as never);
  AppState.currentState = "active";
  await syncPersonalLiveActivity(register);
  expect(register).toHaveBeenLastCalledWith("initial");
  const listener = activity.addPushTokenListener.mock.calls[0]?.[0] as unknown as (event: {
    pushToken: string;
  }) => void;
  listener({ pushToken: "rotated" });
  expect(register).toHaveBeenLastCalledWith("rotated");
  await syncPersonalLiveActivity(register);
  expect(startAgentLiveActivity).toHaveBeenCalledTimes(2);
  vi.mocked(startAgentLiveActivity).mockReturnValueOnce(null as never);
  await expect(syncPersonalLiveActivity(register)).rejects.toThrow("liveActivityUnavailable");
  vi.mocked(getAgentLiveActivities).mockReturnValue([activity as never]);
  appAtomRegistry.set(
    mobilePreferencesAtom as Atom.Writable<
      AsyncResult.AsyncResult<{ personalLiveActivityEnabled: boolean }>
    >,
    AsyncResult.success({ personalLiveActivityEnabled: false }),
  );
  await syncPersonalLiveActivity(register, registerStart);
  expect(activity.end).toHaveBeenCalledWith("immediate");
  expect(remove).toHaveBeenCalled();
  expect(register).toHaveBeenLastCalledWith(null);
  expect(registerStart).toHaveBeenLastCalledWith(null);
  await savePersonalLiveActivityEnabled(false);
});
