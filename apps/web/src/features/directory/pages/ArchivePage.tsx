"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ArchivedUserItem, UserProfileResponse } from "@bs23/contracts";
import { Pencil } from "lucide-react";
import { getUserProfile, listArchivedUsers } from "../api";
import { ActivateUserDialog } from "../components/activate-user-dialog";
import { EditUserDialog } from "../components/edit-user-dialog";
import { Avatar, Badge, Button, EmptyState, PageHeader, Table, Td } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { formatDate, POSITION_LABEL, RESOURCE_LABEL } from "@/lib/utils";

/** Users whose departure date has passed. Setting a new departure date from Edit moves a user back to All Users. */
export default function ArchivePage() {
  const toast = useToast();
  const [reloadKey, setReloadKey] = useState(0);
  // The last answer of the API; `key` says which read it belongs to.
  const [answer, setAnswer] = useState<{ key: number; rows: ArchivedUserItem[] | null; error: string }>({ key: -1, rows: null, error: "" });
  const loading = answer.key !== reloadKey;
  const rows = answer.rows;
  const error = loading ? "" : answer.error;
  // The profile of the user being edited: the Edit form needs all of its fields.
  const [editing, setEditing] = useState<{ profile: UserProfileResponse; key: number } | null>(null);
  const [opening, setOpening] = useState("");
  const [activating, setActivating] = useState<ArchivedUserItem | null>(null);

  useEffect(() => {
    let outdated = false; // a newer read, or leaving the page, wins over this answer
    void listArchivedUsers().then((r) => {
      if (outdated) return;
      setAnswer((last) => ({ key: reloadKey, rows: r.ok ? r.data! : last.rows, error: r.ok ? "" : r.error }));
    });
    return () => {
      outdated = true;
    };
  }, [reloadKey]);

  const openEdit = async (userId: string) => {
    setOpening(userId);
    const r = await getUserProfile(userId);
    setOpening("");
    if (!r.ok) return toast(r.error, "error");
    setEditing({ profile: r.data!, key: (editing?.key ?? 0) + 1 });
  };

  return (
    <div>
      <PageHeader title="Archive" description="Inactive users whose departure date has passed. Click a name to view the full profile. Use Active to move a user back to All Users." />
      {error ? (
        <EmptyState title="Could not load the archive." description={error} action={<Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>} />
      ) : !rows ? (
        <p className="py-8 text-center text-sm text-muted">Loading the archive…</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No archived users." description="Users appear here automatically on their departure date." />
      ) : (
        <Table head={["User", "Email", "Position", "Resources", "Onboarded", "Departure date", "Status", ""]}>
          {rows.map((u) => (
            <tr key={u.userId} className={loading ? "opacity-60" : undefined}>
              <Td>
                <Link href={`/pm/trainees/${u.userId}`} className="flex items-center gap-2 font-medium hover:text-brand-700">
                  <Avatar name={u.name} src={u.photoPath ?? undefined} size={28} />
                  <span>
                    {u.name}
                    <span className="block text-xs font-normal text-muted">{u.userId}</span>
                  </span>
                </Link>
              </Td>
              <Td>{u.email}</Td>
              <Td>{POSITION_LABEL[u.position]}</Td>
              <Td>{RESOURCE_LABEL[u.resource]}</Td>
              <Td>{formatDate(u.onboardDate)}</Td>
              <Td>{u.departureDate ? formatDate(u.departureDate) : <span className="text-muted">Not set</span>}</Td>
              <Td>
                <Badge tone="gray">Inactive</Badge>
              </Td>
              <Td>
                <span className="flex gap-2">
                  <Button size="sm" variant="success" aria-label={`Make ${u.name} active`} onClick={() => setActivating(u)}>
                    Active
                  </Button>
                  <Button size="sm" variant="secondary" aria-label={`Edit ${u.name}`} disabled={opening === u.userId} onClick={() => void openEdit(u.userId)}>
                    <Pencil className="h-4 w-4" /> Edit
                  </Button>
                </span>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {activating && (
        <ActivateUserDialog
          userId={activating.userId}
          name={activating.name}
          departureDate={activating.departureDate}
          onClose={() => setActivating(null)}
          onActivated={() => {
            toast(`${activating.name} is active again.`);
            setActivating(null);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
      {editing && (
        <EditUserDialog
          key={editing.key}
          profile={editing.profile}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            toast(m);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
