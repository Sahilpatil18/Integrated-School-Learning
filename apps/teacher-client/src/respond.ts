// Respond (build guide Slice 2): next-step suggestions with evidence and reasons.
//
// Rules, not a model: they run on this device, so suggestions work with no
// network (P1), and they are the fallback the AI layer will degrade to later
// (P6). Every suggestion carries the notes behind it and a plain reason.
// Suggestions are about TEACHING, never a label for a child: the stored text
// names no one, and a child's place in a group comes only from recent notes.
import { conceptTitle, current } from "./data";
import { consentedLearners } from "./consent";
import type { Key } from "./i18n";
import {
  type Concept, type Learner, type LocalDB, type NextStep, type Observation, type StepEvent, type StepKind, type StepStatus,
} from "./offline/db";

export const RULE_VERSION = "2027.01-v0";
export const WINDOW_DAYS = 21;

/** What a note's "noticed" key says about where a child is on a topic. */
const SUPPORT = new Set(["needs_support_with_step", "shows_misconception", "needs_support_reading"]);
const SECURE = new Set(["explains_in_own_words", "gives_local_example", "applies_to_new_problem",
                        "reads_with_understanding", "uses_new_vocabulary", "uses_home_language_to_explain"]);
const TRANSFER = new Set(["applies_to_new_problem", "gives_local_example"]);
const TOPIC_DOMAINS = new Set(["learning", "language"]);

export const REJECT_REASONS = ["not_relevant", "already_doing", "not_now", "notes_out_of_date", "other"] as const;
export const EDIT_REASONS = ["changed_group", "changed_activity", "changed_wording"] as const;

export interface Suggestion {
  key: string;
  rule_id: string;
  kind: StepKind;
  audience: "group" | "class";
  confidence: "strong" | "check";
  concept: Concept;
  learners: { learner_id: string; evidence_ids: string[] }[];
  evidence: Observation[];
  /** Learners with any learning/language note on this topic in the window. */
  observed: number;
  focus: "misconception" | "step" | "reading" | "transfer";
  newest: number;
}

type T = (k: Key, vars?: Record<string, string | number>) => string;

const time = (iso: string) => new Date(iso).getTime();

/** The rules. Pure: same notes in, same suggestions out. */
export function suggest(input: {
  notes: Observation[]; concepts: Concept[]; consented: Set<string>; enrolled: Set<string>; now?: Date;
}): Suggestion[] {
  const now = (input.now ?? new Date()).getTime();
  const since = now - WINDOW_DAYS * 86_400_000;
  const byConcept = new Map<string, Observation[]>();
  for (const o of current(input.notes)) {
    if (!TOPIC_DOMAINS.has(o.domain) || time(o.observed_at) < since) continue;
    if (!input.enrolled.has(o.learner_id) || !input.consented.has(o.learner_id)) continue;
    byConcept.set(o.concept_id, [...(byConcept.get(o.concept_id) ?? []), o]);
  }
  const out: Suggestion[] = [];
  for (const concept of input.concepts) {
    const notes = byConcept.get(concept.code);
    if (!notes?.length) continue;
    const perLearner = new Map<string, Observation[]>();
    for (const o of notes) perLearner.set(o.learner_id, [...(perLearner.get(o.learner_id) ?? []), o]);
    const support: [string, Observation[]][] = [];
    const stretch: [string, Observation[]][] = [];
    for (const [lid, list] of perLearner) {
      list.sort((a, b) => time(b.observed_at) - time(a.observed_at));
      const latest = list[0];
      if (SUPPORT.has(latest.noticed)) {
        support.push([lid, list.filter((o) => SUPPORT.has(o.noticed)).slice(0, 3)]);
      } else if (SECURE.has(latest.noticed)) {
        const secure = list.filter((o) => SECURE.has(o.noticed));
        if (secure.length >= 2 && secure.some((o) => TRANSFER.has(o.noticed))) stretch.push([lid, secure.slice(0, 3)]);
      }
    }
    const observed = perLearner.size;
    const make = (rule_id: string, kind: StepKind, audience: "group" | "class", confidence: "strong" | "check",
                  group: [string, Observation[]][], focus: Suggestion["focus"]): Suggestion => {
      const evidence = group.flatMap(([, e]) => e);
      return {
        key: `${rule_id}:${concept.code}`, rule_id, kind, audience, confidence, concept, observed, focus,
        learners: group.map(([learner_id, e]) => ({ learner_id, evidence_ids: e.map((o) => o.id) })),
        evidence, newest: Math.max(...evidence.map((o) => time(o.observed_at))),
      };
    };
    if (support.length) {
      const focus = supportFocus(support.flatMap(([, e]) => e));
      const share = support.length / observed;
      if (support.length >= 4 && observed >= 6 && share >= 0.5) {
        out.push(make("reteach.whole_class", "reteach", "class", share >= 0.6 ? "strong" : "check", support, focus));
      } else if (support.length >= 3) {
        out.push(make("reteach.small_group", "reteach", "group", support.length >= 5 ? "strong" : "check", support, focus));
      } else {
        out.push(make("practice.guided", "practice", "group", "check", support, focus));
      }
    }
    if (stretch.length >= 2) {
      out.push(make("stretch.challenge", "stretch", "group", stretch.length >= 4 ? "strong" : "check", stretch, "transfer"));
    }
  }
  return out;
}

function supportFocus(evidence: Observation[]): Suggestion["focus"] {
  const n = (k: string) => evidence.filter((o) => o.noticed === k).length;
  const m = n("shows_misconception"), s = n("needs_support_with_step"), r = n("needs_support_reading");
  if (r > m && r > s) return "reading";
  return m > s ? "misconception" : "step";
}

/** The suggested action, in the teacher's language. Never contains a name. */
export function suggestionText(s: Pick<Suggestion, "rule_id" | "focus" | "concept" | "learners">, lang: string, t: T): string {
  const topic = conceptTitle(s.concept, lang);
  const tip = t(`tip_${s.focus}` as Key);
  const n = s.learners.length;
  switch (s.rule_id) {
    case "reteach.whole_class": return t("ns_text_class", { topic, tip });
    case "reteach.small_group": return t("ns_text_group", { topic, tip, n });
    case "practice.guided": return t(n === 1 ? "ns_text_practice_one" : "ns_text_practice", { topic, tip, n });
    default: return t("ns_text_stretch", { topic, n });
  }
}

/** Why this was suggested, from the evidence. */
export function suggestionWhy(s: Suggestion, t: T): string {
  if (s.kind === "stretch") return t("ns_why_stretch", { n: s.learners.length, m: s.observed, d: WINDOW_DAYS });
  return t("ns_why_support", { n: s.learners.length, m: s.observed, d: WINDOW_DAYS });
}

export function stepStatus(step: NextStep, events: StepEvent[]): StepStatus {
  if (step.decision === "rejected") return "rejected";
  const mine = events.filter((e) => e.next_step_id === step.id && e.sync_state !== "rejected")
    .sort((a, b) => (a.server_seq ?? Number.MAX_SAFE_INTEGER) - (b.server_seq ?? Number.MAX_SAFE_INTEGER) || a.at.localeCompare(b.at));
  return mine.length ? mine[mine.length - 1].to_status : "planned";
}

export interface ClassSteps {
  suggestions: Suggestion[];
  planned: NextStep[];
  done: NextStep[];
  learners: Map<string, Learner>;
  notes: Map<string, Observation>;
  concepts: Map<string, Concept>;
  todayTopic: string | null;
}

/** Suggestions for a class, minus anything the teacher already decided on
 *  (until new notes arrive), plus the steps already planned. */
export async function classSteps(db: LocalDB, classId: string, now: Date = new Date()): Promise<ClassSteps> {
  const cls = await db.get("classes", classId);
  const enrol = (await db.getAllFromIndex("enrolments", "by_class", classId)).filter((e) => !e.end_date);
  const enrolled = new Set(enrol.map((e) => e.learner_id));
  const all = await db.getAllFromIndex("observations", "by_class", classId);
  const concepts = cls ? await db.getAllFromIndex("concepts", "by_grade", cls.grade) : [];
  const consented = await consentedLearners(db);
  const steps = (await db.getAllFromIndex("steps", "by_class", classId)).filter((s) => s.sync_state !== "rejected");
  const events = await db.getAll("step_events");
  const todayTopic = (await db.get("meta", `topic:${classId}`)) as string | undefined ?? null;

  const status = new Map(steps.map((s) => [s.id, stepStatus(s, events)]));
  const raw = suggest({ notes: all, concepts, consented, enrolled, now });
  const suggestions = raw.filter((sg) => !steps.some((st) =>
    st.concept_id === sg.concept.code && (
      // Already planned for this topic and kind: don't suggest it twice.
      (status.get(st.id) === "planned" && st.kind === sg.kind) ||
      // Decided on this rule since the newest note: wait for new evidence.
      (st.rule_id === sg.rule_id && time(st.decided_at) >= sg.newest))))
    .sort((a, b) => Number(b.concept.code === todayTopic) - Number(a.concept.code === todayTopic)
      || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.learners.length - a.learners.length)
    .slice(0, 4);

  const byDate = (a: NextStep, b: NextStep) => b.decided_at.localeCompare(a.decided_at);
  const monthAgo = now.getTime() - 30 * 86_400_000;
  return {
    suggestions,
    planned: steps.filter((s) => status.get(s.id) === "planned").sort(byDate),
    done: steps.filter((s) => status.get(s.id) === "done" && time(s.decided_at) >= monthAgo).sort(byDate),
    learners: new Map((await db.getAll("learners")).filter((l) => enrolled.has(l.id)).map((l) => [l.id, l])),
    notes: new Map(all.map((o) => [o.id, o])),
    concepts: new Map(concepts.map((c) => [c.code, c])),
    todayTopic,
  };
}

const KIND_ORDER: Record<StepKind, number> = { reteach: 0, practice: 1, stretch: 2 };

/** How many fresh suggestions each class has (for the home screen). */
export async function suggestionCounts(db: LocalDB): Promise<{ classId: string; count: number }[]> {
  const out = [];
  for (const c of await db.getAll("classes")) {
    const n = (await classSteps(db, c.id)).suggestions.length;
    if (n) out.push({ classId: c.id, count: n });
  }
  return out;
}
