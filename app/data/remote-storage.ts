import ky, { HTTPError } from "ky";
import {
  extractTuition360Resource,
  mergeTuition360Resource,
  parseTuition360ResourcePayload,
  TUITION360_RESOURCES,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
} from "./api-contract";
import type { EduTrackDatabase, StorageAdapter } from "./storage";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseResourceResponse(resource: Tuition360Resource, value: unknown): Readonly<{
  readonly revision: number;
  readonly envelope: Tuition360ResourceEnvelope;
}> | null {
  if (!isRecord(value)) return null;
  const revision = value.revision;
  const envelope = parseTuition360ResourcePayload(resource, value.payload);
  return typeof revision === "number" && Number.isInteger(revision) && revision >= 0 && envelope
    ? { revision, envelope }
    : null;
}

function domainPayload(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "activityRecords"));
}

function resourceChanged(before: EduTrackDatabase, after: EduTrackDatabase, resource: Tuition360Resource): boolean {
  const previous = extractTuition360Resource(before, resource);
  const next = extractTuition360Resource(after, resource);
  return JSON.stringify(domainPayload(previous.payload)) !== JSON.stringify(domainPayload(next.payload));
}

export class RemoteStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase;
  private readonly revisions = new Map<Tuition360Resource, number>();
  private pendingWrite: Promise<void> = Promise.resolve();
  private lastError: Error | null = null;

  constructor(private readonly fallback: StorageAdapter) {
    this.database = fallback.load();
    for (const resource of TUITION360_RESOURCES) this.revisions.set(resource, 0);
  }

  load(): EduTrackDatabase {
    return this.database;
  }

  save(database: EduTrackDatabase): void {
    const previous = this.database;
    this.database = database;
    const changedResources = TUITION360_RESOURCES.filter((resource) => resourceChanged(previous, database, resource));
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        for (const resource of changedResources) await this.flushResource(database, resource);
      })
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error : new Error("Production resource persistence failed");
      });
  }

  async hydrate(): Promise<boolean> {
    try {
      const responses = await Promise.all(TUITION360_RESOURCES.map(async (resource) => {
        const value: unknown = await ky.get(`/api/${resource}`).json<unknown>();
        const parsed = parseResourceResponse(resource, value);
        if (!parsed) throw new Error(`Invalid ${resource} resource response`);
        return parsed;
      }));
      let database = this.fallback.load();
      for (const [index, resource] of TUITION360_RESOURCES.entries()) {
        const response = responses[index];
        if (!response) throw new Error(`Missing ${resource} resource response`);
        this.revisions.set(resource, response.revision);
        database = mergeTuition360Resource(database, response.envelope);
      }
      this.database = database;
      this.lastError = null;
      return true;
    } catch (error: unknown) {
      this.lastError = error instanceof HTTPError
        ? new Error("Production resource request failed")
        : error instanceof Error
          ? error
          : new Error("Production resource request failed");
      return false;
    }
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  private async flushResource(database: EduTrackDatabase, resource: Tuition360Resource): Promise<void> {
    const expectedRevision = this.revisions.get(resource) ?? 0;
    const payload = extractTuition360Resource(database, resource).payload;
    const value: unknown = await ky.put(`/api/${resource}`, {
      json: { expectedRevision, payload },
    }).json<unknown>();
    const parsed = parseResourceResponse(resource, value);
    if (!parsed) throw new Error(`Invalid ${resource} resource save response`);
    this.revisions.set(resource, parsed.revision);
    this.lastError = null;
  }
}
