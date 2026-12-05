import Constants from "expo-constants";
import { AppState } from "react-native";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import {
  addAgentLiveActivityStartTokenListener,
  getAgentLiveActivities,
  startAgentLiveActivity,
} from "../agent-awareness/agentLiveActivity";

let observedId: string | null = null;
let subscription: { remove(): void } | undefined;
let startSubscription: { remove(): void } | undefined;
export function personalLiveActivityEnabled() {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  return (
    AsyncResult.isSuccess(preferences) && preferences.value.personalLiveActivityEnabled === true
  );
}
export async function savePersonalLiveActivityEnabled(enabled: boolean) {
  await Effect.runPromise(
    saveMobilePreferences.run(appAtomRegistry, { personalLiveActivityEnabled: enabled }),
  );
}
export async function syncPersonalLiveActivity(
  register: (token: string | null) => Promise<boolean | void>,
  registerStart: (token: string | null) => Promise<void> = async () => {},
) {
  await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, mobilePreferencesAtom, { suspendOnWaiting: true }),
  );
  if (!personalLiveActivityEnabled()) {
    subscription?.remove();
    subscription = undefined;
    startSubscription?.remove();
    startSubscription = undefined;
    observedId = null;
    for (const activity of getAgentLiveActivities()) await activity.end("immediate");
    await register(null);
    await registerStart(null);
    return;
  }
  startSubscription ??= addAgentLiveActivityStartTokenListener((token) => {
    if (personalLiveActivityEnabled()) void registerStart(token).catch(() => {});
  });
  // In the background the app only reports a card the hub started; it starts one in front.
  const activities = getAgentLiveActivities();
  if (activities.length === 0 && (AppState.currentState !== "active" || !(await register(null))))
    return;
  for (const extra of activities.slice(1)) await extra.end("immediate");
  let activity = activities[0];
  try {
    activity ??=
      startAgentLiveActivity({
        personalFork: true,
        urlScheme:
          typeof Constants.expoConfig?.scheme === "string"
            ? Constants.expoConfig.scheme
            : "t3code-personal",
        title: "",
        subtitle: "",
        activeCount: 0,
        // The hub replaces this as soon as it has the card's token.
        personalSummary: "Updating…",
        updatedAt: new Date().toISOString(),
        activities: [],
      }) ?? undefined;
  } catch {
    throw new Error("liveActivityUnavailable");
  }
  if (!activity) throw new Error("liveActivityUnavailable");
  if (observedId !== activity.getId()) {
    subscription?.remove();
    observedId = activity.getId();
    subscription = activity.addPushTokenListener(({ pushToken }) => {
      if (pushToken && personalLiveActivityEnabled()) void register(pushToken).catch(() => {});
    });
  }
  const token = await activity.getPushToken();
  if (token) await register(token);
}
