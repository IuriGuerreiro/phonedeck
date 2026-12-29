// What AI assistants may do through MCP (src-tauri/src/mcp.rs).
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { api, type McpInfo } from "@/api";
import { Switch } from "@/components/shared/Switch";
import { SettingRow, SettingSection } from "../SettingRow";

export function AssistantsSection() {
  const [info, setInfo] = useState<McpInfo | null>(null);
  useEffect(() => {
    api.mcpInfo().then(setInfo, (e) => toast.error(String(e)));
  }, []);
  if (!info) return <p className="text-sm text-muted-foreground">Loading…</p>;

  async function set(change: Partial<McpInfo["settings"]>) {
    if (!info) return;
    const settings = { ...info.settings, ...change };
    try {
      await api.setMcp(settings);
      setInfo({ ...info, settings });
    } catch (e) {
      toast.error(String(e));
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {info.error && <p role="alert" className="text-sm text-destructive">{info.error}</p>}
      <SettingSection title="AI assistants">
        <SettingRow
          label="Allow assistants"
          description="Assistants on this PC can see accounts, phones, posts and statistics, save drafts and schedule posts. Posts already scheduled stay scheduled when this is off."
        >
          <Switch label="Allow assistants" checked={info.settings.enabled} onChange={(enabled) => set({ enabled })} />
        </SettingRow>
        <SettingRow
          label="Approve public posts"
          description="Posts visible to everyone wait on the Posting page until you approve them. Turn off to let assistants publish without asking. An assistant that can run commands on this PC could get around this."
        >
          <Switch label="Approve public posts" checked={info.settings.approvePublic} onChange={(approvePublic) => set({ approvePublic })} />
        </SettingRow>
      </SettingSection>
      <SettingSection title="Connect Claude Code">
        <div className="flex flex-col gap-2 px-4 py-3.5">
          <p className="text-xs text-muted-foreground">Run this on the PC running Tapfleet. Other assistants: see mcp/README.md.</p>
          <code className="select-all break-all rounded bg-muted px-2 py-1 text-xs">
            claude mcp add --scope user tapfleet -- node "{info.serverPath}"
          </code>
        </div>
      </SettingSection>
    </div>
  );
}
