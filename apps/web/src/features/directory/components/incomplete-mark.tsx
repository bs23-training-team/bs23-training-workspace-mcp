import type { AutoFilledField } from "@bs23/contracts";
import { incompleteText, INCOMPLETE_LABEL, isIncomplete } from "../incomplete";
import { Alert, Badge } from "@/components/ui/ui";

/**
 * A small amber "Incomplete" badge next to a name, with the fields that got a default in its tooltip. Nothing when the list is empty.
 * The sentence is also in the text (hidden from the eye) so a screen reader hears it: a tooltip alone is not read.
 */
export function IncompleteBadge({ fields }: { fields?: readonly AutoFilledField[] | null }) {
  if (!isIncomplete(fields)) return null;
  const text = incompleteText(fields!);
  return (
    <Badge tone="amber" className="ml-2 align-middle">
      <span title={text}>{INCOMPLETE_LABEL}</span>
      <span className="sr-only">: {text}</span>
    </Badge>
  );
}

/** The note at the top of a profile that is Incomplete. */
export function IncompleteNote({ fields }: { fields?: readonly AutoFilledField[] | null }) {
  if (!isIncomplete(fields)) return null;
  return (
    <div className="mb-4">
      <Alert tone="amber" title={INCOMPLETE_LABEL}>
        {incompleteText(fields!)} Open Edit user, check them and save to remove this mark.
      </Alert>
    </div>
  );
}
