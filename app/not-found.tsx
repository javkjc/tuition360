import { NotFoundView } from "./components/not-found-view";

export default function NotFound() {
  return (
    <NotFoundView
      title="Page not found"
      description="The page you requested does not exist."
      backHref="/dashboard"
      backLabel="Back to dashboard"
    />
  );
}
