/**
 * Central formatting for every status/stage enum shown to users.
 *
 * Any screen that renders one of these enum values must go through the
 * matching `xLabel`/`xTone` pair here instead of interpolating the raw
 * value — that's what causes tokens like "in_progress" or "needs_support"
 * to leak into the UI.
 */

import type {
  ContentVersionStatus,
  Enrolment,
  LessonSessionStatus,
  ReportVersionStatus,
  ReviewOutcome,
  ReviewStatus,
  ShareStatus,
  StaffRole,
  StaffStatus,
  StudentStatus,
} from "./types";
import type { ProgressJourneyStage, ProgressStepStatus } from "../../data/progress";

export type PillTone = "teal" | "blue" | "amber" | "red" | "neutral";

export function enrolmentStatusLabel(status: Enrolment["status"]): string {
  switch (status) {
    case "recommended": return "Awaiting parent decision";
    case "parent_accepted": return "Ready to start";
    case "enrolled": return "Enrolled · ready to start";
    case "in_progress": return "In progress";
    case "completed": return "Curriculum completed";
    case "cancelled": return "Cancelled";
  }
}

export function enrolmentStatusTone(status: Enrolment["status"]): PillTone {
  switch (status) {
    case "completed": return "teal";
    case "enrolled":
    case "in_progress": return "blue";
    case "recommended":
    case "parent_accepted": return "amber";
    case "cancelled": return "neutral";
  }
}

export function staffStatusLabel(status: StaffStatus): string {
  switch (status) {
    case "active": return "Active";
    case "invited": return "Invited";
  }
}

export function staffStatusTone(status: StaffStatus): PillTone {
  switch (status) {
    case "active": return "teal";
    case "invited": return "amber";
  }
}

export function staffRoleLabel(role: StaffRole): string {
  switch (role) {
    case "administrator": return "Centre administrator";
    case "teacher": return "Teacher";
  }
}

export function studentStatusLabel(status: StudentStatus): string {
  switch (status) {
    case "active": return "Active";
    case "awaiting_action": return "Awaiting action";
    case "completed": return "Completed";
  }
}

export function reviewStatusLabel(status: ReviewStatus): string {
  switch (status) {
    case "scheduled": return "Scheduled";
    case "due": return "Due";
    case "in_progress": return "In progress";
    case "completed": return "Completed";
  }
}

export function reviewStatusTone(status: ReviewStatus): PillTone {
  switch (status) {
    case "completed": return "teal";
    case "in_progress": return "blue";
    case "due": return "amber";
    case "scheduled": return "neutral";
  }
}

export function lessonStatusLabel(status: LessonSessionStatus): string {
  switch (status) {
    case "upcoming": return "Upcoming";
    case "current": return "Current lesson";
    case "completed": return "Completed";
  }
}

export function lessonStatusTone(status: LessonSessionStatus): PillTone {
  switch (status) {
    case "completed": return "teal";
    case "current": return "blue";
    case "upcoming": return "neutral";
  }
}

export function reportVersionStatusLabel(status: ReportVersionStatus): string {
  switch (status) {
    case "current": return "Current";
    case "superseded": return "Superseded";
  }
}

export function reportVersionStatusTone(status: ReportVersionStatus): PillTone {
  switch (status) {
    case "current": return "teal";
    case "superseded": return "neutral";
  }
}

export function shareStatusLabel(status: ShareStatus): string {
  switch (status) {
    case "sent": return "Sent";
    case "viewed": return "Viewed";
    case "expired": return "Expired";
    case "revoked": return "Revoked";
  }
}

export function shareStatusTone(status: ShareStatus): PillTone {
  switch (status) {
    case "viewed": return "teal";
    case "sent": return "blue";
    case "expired": return "amber";
    case "revoked": return "red";
  }
}

export function reviewOutcomeLabel(outcome: ReviewOutcome | null | undefined): string {
  switch (outcome) {
    case "progressing": return "Progressing";
    case "needs_support": return "Needs support";
    case "completed": return "Curriculum completed";
    case null:
    case undefined: return "—";
  }
}

export function contentVersionStatusLabel(status: ContentVersionStatus): string {
  switch (status) {
    case "draft": return "Draft";
    case "published": return "Published";
    case "archived": return "Archived";
  }
}

export function contentVersionStatusTone(status: ContentVersionStatus): PillTone {
  switch (status) {
    case "published": return "teal";
    case "draft": return "amber";
    case "archived": return "neutral";
  }
}

export function progressJourneyStageLabel(stage: ProgressJourneyStage): string {
  switch (stage) {
    case "SCREENING": return "Screening";
    case "ENROLMENT": return "Enrolment";
    case "LESSON_DELIVERY": return "Lesson delivery";
    case "TAKE_HOME_SUPPORT": return "Take-home support";
    case "CURRICULUM_REVIEW": return "Curriculum review";
    case "COMPLETED": return "Completed";
  }
}

export function progressStepStatusLabel(status: ProgressStepStatus): string {
  switch (status) {
    case "completed": return "Completed";
    case "current": return "Current";
    case "upcoming": return "Upcoming";
  }
}

export function progressStepStatusTone(status: ProgressStepStatus): PillTone {
  switch (status) {
    case "completed": return "teal";
    case "current": return "blue";
    case "upcoming": return "neutral";
  }
}
