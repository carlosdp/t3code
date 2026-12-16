import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";
import { getMessages } from "gt-react-native";
import { AppState } from "react-native";

import type { MessageResolver } from "../i18n/messages";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "../lib/foundation-fast-refresh";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";

declare const module: { readonly hot?: FoundationHotModule } | undefined;

const layouts = [
  { kind: "AgentActivity", load: () => import("./AgentActivityWidget") },
  { kind: "SpaceSpotlight", load: () => import("./SpaceSpotlight") },
  { kind: "SpaceWorkbench", load: () => import("./SpaceWorkbench") },
  { kind: "SpaceRoster", load: () => import("./SpaceRoster") },
  { kind: "SpaceRequests", load: () => import("./SpaceRequests") },
];

async function loadInstalledWidgets() {
  const controls = requireOptionalNativeModule<{
    hasInstalledWidget?: (kind: string) => Promise<boolean>;
  }>("T3NativeControls");
  async function isInstalled(kind: string) {
    // Binaries predating the installation check only shipped AgentActivity.
    if (!controls?.hasInstalledWidget) return kind === "AgentActivity";
    try {
      return await controls.hasInstalledWidget(kind);
    } catch {
      return true;
    }
  }
  const widgets = await Promise.all(
    layouts.map(async ({ kind, load }) =>
      (await isInstalled(kind)) ? (await load()).default : null,
    ),
  );
  return widgets.filter((widget) => widget !== null);
}

let foregroundWidgets: ReturnType<typeof loadInstalledWidgets> | undefined;
let publishLatest: (() => Promise<void>) | undefined;

function installedWidgets() {
  if (AppState.currentState === "background") return loadInstalledWidgets();
  if (foregroundWidgets) return foregroundWidgets;
  const pending = loadInstalledWidgets();
  foregroundWidgets = pending;
  void pending.catch(() => {
    if (foregroundWidgets === pending) foregroundWidgets = undefined;
  });
  return pending;
}

function resolveAppUrlScheme(): string | undefined {
  const url = Linking.createURL("");
  const scheme = url.split("://")[0]?.trim();
  return scheme ? scheme : undefined;
}

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve?: MessageResolver,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  if (!publishLatest) {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") foregroundWidgets = undefined;
      if (state === "active" && !foregroundWidgets) {
        void publishLatest?.().catch((error: unknown) => {
          console.warn("Could not update agent activity widget", error);
        });
      }
    });
    disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () =>
      subscription.remove(),
    );
  }

  // A widget added while backgrounded needs the last snapshot with its original stale date.
  const publishedAt = Date.now();
  const published = new Set<typeof import("./AgentActivityWidget").default>();
  async function updateTimeline() {
    const widgets = await installedWidgets();
    if (publishLatest !== updateTimeline || widgets.every((widget) => published.has(widget)))
      return;
    const messages = resolve ?? (await getMessages());
    if (publishLatest !== updateTimeline) return;
    const timeline = agentActivityWidgetTimeline(
      source,
      publishedAt,
      messages,
      resolveAppUrlScheme(),
    );
    for (const widget of widgets) {
      if (published.has(widget)) continue;
      widget.updateTimeline(timeline);
      published.add(widget);
    }
  }
  publishLatest = updateTimeline;
  await updateTimeline();
}
