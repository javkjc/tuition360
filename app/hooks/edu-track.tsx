"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createDemoRuntime } from "../data/demo-repository";
import { EduTrackRepository } from "../data/repository";
import { RemoteStorageAdapter } from "../data/remote-storage";
import { emptyDatabase, MemoryStorageAdapter } from "../data/storage";
import { getTuition360Mode, type Tuition360Mode } from "../lib/runtime/mode";
import { EduTrackService } from "../services/edu-track-service";
import type { EduTrackDatabase } from "../data/storage";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Application runtime: repository over a mode-selected storage adapter plus
 * the domain service. UI components consume this context, never storage APIs.
 * Demo uses local snapshots; production uses the remote resource adapter
 * behind the same repository interface.
 */
export interface EduTrackRuntime {
  readonly mode: Tuition360Mode;
  repo: EduTrackRepository;
  service: EduTrackService;
  resetDemoData: (() => void) | null;
  hydrate: () => Promise<void>;
}

function createRuntime(): EduTrackRuntime {
  if (getTuition360Mode() === "demo") return createDemoRuntime();

  const storage = new RemoteStorageAdapter(new MemoryStorageAdapter(emptyDatabase()));
  const repo = new EduTrackRepository(storage);
  return {
    mode: "production",
    repo,
    service: new EduTrackService(repo),
    resetDemoData: null,
    hydrate: async () => {
      if (await storage.hydrate()) repo.replaceSnapshot(storage.load());
    },
  };
}

const RUNTIME_KEY = "__tuition360_runtime__" as const;

function getRuntime(): EduTrackRuntime {
  const holder = globalThis as typeof globalThis & { [RUNTIME_KEY]?: EduTrackRuntime };
  if (!holder[RUNTIME_KEY]) holder[RUNTIME_KEY] = createRuntime();
  return holder[RUNTIME_KEY];
}

const RuntimeContext = createContext<EduTrackRuntime | null>(null);

export function EduTrackProvider({ children }: { children: ReactNode }) {
  const runtime = getRuntime();
  useEffect(() => {
    void runtime.hydrate();
  }, [runtime]);
  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

function useRuntime(): EduTrackRuntime {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw new Error("EduTrackProvider missing from layout");
  return runtime;
}

/** Subscribes the component to database changes; re-renders on any mutation. */
export function useEduTrackDatabase(): EduTrackDatabase {
  const { repo } = useRuntime();
  return useSyncExternalStore(
    (listener) => repo.subscribe(listener),
    () => repo.getSnapshot(),
    () => repo.getSnapshot(),
  );
}

export function useEduTrackService(): EduTrackService {
  return useRuntime().service;
}

export function useTuition360Mode(): Tuition360Mode {
  return useRuntime().mode;
}

export function useTuition360Permission(permission: string): boolean {
  const mode = useTuition360Mode();
  const [permissions, setPermissions] = useState<readonly string[] | null>(mode === "demo" ? [] : null);
  useEffect(() => {
    if (mode === "demo") return;
    let active = true;
    void fetch("/api/session/permissions")
      .then(async (response): Promise<unknown> => response.ok ? response.json() : null)
      .then((value) => {
        if (active && isRecord(value) && Array.isArray(value.permissions)) setPermissions(value.permissions.filter((item): item is string => typeof item === "string"));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [mode]);
  return mode === "demo" || permissions?.includes(permission) === true;
}

/**
 * The full granted-permission list for the current staff user, for views
 * that need to filter many items at once (e.g. the work queue) rather than
 * making one `useTuition360Permission` round trip per item kind. Demo mode
 * has no real per-role permission enforcement (see `useTuition360Permission`
 * above) — callers should treat a `null` result in demo mode as "show
 * everything", matching that same convention.
 */
export function useTuition360Permissions(): readonly string[] | null {
  const mode = useTuition360Mode();
  const [permissions, setPermissions] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (mode === "demo") return;
    let active = true;
    void fetch("/api/session/permissions")
      .then(async (response): Promise<unknown> => response.ok ? response.json() : null)
      .then((value) => {
        if (active && isRecord(value) && Array.isArray(value.permissions)) setPermissions(value.permissions.filter((item): item is string => typeof item === "string"));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [mode]);
  return permissions;
}

export function useResetDemoData(): (() => void) | null {
  return useRuntime().resetDemoData;
}
