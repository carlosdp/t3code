import type { ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Menu } from "../../components/ui/Menu";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { WorkspaceConnectionTitle } from "./WorkspaceConnectionTitle";
import { useThreadSearchHistory } from "./useThreadSearchHistory";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";

export function ThreadListFilters(props: {
  readonly sectionMenu?: ReactNode;
  readonly searching: boolean;
  readonly compose: { readonly label: string; readonly onPress: () => void } | null;
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly selectionActive?: boolean;
  readonly onToggleSelectionMode?: () => void;
  /** List padding the scroller bleeds through so pills start where row content does. */
  readonly gutter: number;
  /** In the full-width lab header only the ends of the scroll content need safe-area padding. */
  readonly sideInsets: { readonly left: number; readonly right: number } | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls()!;
  const startSearch = (query: string) => {
    workspace.dispatch({
      type: "scroll",
      tab: "threads",
      offset: workspace.getScrollOffset("threads"),
    });
    workspace.dispatch({ type: "search", tab: "threads" });
    if (query) workspace.dispatch({ type: "query", tab: "threads", query });
  };
  const { queries, clear } = useThreadSearchHistory();
  const { themeAppearance } = useAppearancePreferences();
  const selectedEnvironment = props.environments.find(
    (environment) => environment.environmentId === props.selectedEnvironmentId,
  );
  const selectedProject = props.projects.find(
    (project) => project.key === props.selectedProjectKey,
  );
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{
        paddingLeft: 20 + (props.sideInsets?.left ?? 0),
        paddingRight: 20 + (props.sideInsets?.right ?? 0),
        minHeight: 44,
        alignItems: "center",
        gap: 8,
      }}
    >
      <WorkspaceConnectionTitle
        brand={null}
        maxWidth={180}
        onPress={() => openSettings(navigation, "SettingsEnvironments")}
      />
      {!props.searching ? (
        <View className="flex-row -mx-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Search threads`}
            className="size-[44px] items-center justify-center active:opacity-60"
            onPress={() => startSearch("")}
          >
            <SymbolView name="magnifyingglass" size={20} tintColorClassName="accent-icon" />
          </Pressable>
          {queries.length > 0 ? (
            <Menu
              title={gt`Recent searches`}
              actions={[
                ...queries.map((query) => ({ id: "search:" + query, title: query })),
                { id: "clear", title: gt`Clear search history` },
              ]}
              onPressAction={({ nativeEvent }) => {
                if (nativeEvent.event === "clear") clear();
                else if (nativeEvent.event.startsWith("search:"))
                  startSearch(nativeEvent.event.slice(7));
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Recent searches`}
                className="size-[44px] items-center justify-center"
              >
                <SymbolView name="clock" size={19} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </Menu>
          ) : null}
          {props.compose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.compose.label}
              className="size-[44px] items-center justify-center active:opacity-60"
              onPress={props.compose.onPress}
            >
              <SymbolView name="square.and.pencil" size={20} tintColorClassName="accent-icon" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {props.sectionMenu}
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        selectionIcon={selectedEnvironment?.icon}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            image: environment.icon,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
      />
      <ListFilterMenu
        label={selectedProject?.label ?? gt`All projects`}
        accessibilityLabel={gt`Filter threads by project`}
        active={selectedProject !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All projects`,
            state: props.selectedProjectKey === null ? "on" : "off",
          },
          ...props.projects.map((project) => ({
            id: JSON.stringify(project.key),
            title: project.label,
            state: project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onProjectChange(null);
          else {
            const project = props.projects.find(
              (candidate) => JSON.stringify(candidate.key) === id,
            );
            if (project) props.onProjectChange(project.key);
          }
        }}
      />
      {props.selectedEnvironmentId !== null || props.selectedProjectKey !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reset thread filters`}
          className="h-[44px] w-[44px] items-center justify-center"
          onPress={() => {
            props.onEnvironmentChange(null);
            props.onProjectChange(null);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {props.onToggleSelectionMode ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.selectionActive ? gt`Cancel selection` : gt`Select threads`}
          accessibilityState={{ selected: props.selectionActive ?? false }}
          className="min-h-[44px] justify-center active:opacity-70"
          onPress={props.onToggleSelectionMode}
        >
          <Chip
            label={gt({ context: "verb, enters multi-select mode for threads" })`Select`}
            icon="checkmark.circle"
            selected={props.selectionActive}
            glass
            colorScheme={themeAppearance}
          />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
