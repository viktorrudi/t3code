import { addPushToStartTokenListener } from "expo-widgets";
import AgentActivity, { type AgentActivityProps } from "../../widgets/AgentActivity";

export function dismissEndedAgentLiveActivities() {
  AgentActivity.dismissEnded();
}

export function getAgentLiveActivities() {
  return AgentActivity.getInstances();
}

export function startAgentLiveActivity(props: AgentActivityProps, staleDate?: Date) {
  return AgentActivity.start(props, undefined, staleDate);
}

/** Lets a server open the card while the app is closed (iOS 17.2+). */
export function addAgentLiveActivityStartTokenListener(listener: (token: string) => void) {
  return addPushToStartTokenListener((event) => listener(event.activityPushToStartToken));
}
