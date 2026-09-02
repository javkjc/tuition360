import { EduTrackRepository } from "./repository.ts";
import { buildSeedDatabase } from "./seed.ts";
import { LocalSnapshotStorageAdapter, MemoryStorageAdapter } from "./storage.ts";
import { EduTrackService } from "../services/edu-track-service.ts";

export interface DemoRuntime {
  readonly mode: "demo";
  readonly repo: EduTrackRepository;
  readonly service: EduTrackService;
  readonly resetDemoData: () => void;
  readonly hydrate: () => Promise<void>;
}

export function createDemoRuntime(): DemoRuntime {
  const storage = new LocalSnapshotStorageAdapter(
    new MemoryStorageAdapter(buildSeedDatabase()),
  );
  const repo = new EduTrackRepository(storage);

  return {
    mode: "demo",
    repo,
    service: new EduTrackService(repo),
    resetDemoData: () => {
      storage.reset(buildSeedDatabase());
      repo.replaceSnapshot(storage.load());
    },
    hydrate: async () => {
      repo.replaceSnapshot(storage.hydrateFromLocalStorage());
    },
  };
}
