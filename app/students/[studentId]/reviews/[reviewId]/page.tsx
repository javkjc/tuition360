import { AppShell } from "../../../../components/AppShell";
import { ReviewDetailView } from "../../../../components/ReviewsView";

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ studentId: string; reviewId: string }>;
}) {
  const { studentId, reviewId } = await params;
  return (
    <AppShell>
      <ReviewDetailView studentId={studentId} reviewId={reviewId} />
    </AppShell>
  );
}
