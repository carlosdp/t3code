import { createContext } from "react";
import type { WorkspaceBarAction } from "../../native/v5-workspace-context";
import type { SpaceFocusLayout } from "../space/space-document";

// Only the rendered labs paint under the rail. Search, selection and the native list keep the app theme.
export const SpaceListContext = createContext<{
  readonly shown: boolean;
  readonly setShown: (shown: boolean) => void;
} | null>(null);

/** Lets the scene put its own Back in the rail, where New chat otherwise is. */
export const SpaceRailBackContext = createContext<{
  readonly back: WorkspaceBarAction | null;
  readonly setBack: (back: WorkspaceBarAction | null) => void;
} | null>(null);

interface SpaceConversationFocus {
  readonly key: string;
  readonly threadId: string;
  readonly visible: boolean;
  readonly sideWidth: number;
  /** The scientist stands at the end of the strip, so the callout goes before them. */
  readonly calloutBefore: boolean;
  readonly keyboardInset: number;
  readonly layout: SpaceFocusLayout;
}

export const SpaceConversationContext = createContext<SpaceConversationFocus | null>(null);

/** A hire being spoken over Chats. Only the scene turns to it; the list keeps its bars and rail. */
export const SpaceHireContext = createContext<SpaceConversationFocus | null>(null);
