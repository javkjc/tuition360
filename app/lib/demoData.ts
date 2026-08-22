export type StageKey =
  | "dashboard"
  | "students"
  | "screening"
  | "curriculum"
  | "lessons"
  | "lesson-detail"
  | "reviews"
  | "reports"
  | "content"
  | "administration"
  | "student"
  | "parent";

export type JourneyStatus = "completed" | "current" | "upcoming";
export type PlacementTier = "Tier A" | "Tier B" | "Tier C";
export type ReportType = "Screening Evaluation" | "Mid-Curriculum Progress" | "Curriculum Completion";

export interface JourneyItem {
  label: string;
  detail: string;
  status: JourneyStatus;
}

export interface ActivityItem {
  date: string;
  time?: string;
  label: string;
  detail: string;
  tone?: "teal" | "blue" | "amber";
}

export interface LessonRecord {
  number: number;
  title: string;
  status: "completed" | "current" | "upcoming";
  planned: string[];
  conducted: string[];
  takeHomeIssued: boolean;
  result: string;
  observation: string;
}

export interface ScoreProfile {
  communication: number;
  recognition: number;
  attention: number;
  motorSkills: number;
}

export interface ReportSnapshot {
  overall: number | null;
  categories: ScoreProfile | null;
  curriculum: string;
  curriculumCode: string;
  lessons: number;
}

export interface ReportRecord {
  student: string;
  id: string;
  type: ReportType;
  date: string;
  status: "Sent" | "Viewed" | "Superseded";
  decision: string;
  snapshot: ReportSnapshot;
}

export interface StudentRecord {
  id: string;
  initial: string;
  age: string;
  dob: string;
  school: string;
  guardianEmail: string;
  guardianPhone: string;
  teacher: string;
  curriculum: string;
  curriculumCode: string;
  stage: string;
  stageTone: "teal" | "blue" | "amber" | "neutral";
  progress: number;
  latestActivity: string;
  status: "Active" | "Awaiting action" | "Completed";
  screeningScore: number | null;
  midReviewScore: number | null;
  finalReviewScore: number | null;
  screeningCategories: ScoreProfile | null;
  latestReviewCategories: ScoreProfile | null;
  tier: PlacementTier | null;
  parentDecision: "Awaiting response" | "Accepted" | "Discussion requested" | null;
  journey: JourneyItem[];
  activities: ActivityItem[];
  lessons: LessonRecord[];
  notes: string;
}

export const navItems: Array<{ key: StageKey; label: string; glyph: string }> = [
  { key: "dashboard", label: "Dashboard", glyph: "⌂" },
  { key: "students", label: "Students", glyph: "♙" },
  { key: "screening", label: "Screening", glyph: "◌" },
  { key: "curriculum", label: "Curriculum", glyph: "▦" },
  { key: "lessons", label: "Lessons", glyph: "▤" },
  { key: "reviews", label: "Reviews", glyph: "◫" },
  { key: "reports", label: "Reports", glyph: "▱" },
  { key: "content", label: "Communication", glyph: "▥" },
  { key: "administration", label: "Administration", glyph: "⚙" },
];

export const curriculumLessonTitles = [
  "Baseline Communication",
  "Listening and Response",
  "Object Recognition",
  "Word Association",
  "Guided Instruction",
  "Sentence Building",
  "Sentence Development",
  "Applied Communication",
  "Independent Response",
  "Context Recognition",
  "Consolidation",
  "Programme Completion",
  "Flexible Conversation",
  "Independent Storytelling",
  "Applied Vocabulary",
  "Advanced Programme Review",
];

export function getTierForScore(score: number): PlacementTier {
  return score >= 70 ? "Tier A" : score >= 40 ? "Tier B" : "Tier C";
}

export function getProgrammeForTier(tier: PlacementTier): { name: string; code: string; lessons: number } {
  if (tier === "Tier A") return { name: "Advanced Communication Programme", code: "ACP-C", lessons: 16 };
  if (tier === "Tier C") return { name: "Foundation Communication Programme", code: "FCP-A", lessons: 12 };
  return { name: "Foundation Development Programme", code: "FDP-B", lessons: 12 };
}

export function getScoreDeltas(baseline: ScoreProfile | null, latest: ScoreProfile | null): ScoreProfile | null {
  if (!baseline || !latest) return null;
  return {
    communication: latest.communication - baseline.communication,
    recognition: latest.recognition - baseline.recognition,
    attention: latest.attention - baseline.attention,
    motorSkills: latest.motorSkills - baseline.motorSkills,
  };
}

const defaultLesson = (number: number, status: LessonRecord["status"]): LessonRecord => ({
  number,
  title: curriculumLessonTitles[number - 1] ?? "Programme lesson",
  status,
  planned: ["Object recognition", "Category matching", "Word-object association"],
  conducted: status === "completed" ? ["Object recognition", "Category matching", "Sorting by function"] : [],
  takeHomeIssued: status === "completed",
  result: status === "completed" ? "7 / 10" : "Not recorded",
  observation:
    status === "completed"
      ? "Student showed improved confidence identifying familiar objects but required prompting for unfamiliar objects."
      : "Complete the lesson to capture teacher observations.",
});

export const lessonSet = (completed: number, current: number, total = 12): LessonRecord[] =>
  curriculumLessonTitles.slice(0, total).map((_, index) => {
    const number = index + 1;
    return defaultLesson(number, number <= completed ? "completed" : number === current ? "current" : "upcoming");
  });

export const initialStudents: StudentRecord[] = [
  {
    id: "STU-0001", initial: "J", age: "7y 4m", dob: "14 Apr 2019", school: "Northbridge Primary",
    guardianEmail: "guardian.j@example.com", guardianPhone: "+65 8123 4488", teacher: "Ms. Tan",
    curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", stage: "Curriculum B · In progress",
    stageTone: "blue", progress: 50, latestActivity: "Lesson 6 completed · 18 Aug", status: "Active",
    screeningScore: 61, midReviewScore: 58, finalReviewScore: 76, screeningCategories: { communication: 58, recognition: 64, attention: 60, motorSkills: 62 }, latestReviewCategories: { communication: 58, recognition: 55, attention: 60, motorSkills: 66 }, tier: "Tier B", parentDecision: "Accepted",
    journey: [
      { label: "Screening", detail: "Completed · v1", status: "completed" },
      { label: "Curriculum A", detail: "Completed · 12 lessons", status: "completed" },
      { label: "Mid Review", detail: "Completed · 58 / 100", status: "completed" },
      { label: "Final Review", detail: "Completed · 76 / 100", status: "completed" },
      { label: "Curriculum B", detail: "Lesson 6 of 12", status: "current" },
      { label: "Mid Review", detail: "Due after Lesson 6", status: "upcoming" },
    ],
    activities: [
      { date: "18 Aug", time: "10:15 AM", label: "Lesson 6 completed", detail: "Sentence Building · Curriculum B", tone: "teal" },
      { date: "18 Aug", time: "10:21 AM", label: "Take-home activity issued", detail: "Sentence practice at home", tone: "blue" },
      { date: "12 Aug", label: "Lesson 5 completed", detail: "Guided Instruction · Curriculum B", tone: "teal" },
      { date: "02 Aug", label: "Curriculum B enrolled", detail: "Parent accepted on 31 Jul", tone: "blue" },
    ],
    lessons: lessonSet(5, 6), notes: "Student shows strong improvement in comprehension and vocabulary usage. Continue building confidence in longer sentences.",
  },
  {
    id: "STU-0002", initial: "M", age: "6y 9m", dob: "22 Nov 2019", school: "Eastwood Academy",
    guardianEmail: "guardian.m@example.com", guardianPhone: "+65 8771 2084", teacher: "Ms. Tan",
    curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", stage: "Awaiting parent decision",
    stageTone: "amber", progress: 0, latestActivity: "Report sent · 20 Aug", status: "Awaiting action",
    screeningScore: 61, midReviewScore: null, finalReviewScore: null, screeningCategories: { communication: 58, recognition: 64, attention: 60, motorSkills: 62 }, latestReviewCategories: null, tier: "Tier B", parentDecision: "Awaiting response",
    journey: [
      { label: "Screening", detail: "Completed · v1", status: "completed" },
      { label: "Recommendation", detail: "Foundation Development · Tier B", status: "current" },
      { label: "Parent decision", detail: "Awaiting response", status: "upcoming" },
      { label: "Curriculum enrolment", detail: "Locked until accepted", status: "upcoming" },
      { label: "Mid Review", detail: "After Lesson 6", status: "upcoming" },
    ],
    activities: [
      { date: "20 Aug", time: "9:42 AM", label: "Screening report sent", detail: "Awaiting guardian response", tone: "amber" },
      { date: "19 Aug", label: "Recommendation prepared", detail: "Foundation Development · Tier B", tone: "blue" },
      { date: "19 Aug", label: "Screening completed", detail: "Communication assessment v1", tone: "teal" },
    ],
    lessons: lessonSet(0, 1), notes: "Screening indicates a good foundation with development opportunities in expressive communication and recognition speed.",
  },
  {
    id: "STU-0003", initial: "A", age: "7y 2m", dob: "03 Jun 2019", school: "Westlake School",
    guardianEmail: "guardian.a@example.com", guardianPhone: "+65 8890 1142", teacher: "Ms. Tan",
    curriculum: "Not assigned", curriculumCode: "—", stage: "Awaiting screening", stageTone: "neutral",
    progress: 0, latestActivity: "Student profile created · 20 Aug", status: "Awaiting action",
    screeningScore: null, midReviewScore: null, finalReviewScore: null, screeningCategories: null, latestReviewCategories: null, tier: null, parentDecision: null,
    journey: [
      { label: "Screening", detail: "Not started", status: "current" },
      { label: "Recommendation", detail: "Available after screening", status: "upcoming" },
      { label: "Curriculum enrolment", detail: "Not available", status: "upcoming" },
    ],
    activities: [{ date: "20 Aug", label: "Student profile created", detail: "Assigned to Ms. Tan", tone: "blue" }],
    lessons: lessonSet(0, 1), notes: "No screening has been recorded yet. Start with the Communication Assessment v1.",
  },
  {
    id: "STU-0004", initial: "K", age: "8y 1m", dob: "19 Jul 2018", school: "Greenfield Primary",
    guardianEmail: "guardian.k@example.com", guardianPhone: "+65 8661 7230", teacher: "Mr. Lim",
    curriculum: "Advanced Communication Programme", curriculumCode: "ACP-C", stage: "Completed curriculum · next accepted",
    stageTone: "teal", progress: 100, latestActivity: "Next curriculum accepted · 16 Aug", status: "Completed",
    screeningScore: 74, midReviewScore: null, finalReviewScore: 82, screeningCategories: null, latestReviewCategories: { communication: 74, recognition: 79, attention: 82, motorSkills: 80 }, tier: "Tier A", parentDecision: "Accepted",
    journey: [
      { label: "Screening", detail: "Completed · v1", status: "completed" },
      { label: "Foundation Programme", detail: "Completed · 12 lessons", status: "completed" },
      { label: "Final Review", detail: "Completed · 82 / 100", status: "completed" },
      { label: "Next recommendation", detail: "Advanced Communication", status: "completed" },
      { label: "New enrolment", detail: "Parent accepted · 16 Aug", status: "current" },
    ],
    activities: [
      { date: "16 Aug", label: "Parent accepted recommendation", detail: "Advanced Communication Programme", tone: "teal" },
      { date: "14 Aug", label: "Completion report published", detail: "Foundation Development Programme", tone: "blue" },
      { date: "12 Aug", label: "Final review completed", detail: "82 / 100 · Tier A", tone: "teal" },
    ],
    lessons: lessonSet(16, 17, 16), notes: "Strong progress across all categories. Next focus is independent response in less familiar contexts.",
  },
];

export const curriculumRows = [
  { name: "Foundation Communication Programme", code: "FCP-A", tier: "Tier C", lessons: 12, version: "v3", status: "Published", updated: "12 Aug 2026" },
  { name: "Foundation Development Programme", code: "FDP-B", tier: "Tier B", lessons: 12, version: "v2", status: "Published", updated: "09 Aug 2026" },
  { name: "Advanced Communication Programme", code: "ACP-C", tier: "Tier A", lessons: 16, version: "v1", status: "Published", updated: "18 Aug 2026" },
];

export const reportRows: ReportRecord[] = [
  { student: "M", id: "STU-0002", type: "Screening Evaluation", date: "20 Aug 2026", status: "Sent", decision: "Awaiting response", snapshot: { overall: 61, categories: { communication: 58, recognition: 64, attention: 60, motorSkills: 62 }, curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", lessons: 12 } },
  { student: "J", id: "STU-0001", type: "Mid-Curriculum Progress", date: "04 Aug 2026", status: "Viewed", decision: "Accepted", snapshot: { overall: 58, categories: { communication: 58, recognition: 55, attention: 60, motorSkills: 66 }, curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", lessons: 12 } },
  { student: "K", id: "STU-0004", type: "Curriculum Completion", date: "14 Aug 2026", status: "Viewed", decision: "Accepted", snapshot: { overall: 82, categories: { communication: 74, recognition: 79, attention: 82, motorSkills: 80 }, curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", lessons: 12 } },
  { student: "J", id: "STU-0001", type: "Screening Evaluation", date: "11 May 2026", status: "Superseded", decision: "—", snapshot: { overall: 61, categories: { communication: 58, recognition: 64, attention: 60, motorSkills: 62 }, curriculum: "Foundation Development Programme", curriculumCode: "FDP-B", lessons: 12 } },
];

export const activities = [
  { label: "Screening report sent for Student M", detail: "20 Aug 2026 · 9:42 AM", tone: "amber" },
  { label: "Lesson 6 completed for Student J", detail: "18 Aug 2026 · 10:15 AM", tone: "teal" },
  { label: "Parent accepted Student K's recommendation", detail: "16 Aug 2026 · 8:32 PM", tone: "teal" },
  { label: "Final review completed for Student K", detail: "12 Aug 2026 · 4:05 PM", tone: "blue" },
];
