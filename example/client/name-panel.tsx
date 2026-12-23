import { type PluginWorkspacePanelProps, useWorkspace } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";

export function NamePanel({ theme, workspaceId }: PluginWorkspacePanelProps) {
  const name = useWorkspace(workspaceId, (workspace) => workspace.name);
  return (
    <View style={{ flex: 1, padding: 16, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foreground }}>This workspace is {name}</Text>
    </View>
  );
}
