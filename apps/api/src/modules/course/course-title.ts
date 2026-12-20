/**
 * The key two course titles share when they differ only in case, spacing or Unicode form: NFKC, trimmed, lower case, spaces collapsed.
 * The suggested courses board groups trainees and finds courses and drafts by this key.
 */
export function titleKey(title: string): string {
  return title.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}
