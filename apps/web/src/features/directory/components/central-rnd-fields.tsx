import { CENTRAL_RND_LIMITS, type CentralRndTextField } from "@bs23/contracts";
import { Field, Input, Textarea } from "@/components/ui/ui";
import { CENTRAL_RND_FILTER, CENTRAL_RND_LABEL, type CentralRndForm } from "../central-rnd";

type ChangeOf = (field: keyof CentralRndForm, value: string) => void;

/**
 * The seven fields of Add user and Edit user for a Central R&D user, all optional, named and ordered as the PM's file does.
 * Duration (Days) is not here: it is calculated from the non-billed date and never typed. `idPrefix` keeps the ids of two forms apart.
 */
function CentralRndFields({ form, onChange, idPrefix }: { form: CentralRndForm; onChange: ChangeOf; idPrefix: string }) {
  const text = (field: Exclude<CentralRndTextField, "notes">) => (
    <Field label={CENTRAL_RND_LABEL[field]} htmlFor={`${idPrefix}-${field}`}>
      <Input id={`${idPrefix}-${field}`} maxLength={CENTRAL_RND_LIMITS[field]} value={form[field]} onChange={(e) => onChange(field, e.target.value)} />
    </Field>
  );
  return (
    <>
      {text("expertise")}
      {text("billType")}
      <Field label={CENTRAL_RND_LABEL.nonBilledSince} htmlFor={`${idPrefix}-nonBilledSince`}>
        <Input id={`${idPrefix}-nonBilledSince`} type="date" value={form.nonBilledSince} onChange={(e) => onChange("nonBilledSince", e.target.value)} />
      </Field>
      {text("sbu")}
      {text("plannedStatus")}
      {text("experience")}
      <div className="sm:col-span-2">
        <Field label={CENTRAL_RND_LABEL.notes} htmlFor={`${idPrefix}-notes`}>
          <Textarea id={`${idPrefix}-notes`} rows={3} maxLength={CENTRAL_RND_LIMITS.notes} value={form.notes} onChange={(e) => onChange("notes", e.target.value)} />
        </Field>
      </div>
    </>
  );
}

/**
 * The "Central R&D details" group of Add user and Edit user. It shows only while the Resources choice is Central RND: for every
 * other choice it shows nothing, and the form sends none of these values.
 */
export function CentralRndSection({ resource, form, onChange, idPrefix }: { resource: string; form: CentralRndForm; onChange: ChangeOf; idPrefix: string }) {
  if (resource !== CENTRAL_RND_FILTER) return null;
  return (
    <section className="space-y-3 border-t border-line pt-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Central R&amp;D details</h3>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <CentralRndFields form={form} onChange={onChange} idPrefix={idPrefix} />
      </div>
      <p className="text-xs text-muted">Every field is optional. The values are saved exactly as you write them. Duration (Days) is calculated from the non-billed date.</p>
    </section>
  );
}
