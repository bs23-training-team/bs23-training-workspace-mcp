"use client";

import { Download, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/ui";

/**
 * The buttons in the header of All Users. The Users tab has "Upload users" and "Export all user info"; the Teams tab has "Create team".
 * A component of its own so the rule "Upload users is on the Users tab only" is tested without a browser.
 */
export function UsersPageActions({ tab, onUpload, onExport, onCreateTeam }: { tab: "trainees" | "teams"; onUpload: () => void; onExport: () => void; onCreateTeam: () => void }) {
  if (tab === "teams") {
    return (
      <Button onClick={onCreateTeam}>
        <Plus className="h-4 w-4" /> Create team
      </Button>
    );
  }
  return (
    <>
      <Button variant="secondary" onClick={onUpload}>
        <Upload className="h-4 w-4" /> Upload users
      </Button>
      <Button onClick={onExport}>
        <Download className="h-4 w-4" /> Export all user info
      </Button>
    </>
  );
}
