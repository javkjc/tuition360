"use client";

import { useCallback, useEffect, useState } from "react";
import { OWNER_EMAIL, isOwnerEmail } from "../lib/auth/constants";
import { Button, Panel, StatusPill } from "./ui";

type AccessUser = Readonly<{
  id: number;
  email: string;
  status: "active";
  createdAt: string;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseUsers(payload: unknown): AccessUser[] {
  if (!isRecord(payload) || !Array.isArray(payload.users)) return [];
  return payload.users.filter((user): user is AccessUser => {
    if (!isRecord(user)) return false;
    return typeof user.id === "number" && typeof user.email === "string" && user.status === "active" && typeof user.createdAt === "string";
  });
}

function responseError(payload: unknown): string {
  return isRecord(payload) && typeof payload.error === "string" ? payload.error : "The request could not be completed.";
}

async function requestAccess(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  const response = await fetch(input, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(responseError(payload));
  return payload;
}

export function UserAccessPanel() {
  const [users, setUsers] = useState<AccessUser[]>([]);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("Loading access list…");
  const [isBusy, setIsBusy] = useState(false);

  const refreshUsers = useCallback(async () => {
    try {
      const payload = await requestAccess("/api/admin/users");
      setUsers(parseUsers(payload));
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The access list could not be loaded.");
    }
  }, []);

  useEffect(() => {
    const load = window.setTimeout(() => { void refreshUsers(); }, 0);
    return () => window.clearTimeout(load);
  }, [refreshUsers]);

  const addUser = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim()) return;
    setIsBusy(true);
    setMessage("");
    try {
      await requestAccess("/api/admin/users", { method: "POST", body: JSON.stringify({ email }) });
      setEmail("");
      await refreshUsers();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The user could not be added.");
    } finally {
      setIsBusy(false);
    }
  };

  const removeUser = async (userEmail: string) => {
    setIsBusy(true);
    setMessage("");
    try {
      await requestAccess("/api/admin/users", { method: "DELETE", body: JSON.stringify({ email: userEmail }) });
      await refreshUsers();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The user could not be removed.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Panel title="User access" eyebrow="Application allowlist" action={<StatusPill tone="blue">Owner managed</StatusPill>}>
      <div className="access-panel-body">
        <p className="access-intro">Only active email addresses on this list can be provisioned for EduTrack. This control page is restricted to {OWNER_EMAIL}.</p>
        <form className="access-form" onSubmit={addUser}>
          <label className="sr-only" htmlFor="access-email">Email address</label>
          <input className="definition-select" id="access-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" disabled={isBusy} required />
          <Button type="submit" variant="primary" disabled={isBusy}>{isBusy ? "Saving…" : "Add email"}</Button>
        </form>
        {message ? <p className="access-message" role="status">{message}</p> : null}
        <div className="access-list" aria-live="polite">
          {users.map((user) => <div className="access-row" key={user.id}><div><strong>{user.email}</strong><span>{isOwnerEmail(user.email) ? "Owner account" : "Active access"}</span></div>{isOwnerEmail(user.email) ? <StatusPill tone="teal">Owner</StatusPill> : <Button type="button" variant="ghost" size="compact" disabled={isBusy} onClick={() => void removeUser(user.email)}>Remove</Button>}</div>)}
        </div>
      </div>
    </Panel>
  );
}
