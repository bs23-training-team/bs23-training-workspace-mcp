"use client";

import { useState } from "react";
import { useMe } from "../components/hooks";
import { PasswordCard } from "@/features/auth";
import { PmProfileCard } from "@/features/directory";
import { NotificationPreferencesCard } from "@/features/notifications";
import { XpRulesForm } from "@/features/gamification-core";
import { McpTokensCard } from "@/features/mcp";
import { PageHeader, Tabs } from "@/components/ui/ui";

export default function PMSettingsPage() {
  const { db, user } = useMe();
  const [tab, setTab] = useState<"account" | "notifications" | "xp" | "mcp">("account");

  return (
    <div>
      <PageHeader title="Settings" />
      <Tabs
        label="Settings sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "account", label: "Account" },
          { id: "notifications", label: "Notifications" },
          { id: "xp", label: "XP rules & levels" },
          { id: "mcp", label: "AI agent (MCP)" },
        ]}
      />

      {tab === "account" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <PmProfileCard />
          <PasswordCard />
        </div>
      )}

      {tab === "notifications" && (
        <div className="max-w-3xl">
          <NotificationPreferencesCard />
        </div>
      )}

      {tab === "xp" && <XpRulesForm db={db} pmId={user.id} />}

      {tab === "mcp" && (
        <div className="max-w-4xl">
          <McpTokensCard />
        </div>
      )}
    </div>
  );
}
