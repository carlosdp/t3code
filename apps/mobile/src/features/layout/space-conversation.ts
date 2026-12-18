import { createContext } from "react";
import type { SpaceFocusLayout } from "../space/space-document";

export const SpaceConversationContext = createContext<{
  readonly key: string;
  readonly threadId: string;
  readonly visible: boolean;
  readonly sideWidth: number;
  readonly keyboardInset: number;
  readonly layout: SpaceFocusLayout;
} | null>(null);
