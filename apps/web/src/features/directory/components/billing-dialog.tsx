"use client";

import { useState } from "react";
import { CENTRAL_RND_LIMITS, type UserProfileResponse } from "@bs23/contracts";
import { changeBilling } from "../api";
import { CENTRAL_RND_LABEL, textOrNull } from "../central-rnd";
import { Alert, Button, Field, Input } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";

/** The two boxes of the dialog. An empty box means "not set". */
export interface BillingForm {
  billType: string;
  nonBilledSince: string;
}

/** What the dialog shows. Pure, so it can be tested without a browser. */
export function BillingBody({ name, form, error, onChange }: { name: string; form: BillingForm; error: string; onChange: (form: BillingForm) => void }) {
  return (
    <>
      <p className="text-sm">
        Change the billing of {name}. Nothing else about the user changes. Empty boxes clear the value. Duration (Days) follows the non-billed date.
      </p>
      {error && <Alert tone="red">{error}</Alert>}
      <Field label={CENTRAL_RND_LABEL.billType} htmlFor="bill-type">
        <Input id="bill-type" maxLength={CENTRAL_RND_LIMITS.billType} value={form.billType} onChange={(e) => onChange({ ...form, billType: e.target.value })} />
      </Field>
      <Field label={CENTRAL_RND_LABEL.nonBilledSince} htmlFor="bill-since">
        <Input id="bill-since" type="date" value={form.nonBilledSince} onChange={(e) => onChange({ ...form, nonBilledSince: e.target.value })} />
      </Field>
    </>
  );
}

/**
 * "Change billing" in the Actions menu of the Central R&D view (PATCH /directory/users/:userId/billing). Only Bill Type and
 * Non-Billed Date change; the API checks every rule (PM only, own workspace) and answers the updated profile.
 */
export function BillingDialog({ userId, name, billType, nonBilledSince, onClose, onSaved }: { userId: string; name: string; billType: string | null; nonBilledSince: string | null; onClose: () => void; onSaved: (profile: UserProfileResponse) => void }) {
  const [form, setForm] = useState<BillingForm>({ billType: billType ?? "", nonBilledSince: nonBilledSince ?? "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError("");
    setSaving(true);
    const r = await changeBilling(userId, { billType: textOrNull(form.billType), nonBilledSince: textOrNull(form.nonBilledSince) });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onSaved(r.data!);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Change billing"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save billing"}
          </Button>
        </>
      }
    >
      <BillingBody name={name} form={form} error={error} onChange={setForm} />
    </Dialog>
  );
}
