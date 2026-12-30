import type { CentralRndDetailsResponse } from "@bs23/contracts";
import { Card, KeyValue } from "@/components/ui/ui";
import { CENTRAL_RND_LABEL, shownDays, shownValue } from "../central-rnd";
import { formatDate } from "@/lib/utils";

const text = (value: string | null) => <span className="whitespace-pre-wrap break-words">{shownValue(value)}</span>;

/**
 * The "Central R&D details" card of a profile: the seven values as a PM wrote them, and Duration (Days), or "Not set". Read-only.
 * A PM changes the values with Edit user (all seven) or Change billing (Bill Type and Non-Billed Date); the user only reads them.
 * Duration (Days) is calculated by the API from the non-billed date and cannot be changed.
 */
export function CentralRndCard({ details, description }: { details: CentralRndDetailsResponse; description?: string }) {
  return (
    <Card title="Central R&D details" description={description}>
      <KeyValue
        items={[
          [CENTRAL_RND_LABEL.expertise, text(details.expertise)],
          [CENTRAL_RND_LABEL.billType, text(details.billType)],
          [CENTRAL_RND_LABEL.nonBilledSince, details.nonBilledSince ? formatDate(details.nonBilledSince) : shownValue(null)],
          [CENTRAL_RND_LABEL.sbu, text(details.sbu)],
          [CENTRAL_RND_LABEL.plannedStatus, text(details.plannedStatus)],
          [CENTRAL_RND_LABEL.durationDays, shownDays(details.durationDays)],
          [CENTRAL_RND_LABEL.experience, text(details.experience)],
          [CENTRAL_RND_LABEL.notes, text(details.notes)],
        ]}
      />
    </Card>
  );
}
