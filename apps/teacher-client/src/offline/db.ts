// Local store. One database per signed-in user, so a shared device never
// shows one teacher's classes to another (build guide §4, shared-device mode).
import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from "idb";

export type SyncState = "queued" | "synced" | "rejected";

export interface ClassSection { id: string; grade: number; section: string; academic_year: string }
export interface Learner { id: string; local_id: string; display_name: string; languages: string[]; access_notes: string | null }
export interface Enrolment { id: string; learner_id: string; class_section_id: string; start_date: string; end_date: string | null }
export interface Concept { code: string; grade: number; subject: string; title: Record<string, string>; prerequisites: string[] }

export interface Observation {
  id: string;
  learner_id: string;
  class_section_id: string;
  concept_id: string;
  domain: string;
  noticed: string;
  context: string | null;
  note: string | null;
  observed_at: string;          // local time with offset
  client_seq: number;
  supersedes_id: string | null;
  author_id?: string;
  server_seq?: number;
  sync_state: SyncState;
  reject_code?: string;
  reject_detail?: string;
}

export type ConsentPurpose = "instruction" | "family_communication" | "aggregate_planning" | "model_improvement";

/** One consent-ledger row. Append-only: a withdrawal is a new row (action "revoke"). */
export interface ConsentRow {
  id: string;
  learner_id: string;
  class_section_id?: string;      // needed only to push (scope check)
  purpose_code: ConsentPurpose;
  action: "grant" | "revoke";
  notice_version: string;
  notice_language: string;
  granted_by: string;
  relationship: string;
  effective_at: string;           // ISO with offset
  evidence_ref: string | null;
  revokes_id: string | null;
  recorded_by?: string;
  server_seq?: number;
  local_seq?: number;             // order of local writes before the server assigns server_seq
  sync_state: SyncState;
  reject_code?: string;
  reject_detail?: string;
}

export interface ConsentNotice {
  key: string;                    // `${version}:${language}`
  version: string;
  language: string;
  title: string;
  body: string;
  purposes: Record<string, string>;
  published_at: string;
}

/** A progress update shared with a family (append-only; text is what was sent). */
export interface FamilyShare {
  id: string;
  learner_id: string;
  class_section_id: string;
  period_days: number;
  note_count: number;
  language: string;
  channel: "whatsapp" | "sms" | "print" | "copy" | "other";
  message: string;
  shared_at: string;              // ISO with offset (local) or UTC from server
  shared_by?: string;
  server_seq?: number;
  local_seq?: number;
  sync_state: SyncState;
  reject_code?: string;
  reject_detail?: string;
}

export type StepKind = "reteach" | "practice" | "stretch";
export type StepDecision = "accepted" | "edited" | "rejected";
export type StepStatus = "planned" | "done" | "dropped" | "rejected";

/** A teacher's decision on a suggested next step (append-only). The text never
 *  names a child: the group is the list of learners, each with the notes that
 *  put them there. */
export interface NextStep {
  id: string;
  class_section_id: string;
  concept_id: string;
  kind: StepKind;
  audience: "group" | "class";
  rule_id: string;
  rule_version: string;
  origin: "rule";
  confidence: "strong" | "check";
  language: string;
  suggested_text: string;
  decision: StepDecision;
  final_text: string | null;
  reason_code: string | null;
  learners: { learner_id: string; evidence_ids: string[] }[];
  decided_at: string;             // local ISO with offset
  decided_by?: string;
  server_seq?: number;
  local_seq?: number;
  sync_state: SyncState;
  reject_code?: string;
  reject_detail?: string;
}

/** planned -> done | dropped (validated again on the server). */
export interface StepEvent {
  id: string;
  next_step_id: string;
  class_section_id: string;
  to_status: "done" | "dropped";
  note: string | null;
  at: string;
  actor_id?: string;
  server_seq?: number;
  local_seq?: number;
  sync_state: SyncState;
  reject_code?: string;
  reject_detail?: string;
}

export interface MeContext {  actor: { id: string; name: string; role: string };
  tenant_id: string;
  school: { id: string; name: string; languages: string[] } | null;
  classes: ClassSection[];
}

interface Schema extends DBSchema {
  meta: { key: string; value: unknown };
  classes: { key: string; value: ClassSection };
  learners: { key: string; value: Learner };
  enrolments: { key: string; value: Enrolment; indexes: { by_class: string } };
  concepts: { key: string; value: Concept; indexes: { by_grade: number } };
  observations: {
    key: string;
    value: Observation;
    indexes: { by_learner: string; by_state: SyncState; by_class: string };
  };
  consents: { key: string; value: ConsentRow; indexes: { by_learner: string; by_state: SyncState } };
  notices: { key: string; value: ConsentNotice };
  shares: { key: string; value: FamilyShare; indexes: { by_learner: string; by_state: SyncState } };
  steps: { key: string; value: NextStep; indexes: { by_class: string; by_state: SyncState } };
  step_events: { key: string; value: StepEvent; indexes: { by_step: string; by_state: SyncState } };
}

export type LocalDB = IDBPDatabase<Schema>;

const dbName = (userId: string) => `classroom-${userId}`;

export function openLocal(userId: string): Promise<LocalDB> {
  return openDB<Schema>(dbName(userId), 4, {
    upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        db.createObjectStore("meta");
        db.createObjectStore("classes", { keyPath: "id" });
        db.createObjectStore("learners", { keyPath: "id" });
        db.createObjectStore("enrolments", { keyPath: "id" }).createIndex("by_class", "class_section_id");
        db.createObjectStore("concepts", { keyPath: "code" }).createIndex("by_grade", "grade");
        const obs = db.createObjectStore("observations", { keyPath: "id" });
        obs.createIndex("by_learner", "learner_id");
        obs.createIndex("by_state", "sync_state");
        obs.createIndex("by_class", "class_section_id");
      }
      if (oldVersion < 2) {
        const c = db.createObjectStore("consents", { keyPath: "id" });
        c.createIndex("by_learner", "learner_id");
        c.createIndex("by_state", "sync_state");
        db.createObjectStore("notices", { keyPath: "key" });
        // Consent rows older than this device's cursor would never arrive:
        // pull everything again (puts are idempotent; the outbox is untouched).
        if (oldVersion >= 1) void tx.objectStore("meta").delete("cursor");
      }
      if (oldVersion < 3) {
        const sh = db.createObjectStore("shares", { keyPath: "id" });
        sh.createIndex("by_learner", "learner_id");
        sh.createIndex("by_state", "sync_state");
        if (oldVersion >= 1) void tx.objectStore("meta").delete("cursor");
      }
      if (oldVersion < 4) {
        const st = db.createObjectStore("steps", { keyPath: "id" });
        st.createIndex("by_class", "class_section_id");
        st.createIndex("by_state", "sync_state");
        const ev = db.createObjectStore("step_events", { keyPath: "id" });
        ev.createIndex("by_step", "next_step_id");
        ev.createIndex("by_state", "sync_state");
        if (oldVersion >= 1) void tx.objectStore("meta").delete("cursor");
      }
    },
  });
}

export async function purgeLocal(userId: string): Promise<void> {
  await deleteDB(dbName(userId));
}

export async function getMeta<T>(db: LocalDB, key: string): Promise<T | undefined> {
  return (await db.get("meta", key)) as T | undefined;
}

export async function setMeta(db: LocalDB, key: string, value: unknown): Promise<void> {
  await db.put("meta", value, key);
}

/** Local time with numeric offset, e.g. 2026-12-08T09:42:00+05:30 */
export function localIsoWithOffset(d: Date = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

/** Append consent rows locally (queued for sync), in one transaction. */
export async function recordConsentRows(
  db: LocalDB,
  rows: Omit<ConsentRow, "sync_state" | "local_seq">[]
): Promise<void> {
  const tx = db.transaction(["meta", "consents"], "readwrite");
  let seq = ((await tx.objectStore("meta").get("client_seq")) as number | undefined) ?? 0;
  for (const r of rows) {
    seq += 1;
    await tx.objectStore("consents").put({ ...r, local_seq: seq, sync_state: "queued" });
  }
  await tx.objectStore("meta").put(seq, "client_seq");
  await tx.done;
}

/** Record a family update locally (queued for sync). */
export async function recordShare(db: LocalDB, share: Omit<FamilyShare, "sync_state" | "local_seq">): Promise<void> {
  const tx = db.transaction(["meta", "shares"], "readwrite");
  const seq = (((await tx.objectStore("meta").get("client_seq")) as number | undefined) ?? 0) + 1;
  await tx.objectStore("meta").put(seq, "client_seq");
  await tx.objectStore("shares").put({ ...share, local_seq: seq, sync_state: "queued" });
  await tx.done;
}

/** Write locally first. Returns as soon as the record is durable on this device. */
export async function recordObservation(
  db: LocalDB,
  input: Omit<Observation, "id" | "client_seq" | "observed_at" | "sync_state" | "supersedes_id"> & {
    supersedes_id?: string | null;
  },
  id: string
): Promise<Observation> {
  const tx = db.transaction(["meta", "observations"], "readwrite");
  const seq = (((await tx.objectStore("meta").get("client_seq")) as number | undefined) ?? 0) + 1;
  await tx.objectStore("meta").put(seq, "client_seq");
  const obs: Observation = {
    ...input,
    supersedes_id: input.supersedes_id ?? null,
    id,
    client_seq: seq,
    observed_at: localIsoWithOffset(),
    sync_state: "queued",
  };
  await tx.objectStore("observations").put(obs);
  await tx.done;
  return obs;
}

async function nextLocalSeq(tx: { objectStore(name: "meta"): { get(k: string): Promise<unknown>; put(v: unknown, k: string): Promise<unknown> } }): Promise<number> {
  const seq = (((await tx.objectStore("meta").get("client_seq")) as number | undefined) ?? 0) + 1;
  await tx.objectStore("meta").put(seq, "client_seq");
  return seq;
}

/** Record a decision on a suggested next step locally (queued for sync). */
export async function recordStep(db: LocalDB, step: Omit<NextStep, "sync_state" | "local_seq">): Promise<void> {
  const tx = db.transaction(["meta", "steps"], "readwrite");
  const seq = await nextLocalSeq(tx as never);
  await tx.objectStore("steps").put({ ...step, local_seq: seq, sync_state: "queued" });
  await tx.done;
}

/** Record a status change (done / dropped) locally (queued for sync). */
export async function recordStepEvent(db: LocalDB, ev: Omit<StepEvent, "sync_state" | "local_seq">): Promise<void> {
  const tx = db.transaction(["meta", "step_events"], "readwrite");
  const seq = await nextLocalSeq(tx as never);
  await tx.objectStore("step_events").put({ ...ev, local_seq: seq, sync_state: "queued" });
  await tx.done;
}