import type { CommandProjectHealth, CommandProjectMetricTone } from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export const COMMAND_REFRESH_INTERVAL_OPTIONS = [2, 5, 10, 15, 30, 60] as const;

export const COMMAND_HEALTH_META: Record<
  CommandProjectHealth,
  {
    readonly label: Msg | string;
    readonly badgeVariant: "success" | "info" | "warning" | "error" | "secondary";
    readonly dotClassName: string;
    readonly sortRank: number;
  }
> = {
  blocked: {
    label: msg({ context: "project health status" })`Blocked`,
    badgeVariant: "error",
    dotClassName: "bg-destructive",
    sortRank: 0,
  },
  needs_attention: {
    label: msg({ context: "project health status" })`Needs attention`,
    badgeVariant: "warning",
    dotClassName: "bg-warning",
    sortRank: 1,
  },
  active: {
    label: msg({ context: "project health status" })`Active`,
    badgeVariant: "info",
    dotClassName: "bg-info",
    sortRank: 2,
  },
  on_track: {
    label: msg({ context: "project health status" })`On track`,
    badgeVariant: "success",
    dotClassName: "bg-success",
    sortRank: 3,
  },
  wrapping_up: {
    label: msg({ context: "project health status" })`Wrapping up`,
    badgeVariant: "secondary",
    dotClassName: "bg-muted-foreground",
    sortRank: 4,
  },
};

export const COMMAND_METRIC_TONE_CLASS: Record<CommandProjectMetricTone, string> = {
  neutral: "text-muted-foreground",
  positive: "text-success-foreground",
  warning: "text-warning-foreground",
  danger: "text-destructive-foreground",
};

export function phaseDotClassName(phase: string): string {
  switch (phase) {
    case "running":
    case "starting":
    case "preparing":
      return "bg-info";
    case "waiting_for_approval":
    case "waiting_for_input":
    case "waiting":
      return "bg-warning";
    case "failed":
      return "bg-destructive";
    case "completed":
    case "active":
      return "bg-success";
    default:
      return "bg-muted-foreground/60";
  }
}
