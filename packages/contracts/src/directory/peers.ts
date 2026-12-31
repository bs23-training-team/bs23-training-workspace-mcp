// Types of the trainee peer list (GET /directory/peers), used by the kudos picker (engagement).

export const DEFAULT_PEERS_PAGE_SIZE = 50;
export const MAX_PEERS_PAGE_SIZE = 100;

/** A user the caller can pick (for kudos). Only these two fields are ever returned. */
export interface PeerItem {
  userId: string;
  name: string;
}

/** Query of GET /directory/peers. Both fields are optional. */
export interface PeerListQuery {
  /** `nextCursor` of the previous answer. */
  cursor?: string;
  /** Rows per page. Default 50, maximum 100. */
  limit?: number;
}

/**
 * People of the same type in the workspace, used by the kudos picker: the active users of the caller's workspace who
 * have the same `resource` as the caller, without the caller, ordered by User ID. Team and PM group do not matter.
 */
export interface PeerListResponse {
  items: PeerItem[];
  /** Send it as `cursor` for the next page. null on the last page. */
  nextCursor: string | null;
}
