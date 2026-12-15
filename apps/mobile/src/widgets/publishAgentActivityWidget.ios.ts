import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";

import { getMessages } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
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
  resolve?: MessageResolver,
) {
  await updateTimeline(source, Date.now(), resolve);
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver | undefined,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget");
  widget.updateTimeline(
    agentActivityWidgetTimeline(
      source,
      publishedAt,
      resolve ?? (await getMessages()),
      resolveAppUrlScheme(),
    ),
  );
}
