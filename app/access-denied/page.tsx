import { getCentreDisplayName } from "../lib/config/centre";

export default function AccessDeniedPage() {
  return (
    <main className="auth-message-shell">
      <section className="auth-message-card" aria-labelledby="access-denied-title">
        <div className="brand-lockup">
          <div className="brand-mark">T3</div>
          <div><strong>{getCentreDisplayName()}</strong><span>Teacher workspace</span></div>
        </div>
        <div className="overline">Access restricted</div>
        <h1 id="access-denied-title">Your account is not provisioned</h1>
        <p>Your account does not currently have access to this workspace.</p>
      </section>
    </main>
  );
}
