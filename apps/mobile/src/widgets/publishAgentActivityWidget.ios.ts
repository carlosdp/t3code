import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";

import { m, type MessageResolver } from "../i18n/messages";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";

function resolveAppUrlScheme(): string | undefined {
  const url = Linking.createURL("");
  const scheme = url.split("://")[0]?.trim();
  return scheme ? scheme : undefined;
}

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve: MessageResolver = m,
) {
  await updateTimeline(source, Date.now(), resolve);
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget");
  widget.updateTimeline(
    agentActivityWidgetTimeline(source, publishedAt, resolve, resolveAppUrlScheme()),
  );
}
