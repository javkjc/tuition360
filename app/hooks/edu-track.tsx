"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { buildSeedDatabase } from "../data/seed";
import { EduTrackRepository } from "../data/repository";
import { LocalSnapshotStorageAdapter, MemoryStorageAdapter } from "../data/storage";
import { EduTrackService } from "../services/edu-track-service";
import type { EduTrackDatabase } from "../data/storage";

/**
 * Application runtime: repository over a seed-loaded storage adapter plus the
 * domain service. UI components consume this context — never storage APIs.
 *
 * Storage choice for this milestone: LocalSnapshotStorageAdapter (memory-speed
 * reads, whole-database JSON snapshot in localStorage). The D1 adapter slots
 * in behind the same StorageAdapter interface later without UI changes.
 */
export interface EduTrackRuntime {
  repo: EduTrackRepository;
  service: EduTrackService;
}

function createRuntime(): EduTrackRuntime {
  const repo = new EduTrackRepository(
    new LocalSnapshotStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase())),
  );
  return { repo, service: new EduTrackService(repo) };
}

// Cache on globalThis so dev HMR and double-renders share one runtime.
const RUNTIME_KEY = "__edutrack_runtime__" as const;

function getRuntime(): EduTrackRuntime {
  const holder = globalThis as typeof globalThis & { [RUNTIME_KEY]?: EduTrackRuntime };
  if (!holder[RUNTIME_KEY]) holder[RUNTIME_KEY] = createRuntime();
  return holder[RUNTIME_KEY];
}

const RuntimeContext = createContext<EduTrackRuntime | null>(null);

export function EduTrackProvider({ children }: { children: ReactNode }) {
  const runtime = getRuntime();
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
