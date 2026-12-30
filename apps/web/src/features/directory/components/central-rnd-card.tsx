import type { CentralRndDetails } from "@bs23/contracts";
import { Card, KeyValue } from "@/components/ui/ui";
import { shownValue } from "../central-rnd";
import { formatDate } from "@/lib/utils";

const text = (value: string | null) => <span className="whitespace-pre-wrap break-words">{shownValue(value)}</span>;

/**
 * The "Central R&D details" card of a profile: the seven values as a PM wrote them, or "Not set". Read-only. A PM changes the
 * values with Edit user (all seven) or Change billing (Bill Type and Non-billed Since); the user only reads them.
 */
export function CentralRndCard({ details, description }: { details: CentralRndDetails; description?: string }) {
  return (
    <Card title="Central R&D details" description={description}>
      <KeyValue
        items={[
          ["Expertise", text(details.expertise)],
          ["Bill Type", text(details.billType)],
          ["Non-billed Since", details.nonBilledSince ? formatDate(details.nonBilledSince) : shownValue(null)],
          ["SBU", text(details.sbu)],
          ["Duration", text(details.duration)],
          ["Experience", text(details.experience)],
          ["Notes", text(details.notes)],
        ]}
      />
    </Card>
  );
}
