"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homeFor, useApiSession, useSessionUser } from "@/features/auth";
import { Loading } from "@/components/ui/ui";

/** The landing page shows nothing of its own: it sends a signed-in person to their home page, anyone else to sign-in. */
export default function Home() {
  const router = useRouter();
  const session = useApiSession(); // the API decides who is signed in
  const user = useSessionUser();
  useEffect(() => {
    if (session === "checking") return;
    router.replace(session === "signed-in" && user ? homeFor(user) : "/login");
  }, [session, user, router]);
  return <Loading label="Opening workspace…" />;
}
