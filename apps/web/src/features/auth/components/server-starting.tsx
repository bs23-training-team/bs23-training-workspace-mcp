"use client";

import { Button, Loading } from "@/components/ui/ui";
import { SERVER_STARTING_TEXT } from "../api";

/**
 * Shown instead of the page while the API does not answer the session check. The person is not signed out.
 * The check repeats by itself for a while; when those tries are used up the message stays and "Try again" appears.
 */
export function ServerStarting({ usedUp, onRetry }: { usedUp: boolean; onRetry: () => void }) {
  return (
    <div className="mx-auto max-w-md px-4 py-10 text-center">
      {usedUp ? (
        <div role="status" className="text-sm text-muted">
          <p>{SERVER_STARTING_TEXT}</p>
          <p className="mt-1">It is taking longer than expected. You are still signed in.</p>
          <Button className="mt-4" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : (
        <Loading label={SERVER_STARTING_TEXT} />
      )}
    </div>
  );
}
