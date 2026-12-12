import { createFileRoute } from "@tanstack/react-router";

import { CommandSettings } from "../components/settings/CommandSettings";

export const Route = createFileRoute("/_chat/settings/command")({
  component: CommandSettings,
});
