import { useState } from "react";
import { Minus, Pencil } from "lucide-react";
import { Button, Card, EmptyState, Field, Input } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { POSITION_LABEL } from "@/lib/utils";
import { removeTeam, renameTeam, type ApiTeam } from "../api";

/** The PM's teams and their current members, as the API returns them. */
export function TeamsTab({ teams, error, onRemoved, onRenamed }: {
  teams: ApiTeam[] | null;
  error: string;
  onRemoved: (id: string) => void;
  onRenamed: (id: string, name: string) => void;
}) {
  const [selected, setSelected] = useState<{ team: ApiTeam; mode: "rename" | "remove" } | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");

  function openAction(team: ApiTeam, mode: "rename" | "remove") {
    setActionError("");
    setName(team.name);
    setSelected({ team, mode });
  }

  async function confirmAction() {
    if (!selected || saving) return;
    const { team, mode } = selected;
    const nextName = name.trim();
    if (mode === "rename" && !nextName) {
      setActionError("Enter a team name.");
      return;
    }
    setSaving(true);
    setActionError("");
    const result = mode === "rename" ? await renameTeam(team.id, nextName) : await removeTeam(team.id);
    setSaving(false);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    setSelected(null);
    if (mode === "rename") onRenamed(team.id, nextName);
    else onRemoved(team.id);
  }
  if (error) {
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        {error}
      </p>
    );
  }
  if (!teams) return <p className="text-sm text-muted">Loading teams…</p>;
  if (!teams.length) return <EmptyState title="You have no teams yet. Use Create team." />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {teams.map((team) => (
        <Card key={team.id} title={team.name} description={`PM: ${team.pmName} · ${team.memberCount} user(s)`}
          action={(
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="secondary" aria-label={`Rename ${team.name}`}
                onClick={() => openAction(team, "rename")}><Pencil className="h-4 w-4" aria-hidden /></Button>
              <Button type="button" size="sm" variant="secondary" aria-label={`Remove ${team.name}`}
                onClick={() => openAction(team, "remove")}><Minus className="h-4 w-4" aria-hidden /></Button>
            </div>
          )}>
          {team.members.length === 0 ? (
            <p className="text-sm text-muted">No users yet. Add them from the Users tab.</p>
          ) : (
            <ul className="space-y-2">
              {team.members.map((member) => (
                <li key={member.userId} className="flex items-center justify-between text-sm">
                  <span>
                    {member.name} <span className="text-muted">({member.userId})</span>
                  </span>
                  <span className="text-xs text-muted">{POSITION_LABEL[member.position]}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      {selected && <Dialog open title={selected.mode === "rename" ? "Rename team" : "Delete this team?"} onClose={() => { if (!saving) setSelected(null); }}
        footer={<>
          <Button variant="secondary" disabled={saving} onClick={() => setSelected(null)}>Cancel</Button>
          <Button variant={selected.mode === "remove" ? "danger" : "primary"} loading={saving}
            onClick={() => void confirmAction()}>{selected.mode === "rename" ? "Save name" : "Delete team"}</Button>
        </>}>
        {selected.mode === "rename" ? (
          <Field label="Team name" htmlFor="rename-team-name" required>
            <Input id="rename-team-name" maxLength={100} value={name} disabled={saving} onChange={(event) => setName(event.target.value)} />
          </Field>
        ) : <p>Permanently delete {selected.team.name}? Its members will keep their user accounts.</p>}
        {actionError && <p role="alert" className="mt-2 text-sm text-red-700">{actionError}</p>}
      </Dialog>}
    </div>
  );
}
