// Consent, client side. "Is consent active?" is always computed from the
// append-only ledger (latest row per purpose), exactly as the server does.
import type { ConsentPurpose, ConsentRow, LocalDB } from "./offline/db";

export const PURPOSES: { key: ConsentPurpose; en: string; hi: string; required?: boolean; separate?: boolean }[] = [
  { key: "instruction", en: "Classroom notes", hi: "कक्षा के नोट", required: true },
  { key: "family_communication", en: "Sharing progress with family", hi: "परिवार से प्रगति साझा करना" },
  { key: "aggregate_planning", en: "Counts for school planning (no names)", hi: "स्कूल योजना हेतु गिनती (नाम नहीं)" },
  { key: "model_improvement", en: "Improving the app (names removed)", hi: "ऐप सुधारना (नाम हटाकर)", separate: true },
];

export const RELATIONSHIPS: { key: string; en: string; hi: string }[] = [
  { key: "mother", en: "Mother", hi: "माँ" },
  { key: "father", en: "Father", hi: "पिता" },
  { key: "guardian", en: "Guardian", hi: "अभिभावक" },
  { key: "grandparent", en: "Grandparent", hi: "दादा-दादी / नाना-नानी" },
  { key: "other", en: "Other", hi: "अन्य" },
];

export const NOTICE_LANGS: { key: string; label: string }[] = [
  { key: "mr", label: "मराठी" },
  { key: "hi", label: "हिन्दी" },
  { key: "en", label: "English" },
];

/** Ledger order: server order when known, otherwise local write order (queued rows come last). */
function order(a: ConsentRow, b: ConsentRow): number {
  const sa = a.server_seq ?? Number.MAX_SAFE_INTEGER, sb = b.server_seq ?? Number.MAX_SAFE_INTEGER;
  if (sa !== sb) return sa - sb;
  return (a.local_seq ?? 0) - (b.local_seq ?? 0);
}

export function sortLedger(rows: ConsentRow[]): ConsentRow[] {
  return [...rows].filter((r) => r.sync_state !== "rejected").sort(order);
}

/** Latest row per purpose; the purpose is active when that row is a grant. */
export function consentState(rows: ConsentRow[]): Map<ConsentPurpose, ConsentRow> {
  const latest = new Map<ConsentPurpose, ConsentRow>();
  for (const r of sortLedger(rows)) latest.set(r.purpose_code, r);
  return latest;
}

export function activeSet(rows: ConsentRow[]): Set<ConsentPurpose> {
  const out = new Set<ConsentPurpose>();
  for (const [p, r] of consentState(rows)) if (r.action === "grant") out.add(p);
  return out;
}

/** Learners (by id) whose family has an active consent for a purpose (default: "instruction"). */
export async function consentedLearners(db: LocalDB, purpose: ConsentPurpose = "instruction"): Promise<Set<string>> {
  const by = new Map<string, ConsentRow[]>();
  for (const r of await db.getAll("consents")) by.set(r.learner_id, [...(by.get(r.learner_id) ?? []), r]);
  const ok = new Set<string>();
  for (const [lid, rows] of by) if (activeSet(rows).has(purpose)) ok.add(lid);
  return ok;
}
