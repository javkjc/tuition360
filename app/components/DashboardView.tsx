"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActivityRecord, Review } from "../lib/domain/types";
import {
  activityDisplayDate,
  buildStudentRows,
  curriculumLabelFor,
  formatAge,
  getDashboardStats,
  latestActivities,
} from "../data/selectors";
import { buildStudentProgressIndex } from "../data/progress";
import { reviewStatusLabel, reviewStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useTuition360Mode, useTuition360Permissions } from "../hooks/edu-track";
import { buildWorkQueue, visibleWorkQueueForClient, type WorkItem } from "../data/work-queue";
import { PageHeader } from "./AppShell";
import { Icon, Panel, StatusPill } from "./ui";

/** Dashboard — every figure derives from domain records; no demo constants. */
export function DashboardView({ staffName }: { staffName: string }) {
  const db = useEduTrackDatabase();
  const mode = useTuition360Mode();
  const permissions = useTuition360Permissions();
  const progressByStudent = buildStudentProgressIndex(db);
  const stats = getDashboardStats(db, progressByStudent);
  const activities = latestActivities(db, 5);
  const rows = buildStudentRows(db, progressByStudent);
  const inProgressLessons = db.lessonSessions.filter((session) => session.status === "current");
  const workItems = visibleWorkQueueForClient(buildWorkQueue(db), mode, permissions);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace overview"
        title={`Welcome back, ${staffName}`}
        description={"Here\u2019s what needs your attention today."}
        action={<TodayButton />}
      />
      <div className="metric-grid">
        <Metric label="Total students" value={String(stats.totalStudents)} detail="Across all stages" tone="blue" href="/students" />
        <Metric label="Screenings" value={String(stats.totalStudents - stats.awaitingScreeningCount)} detail={`${stats.awaitingScreeningCount} awaiting screening`} tone="teal" href="/screenings" />
        <Metric label="Lessons completed" value={String(stats.lessonsCompletedCount)} detail={`${inProgressLessons.length} ready to continue`} tone="teal" href="/lessons" />
        <Metric label="Reviews due" value={String(stats.dueReviews.length)} detail={`${stats.readyForReviewCount} ready for curriculum review`} tone="amber" href="/reviews" />
      </div>
      <div className="dashboard-grid dashboard-grid-top">
        <Panel title="Ready to continue" action={<Link href="/lessons" className="button button-ghost button-compact">All lessons <Icon glyph="→" /></Link>}>
          <div className="lesson-list">
            {inProgressLessons.slice(0, 3).map((session) => {
              const student = db.students.find((item) => item.id === session.studentId);
              if (!student) return null;
              return (
                <LessonRow
                  key={session.id}
                  studentInitial={student.initial}
                  ageLabel={formatAge(student.dateOfBirth)}
                  programme={curriculumLabelFor(db, session.enrolmentId)}
                  lessonTitle={`Lesson ${session.lessonOrder}`}
                  lessonHref={`/students/${student.id}/enrolments/${session.enrolmentId}/lessons/${session.id}`}
                />
              );
            })}
            {inProgressLessons.length === 0 ? <p className="table-secondary">No lessons are currently open.</p> : null}
          </div>
        </Panel>
        <Panel title="Upcoming reviews" action={<Link href="/reviews" className="button button-ghost button-compact">All reviews <Icon glyph="→" /></Link>}>
          <div className="review-list">
            {stats.dueReviews.slice(0, 3).map((review) => (
              <ReviewRow key={review.id} review={review} />
            ))}
            {stats.dueReviews.length === 0 ? <p className="table-secondary">No reviews are due.</p> : null}
          </div>
        </Panel>
        <Panel title="Needs attention" action={<Link href="/work" className="button button-ghost button-compact">All work <Icon glyph="→" /></Link>}>
          <div className="attention-list">
            {workItems.slice(0, 5).map((item) => <WorkItemRow key={item.id} item={item} />)}
            {workItems.length === 0 ? <p className="table-secondary">No items currently need attention.</p> : null}
          </div>
        </Panel>
      </div>
      <div className="dashboard-grid dashboard-grid-bottom">
        <Panel title="Recent activity">
          <div className="activity-list">
            {activities.map((activity) => (
              <ActivityRow key={activity.id} record={activity} />
            ))}
            {activities.length === 0 ? <p className="table-secondary">No recorded activity yet.</p> : null}
          </div>
        </Panel>
        <Panel title="Student overview" action={<Link href="/students" className="button button-ghost button-compact">Open list <Icon glyph="→" /></Link>}>
          <div className="overview-stat">
            <div className="donut"><span>{rows.length}</span></div>
            <div><strong>Current cohort</strong><span>Students across active stages</span></div>
          </div>
          <div className="legend-list">
            <Legend tone="blue" label="In progress" value={rows.filter((row) => row.stageTone === "blue").length} total={rows.length} />
            <Legend tone="amber" label="Needs attention" value={rows.filter((row) => row.stageTone === "amber").length} total={rows.length} />
            <Legend tone="teal" label="Completed" value={rows.filter((row) => row.statusBucket === "Completed").length} total={rows.length} />
          </div>
        </Panel>
      </div>
      <Panel className="dashboard-callout">
        <div className="callout-copy"><div className="overline">Work queue</div><h2>{workItems.length} item{workItems.length === 1 ? "" : "s"} need a next step.</h2><p>Review parent decisions, curriculum readiness, and lesson delivery in one place.</p></div>
        <Link href="/work" className="button button-primary">Open work queue <Icon glyph="→" /></Link>
      </Panel>
    </div>
  );
}

function TodayButton() {
  const [today, setToday] = useState("\u00a0");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setToday(new Intl.DateTimeFormat("en-SG", { day: "numeric", month: "short", timeZone: "Asia/Singapore" }).format(new Date()));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Link href="/administration" className="button button-secondary" aria-label="Open date and timezone settings">
      <Icon glyph="◷" /> {today} <span className="button-timezone">GMT+8 Singapore</span>
    </Link>
  );
}

function Metric({ label, value, detail, tone, href }: { label: string; value: string; detail: string; tone: "teal" | "blue" | "amber"; href: string }) {
  return (
    <Link href={href} className="metric-card metric-card-button" aria-label={`${label}: ${value}. ${detail}`}>
      <span>{label}</span><strong>{value}</strong><small className={`metric-detail detail-${tone}`}>{detail}</small>
      <span className="metric-card-action" aria-hidden="true"><Icon glyph="→" /></span>
    </Link>
  );
}

function LessonRow({ studentInitial, ageLabel, programme, lessonTitle, lessonHref }: { studentInitial: string; ageLabel: string; programme: string; lessonTitle: string; lessonHref: string }) {
  return (
    <div className="lesson-row">
      <time>{ageLabel}</time>
      <div className="avatar avatar-tiny">{studentInitial}</div>
      <div className="row-copy"><strong>Student {studentInitial}</strong><span>{programme} · {lessonTitle}</span></div>
      <Link href={lessonHref} className="button button-secondary button-compact">Continue</Link>
    </div>
  );
}

function ReviewRow({ review }: { review: Review & { studentInitial: string } }) {
  return (
    <Link href={`/students/${review.studentId}/reviews/${review.id}`} className="review-row">
      <div className="review-icon icon-blue">◫</div>
      <div className="row-copy"><strong>Student {review.studentInitial}</strong><span>{review.kind === "mid_review" ? "Mid Review" : "Final Review"}</span></div>
      <StatusPill tone={reviewStatusTone(review.status)}>{reviewStatusLabel(review.status)}</StatusPill>
      <Icon glyph="›" />
    </Link>
  );
}

function WorkItemRow({ item }: { item: WorkItem }) {
  return (
    <Link href={item.href} className="attention-row" aria-label={`${item.title}${item.studentInitial ? ` — Student ${item.studentInitial}` : ""}. ${item.reason}`}>
      <span className="attention-icon icon-blue">◌</span>
      <div className="row-copy"><strong>{item.title}</strong><span>{item.studentInitial ? `Student ${item.studentInitial} · ` : ""}{item.status}{item.referenceDate ? ` · Since ${item.referenceDate.slice(0, 10)}` : ""}</span></div>
      <Icon glyph="›" />
    </Link>
  );
}

function ActivityRow({ record }: { record: ActivityRecord }) {
  return (
    <div className="activity-row">
      <span className={`activity-dot dot-${record.tone}`} />
      <div><strong>{record.summary}</strong><span>{activityDisplayDate(record)}</span></div>
      <Icon glyph="›" />
    </div>
  );
}

function Legend({ tone, label, value, total }: { tone: "teal" | "blue" | "amber"; label: string; value: number; total: number }) {
  const percent = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="legend-row">
      <span className={`legend-dot dot-${tone}`} /><span>{label}</span><strong>{value} ({percent}%)</strong>
    </div>
  );
}
