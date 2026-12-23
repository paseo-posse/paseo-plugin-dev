import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NamePanel } from "./client/name-panel";

export default function contribute(client: PluginClientContext) {
  return client.addWorkspacePanel({
    id: "name",
    title: "Workspace name",
    icon: "Tag",
    Component: NamePanel,
  });
}
