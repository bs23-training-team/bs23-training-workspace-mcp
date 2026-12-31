"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PROFILE_BIO_MAX, PROFILE_NAME_MAX, type MyDirectoryResponse } from "@bs23/contracts";
import { PasswordCard, useSessionUser } from "@/features/auth";
import { announceOwnProfileChanged, CentralRndCard, PhotoPicker } from "@/features/directory";
import { getMyProfile, removeMyPhoto, saveMyPhoto, saveMyProfile } from "@/features/directory/api";
import { Button, Card, Field, Input, KeyValue, PageHeader, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { formatDate, MODE_LABEL, POSITION_LABEL } from "@/lib/utils";

export default function TraineeProfilePage() {
  const toast = useToast();
  // The own-profile answer carries no resource: the signed-in session says whether the user is Central R&D.
  const isCentralRnd = useSessionUser()?.resource === "CENTRAL_RND";
  // null until the first answer
  const [profile, setProfile] = useState<MyDirectoryResponse | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let outdated = false; // leaving the page, or a newer read, wins over this answer
    void getMyProfile().then((r) => {
      if (outdated) return;
      if (r.ok && r.data) {
        setProfile(r.data);
        setName(r.data.name);
        setBio(r.data.bio ?? "");
        setError("");
      } else {
        setError(r.ok ? "Something went wrong. Try again." : r.error);
      }
    });
    return () => {
      outdated = true;
    };
  }, [reloadKey]);

  async function save() {
    setSaving(true);
    const r = await saveMyProfile(name, bio);
    setSaving(false);
    if (r.ok && r.data) {
      setProfile(r.data);
      setName(r.data.name);
      setBio(r.data.bio ?? "");
      announceOwnProfileChanged();
      toast("Profile saved.", "success");
    } else {
      toast(r.ok ? "Something went wrong. Try again." : r.error, "error");
    }
  }

  return (
    <div>
      <PageHeader title="Profile & settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profile">
          {error ? (
            <div className="space-y-3 py-2">
              <p role="alert" className="text-sm text-red-700">{error}</p>
              <Button variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
            </div>
          ) : !profile ? (
            <p className="py-4 text-sm text-muted">Loading your profile…</p>
          ) : (
            <div className="space-y-4">
              <PhotoPicker
                name={profile.name}
                src={profile.photoPath}
                save={saveMyPhoto}
                remove={removeMyPhoto}
                onChanged={(p) => {
                  setProfile(p);
                  announceOwnProfileChanged();
                }}
              />
              <Field label="Display name" htmlFor="dn">
                <Input id="dn" value={name} maxLength={PROFILE_NAME_MAX} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Bio / learning goals" htmlFor="bio">
                <Textarea id="bio" value={bio} maxLength={PROFILE_BIO_MAX} onChange={(e) => setBio(e.target.value)} />
              </Field>
              <Button disabled={saving || !name.trim()} onClick={() => void save()}>
                {saving ? "Saving…" : "Save profile"}
              </Button>
            </div>
          )}
        </Card>
        <Card title="Managed by your PM" description="These details are read-only. Ask your PM to change them.">
          {profile ? (
            <KeyValue
              items={[
                ["User ID", profile.userId],
                ["Email", profile.email],
                ["Position", POSITION_LABEL[profile.position]],
                ["Attendance mode", MODE_LABEL[profile.attendanceMode]],
                ["Team", profile.teams.map((t) => t.name).join(", ")],
                ["RND onboarding date", formatDate(profile.onboardDate)],
              ]}
            />
          ) : (
            <p className="py-4 text-sm text-muted">{error ? "Not available." : "Loading…"}</p>
          )}
          <div className="mt-4">
            <Link href="/trainee/skill-analysis" className="text-sm font-medium text-brand-600">
              View my skill analysis →
            </Link>
          </div>
        </Card>
        {profile && isCentralRnd && <CentralRndCard details={profile} description="These details are read-only. Your PM keeps them up to date." />}
        <PasswordCard />
      </div>
    </div>
  );
}
