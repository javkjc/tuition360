import ky, { HTTPError } from "ky";
import type { EduTrackDatabase, StorageAdapter } from "./storage";
import { isEduTrackDatabase } from "./storage";

interface StateResponse {
  readonly revision: number;
  readonly payload: EduTrackDatabase;
}

interface SaveStateResponse {
  readonly revision: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStateResponse(value: unknown): value is StateResponse {
  if (!isRecord(value)) return false;
  const revision = value.revision;
  return typeof revision === "number" && Number.isInteger(revision) && revision >= 0 && isEduTrackDatabase(value.payload);
}

function isSaveStateResponse(value: unknown): value is SaveStateResponse {
  if (!isRecord(value)) return false;
  const revision = value.revision;
  return typeof revision === "number" && Number.isInteger(revision) && revision >= 0;
}

export class RemoteStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase;
  private revision = 0;
  private pendingWrite: Promise<void> = Promise.resolve();
  private lastError: Error | null = null;

  constructor(private readonly fallback: StorageAdapter) {
    this.database = fallback.load();
  }

  load(): EduTrackDatabase {
    return this.database;
  }

  save(database: EduTrackDatabase): void {
    this.database = database;
    this.pendingWrite = this.pendingWrite
      .then(() => this.flush(database))
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error : new Error("Production state persistence failed");
      });
  }

  async hydrate(): Promise<boolean> {
    try {
      const response = await ky.get("/api/state").json<unknown>();
      if (!isStateResponse(response)) {
        this.lastError = new Error("Production state response was invalid");
        return false;
      }
      this.database = response.payload;
      this.revision = response.revision;
      this.lastError = null;
      return true;
    } catch (error: unknown) {
      this.lastError = error instanceof HTTPError
        ? new Error("Production state request failed")
        : error instanceof Error
          ? error
          : new Error("Production state request failed");
      return false;
    }
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  private async flush(database: EduTrackDatabase): Promise<void> {
    const response = await ky.put("/api/state", {
      json: { expectedRevision: this.revision, payload: database },
    }).json<unknown>();
    if (!isSaveStateResponse(response)) {
      throw new Error("Production state save response was invalid");
    }
    this.revision = response.revision;
    this.lastError = null;
  }
}
