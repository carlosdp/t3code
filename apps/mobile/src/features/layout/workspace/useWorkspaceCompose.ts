import { useGT } from "gt-react-native";
import { Platform } from "react-native";

import { isDuoDevice } from "../../../lib/device-type";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";

export function useWorkspaceCompose() {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  if (!workspace) return null;
  return { label: gt`New chat`, onPress: startNewTask } as const;
}

/** Only supply a compose action here when the tabs or rail don't already host it. */
export function useWorkspaceHeaderCompose() {
  const compose = useWorkspaceCompose();
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const floating = useFloatingWorkspaceTabs();
  const sidebar = useSidebarWorkspaceTabs();
  return Platform.OS === "ios" &&
    !isDuoDevice(deviceType) &&
    !(deviceType === "pad" && layout.usesSplitView) &&
    sidebar !== "picker" &&
    !floating
    ? compose
    : null;
}
