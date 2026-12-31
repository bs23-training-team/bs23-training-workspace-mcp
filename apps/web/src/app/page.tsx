"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homeFor, retrySession, ServerStarting, useApiSession, useSessionRetriesUsedUp, useSessionUser } from "@/features/auth";
import { Loading } from "@/components/ui/ui";

/** The landing page shows nothing of its own: it sends a signed-in person to their home page, anyone else to sign-in. */
export default function Home() {
  const router = useRouter();
  const session = useApiSession(); // the API decides who is signed in
  const user = useSessionUser();
  const retriesUsedUp = useSessionRetriesUsedUp();
  useEffect(() => {
    if (session === "checking" || session === "unavailable") return; // the server did not answer: nobody is signed out
    router.replace(session === "signed-in" && user ? homeFor(user) : "/login");
  }, [session, user, router]);
  if (session === "unavailable") return <ServerStarting usedUp={retriesUsedUp} onRetry={() => void retrySession()} />;
  return <Loading label="Opening workspace…" />;
}
