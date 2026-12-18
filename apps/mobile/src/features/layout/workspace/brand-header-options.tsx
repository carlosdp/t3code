import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { mSource, msg } from "gt-react-native";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import type { MessageResolver } from "../../../i18n/messages";

export function getCompactBrandHeaderOptions(
  fallbackTitleStyle?: NativeStackNavigationOptions["headerTitleStyle"],
  resolve: MessageResolver = mSource,
): NativeStackNavigationOptions {
  return {
    headerTitleStyle: fallbackTitleStyle,
    title: resolve(msg({ context: "screen title, list of chat threads" })`Threads`),
    unstable_headerLeftItems: undefined,
  };
}

export function getConnectionAwareBrandHeaderOptions(opts: {
  readonly headerWidth: number;
  readonly trailingItemCount?: number;
  readonly onOpenEnvironments: () => void;
  readonly fallbackTitleStyle?: NativeStackNavigationOptions["headerTitleStyle"];
  readonly resolve?: MessageResolver;
}): NativeStackNavigationOptions {
  const maxWidth = Math.max(0, opts.headerWidth - 64 - 44 * (opts.trailingItemCount ?? 1));

  return {
    ...getCompactBrandHeaderOptions(opts.fallbackTitleStyle, opts.resolve),
    headerTitle: () => (
      <WorkspaceConnectionTitle
        brand={null}
        maxWidth={maxWidth}
        onPress={opts.onOpenEnvironments}
      />
    ),
  };
}
