"use client";

import { DashboardView } from "../components/DashboardView";
import { useEduTrackDatabase } from "../hooks/edu-track";

export function DashboardClient() {
  const db = useEduTrackDatabase();
  const administrator = db.staffUsers.find((staff) => staff.role === "administrator");
  return <DashboardView staffName={administrator?.name ?? "Teacher"} />;
}
