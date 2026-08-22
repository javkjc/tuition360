import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { ReviewsIndexView } from "../components/ReviewsView";

export default function ReviewsPage() {
  return (
    <AuthenticatedAppShell returnTo="/reviews">
      <ReviewsIndexView />
    </AuthenticatedAppShell>
  );
}
