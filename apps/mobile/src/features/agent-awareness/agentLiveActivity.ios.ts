import * as Linking from "expo-linking";
import { agentLiveActivityProps } from "../../widgets/agentActivityWidgetTimeline";
import AgentActivity, { type AgentActivityProps } from "../../widgets/AgentActivity";

export function dismissEndedAgentLiveActivities() {
  AgentActivity.dismissEnded();
}

export function getAgentLiveActivities() {
  return AgentActivity.getInstances();
}

export function startAgentLiveActivity(props: AgentActivityProps, staleDate?: Date) {
  const scheme = Linking.createURL("").split("://")[0] || "wade";
  return AgentActivity.start(agentLiveActivityProps(props, scheme), undefined, staleDate);
}
