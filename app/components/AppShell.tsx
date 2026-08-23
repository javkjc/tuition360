"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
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
  { href: "/students", matchPrefix: "/students", label: "Students", glyph: "♙" },
  { href: "/screenings", matchPrefix: "/screenings", label: "Screening", glyph: "◌" },
  { href: "/curriculum", matchPrefix: "/curriculum", label: "Curriculum", glyph: "▦" },
  { href: "/lessons", matchPrefix: "/lessons", label: "Lessons", glyph: "▤" },
  { href: "/reviews", matchPrefix: "/reviews", label: "Reviews", glyph: "◫" },
  { href: "/reports", matchPrefix: "/reports", label: "Reports", glyph: "▱" },
  { href: "/content", matchPrefix: "/content", label: "Communication", glyph: "▥" },
  { href: "/administration", matchPrefix: "/administration", label: "Administration", glyph: "⚙" },
];

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  students: "Students",
  screenings: "Screening",
  curriculum: "Curriculum",
  lessons: "Lessons",
  reviews: "Reviews",
  reports: "Reports",
  content: "Communication",
  administration: "Administration",
  parent: "Parent preview",
};

function breadcrumbForPath(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return "Dashboard";
  const primary = SEGMENT_LABELS[segments[0]] ?? segments[0];
  if (segments.length === 1) return primary;
  return `${primary} · ${segments[segments.length - 1].replace(/^[A-Z]{3}-/, "").toUpperCase()}`;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isActive = (item: NavLinkItem) =>
    pathname === item.matchPrefix || pathname.startsWith(item.matchPrefix + "/");
  const currentLabel =
    WORKSPACE_NAV.find((item) => isActive(item))?.label ?? breadcrumbForPath(pathname);

  const [isNavigationOpen, setIsNavigationOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const mainShellRef = useRef<HTMLElement>(null);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNavigationOpen]);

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
            <div className="brand-mark">ET</div>
            <div><strong>EduTrack</strong><span>Teacher workspace</span></div>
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
            <div className="avatar avatar-small">MT</div>
            <div><strong>Ms. Tan</strong><span>Administrator</span></div>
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
            <div className="mobile-brand"><div className="brand-mark">ET</div><strong>EduTrack</strong></div>
            <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-separator">/</span><strong>{currentLabel}</strong></div>
          </div>
          <div className="topbar-actions">
            <Link href="/parent/report/share-token-m-scr" className="topbar-link"><Icon glyph="▱" /> Parent preview</Link>
          </div>
        </header>
        <div className="content-scroll">{children}</div>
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
