import Link from "next/link";
import { Button } from "./ui";

/**
 * Explicit not-found state. Replaces the old `find(...) ?? otherRecord`
 * fallbacks: a missing identifier never shows another record's data.
 */
export function NotFoundView({ title, description, backHref, backLabel }: {
  title: string;
  description: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="page-stack">
      <div className="empty-state" role="status">
        <div className="empty-mark">—</div>
        <h1>{title}</h1>
        <p>{description}</p>
        <Link href={backHref} passHref legacyBehavior>
          <Button variant="secondary">{backLabel}</Button>
        </Link>
      </div>
    </div>
  );
}
