// Types shared by apps/api and apps/web for the policy module.
// Extraction from the PDF is heuristic: tables, multi-column layouts and images are not kept.
// That is why a PM reviews and edits a draft before it is published.

export const POLICY_CONTENT_SCHEMA_VERSION = 1;

const POLICY_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
type PolicyStatusDto = (typeof POLICY_STATUSES)[number];

/** Plain text only. No HTML is ever stored or rendered. */
export type PolicyBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'subheading'; text: string }
  | { type: 'list'; items: string[] };

export type PolicySection = {
  id: string;
  heading?: string;
  blocks: PolicyBlock[];
};

export type PolicyContent = {
  schemaVersion: typeof POLICY_CONTENT_SCHEMA_VERSION;
  sections: PolicySection[];
};

/** What every signed-in user sees at GET /policy. */
export type ActivePolicyResponse = {
  id: string;
  version: number;
  title: string;
  publishedAt: string;
  content: PolicyContent;
};

export type PolicyVersionSummary = {
  id: string;
  version: number;
  title: string;
  status: PolicyStatusDto;
  originalFileName: string;
  sizeBytes: number;
  pageCount: number;
  uploadedById: string;
  publishedById: string | null;
  publishedAt: string | null;
  createdAt: string;
};

export type PolicyDraftDetail = PolicyVersionSummary & {
  content: PolicyContent;
};

export type UpdatePolicyDraftInput = {
  title?: string;
  content?: PolicyContent;
};
