"use client";

import { AppShell } from "../components/AppShell";
import { DashboardView } from "../components/DashboardView";
import { useEduTrackDatabase } from "../hooks/edu-track";

export default function DashboardPage() {
  const db = useEduTrackDatabase();
  const administrator = db.staffUsers.find((staff) => staff.role === "administrator");
  return (
    <AppShell>
      <DashboardView staffName={administrator?.name ?? "Teacher"} />
    </AppShell>
  );
}
