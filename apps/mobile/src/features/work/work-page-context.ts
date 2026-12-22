import { createContext } from "react";

import type { WorkResult } from "./thread-work";

/** Set while the unfolded right page is open beside the chat. */
export const WorkPageContext = createContext<{
  readonly openResult: (result: WorkResult) => void;
} | null>(null);
