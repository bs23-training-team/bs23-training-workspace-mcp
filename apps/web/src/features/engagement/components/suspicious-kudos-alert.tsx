"use client";

// The PM's alert about suspicious kudos (a reciprocal exchange in the same week). The API marks the exchange and holds
// the XP; this panel only shows what the API says. `suspicious` is a PM's information: the API never sends it to a
// user, so this panel is for the PM page only. It shows nothing while there is nothing to report.
//
// `refreshKey`: change it to make the panel read again (for example after an XP decision).

import { Alert, ErrorState } from "@/components/ui/ui";
import { usePmKudos } from "../hooks";

export type SuspiciousKudosAlertProps = { refreshKey?: number };

export function SuspiciousKudosAlert({ refreshKey }: SuspiciousKudosAlertProps) {
  const kudos = usePmKudos(refreshKey);

  if (kudos.error && kudos.data === undefined) return <ErrorState message={kudos.error} onRetry={kudos.reload} />;
  const suspicious = (kudos.data ?? []).filter((k) => k.suspicious);
  if (suspicious.length === 0) return null;

  return (
    <Alert tone="amber" title="Suspicious exchange">
      Reciprocal kudos in the same week: {suspicious.map((k) => `${k.fromName} → ${k.toName}`).join(", ")}. The related XP is held for
      review by a PM.
    </Alert>
  );
}
