"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useEduTrackDatabase, useResetDemoData, useTuition360Mode } from "../hooks/edu-track";
import { getCentreDisplayName } from "../lib/config/centre";
import { GlobalSearch } from "./GlobalSearch";
import { Icon } from "./ui";

export interface NavLinkItem {
  href: string;
  matchPrefix: string;
  label: string;
  glyph: string;
}

/** Workspace navigation — real routes, aria-current driven by usePathname. */
export const WORKSPACE_NAV: Array<NavLinkItem> = [
  { href: "/dashboard", matchPrefix: "/dashboard", label: "Dashboard", glyph: "⌂" },
  { href: "/insights", matchPrefix: "/insights", label: "Insights", glyph: "◎" },
  { href: "/work", matchPrefix: "/work", label: "Work queue", glyph: "☑" },
  { href: "/students", matchPrefix: "/students", label: "Students", glyph: "♙" },
  { href: "/screenings", matchPrefix: "/screenings", label: "Screening", glyph: "◌" },
  { href: "/curriculum", matchPrefix: "/curriculum", label: "Curriculum", glyph: "▦" },
  { href: "/lessons", matchPrefix: "/lessons", label: "Lessons", glyph: "▤" },
  { href: "/reviews", matchPrefix: "/reviews", label: "Reviews", glyph: "◫" },
  { href: "/reports", matchPrefix: "/reports", label: "Reports", glyph: "▱" },
  { href: "/content", matchPrefix: "/content", label: "Content library", glyph: "▥" },
  { href: "/administration", matchPrefix: "/administration", label: "Administration", glyph: "⚙" },
];

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  work: "Work queue",
  students: "Students",
  screenings: "Screening",
  curriculum: "Curriculum",
  lessons: "Lessons",
  reviews: "Reviews",
  reports: "Reports",
  content: "Content library",
  administration: "Administration",
  parent: "Parent preview",
};

function globalBreadcrumbsForPath(pathname: string, db: ReturnType<typeof useEduTrackDatabase>): BreadcrumbItem[] {
  const segments = pathname.split("/").filter(Boolean);
  const workspace: BreadcrumbItem = { label: "Workspace", href: "/dashboard" };
  if (segments.length === 0 || segments[0] === "dashboard") return [workspace, { label: "Dashboard" }];

  const primary = segments[0];
  const primaryItem: BreadcrumbItem = { label: SEGMENT_LABELS[primary] ?? primary };
  if (segments.length === 1) return [workspace, primaryItem];

  if (primary === "students") {
    const studentsItem = { label: "Students", href: "/students" };
    const studentId = segments[1];
    const student = db.students.find((item) => item.id === studentId);
    const studentItem: BreadcrumbItem = { label: student ? `Student ${student.initial}` : "Student", href: `/students/${studentId}` };
    if (segments.length === 2) return [workspace, studentsItem, { label: studentItem.label }];

    const child = segments[2];
    if (child === "screenings") return [workspace, studentsItem, studentItem, { label: "Screening" }];
    if (child === "reviews") {
      const review = db.reviews.find((item) => item.id === segments[3] && item.studentId === studentId);
      return [workspace, studentsItem, studentItem, { label: review?.kind === "mid_review" ? "Mid Review" : "Final Review" }];
    }
    if (child === "enrolments") {
      const enrolmentId = segments[3];
      const enrolment = db.enrolments.find((item) => item.id === enrolmentId && item.studentId === studentId);
      const version = enrolment ? db.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId) : undefined;
      const definition = version ? db.curriculumDefinitions.find((item) => item.id === version.definitionId) : undefined;
      const curriculumItem: BreadcrumbItem = { label: definition?.name ?? "Curriculum", href: `/students/${studentId}/enrolments/${enrolmentId}` };
      if (segments.length === 4) return [workspace, studentsItem, studentItem, { label: curriculumItem.label }];
      const lesson = db.lessonSessions.find((item) => item.id === segments[5] && item.enrolmentId === enrolmentId);
      return [workspace, studentsItem, studentItem, curriculumItem, { label: lesson ? `Lesson ${lesson.lessonOrder}` : "Lesson" }];
    }
  }

  if (primary === "reports") {
    const report = db.reportVersions.find((item) => item.id === segments[1]);
    return [workspace, { label: "Reports", href: "/reports" }, { label: report?.displayType ?? "Report" }];
  }
  if (primary === "curriculum") {
    const definition = db.curriculumDefinitions.find((item) => item.id === segments[1]);
    return [workspace, { label: "Curriculum", href: "/curriculum" }, { label: definition?.name ?? "Curriculum" }];
  }
  return [workspace, primaryItem, { label: segments[segments.length - 1] }];
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const db = useEduTrackDatabase();
  const mode = useTuition360Mode();
  const resetDemoData = useResetDemoData();
  const isActive = (item: NavLinkItem) =>
    pathname === item.matchPrefix || pathname.startsWith(item.matchPrefix + "/");
  const globalBreadcrumbs = globalBreadcrumbsForPath(pathname, db);

  const [resetAcknowledged, setResetAcknowledged] = useState(false);
  const handleResetDemoData = () => {
    resetDemoData?.();
    setResetAcknowledged(true);
    window.setTimeout(() => setResetAcknowledged(false), 3000);
  };

  const [isNavigationOpen, setIsNavigationOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const mainShellRef = useRef<HTMLElement>(null);
  const breadcrumbRef = useRef<HTMLElement>(null);

  const closeNavigation = () => {
    setIsNavigationOpen(false);
    window.requestAnimationFrame(() => menuButtonRef.current?.focus());
  };

  useEffect(() => {
    const mainShell = mainShellRef.current;
    if (!isNavigationOpen) {
      mainShell?.removeAttribute("inert");
      return;
    }
    mainShell?.setAttribute("inert", "");
    const drawer = drawerRef.current;
    const focusableElements = drawer ? [...drawer.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")] : [];
    focusableElements[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeNavigation();
        return;
      }
      if (event.key === "Tab" && focusableElements.length > 0) {
        const first = focusableElements[0];
        const last = focusableElements[focusableElements.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      mainShell?.removeAttribute("inert");
    };
  }, [isNavigationOpen]);

  useEffect(() => {
    const breadcrumb = breadcrumbRef.current;
    const current = breadcrumb?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!breadcrumb || !current || breadcrumb.scrollWidth <= breadcrumb.clientWidth) return;
    const currentStart = current.getBoundingClientRect().left - breadcrumb.getBoundingClientRect().left + breadcrumb.scrollLeft;
    breadcrumb.scrollLeft = Math.max(0, currentStart);
  }, [pathname]);

  const navigateFromNavigation = () => {
    setIsNavigationOpen(false);
  };
  const navigationTabIndex = isNavigationOpen ? 0 : -1;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside
        id="staff-navigation"
        ref={drawerRef}
        className={`sidebar ${isNavigationOpen ? "is-open" : ""}`}
        aria-label="Staff navigation"
        aria-hidden={!isNavigationOpen}
      >
        <div className="drawer-header">
          <div className="brand-lockup">
            <div className="brand-mark">T3</div>
            <div><strong>{getCentreDisplayName()}</strong><span>Teacher workspace</span></div>
          </div>
          <button type="button" className="drawer-close icon-button" onClick={closeNavigation} aria-label="Close navigation" tabIndex={navigationTabIndex}>
            <Icon glyph="×" />
          </button>
        </div>
        <div className="nav-group">
          <div className="nav-label">Workspace</div>
          <nav>
            {WORKSPACE_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-item ${isActive(item) ? "is-active" : ""}`}
                onClick={navigateFromNavigation}
                aria-current={isActive(item) ? "page" : undefined}
                aria-label={item.label}
                tabIndex={navigationTabIndex}
              >
                <Icon glyph={item.glyph} />
                <span>{item.label}</span>
              </Link>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <Link
            href="/administration"
            className={`nav-item ${pathname.startsWith("/administration") ? "is-active" : ""}`}
            onClick={navigateFromNavigation}
            aria-label="Settings"
            tabIndex={navigationTabIndex}
          >
            <Icon glyph="⚙" /><span>Settings</span>
          </Link>
          <div className="user-card">
            <div className="avatar avatar-small">DA</div>
            <div><strong>Demo Administrator</strong><span>Centre administrator</span></div>
            <span className="user-caret" aria-hidden="true">⌄</span>
          </div>
        </div>
      </aside>
      <button type="button" className={`drawer-backdrop ${isNavigationOpen ? "is-open" : ""}`} onClick={closeNavigation} aria-label="Close navigation" aria-hidden={!isNavigationOpen} tabIndex={isNavigationOpen ? 0 : -1} />
      <main className="main-shell" id="main-content" ref={mainShellRef}>
        <header className="topbar">
          <div className="topbar-leading">
            <button
              type="button"
              ref={menuButtonRef}
              className="drawer-toggle icon-button"
              onClick={() => setIsNavigationOpen((open) => !open)}
              aria-label={isNavigationOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={isNavigationOpen}
              aria-controls="staff-navigation"
            >
              <Icon glyph="☰" />
            </button>
            <div className="mobile-brand"><div className="brand-mark">T3</div><strong>{getCentreDisplayName()}</strong></div>
            <nav ref={breadcrumbRef} className="breadcrumb" aria-label="Breadcrumb">
              <ol>
                {globalBreadcrumbs.map((item, index) => {
                  const isCurrent = index === globalBreadcrumbs.length - 1;
                  return (
                    <li key={`${item.label}-${item.href ?? "current"}`}>
                      {index > 0 ? <span className="breadcrumb-separator" aria-hidden="true">/</span> : null}
                      {isCurrent ? <strong aria-current="page">{item.label}</strong> : <Link href={item.href ?? "/dashboard"}>{item.label}</Link>}
                    </li>
                  );
                })}
              </ol>
            </nav>
          </div>
          <div className="topbar-trailing">
            <GlobalSearch />
          </div>
        </header>
        <div className="content-scroll">
          {mode === "demo" && resetDemoData ? (
            <div className="portfolio-demo-banner" role="status" aria-live="polite">
              <span>{resetAcknowledged ? "Demo data reset to the starting scenario." : "Portfolio Demo — synthetic data"}</span>
              <button type="button" className="button button-ghost button-compact" onClick={handleResetDemoData}>
                Reset demo data
              </button>
            </div>
          ) : null}
          {children}
        </div>
      </main>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow ? <div className="overline">{eyebrow}</div> : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className="page-header-action">{action}</div> : null}
    </header>
  );
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export function ContextualNavigation({
  items,
  backHref,
  backLabel,
}: {
  items: BreadcrumbItem[];
  backHref: string;
  backLabel: string;
}) {
  const currentIndex = items.length - 1;
  return (
    <div className="detail-navigation">
      <nav className="contextual-breadcrumbs" aria-label="Breadcrumb">
        <ol>
          {items.map((item, index) => {
            const isCurrent = index === currentIndex;
            const isMobileParent = index === currentIndex - 1;
            return (
              <li
                key={`${item.label}-${item.href ?? "current"}`}
                className={!isCurrent && !isMobileParent ? "contextual-breadcrumb-item-mobile-hidden" : undefined}
              >
                {index > 0 ? <span className={`contextual-breadcrumb-separator ${index === currentIndex - 1 ? "contextual-breadcrumb-separator-mobile-hidden" : ""}`} aria-hidden="true">/</span> : null}
                {isCurrent ? (
                  <span aria-current="page">{item.label}</span>
                ) : item.href ? (
                  <Link href={item.href}>{item.label}</Link>
                ) : (
                  <span>{item.label}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <BackButton label={backLabel} href={backHref} />
    </div>
  );
}

export function BackButton({ label, href }: { label: string; href: string }) {
  return <Link href={href} className="button button-ghost button-compact"><Icon glyph="←" /> {label}</Link>;
}
