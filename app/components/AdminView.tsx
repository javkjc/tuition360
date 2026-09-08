"use client";

import Link from "next/link";
import type { ActivityRecord, StaffUser } from "../lib/domain/types";
import { activityDisplayDate, latestActivities } from "../data/selectors";
import { staffRoleLabel, staffStatusLabel, staffStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { PageHeader } from "./AppShell";
import { isTimezoneId, timezoneOptions, type TimezoneId } from "../lib/timezone";
import { Button, Icon, Panel, StatusPill } from "./ui";

export function AdminView({ timezone, onTimezoneChange }: { timezone: TimezoneId; onTimezoneChange: (timezone: TimezoneId) => void }) {
  const db = useEduTrackDatabase();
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
            <Definition label="Report expiry" value="30 days after first share" />
            <label className="definition-row definition-row-setting"><span>Timezone</span><select className="definition-select" aria-label="Timezone" value={timezone} onChange={(event) => { const nextTimezone = event.target.value; if (isTimezoneId(nextTimezone)) onTimezoneChange(nextTimezone); }}>{timezoneOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          </div>
        </Panel>
      </div>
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
