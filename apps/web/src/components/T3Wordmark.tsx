import type { SVGProps } from "react";

import { T3_WORDMARK_FILL_RULE, T3_WORDMARK_PATH } from "./t3WordmarkPath";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <path d={T3_WORDMARK_PATH} fill="currentColor" fillRule={T3_WORDMARK_FILL_RULE} />
    </svg>
  );
}
