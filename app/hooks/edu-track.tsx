"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createDemoRuntime } from "../data/demo-repository";
import { EduTrackRepository } from "../data/repository";
import { RemoteStorageAdapter } from "../data/remote-storage";
import { emptyDatabase, MemoryStorageAdapter } from "../data/storage";
import { getTuition360Mode, type Tuition360Mode } from "../lib/runtime/mode";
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
    if (runtime.mode === "production") void runtime.hydrate();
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

export function useResetDemoData(): (() => void) | null {
  return useRuntime().resetDemoData;
}
