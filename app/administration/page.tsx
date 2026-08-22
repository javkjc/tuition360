"use client";

import { useSyncExternalStore } from "react";
import { AppShell } from "../components/AppShell";
import { AdminView } from "../components/AdminView";
import { getServerTimezone, getStoredTimezone, saveTimezone, subscribeToTimezone } from "../lib/timezone";

export default function AdministrationPage() {
  const timezone = useSyncExternalStore(subscribeToTimezone, getStoredTimezone, getServerTimezone);
  return (
    <AppShell>
      <AdminView timezone={timezone} onTimezoneChange={saveTimezone} />
    </AppShell>
  );
}
