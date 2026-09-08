import { registerAccessControl } from "@zeren/reusable-auth/auth";
import type {
  AccessControlManifest,
  AccessControlRegistration,
} from "@zeren/reusable-auth/auth";

export type Tuition360ApplicationPermission = Readonly<{
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly group: string;
}>;

export type Tuition360DefaultRole = Readonly<{
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly permissions: readonly string[];
}>;

export type Tuition360AccessControlManifest = Readonly<{
  readonly permissions: readonly Tuition360ApplicationPermission[];
  readonly defaultRoles: readonly Tuition360DefaultRole[];
}>;

const permission = (
  key: string,
  name: string,
  description: string,
  group: string,
): Tuition360ApplicationPermission => ({ key, name, description, group });

export const TUITION360_APPLICATION_REGISTRATION = {
  permissions: [
    permission("dashboard.read", "View dashboard", "View operational dashboard metrics and activity.", "Dashboard"),
    permission("students.read", "View students", "View student records and profiles.", "Students"),
    permission("students.manage", "Manage students", "Create and update student records.", "Students"),
    permission("screenings.read", "View screenings", "View screening sessions and results.", "Screenings"),
    permission("screenings.manage", "Manage screenings", "Start and complete screening sessions.", "Screenings"),
    permission("curricula.read", "View curricula", "View curriculum definitions and versions.", "Curricula"),
    permission("curricula.manage", "Manage curricula", "Create and publish curriculum versions.", "Curricula"),
    permission("enrolments.read", "View enrolments", "View student enrolments and history.", "Enrolments"),
    permission("enrolments.manage", "Manage enrolments", "Create and update enrolments.", "Enrolments"),
    permission("lessons.read", "View lessons", "View lesson sessions and planned activities.", "Lessons"),
    permission("lessons.manage", "Manage lessons", "Record and complete lesson sessions.", "Lessons"),
    permission("take_home_notes.read", "View take-home notes", "View take-home notes.", "Take-home notes"),
    permission("take_home_notes.manage", "Manage take-home notes", "Add and edit take-home notes.", "Take-home notes"),
    permission("reviews.read", "View reviews", "View review schedules and results.", "Reviews"),
    permission("reviews.manage", "Manage reviews", "Start and complete review sessions.", "Reviews"),
    permission("reports.read", "View reports", "View report versions and history.", "Reports"),
    permission("reports.manage", "Manage reports", "Create and correct report versions.", "Reports"),
    permission("reports.publish", "Publish reports", "Publish report versions and share records.", "Reports"),
    permission("parent_reports.manage", "Manage parent reports", "Manage parent report access and decisions.", "Parent reports"),
    permission("administration.manage", "Manage administration", "Manage application administration settings.", "Administration"),
  ],
  defaultRoles: [
    {
      key: "CENTRE_ADMIN",
      name: "Centre administrator",
      description: "Manage the full Tuition360 centre workspace.",
      permissions: [
        "dashboard.read", "students.read", "students.manage", "screenings.read", "screenings.manage",
        "curricula.read", "curricula.manage", "enrolments.read", "enrolments.manage", "lessons.read", "lessons.manage",
        "take_home_notes.read", "take_home_notes.manage", "reviews.read", "reviews.manage", "reports.read", "reports.manage",
        "reports.publish", "parent_reports.manage", "administration.manage",
      ],
    },
    {
      key: "TEACHER",
      name: "Teacher",
      description: "Deliver assigned student programmes and record progress.",
      permissions: [
        "dashboard.read", "students.read", "screenings.read", "screenings.manage", "curricula.read",
        "enrolments.read", "enrolments.manage", "lessons.read", "lessons.manage", "take_home_notes.read", "take_home_notes.manage",
        "reviews.read", "reviews.manage", "reports.read", "reports.manage", "reports.publish", "parent_reports.manage",
      ],
    },
  ],
} satisfies AccessControlRegistration;

export const TUITION360_ACCESS_CONTROL: AccessControlManifest = registerAccessControl(
  TUITION360_APPLICATION_REGISTRATION,
);
