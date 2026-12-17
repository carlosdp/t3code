import { createContext } from "react";
import type { SpaceFocusLayout } from "../space/space-document";

export const SpaceConversationContext = createContext<{
  readonly key: string;
  readonly visible: boolean;
  readonly keyboardInset: number;
  readonly layout: SpaceFocusLayout;
} | null>(null);
