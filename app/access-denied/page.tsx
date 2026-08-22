export default function AccessDeniedPage() {
  return (
    <main className="auth-message-shell">
      <section className="auth-message-card" aria-labelledby="access-denied-title">
        <div className="brand-lockup">
          <div className="brand-mark">ET</div>
          <div><strong>EduTrack</strong><span>Teacher workspace</span></div>
        </div>
        <div className="overline">Access restricted</div>
        <h1 id="access-denied-title">Your account is not provisioned</h1>
        <p>Ask the EduTrack administrator to add your ChatGPT email address before opening the teacher workspace.</p>
      </section>
    </main>
  );
}
