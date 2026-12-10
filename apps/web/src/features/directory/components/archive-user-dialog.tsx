"use client";

import { useState } from "react";
import { ARCHIVE_NOTE_MAX, ARCHIVE_REASONS, type ArchiveReason } from "@bs23/contracts";
import { archiveUser } from "../api";
import { Alert, Button, Field, Select, Textarea } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";

const REASON_LABEL: Record<ArchiveReason, string> = {
  COMPLETED_TRAINING: "Completed training",
  MOVED_TO_SBU: "Moved to SBU",
  MOVED_TO_OTHER_SIDE: "Moved to another side",
  LEFT_COMPANY: "Left the company",
  OTHER: "Other",
};

/**
 * Archive a user by hand (POST /directory/users/:userId/archive). A reason and a note are required: the note says why.
 * The API checks every rule (the user is in the workspace, not archived yet); this dialog only shows what came back.
 * The user can no longer sign in and moves to the Archive; Active or Edit user brings them back.
 */
export function ArchiveUserDialog({ userId, name, onClose, onArchived }: { userId: string; name: string; onClose: () => void; onArchived: () => void }) {
  const [reason, setReason] = useState<ArchiveReason>("COMPLETED_TRAINING");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError("");
    if (!note.trim()) return setError("Write a note: why is this user archived?");
    setSaving(true);
    const r = await archiveUser(userId, { reason, note: note.trim() });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onArchived();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Archive user"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Archiving…" : "Archive user"}
          </Button>
        </>
      }
    >
      <Alert tone="amber">
        {name} can no longer sign in and moves to the Archive. Nothing is deleted. You can bring them back with Active on the Archive page.
      </Alert>
      <Field label="Reason" htmlFor="arch-reason" required>
        <Select id="arch-reason" value={reason} onChange={(e) => setReason(e.target.value as ArchiveReason)}>
          {ARCHIVE_REASONS.map((r) => (
            <option key={r} value={r}>
              {REASON_LABEL[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Note" htmlFor="arch-note" required error={error}>
        <Textarea id="arch-note" rows={4} maxLength={ARCHIVE_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is this user archived?" />
      </Field>
      <p className="text-xs text-muted">The reason and the note are saved in the Feedback history.</p>
    </Dialog>
  );
}
