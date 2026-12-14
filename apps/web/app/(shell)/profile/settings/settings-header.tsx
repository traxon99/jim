"use client";

import { PageHeader } from "@/components/page-header";
import {
  SETTINGS_ORIGIN_BACK,
  SETTINGS_ORIGIN_KEY,
  type SettingsOrigin,
  resolveSettingsOrigin,
} from "@/lib/settings/origin";
import { useEffect, useState } from "react";

/** Settings' header, whose back returns to wherever Settings was opened from (#948). */
export function SettingsHeader({ from }: { from?: string }) {
  const [origin, setOrigin] = useState<SettingsOrigin>(() => resolveSettingsOrigin(from, null));

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(SETTINGS_ORIGIN_KEY);
    } catch {}
    const next = resolveSettingsOrigin(from, stored);
    setOrigin(next);
    try {
      sessionStorage.setItem(SETTINGS_ORIGIN_KEY, next);
    } catch {}
  }, [from]);

  return <PageHeader title="Settings" back={SETTINGS_ORIGIN_BACK[origin]} />;
}
