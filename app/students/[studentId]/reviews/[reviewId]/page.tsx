import { AuthenticatedAppShell } from "../../../../components/AuthenticatedAppShell";
import { ReviewDetailView } from "../../../../components/ReviewsView";

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ studentId: string; reviewId: string }>;
}) {
  const { studentId, reviewId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/students/${studentId}/reviews/${reviewId}`}>
      <ReviewDetailView studentId={studentId} reviewId={reviewId} />
    </AuthenticatedAppShell>
  );
}
