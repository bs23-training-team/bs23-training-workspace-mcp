"use client";

import { useState } from "react";
import { changePassword } from "../api";
import { Button, Card, Field, Input } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";

export function PasswordCard() {
  const toast = useToast();
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState("");
  return (
    <Card title="Change password">
      <div className="space-y-3">
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <Field label="Current password" htmlFor="cp1">
          <Input id="cp1" type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" />
        </Field>
        <Field label="New password" htmlFor="cp2" hint="Minimum 8 characters">
          <Input id="cp2" type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" />
        </Field>
        <Field label="Confirm new password" htmlFor="cp3" error={f.confirm && f.confirm !== f.next ? "Passwords do not match." : undefined}>
          <Input id="cp3" type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" />
        </Field>
        <Button
          onClick={async () => {
            const r = await changePassword(f.current, f.next, f.confirm);
            if (!r.ok) return setError(r.error);
            setError("");
            setF({ current: "", next: "", confirm: "" });
            toast("Password changed.");
          }}
        >
          Update password
        </Button>
      </div>
    </Card>
  );
}

