import { createFileRoute } from "@tanstack/react-router";

import { CommandPage, type CommandRouteSearch } from "../components/command/CommandPage";

export const Route = createFileRoute("/_chat/command")({
  validateSearch: (raw: Record<string, unknown>): CommandRouteSearch => ({
    env: typeof raw.env === "string" && raw.env.trim() ? raw.env.trim() : undefined,
    project: typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : undefined,
    thread: raw.thread === true || raw.thread === "true" ? true : undefined,
  }),
  component: CommandPage,
});
