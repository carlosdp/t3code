import { createContext } from "react";
import type { SpaceFocusLayout } from "../space/space-document";

// Only the rendered labs paint under the rail. Search, selection and the native list keep the app theme.
export const SpaceListContext = createContext<{
  readonly shown: boolean;
  readonly setShown: (shown: boolean) => void;
} | null>(null);

export const SpaceConversationContext = createContext<{
  readonly key: string;
  readonly threadId: string;
  readonly visible: boolean;
  readonly sideWidth: number;
  readonly keyboardInset: number;
  readonly layout: SpaceFocusLayout;
} | null>(null);
