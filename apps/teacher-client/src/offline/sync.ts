// Client sync engine (build guide §10). Push the outbox, then pull the delta,
// repeat until the outbox is empty and the cursor is stable. Never blocks the UI;
// never silently drops a record.
import { api, ApiError, deviceId } from "./api";
import { getMeta, setMeta, type ConsentRow, type FamilyShare, type LocalDB, type NextStep, type Observation, type StepEvent } from "./db";

const BATCH = 100;

interface SyncResponse {
  cursor: number;
  applied: { id: string; server_seq: number }[];
  rejected: { id: string; entity: string; code: string; detail: string }[];
  changes: { entity: string; id: string; server_seq: number; data: Record<string, unknown> }[];
  has_more: boolean;
  scope?: string[];
}

const STORES = ["observations", "consents", "shares", "steps", "step_events"] as const;

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  queued: number;
  rejected: number;
  lastSyncAt: string | null;
  lastError: string | null;
  authExpired: boolean;
}

type Listener = (s: SyncStatus) => void;

export class SyncEngine {
  private status: SyncStatus;
  private listeners = new Set<Listener>();
  private running: Promise<void> | null = null;
  private again = false;
  private retryTimer: number | undefined;
  private failures = 0;
  private interval: number | undefined;
  private onOnline = () => {
    this.patch({ online: true });
    void this.syncNow();
  };
  private onOffline = () => this.patch({ online: false });

  constructor(private db: LocalDB, private token: string) {
    this.status = {
      online: navigator.onLine, syncing: false, queued: 0, rejected: 0,
      lastSyncAt: null, lastError: null, authExpired: false,
    };
  }

  start(): void {
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    this.interval = window.setInterval(() => void this.syncNow(), 60_000);
    void getMeta<string>(this.db, "last_sync_at").then((t) => this.patch({ lastSyncAt: t ?? null }));
    void this.refreshCounts().then(() => this.syncNow());
  }

  stop(): void {
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    window.clearInterval(this.interval);
    window.clearTimeout(this.retryTimer);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private patch(p: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...p };
    this.listeners.forEach((l) => l(this.status));
  }

  private async count(state: "queued" | "rejected"): Promise<number> {
    const n = await Promise.all(STORES.map((s) => this.db.countFromIndex(s, "by_state", state)));
    return n.reduce((a, b) => a + b, 0);
  }

  async refreshCounts(): Promise<void> {
    const [queued, rejected] = await Promise.all([this.count("queued"), this.count("rejected")]);
    this.patch({ queued, rejected });
  }

  private outboxSize(): Promise<number> {
    return this.count("queued");
  }

  /** Single-flight: a call during a run schedules one more pass instead of overlapping. */
  syncNow(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.runOnce();
      } while (this.again);
    })().finally(() => (this.running = null));
    return this.running;
  }

  private async runOnce(): Promise<void> {
    if (this.status.authExpired) return;
    this.patch({ syncing: true });
    try {
      for (let guard = 0; guard < 200; guard++) {
        // Consent first: a note recorded right after consent depends on it.
        const consents = (await this.db.getAllFromIndex("consents", "by_state", "queued"))
          .sort((a, b) => (a.local_seq ?? 0) - (b.local_seq ?? 0))
          .slice(0, BATCH);
        const queued = (await this.db.getAllFromIndex("observations", "by_state", "queued"))
          .sort((a, b) => a.client_seq - b.client_seq)
          .slice(0, Math.max(0, BATCH - consents.length));
        const shares = (await this.db.getAllFromIndex("shares", "by_state", "queued"))
          .sort((a, b) => (a.local_seq ?? 0) - (b.local_seq ?? 0))
          .slice(0, Math.max(0, BATCH - consents.length - queued.length));
        const bySeq = (a: { local_seq?: number }, b: { local_seq?: number }) => (a.local_seq ?? 0) - (b.local_seq ?? 0);
        const room = () => Math.max(0, BATCH - consents.length - queued.length - shares.length);
        const steps = (await this.db.getAllFromIndex("steps", "by_state", "queued")).sort(bySeq).slice(0, room());
        const events = (await this.db.getAllFromIndex("step_events", "by_state", "queued")).sort(bySeq).slice(0, Math.max(0, room() - steps.length));
        const cursor = (await getMeta<number>(this.db, "cursor")) ?? 0;
        const resp = await api<SyncResponse>("/v1/sync", this.token, {
          method: "POST",
          body: JSON.stringify({
            device_id: deviceId(),
            cursor,
            push: [
              ...consents.map((c) => ({ entity: "consent", id: c.id, op: "create", purpose: "school_administration", payload: consentPayload(c) })),
              ...queued.map((o) => ({ entity: "observation", id: o.id, op: "create", payload: toPayload(o) })),
              // After consent: a family update depends on family_communication consent.
              ...shares.map((f) => ({ entity: "family_share", id: f.id, op: "create", purpose: "family_communication", payload: sharePayload(f) })),
              // A decision cites notes (sent above); a status change follows its decision.
              ...steps.map((s) => ({ entity: "next_step", id: s.id, op: "create", payload: stepPayload(s) })),
              ...events.map((e) => ({ entity: "next_step_event", id: e.id, op: "create", payload: { next_step_id: e.next_step_id, to_status: e.to_status, note: e.note, at: e.at } })),
            ],
            pull: { limit: 500 },
          }),
        });
        const rescoped = await this.apply(resp);
        const remaining = await this.outboxSize();
        if (remaining === 0 && !resp.has_more && !rescoped) break;
      }
      this.failures = 0;
      const now = new Date().toISOString();
      await setMeta(this.db, "last_sync_at", now);
      this.patch({ lastSyncAt: now, lastError: null, online: true });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) {
        this.patch({ authExpired: true, lastError: "Please sign in again" });
      } else {
        this.patch({ lastError: err.message, online: err.status !== 0 && navigator.onLine });
        this.scheduleRetry();
      }
    } finally {
      await this.refreshCounts();
      this.patch({ syncing: false });
    }
  }

  private scheduleRetry(): void {
    this.failures++;
    // Jittered exponential backoff, capped at 5 minutes (avoids sync storms after outages).
    const base = Math.min(300_000, 2_000 * 2 ** Math.min(this.failures, 8));
    const delay = base / 2 + Math.random() * (base / 2);
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => void this.syncNow(), delay);
  }

  /** Applies one response. Returns true when the class scope changed and the
   *  cursor was rewound, so the caller must pull again. */
  private async apply(resp: SyncResponse): Promise<boolean> {
    const tx = this.db.transaction(
      ["meta", "observations", "classes", "learners", "enrolments", "concepts", "consents", "notices", "shares", "steps", "step_events"],
      "readwrite"
    );
    const obs = tx.objectStore("observations");
    const cons = tx.objectStore("consents");
    const shr = tx.objectStore("shares");
    const stp = tx.objectStore("steps");
    const sev = tx.objectStore("step_events");
    for (const a of resp.applied) {
      const o = await obs.get(a.id);
      if (o) await obs.put({ ...o, sync_state: "synced", server_seq: a.server_seq });
      const c = await cons.get(a.id);
      if (c) await cons.put({ ...c, sync_state: "synced", server_seq: a.server_seq });
      const f = await shr.get(a.id);
      if (f) await shr.put({ ...f, sync_state: "synced", server_seq: a.server_seq });
      const s = await stp.get(a.id);
      if (s) await stp.put({ ...s, sync_state: "synced", server_seq: a.server_seq });
      const e = await sev.get(a.id);
      if (e) await sev.put({ ...e, sync_state: "synced", server_seq: a.server_seq });
    }
    for (const r of resp.rejected) {
      const o = await obs.get(r.id);
      if (o) await obs.put({ ...o, sync_state: "rejected", reject_code: r.code, reject_detail: r.detail });
      const c = await cons.get(r.id);
      if (c) await cons.put({ ...c, sync_state: "rejected", reject_code: r.code, reject_detail: r.detail });
      const f = await shr.get(r.id);
      if (f) await shr.put({ ...f, sync_state: "rejected", reject_code: r.code, reject_detail: r.detail });
      const s = await stp.get(r.id);
      if (s) await stp.put({ ...s, sync_state: "rejected", reject_code: r.code, reject_detail: r.detail });
      const e = await sev.get(r.id);
      if (e) await sev.put({ ...e, sync_state: "rejected", reject_code: r.code, reject_detail: r.detail });
    }
    for (const ch of resp.changes) {
      const d = ch.data as never;
      switch (ch.entity) {
        case "observation":
          await obs.put({ ...(ch.data as unknown as Observation), sync_state: "synced" });
          break;
        case "class_section":
          await tx.objectStore("classes").put(d);
          break;
        case "learner":
          await tx.objectStore("learners").put(d);
          break;
        case "enrolment":
          await tx.objectStore("enrolments").put(d);
          break;
        case "concept":
          await tx.objectStore("concepts").put(d);
          break;
        case "consent": {
          const prev = await cons.get(ch.id);
          await cons.put({ ...(ch.data as unknown as ConsentRow), class_section_id: prev?.class_section_id, sync_state: "synced" });
          break;
        }
        case "consent_notice":
          await tx.objectStore("notices").put({ ...(ch.data as object), key: ch.id } as never);
          break;
        case "family_share":
          await shr.put({ ...(ch.data as unknown as FamilyShare), sync_state: "synced" });
          break;
        case "next_step":
          await stp.put({ ...(ch.data as unknown as NextStep), sync_state: "synced" });
          break;
        case "next_step_event":
          await sev.put({ ...(ch.data as unknown as StepEvent), sync_state: "synced" });
          break;
        case "erasure":
          // The family asked for erasure and the school carried it out: remove
          // every local trace of this learner, including anything not yet sent.
          await eraseLearner(tx, (ch.data as { learner_id: string }).learner_id);
          break;
      }
    }
    let cursor = resp.cursor;
    let rescoped = false;
    if (resp.scope) {
      const prev = (await tx.objectStore("meta").get("scope")) as string[] | undefined;
      const next = new Set(resp.scope);
      if (prev && (prev.length !== next.size || prev.some((c) => !next.has(c)))) {
        await dropOutOfScope(tx, next);
        // A newly assigned class has history older than our cursor: start over.
        // Puts are idempotent and the outbox is untouched.
        if (resp.scope.some((c) => !prev.includes(c))) { cursor = 0; rescoped = true; }
      }
      await tx.objectStore("meta").put(resp.scope, "scope");
    }
    await tx.objectStore("meta").put(cursor, "cursor");
    await tx.done;
    return rescoped;
  }
}

/** A teacher removed from a class must not keep its children's records on the
 *  device. Unsent local writes stay (the server will reject them, visibly). */
async function dropOutOfScope(tx: any, keep: Set<string>): Promise<void> {
  const classes = tx.objectStore("classes");
  for (const c of await classes.getAll()) if (!keep.has(c.id)) await classes.delete(c.id);
  const enrolments = tx.objectStore("enrolments");
  const stillEnrolled = new Set<string>();
  for (const e of await enrolments.getAll()) {
    if (keep.has(e.class_section_id)) stillEnrolled.add(e.learner_id);
    else await enrolments.delete(e.id);
  }
  for (const store of ["observations", "shares", "steps", "step_events"]) {
    const os = tx.objectStore(store);
    for (const r of await os.getAll()) if (!keep.has(r.class_section_id) && r.sync_state === "synced") await os.delete(r.id);
  }
  const learners = tx.objectStore("learners");
  for (const l of await learners.getAll()) if (!stillEnrolled.has(l.id)) await learners.delete(l.id);
  const consents = tx.objectStore("consents");
  for (const r of await consents.getAll()) if (!stillEnrolled.has(r.learner_id) && r.sync_state === "synced") await consents.delete(r.id);
}

async function eraseLearner(tx: any, learnerId: string): Promise<void> {
  await tx.objectStore("learners").delete(learnerId);
  for (const store of ["enrolments", "observations", "consents", "shares"]) {
    const os = tx.objectStore(store);
    for (const r of await os.getAll()) if (r.learner_id === learnerId) await os.delete(r.id);
  }
  // The child leaves every next-step group; the rest of each group stays.
  const steps = tx.objectStore("steps");
  for (const s of await steps.getAll()) {
    if (s.learners.some((m: { learner_id: string }) => m.learner_id === learnerId)) {
      await steps.put({ ...s, learners: s.learners.filter((m: { learner_id: string }) => m.learner_id !== learnerId) });
    }
  }
}

function stepPayload(s: NextStep) {
  return {
    class_section_id: s.class_section_id, concept_id: s.concept_id, kind: s.kind, audience: s.audience,
    rule_id: s.rule_id, rule_version: s.rule_version, origin: s.origin, confidence: s.confidence,
    language: s.language, suggested_text: s.suggested_text, decision: s.decision,
    final_text: s.decision === "accepted" ? null : s.final_text, reason_code: s.reason_code,
    learners: s.learners, decided_at: s.decided_at,
  };
}

function sharePayload(f: FamilyShare) {
  return {
    learner_id: f.learner_id,
    class_section_id: f.class_section_id,
    period_days: f.period_days,
    note_count: f.note_count,
    language: f.language,
    channel: f.channel,
    message: f.message,
    shared_at: f.shared_at,
  };
}

function consentPayload(c: ConsentRow) {
  return {
    learner_id: c.learner_id,
    class_section_id: c.class_section_id,
    action: c.action,
    purpose_code: c.purpose_code,
    notice_version: c.notice_version,
    notice_language: c.notice_language,
    granted_by: c.granted_by,
    relationship: c.relationship,
    effective_at: c.effective_at,
    evidence_ref: c.evidence_ref,
    revokes_id: c.revokes_id,
  };
}

function toPayload(o: Observation) {
  return {
    learner_id: o.learner_id,
    class_section_id: o.class_section_id,
    concept_id: o.concept_id,
    domain: o.domain,
    noticed: o.noticed,
    context: o.context,
    note: o.note,
    observed_at: o.observed_at,
    client_seq: o.client_seq,
    supersedes_id: o.supersedes_id,
  };
}
