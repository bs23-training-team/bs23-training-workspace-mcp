import type { ReconItem, ReconciliationStatus } from '@bs23/contracts';

export type { ReconItem, ReconciliationStatus };
// The JSON shapes are shared in packages/contracts/src/attendance.
// The JSON shape follows the web model `ReconciliationRequest` (the old browser mock, removed on 2026-12-13), see docs/web-alignment.md.
export const RECON_STATUSES: readonly ReconciliationStatus[] = ['OPEN', 'RESOLVED'];
