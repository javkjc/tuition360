import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Icon({ glyph, label }: { glyph: string; label?: string }) {
  return (
    <span className="icon" aria-hidden={label ? undefined : true} title={label}>
      {glyph}
    </span>
  );
}

export function Button({
  children,
  variant = "secondary",
  size = "default",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "compact" | "default";
}) {
  return (
    <button className={`button button-${variant} button-${size} ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

export function StatusPill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "teal" | "blue" | "amber" | "red" | "neutral";
}) {
  return <span className={`status-pill status-${tone}`}>{children}</span>;
}

export function Panel({
  title,
  eyebrow,
  action,
  children,
  className = "",
}: {
  title?: string;
  eyebrow?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`.trim()}>
      {(title || eyebrow || action) && (
        <div className="panel-heading">
          <div>
            {eyebrow ? <div className="overline">{eyebrow}</div> : null}
            {title ? <h2>{title}</h2> : null}
          </div>
          {action ? <div className="panel-action">{action}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}

export function SectionHeading({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) {
  return (
    <div className="section-heading">
      {eyebrow ? <div className="overline">{eyebrow}</div> : null}
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  return (
    <div className="progress-wrap">
      <div className="progress-track" aria-label={label} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${value}%` }} />
      </div>
      {label ? <span className="progress-label">{label}</span> : null}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-mark">—</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}

export function Pagination({ page, pageCount, onPageChange }: { page: number; pageCount: number; onPageChange: (page: number) => void }) {
  return (
    <div className="pagination">
      <Button variant="secondary" size="compact" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page"><Icon glyph="‹" /></Button>
      <span className="page-number is-current" aria-live="polite">{`${page} / ${pageCount}`}</span>
      <Button variant="secondary" size="compact" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)} aria-label="Next page"><Icon glyph="›" /></Button>
    </div>
  );
}

export function ScoreBar({ label, value, delta }: { label: string; value: number | null; delta?: string }) {
  const displayValue = value ?? 0;
  return (
    <div className="score-row">
      <div className="score-label"><span>{label}</span><strong>{value ?? "—"}</strong></div>
      <div className="score-track"><span style={{ width: `${displayValue}%` }} /></div>
      {delta ? <span className="score-delta">{delta}</span> : null}
    </div>
  );
}
