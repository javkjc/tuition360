"use client";

import Link from "next/link";
import type { ActivityRecord, StaffUser } from "../lib/domain/types";
import { activityDisplayDate, latestActivities } from "../data/selectors";
import { staffRoleLabel, staffStatusLabel, staffStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useTuition360Mode } from "../hooks/edu-track";
import { getCentreDisplayName, getCentreShortName } from "../lib/config/centre";
import { REPORT_SHARE_TTL_DAYS } from "../lib/domain/parent-share";
import { PageHeader } from "./AppShell";
import { isTimezoneId, timezoneOptions, type TimezoneId } from "../lib/timezone";
import { Button, Icon, Panel, StatusPill } from "./ui";
import { ExportDataPanel } from "./ExportDataPanel";

export function AdminView({ timezone, onTimezoneChange }: { timezone: TimezoneId; onTimezoneChange: (timezone: TimezoneId) => void }) {
  const db = useEduTrackDatabase();
  const mode = useTuition360Mode();
  const administratorCount = db.staffUsers.filter((staff) => staff.role === "administrator").length;
  const teachers = db.staffUsers.filter((staff) => staff.role === "teacher");
  const activeTeacherCount = teachers.filter((staff) => staff.status === "active").length;
  const publishedContentCount =
    db.assessmentVersions.filter((version) => version.status === "published").length +
    db.rubricVersions.filter((version) => version.status === "published").length +
    db.curriculumVersions.filter((version) => version.status === "published").length;
  const draftContentCount =
    db.assessmentVersions.filter((version) => version.status === "draft").length +
    db.rubricVersions.filter((version) => version.status === "draft").length +
    db.curriculumVersions.filter((version) => version.status === "draft").length;
  const activities = latestActivities(db, 6);
  const displayName = getCentreDisplayName();
  const isDefaultDisplayName = displayName === "Tuition360";
  const hasPublishedCurriculum = db.curriculumVersions.some((version) => version.status === "published");
  const hasAssessmentContent = db.assessmentVersions.some((version) => version.status === "published")
    || db.rubricVersions.some((version) => version.status === "published");
  const readiness: Array<{ label: string; done: boolean; detail: string }> = [
    {
      label: "Centre identity configured",
      done: !isDefaultDisplayName,
      detail: isDefaultDisplayName
        ? "Using the default name — set APPLICATION_DISPLAY_NAME to customize."
        : `Display name set to "${displayName}".`,
    },
    {
      label: "At least one published curriculum",
      done: hasPublishedCurriculum,
      detail: hasPublishedCurriculum ? "A published curriculum version is available for enrolment." : "No curriculum version has been published yet.",
    },
    {
      label: "Staff/access configured",
      done: db.staffUsers.length > 0,
      detail: db.staffUsers.length > 0 ? `${db.staffUsers.length} staff user${db.staffUsers.length === 1 ? "" : "s"} recorded.` : "No staff users recorded yet.",
    },
    {
      label: "Students available",
      done: db.students.length > 0,
      detail: db.students.length > 0 ? `${db.students.length} student${db.students.length === 1 ? "" : "s"} recorded.` : "No students recorded yet.",
    },
    {
      label: "Assessment/screening content available",
      done: hasAssessmentContent,
      detail: hasAssessmentContent ? "A published assessment or rubric version is available for screening." : "No assessment or rubric version has been published yet.",
    },
  ];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Administration"
        title="Administration"
        description="Keep roles, people, and operational definitions clear without adding enterprise overhead."
        action={<Button variant="primary" disabled title="Staff invitations are not available yet"><Icon glyph="+" /> Invite user — coming soon</Button>}
      />
      <div className="admin-metric-grid">
        <div className="metric-card"><span>Staff users</span><strong>{db.staffUsers.length}</strong><small className="metric-detail detail-blue">{administratorCount} administrator{administratorCount === 1 ? "" : "s"}</small></div>
        <div className="metric-card"><span>Active teachers</span><strong>{activeTeacherCount}</strong><small className="metric-detail detail-teal">{teachers.length} total</small></div>
        <div className="metric-card"><span>Published content</span><strong>{publishedContentCount}</strong><small className="metric-detail detail-teal">{draftContentCount} draft</small></div>
      </div>
      <div className="admin-grid">
        <Panel title="Centre" eyebrow="Identity" action={<span className="settings-status">Read-only — set via deployment configuration</span>}>
          <div className="definition-list">
            <Definition label="Display name" value={displayName} />
            <Definition label="Short name" value={getCentreShortName()} />
            <Definition label="Mode" value={mode === "demo" ? "Demo (synthetic data)" : "Production"} />
          </div>
        </Panel>
        <Panel title="Setup readiness" eyebrow="Derived from current data">
          <div className="admin-user-list">
            {readiness.map((item) => (
              <div key={item.label} className="admin-user">
                <StatusPill tone={item.done ? "teal" : "amber"}>{item.done ? "✓" : "Action"}</StatusPill>
                <div><strong>{item.label}</strong><span>{item.detail}</span></div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="admin-grid">
        <Panel title="Users and roles" action={<Button variant="secondary" disabled title="Role management is not available yet">Manage roles — coming soon</Button>}>
          <div className="admin-user-list">
            {db.staffUsers.map((staff) => <AdminUser key={staff.id} staff={staff} />)}
            {db.staffUsers.length === 0 ? <p className="table-secondary">No staff users recorded yet.</p> : null}
          </div>
        </Panel>
        <Panel title="Operational definitions" action={<span className="settings-status">Saved on this device</span>}>
          <div className="definition-list">
            <Definition label="Student statuses" value="Active · Awaiting action · Completed" />
            <Definition label="Guardian status" value="Active · Pending verification · Revoked" />
            <Definition label="Tier thresholds" value="Tier A 70–100 · Tier B 40–69 · Tier C 0–39" />
            <Definition label="Report expiry" value={`${REPORT_SHARE_TTL_DAYS} days after first share`} />
            <label className="definition-row definition-row-setting"><span>Timezone</span><select className="definition-select" aria-label="Timezone" value={timezone} onChange={(event) => { const nextTimezone = event.target.value; if (isTimezoneId(nextTimezone)) onTimezoneChange(nextTimezone); }}>{timezoneOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          </div>
        </Panel>
      </div>
      {mode === "production" ? <ExportDataPanel /> : null}
      <Panel title="Activity history" eyebrow="Administration audit">
        <div className="activity-list">
          {activities.map((activity) => <ActivityRow key={activity.id} record={activity} />)}
          {activities.length === 0 ? <p className="table-secondary">No recorded activity yet.</p> : null}
        </div>
      </Panel>
    </div>
  );
}

function AdminUser({ staff }: { staff: StaffUser }) {
  return (
    <div className="admin-user">
      <div className="avatar avatar-small">{staff.initials}</div>
      <div><strong>{staff.name}</strong><span>{staffRoleLabel(staff.role)}</span></div>
      <StatusPill tone={staffStatusTone(staff.status)}>{staffStatusLabel(staff.status)}</StatusPill>
    </div>
  );
}

function Definition({ label, value }: { label: string; value: string }) {
  return <div className="definition-row definition-row-setting"><span>{label}</span><strong>{value}</strong></div>;
}

function ActivityRow({ record }: { record: ActivityRecord }) {
  const body = (
    <>
      <span className={`activity-dot dot-${record.tone}`} />
      <div><strong>{record.summary}</strong><span>{activityDisplayDate(record)}</span></div>
      {record.studentId ? <Icon glyph="›" /> : null}
    </>
  );
  return record.studentId ? (
    <Link href={`/students/${record.studentId}`} className="activity-row">{body}</Link>
  ) : (
    <div className="activity-row">{body}</div>
  );
}
