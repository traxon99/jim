"use client";

import { isStandalone } from "@/lib/pwa/standalone";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * An installed Jim whose session ended can still open on "/" (its start_url
 * before #661) and be sent to the landing page. It wants to sign in.
 */
export function InstalledAppRedirect() {
  const router = useRouter();
  useEffect(() => {
    if (isStandalone()) router.replace("/login");
  }, [router]);
  return null;
}
