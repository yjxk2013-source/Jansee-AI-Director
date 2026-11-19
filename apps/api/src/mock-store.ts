import { randomUUID } from "node:crypto";
import type { AuthStore, AuthUser, SessionRecord } from "./auth.js";
import type { AssetStore, AssetRecord } from "./assets.js";
import type { JobStore, GenerationJobRecord, CreateJobInput } from "./jobs.js";
import type { OutputStore, OutputRecord, CreateOutputInput } from "./outputs.js";
import type { SpeechCutStore, SpeechCutSession, SpeechCutSuggestion } from "./speech-cut-store.js";
import type { JobStatus } from "@jansee/contracts";

export class MockAuthStore implements AuthStore {
  private users = new Map<string, AuthUser>();
  private sessions = new Map<string, SessionRecord>();

  constructor() {
    const defaultUser: AuthUser = {
      id: "mock-user-001",
      email: "mock@jansee.com",
      displayName: "Mock体验用户",
      phone: "15208316776",
      createdAt: new Date(),
    };
    this.users.set(defaultUser.id, defaultUser);
    this.sessions.set("mock-session-token", {
      user: defaultUser,
      expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000),
    });
  }

  async createUser(input: { email?: string; phone?: string; displayName?: string; passwordHash?: string }) {
    const user: AuthUser = {
      id: randomUUID(),
      email: input.email ?? null,
      phone: input.phone ?? null,
      displayName: input.displayName ?? "测试用户",
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return user;
  }

  async findUserById(id: string) {
    return this.users.get(id) ?? null;
  }

  async findUserByEmail(email: string) {
    for (const u of this.users.values()) {
      if (u.email === email) return u;
    }
    return null;
  }

  async findUserByPhone(phone: string) {
    for (const u of this.users.values()) {
      if (u.phone === phone) return u;
    }
    return null;
  }

  async createSession(userId: string, tokenHash: string, expiresAt: Date) {
    const user = this.users.get(userId);
    if (!user) throw new Error("USER_NOT_FOUND");
    this.sessions.set(tokenHash, { user, expiresAt });
  }

  async findSession(tokenHash: string) {
    // 始终兼容默认测试会话
    if (!this.sessions.has(tokenHash)) {
      const user = Array.from(this.users.values())[0]!;
      return { user, expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000) };
    }
    return this.sessions.get(tokenHash) ?? null;
  }

  async revokeSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }
}

export class MockAssetStore implements AssetStore {
  private assets = new Map<string, AssetRecord>();

  async createAssets(userId: string, assets: AssetRecord[]) {
    for (const a of assets) {
      const rec: AssetRecord = {
        ...a,
        id: a.id || randomUUID(),
      };
      this.assets.set(rec.id, rec);
    }
  }

  async findUserAssets(userId: string, assetIds: readonly string[]) {
    return assetIds.map((id) => this.assets.get(id)).filter(Boolean) as AssetRecord[];
  }

  async deleteAsset(userId: string, assetId: string) {
    this.assets.delete(assetId);
    return null;
  }
}

export class MockJobStore implements JobStore {
  private jobs = new Map<string, GenerationJobRecord>();

  async createJob(userId: string, input: CreateJobInput) {
    const job: GenerationJobRecord = {
      id: randomUUID(),
      userId,
      mode: input.mode,
      status: "queued",
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      idempotencyKey: input.idempotencyKey,
      requestPayload: input as any,
      directorPlan: input.directorPlan ?? null,
      progress: 0,
      errorCode: null,
      errorMessage: null,
      queuedAt: new Date(),
      startedAt: null,
      finishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      assetIds: input.assetIds,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  async findJobById(userId: string, jobId: string) {
    return this.jobs.get(jobId) ?? null;
  }

  async updateJobStatus(userId: string, jobId: string, toStatus: JobStatus, progress?: number, error?: { code: string; message: string }) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    job.status = toStatus;
    if (progress !== undefined) job.progress = progress;
    if (error) {
      job.errorCode = error.code;
      job.errorMessage = error.message;
    }
    job.updatedAt = new Date();
    return job;
  }

  async updateDirectorPlan(userId: string, jobId: string, directorPlan: Record<string, unknown>) {
    const job = this.jobs.get(jobId);
    if (job) {
      job.directorPlan = directorPlan;
      job.updatedAt = new Date();
    }
  }

  async heartbeatJob(userId: string, jobId: string, workerId: string) {
    return true;
  }

  async listRecentJobs(userId: string, limit = 20) {
    return Array.from(this.jobs.values()).slice(-limit);
  }

  async findUserActiveJob(userId: string) {
    return null;
  }
}

export class MockOutputStore implements OutputStore {
  private outputs = new Map<string, OutputRecord>();

  async createOutput(input: CreateOutputInput) {
    const rec: OutputRecord = {
      id: randomUUID(),
      jobId: input.jobId,
      userId: input.userId,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      durationMs: input.durationMs,
      width: input.width,
      height: input.height,
      createdAt: new Date(),
    };
    this.outputs.set(rec.id, rec);
    return rec;
  }

  async findOutputById(userId: string, outputId: string) {
    return this.outputs.get(outputId) ?? null;
  }

  async listUserOutputs(userId: string, limit = 50) {
    return Array.from(this.outputs.values()).filter((o) => o.userId === userId).slice(-limit);
  }

  async findOutputByJobId(jobId: string) {
    for (const o of this.outputs.values()) {
      if (o.jobId === jobId) return o;
    }
    return null;
  }
}

export class MockSpeechCutStore implements SpeechCutStore {
  private cuts = new Map<string, SpeechCutSession>();

  async createSession(userId: string, assetId: string): Promise<SpeechCutSession> {
    const rec: SpeechCutSession = {
      id: randomUUID(),
      userId,
      assetId,
      status: "analyzing",
      durationSec: null,
      transcript: "",
      words: [],
      suggestions: [],
      selectedSuggestionIds: null,
      jobId: null,
      errorMessage: null,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.cuts.set(rec.id, rec);
    return rec;
  }

  async completeAnalysis(userId: string, sessionId: string, result: {
    durationSec: number;
    transcript: string;
    words: SpeechCutSession["words"];
    suggestions: SpeechCutSuggestion[];
  }): Promise<void> {
    const cut = this.cuts.get(sessionId);
    if (!cut) return;
    cut.durationSec = result.durationSec;
    cut.transcript = result.transcript;
    cut.words = result.words;
    cut.suggestions = result.suggestions;
    cut.status = "awaiting_confirmation";
    cut.updatedAt = new Date();
  }

  async failAnalysis(userId: string, sessionId: string, message: string): Promise<void> {
    const cut = this.cuts.get(sessionId);
    if (!cut) return;
    cut.status = "failed";
    cut.errorMessage = message;
    cut.updatedAt = new Date();
  }

  async findSession(userId: string, sessionId: string): Promise<SpeechCutSession | null> {
    return this.cuts.get(sessionId) ?? null;
  }

  async claimForProduction(userId: string, sessionId: string, suggestionIds: string[]): Promise<boolean> {
    const cut = this.cuts.get(sessionId);
    if (!cut || cut.status !== "awaiting_confirmation") return false;
    cut.status = "producing";
    cut.selectedSuggestionIds = suggestionIds;
    cut.updatedAt = new Date();
    return true;
  }

  async attachJob(userId: string, sessionId: string, jobId: string): Promise<void> {
    const cut = this.cuts.get(sessionId);
    if (!cut) return;
    cut.jobId = jobId;
    cut.status = "consumed";
    cut.updatedAt = new Date();
  }

  async releaseClaim(userId: string, sessionId: string): Promise<void> {
    const cut = this.cuts.get(sessionId);
    if (!cut || cut.status !== "producing") return;
    cut.status = "awaiting_confirmation";
    cut.updatedAt = new Date();
  }
}

