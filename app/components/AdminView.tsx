"use client";

import { PageHeader } from "./AppShell";
import { isTimezoneId, timezoneOptions, type TimezoneId } from "../lib/timezone";
import { Button, Icon, Panel, StatusPill } from "./ui";

export function AdminView({ timezone, onTimezoneChange }: { timezone: TimezoneId; onTimezoneChange: (timezone: TimezoneId) => void }) {
  return (
    <div className="page-stack">
      <PageHeader eyebrow="Administration" title="Administration" description="Keep roles, people, and operational definitions clear without adding enterprise overhead." action={<Button variant="primary"><Icon glyph="+" /> Invite user</Button>} />
      <div className="admin-metric-grid">
        <div className="metric-card"><span>Staff users</span><strong>8</strong><small className="metric-detail detail-blue">3 administrators</small></div>
        <div className="metric-card"><span>Active teachers</span><strong>6</strong><small className="metric-detail detail-teal">All assigned</small></div>
        <div className="metric-card"><span>Published content</span><strong>14</strong><small className="metric-detail detail-teal">2 new this month</small></div>
      </div>
      <div className="admin-grid">
        <Panel title="Users and roles" action={<Button variant="secondary">Manage roles</Button>}>
          <div className="admin-user-list">
            <AdminUser initials="DA" name="Demo Administrator" userRole="Centre administrator" status="Active" />
            <AdminUser initials="DT" name="Demo Teacher" userRole="Teacher" status="Active" />
            <AdminUser initials="DR" name="Demo Reviewer" userRole="Teacher" status="Active" />
            <AdminUser initials="IT" name="Invited Teacher" userRole="Teacher" status="Invited" />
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
          <div className="activity-row"><span className="activity-dot dot-teal" /><div><strong>Communication Assessment v2 published</strong><span>18 Aug 2026 · Demo Administrator</span></div><Icon glyph="›" /></div>
          <div className="activity-row"><span className="activity-dot dot-blue" /><div><strong>Demo Teacher assigned to Student K</strong><span>01 Aug 2026 · Administration</span></div><Icon glyph="›" /></div>
        </div>
      </Panel>
    </div>
  );
}
function AdminUser({ initials, name, userRole, status }: { initials: string; name: string; userRole: string; status: string }) { return <div className="admin-user"><div className="avatar avatar-small">{initials}</div><div><strong>{name}</strong><span>{userRole}</span></div><StatusPill tone={status === "Active" ? "teal" : "amber"}>{status}</StatusPill><Button variant="ghost" size="compact" aria-label={`Open ${name}`}><Icon glyph="›" /></Button></div>; }
function Definition({ label, value }: { label: string; value: string }) { return <div className="definition-row"><span>{label}</span><strong>{value}</strong><Icon glyph="›" /></div>; }
