"use client";

import { useState } from "react";
import { UserCog, UserPlus } from "lucide-react";
import { useMe } from "@/features/shell";
import { fetchPmDashboard } from "../api";
import { useSprintData } from "@/features/sprint";
import { AiTasksCard } from "@/features/ai-tasks";
import { TraineeFormDialog, AddPMDialog } from "@/features/directory";
import { Button, ErrorState } from "@/components/ui/ui";
import { PmFigures } from "../components/pm-figures";
import { useToast } from "@/components/ui/toast";
import { parseISODate, todayISO } from "@/lib/utils";

export default function PMDashboard() {
  // `user` carries the signed-in profile that the sign-in step read from the API.
  const { user } = useMe();
  const toast = useToast();
  const [pmOpen, setPmOpen] = useState(0);
  const [userOpen, setUserOpen] = useState(0);
  const dashboard = useSprintData(() => fetchPmDashboard(), "Could not load the dashboard.");
  const today = dashboard.data?.today ?? todayISO();
  const hour = new Date().getHours();

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, {user.name.split(" ")[0]}
          </h1>
          <p className="text-sm text-muted">{parseISODate(today).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setUserOpen(userOpen + 1)}>
            <UserPlus className="h-4 w-4" aria-hidden /> Add Users
          </Button>
          <Button variant="secondary" onClick={() => setPmOpen(pmOpen + 1)}>
            <UserCog className="h-4 w-4" aria-hidden /> Add PM
          </Button>
        </div>
      </div>

      {dashboard.error && <ErrorState message={dashboard.error} onRetry={() => void dashboard.reload()} />}
      {dashboard.loading && <p className="text-sm text-muted">Loading the dashboard…</p>}
      <div className="mb-6"><AiTasksCard /></div>
      {dashboard.data && <PmFigures d={dashboard.data} />}

      {userOpen > 0 && <TraineeFormDialog key={userOpen} open onClose={() => setUserOpen(0)} onSaved={(m) => { toast(m); void dashboard.reload(); }} />}
      {pmOpen > 0 && <AddPMDialog key={pmOpen} open onClose={() => setPmOpen(0)} onSaved={(m) => toast(m)} />}
    </div>
  );
}
