// Read models for the screens. All reads are local (never wait on the network).
import { consentedLearners } from "./consent";
import { getMeta, type ClassSection, type Concept, type Learner, type LocalDB, type Observation } from "./offline/db";
import { todayPrefix } from "./ui/hooks";

export interface ClassSummary extends ClassSection {
  learners: number;
  noticedToday: number;
  notesToday: number;
  consentMissing: number;
  topic: Concept | null;
}

/** Local YYYY-MM-DD for a Date. */
export const dayKey = (d: Date) => d.toLocaleDateString("en-CA");

/** Notes that are not replaced by a later correction. */
export function current(obs: Observation[]): Observation[] {
  const replaced = new Set(obs.map((o) => o.supersedes_id).filter(Boolean) as string[]);
  return obs.filter((o) => !replaced.has(o.id));
}

export async function classSummaries(db: LocalDB, fallback: ClassSection[]): Promise<ClassSummary[]> {
  const stored = await db.getAll("classes");
  // Until the first sync reports this device's scope, show the sign-in context.
  const synced = (await db.get("meta", "scope")) !== undefined;
  const list = (stored.length || synced ? stored : fallback).sort((a, b) => (a.grade - b.grade) || a.section.localeCompare(b.section));
  const today = todayPrefix();
  const consented = await consentedLearners(db);
  return Promise.all(
    list.map(async (c) => {
      const enrol = (await db.getAllFromIndex("enrolments", "by_class", c.id)).filter((e) => !e.end_date);
      const obs = current(await db.getAllFromIndex("observations", "by_class", c.id)).filter((o) => o.observed_at.startsWith(today));
      const code = await getMeta<string>(db, `topic:${c.id}`);
      const topic = code ? (await db.get("concepts", code)) ?? null : null;
      return {
        ...c, learners: enrol.length, noticedToday: new Set(obs.map((o) => o.learner_id)).size, notesToday: obs.length,
        consentMissing: enrol.filter((e) => !consented.has(e.learner_id)).length, topic,
      };
    })
  );
}

export interface Dashboard {
  week: { day: string; count: number; isToday: boolean }[];
  weekTotal: number;
  weekLearners: number;
  domains: { domain: string; count: number }[];
  recent: { o: Observation; learner?: Learner; cls?: ClassSection; concept?: Concept }[];
  consentMissing: number;
  /** Families who agreed to updates but have had none in 30 days (first one to open). */
  familyDue: { count: number; first: { classId: string; learnerId: string } | null };
}

/** Your own observation rhythm and balance. About the teacher's noticing, never a score for a child. */
export async function dashboard(db: LocalDB, userId: string): Promise<Dashboard> {
  const all = current(await db.getAll("observations"));
  const mine = all.filter((o) => !o.author_id || o.author_id === userId);
  const today = new Date();
  const days: string[] = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(today); d.setDate(d.getDate() - i); days.push(dayKey(d)); }
  const inWeek = mine.filter((o) => o.observed_at.slice(0, 10) >= days[0]);
  const week = days.map((day) => ({ day, count: inWeek.filter((o) => o.observed_at.startsWith(day)).length, isToday: day === days[6] }));
  const counts = new Map<string, number>();
  for (const o of inWeek) counts.set(o.domain, (counts.get(o.domain) ?? 0) + 1);
  const domains = ["learning", "language", "social_emotional", "physical", "participation"].map((d) => ({ domain: d, count: counts.get(d) ?? 0 }));
  const learners = new Map((await db.getAll("learners")).map((l) => [l.id, l]));
  const classes = new Map((await db.getAll("classes")).map((c) => [c.id, c]));
  const concepts = new Map((await db.getAll("concepts")).map((c) => [c.code, c]));
  const recent = [...mine].sort((a, b) => b.observed_at.localeCompare(a.observed_at)).slice(0, 3)
    .map((o) => ({ o, learner: learners.get(o.learner_id), cls: classes.get(o.class_section_id), concept: concepts.get(o.concept_id) }));
  const consented = await consentedLearners(db);
  const active = (await db.getAll("enrolments")).filter((e) => !e.end_date);
  const enrolled = new Set(active.map((e) => e.learner_id));
  const familyOk = await consentedLearners(db, "family_communication");
  const monthAgo = new Date(today.getTime() - 30 * 86_400_000).toISOString();
  const recentShare = new Set((await db.getAll("shares"))
    .filter((f) => f.sync_state !== "rejected" && new Date(f.shared_at).toISOString() >= monthAgo).map((f) => f.learner_id));
  const due = active
    .filter((e) => familyOk.has(e.learner_id) && !recentShare.has(e.learner_id))
    .sort((a, b) => (learners.get(a.learner_id)?.local_id ?? "").localeCompare(learners.get(b.learner_id)?.local_id ?? ""));
  return {
    week, weekTotal: inWeek.length, weekLearners: new Set(inWeek.map((o) => o.learner_id)).size, domains, recent,
    consentMissing: [...enrolled].filter((id) => !consented.has(id)).length,
    familyDue: { count: new Set(due.map((e) => e.learner_id)).size, first: due[0] ? { classId: due[0].class_section_id, learnerId: due[0].learner_id } : null },
  };
}

export interface Roster {
  cls: ClassSection | undefined;
  learners: Learner[];
  today: Map<string, Observation[]>;
  pending: Set<string>;
  consented: Set<string>;
  concepts: Concept[];
  topic: Concept | null;
}

export async function roster(db: LocalDB, classId: string): Promise<Roster> {
  const cls = await db.get("classes", classId);
  const enrol = (await db.getAllFromIndex("enrolments", "by_class", classId)).filter((e) => !e.end_date);
  const learners = (await Promise.all(enrol.map((e) => db.get("learners", e.learner_id))))
    .filter((l): l is Learner => !!l)
    .sort((a, b) => a.local_id.localeCompare(b.local_id));
  const all = await db.getAllFromIndex("observations", "by_class", classId);
  const today = new Map<string, Observation[]>();
  const pending = new Set<string>();
  const prefix = todayPrefix();
  for (const o of current(all)) {
    if (o.observed_at.startsWith(prefix)) today.set(o.learner_id, [...(today.get(o.learner_id) ?? []), o]);
  }
  for (const o of all) if (o.sync_state === "queued") pending.add(o.learner_id);
  const concepts = cls ? (await db.getAllFromIndex("concepts", "by_grade", cls.grade)).sort((a, b) => a.code.localeCompare(b.code)) : [];
  const code = await getMeta<string>(db, `topic:${classId}`);
  const topic = concepts.find((c) => c.code === code) ?? null;
  const consented = await consentedLearners(db);
  return { cls, learners, today, pending, consented, concepts, topic };
}

export async function todayNotes(db: LocalDB) {
  const prefix = todayPrefix();
  const all = await db.getAll("observations");
  const notes = current(all).filter((o) => o.observed_at.startsWith(prefix)).sort((a, b) => b.observed_at.localeCompare(a.observed_at));
  const learners = new Map((await db.getAll("learners")).map((l) => [l.id, l]));
  const concepts = new Map((await db.getAll("concepts")).map((c) => [c.code, c]));
  const classes = new Map((await db.getAll("classes")).map((c) => [c.id, c]));
  return { notes, learners, concepts, classes };
}

export function conceptTitle(c: Concept | undefined | null, lang: string): string {
  if (!c) return "";
  return c.title[lang] ?? c.title.en ?? c.code;
}

export function otherLang(lang: string): string {
  return lang === "hi" ? "en" : "hi";
}
