"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { AppShell } from "./components/AppShell";
import { AdminView } from "./components/AdminView";
import { ContentView } from "./components/ContentView";
import { CurriculumView } from "./components/CurriculumView";
import { DashboardView } from "./components/DashboardView";
import { LessonView } from "./components/LessonView";
import { LessonsView } from "./components/LessonsView";
import { ParentReportView } from "./components/ParentReportView";
import { ReportsView } from "./components/ReportsView";
import { ReviewsView } from "./components/ReviewsView";
import { ScreeningView } from "./components/ScreeningView";
import { Student360View } from "./components/Student360View";
import { StudentsView } from "./components/StudentsView";
import { getProgrammeForTier, getTierForScore, initialStudents, lessonSet, type ReportSnapshot, type ReportType, type ScoreProfile, type StageKey, type StudentRecord } from "./lib/demoData";
import { getServerTimezone, getStoredTimezone, saveTimezone, subscribeToTimezone, type TimezoneId } from "./lib/timezone";

export default function Home() {
  const [students, setStudents] = useState<StudentRecord[]>(initialStudents);
  const [activeView, setActiveView] = useState<StageKey>("dashboard");
  const [selectedId, setSelectedId] = useState("STU-0002");
  const [selectedLessonNumber, setSelectedLessonNumber] = useState<number | null>(null);
  const [selectedReportType, setSelectedReportType] = useState<ReportType>("Screening Evaluation");
  const [selectedReportDate, setSelectedReportDate] = useState("20 Aug 2026");
  const [selectedReportSnapshot, setSelectedReportSnapshot] = useState<ReportSnapshot | null>(null);
  const timezone = useSyncExternalStore(subscribeToTimezone, getStoredTimezone, getServerTimezone);
  const selectedStudent = useMemo(() => students.find((student) => student.id === selectedId) ?? students[1], [selectedId, students]);

  const openStudent = (id: string) => { setSelectedId(id); setActiveView("student"); };
  const openLesson = (studentId: string, lessonNumber: number) => { setSelectedId(studentId); setSelectedLessonNumber(lessonNumber); setActiveView("lesson-detail"); };
  const openCurrentLesson = () => {
    const lesson = selectedStudent.lessons.find((item) => item.status === "current") ?? selectedStudent.lessons[0];
    if (lesson) openLesson(selectedStudent.id, lesson.number);
  };
  const openParentPreview = (studentId?: string, reportType: ReportType = "Screening Evaluation", reportDate = "20 Aug 2026", reportSnapshot?: ReportSnapshot) => { if (studentId) setSelectedId(studentId); setSelectedReportType(reportType); setSelectedReportDate(reportDate); setSelectedReportSnapshot(reportSnapshot ?? null); setActiveView("parent"); };
  const navigate = (view: StageKey) => setActiveView(view);
  const updateStudent = (id: string, update: (student: StudentRecord) => StudentRecord) => setStudents((current) => current.map((student) => student.id === id ? update(student) : student));

  const handleParentDecision = (decision: "Accepted" | "Discussion requested") => {
    updateStudent(selectedStudent.id, (student) => ({ ...student, parentDecision: decision, stage: decision === "Accepted" ? "Parent accepted · ready to enrol" : "Discussion requested", stageTone: decision === "Accepted" ? "teal" : "amber", journey: student.journey.map((item) => item.label === "Parent decision" ? { ...item, detail: decision, status: "completed" } : item), activities: [{ date: "20 Aug", time: "8:32 PM", label: `Parent ${decision.toLowerCase()}`, detail: "Recommendation response recorded", tone: decision === "Accepted" ? "teal" : "amber" }, ...student.activities] }));
  };

  const handleScreeningComplete = (id: string, score: number, categories: ScoreProfile) => {
    const tier = getTierForScore(score);
    const programme = getProgrammeForTier(tier);
    updateStudent(id, (student) => ({ ...student, screeningScore: score, screeningCategories: categories, tier, curriculum: programme.name, curriculumCode: programme.code, lessons: lessonSet(0, 1, programme.lessons), stage: "Awaiting parent decision", stageTone: "amber", parentDecision: "Awaiting response", latestActivity: "Report published · 20 Aug", journey: [{ label: "Screening", detail: `Completed · ${score} / 100`, status: "completed" }, { label: "Recommendation", detail: `${programme.name} · ${tier}`, status: "current" }, { label: "Parent decision", detail: "Awaiting response", status: "upcoming" }, ...student.journey.slice(3)], activities: [{ date: "20 Aug", label: "Screening report published", detail: `${programme.name} · ${tier}`, tone: "blue" }, ...student.activities] }));
  };

  const handleEnroll = () => {
    updateStudent(selectedStudent.id, (student) => ({ ...student, stage: "Curriculum A · Enrolled", stageTone: "blue", parentDecision: "Accepted", progress: 0, latestActivity: "Curriculum enrolled · 20 Aug", journey: student.journey.map((item) => item.label === "Curriculum enrolment" ? { ...item, detail: "Enrolled · Lesson 1 available", status: "current" } : item), activities: [{ date: "20 Aug", label: "Curriculum enrolled", detail: `${student.curriculum} · v2`, tone: "blue" }, ...student.activities] }));
    setActiveView("lessons");
  };

  const handleCompleteLesson = (id: string, lessonNumber: number, observation: string, conducted: string[], takeHomeIssued: boolean) => {
    updateStudent(id, (student) => {
      const nextLessons = student.lessons.map((lesson) => lesson.number === lessonNumber ? { ...lesson, status: "completed" as const, conducted, takeHomeIssued, observation, result: lesson.result } : lesson.number === lessonNumber + 1 && lesson.status !== "completed" ? { ...lesson, status: "current" as const } : lesson);
      const completedCount = nextLessons.filter((lesson) => lesson.status === "completed").length;
      const nextLesson = nextLessons.find((lesson) => lesson.status === "current");
      const activityLabel = `Lesson ${lessonNumber} completed`;
      const activity = { date: "20 Aug", label: activityLabel, detail: `${student.curriculum} · ${nextLessons[lessonNumber - 1]?.title ?? "Lesson"}`, tone: "teal" as const };
      const activities = student.activities.some((item) => item.label === activityLabel) ? student.activities.map((item) => item.label === activityLabel ? activity : item) : [activity, ...student.activities];
      return { ...student, lessons: nextLessons, progress: Math.round(completedCount / student.lessons.length * 100), stage: nextLesson ? `Curriculum ${student.initial === "M" ? "A" : "B"} · Lesson ${nextLesson.number}` : student.stage, stageTone: nextLesson ? "blue" : student.stageTone, latestActivity: `Lesson ${lessonNumber} completed · 20 Aug`, activities };
    });
  };

  if (activeView === "parent") return <ParentReportView student={selectedStudent} reportType={selectedReportType} reportDate={selectedReportDate} reportSnapshot={selectedReportSnapshot} onBack={() => setActiveView("reports")} onDecision={handleParentDecision} />;
  return <AppShell activeView={activeView} onNavigate={navigate} onOpenParent={openParentPreview}><ViewRouter activeView={activeView} students={students} selectedStudent={selectedStudent} selectedLessonNumber={selectedLessonNumber} timezone={timezone} onTimezoneChange={saveTimezone} onNavigate={navigate} onOpenStudent={openStudent} onOpenLesson={openLesson} onOpenParent={openParentPreview} onStartScreening={() => setActiveView("screening")} onStartLesson={openCurrentLesson} onEnroll={handleEnroll} onCompleteLesson={handleCompleteLesson} onCompleteScreening={handleScreeningComplete} /></AppShell>;
}

function ViewRouter({ activeView, students, selectedStudent, selectedLessonNumber, timezone, onTimezoneChange, onNavigate, onOpenStudent, onOpenLesson, onOpenParent, onStartScreening, onStartLesson, onEnroll, onCompleteLesson, onCompleteScreening }: { activeView: StageKey; students: StudentRecord[]; selectedStudent: StudentRecord; selectedLessonNumber: number | null; timezone: TimezoneId; onTimezoneChange: (timezone: TimezoneId) => void; onNavigate: (view: StageKey) => void; onOpenStudent: (id: string) => void; onOpenLesson: (studentId: string, lessonNumber: number) => void; onOpenParent: (studentId?: string, reportType?: ReportType, reportDate?: string, reportSnapshot?: ReportSnapshot) => void; onStartScreening: () => void; onStartLesson: () => void; onEnroll: () => void; onCompleteLesson: (studentId: string, lessonNumber: number, observation: string, conducted: string[], takeHomeIssued: boolean) => void; onCompleteScreening: (studentId: string, score: number, categories: ScoreProfile) => void }) {
  if (activeView === "dashboard") return <DashboardView students={students} timezone={timezone} onNavigate={onNavigate} onOpenStudent={onOpenStudent} />;
  if (activeView === "students") return <StudentsView students={students} onOpenStudent={onOpenStudent} />;
  if (activeView === "student") return <Student360View student={selectedStudent} onBack={() => onNavigate("students")} onNavigate={(view) => onNavigate(view)} onStartLesson={onStartLesson} onOpenParent={onOpenParent} onStartScreening={onStartScreening} onEnroll={onEnroll} />;
  if (activeView === "screening") return <ScreeningView students={students} selectedStudent={selectedStudent} onOpenStudent={onOpenStudent} onOpenParent={onOpenParent} onComplete={onCompleteScreening} />;
  if (activeView === "curriculum") return <CurriculumView students={students} selectedStudent={selectedStudent} onStartLesson={onStartLesson} onEnroll={onEnroll} />;
  if (activeView === "lessons") return <LessonsView students={students} onOpenLesson={onOpenLesson} />;
  if (activeView === "lesson-detail") { const lesson = selectedStudent.lessons.find((item) => item.number === selectedLessonNumber) ?? selectedStudent.lessons.find((item) => item.status === "current") ?? selectedStudent.lessons[0]; return <LessonView key={`${selectedStudent.id}-${lesson.number}`} student={selectedStudent} lesson={lesson} onBack={() => onNavigate("lessons")} onComplete={onCompleteLesson} />; }
  if (activeView === "reviews") return <ReviewsView selectedStudent={selectedStudent} onOpenStudent={onOpenStudent} onPublishReport={() => onOpenParent(selectedStudent.id, "Mid-Curriculum Progress", "04 Aug 2026")} />;
  if (activeView === "reports") return <ReportsView students={students} onOpenParent={onOpenParent} />;
  if (activeView === "content") return <ContentView />;
  return <AdminView timezone={timezone} onTimezoneChange={onTimezoneChange} />;
}
