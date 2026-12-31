"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bot } from "lucide-react";
import type { AiTaskPmSummary } from "@bs23/contracts";
import { Card } from "@/components/ui/ui";
import { errorText, fetchAiTaskSummary } from "../api";

/** Dashboard card: how many AI tasks wait, run and failed. Links to /pm/ai-tasks. */
export function AiTasksCard() {
  const [summary, setSummary] = useState<AiTaskPmSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetchAiTaskSummary().then((value) => { if (active) setSummary(value); }).catch((cause: unknown) => { if (active) setError(errorText(cause)); });
    return () => { active = false; };
  }, []);

  const figures: [string, number | undefined, string][] = [
    ["Waiting", summary?.waiting, "text-amber-700"],
    ["In progress", summary?.inProgress, "text-brand-700"],
    ["Failed", summary?.failed, "text-red-700"],
  ];
  return (
    <Card title={<span className="inline-flex items-center gap-2"><Bot className="h-4 w-4" aria-hidden />AI tasks</span>}
      action={<Link href="/pm/ai-tasks" className="text-sm font-medium text-brand-700 hover:underline">Open AI tasks</Link>}>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : (
        <dl className="grid grid-cols-3 gap-4">
          {figures.map(([label, value, color]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={`text-2xl font-semibold tabular-nums ${color}`}>{value ?? "–"}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
