"use client";

// The PM's gamification page: the review queue, the users list and the badges, with engagement's quests, leaderboard
// and suspicious kudos panels. Only the open tab is shown, so a tab reads again each time it is opened.

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PmBadges } from "../components/pm-badges";
import { PmReviewQueue } from "../components/pm-review-queue";
import { PmUsers } from "../components/pm-users";
import { useWaitingXp } from "../hooks";
import { LeaderboardPanel, QuestsPanel, SuspiciousKudosAlert } from "@/features/engagement";
import { Loading, PageHeader, Tabs } from "@/components/ui/ui";

type Tab = "queue" | "trainees" | "quests";

export default function PMGamificationPage() {
  return (
    <Suspense fallback={<Loading />}>
      <PmGamification />
    </Suspense>
  );
}

function PmGamification() {
  // `?tab=trainees&trainee=BS23001` (the "Engagement drop" notice in the bell) opens the users tab with that trainee marked. The address
  // is read with useSearchParams, not window.location: after a click in the app the address is not changed yet when the page is first drawn.
  const params = useSearchParams();
  const wantedTab = params.get("tab");
  const focusUserId = params.get("trainee");
  const [tab, setTab] = useState<Tab>(wantedTab === "trainees" ? "trainees" : "queue");
  // A notice clicked while this page is already open changes the address only: follow it (set during the render, not in an effect).
  const [seenTab, setSeenTab] = useState(wantedTab);
  if (seenTab !== wantedTab) {
    setSeenTab(wantedTab);
    if (wantedTab === "trainees") setTab("trainees");
  }
  const waiting = useWaitingXp();
  // Counts the XP changes made here, so a panel next to the change reads again.
  const [xpChanges, setXpChanges] = useState(0);
  const onXpChanged = () => setXpChanges((n) => n + 1);

  return (
    <div>
      <PageHeader title="Gamification" description="Review XP before it counts. XP is engagement only and never a performance rating." />
      <Tabs
        label="Gamification sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "queue", label: waiting.data ? `Review queue (${waiting.data.length})` : "Review queue" },
          { id: "trainees", label: "Users & leaderboard" },
          { id: "quests", label: "Quests & badges" },
        ]}
      />

      {tab === "queue" && (
        <div className="space-y-6">
          <SuspiciousKudosAlert refreshKey={xpChanges} />
          <PmReviewQueue waiting={waiting} onXpChanged={onXpChanged} />
        </div>
      )}

      {tab === "trainees" && (
        // One under the other: beside each other, the users table would hide its buttons off screen.
        <div className="space-y-6">
          <PmUsers onXpChanged={onXpChanged} focusUserId={focusUserId} />
          <LeaderboardPanel variant="pm" refreshKey={xpChanges} />
        </div>
      )}

      {tab === "quests" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* A verify can pay XP: read the XP this page holds (the queue) again. */}
          <QuestsPanel variant="pm" onXpChanged={waiting.reload} />
          <div className="min-w-0 lg:col-span-3">
            <PmBadges />
          </div>
        </div>
      )}
    </div>
  );
}
