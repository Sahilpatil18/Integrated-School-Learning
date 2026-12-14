// Head-teacher workspace: online only, never stores learner evidence on the device.
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Purpose } from "../offline/api";
import type { ConsentNotice, ConsentPurpose, ConsentRow } from "../offline/db";
import type { Session } from "../ws";

export interface ClassOverview {
  id: string; label: string; grade: number; section: string; teachers: string[];
  learners: number; consent_ok: number; consent_missing: number; notes_7d: number; noticed_7d: number;
  family_ok: number; family_updated_30d: number;
  steps_planned_30d: number; steps_done_30d: number; steps_reviewed_30d: number;
}
export interface StaffTeacher { id: string; name: string; classes: string[]; notes_7d: number; last_active: string | null }
export interface Staff {
  teachers: StaffTeacher[];
  classes: { id: string; label: string; grade: number; section: string; teacher_ids: string[] }[];
}
export interface Overview {
  school: { id: string; name: string; district: string; languages: string[] };
  academic_year: string;
  totals: { learners: number; consent_ok: number; consent_missing: number; notes_7d: number; classes: number; teachers: number;
    family_ok: number; family_updated_30d: number; steps_planned_30d: number; steps_done_30d: number; steps_reviewed_30d: number };
  classes: ClassOverview[];
  notes_by_day: { day: string; count: number }[];
}
export interface RegisterItem {
  id: string; local_id: string; display_name: string; languages: string[];
  consent: Record<ConsentPurpose, { active: boolean; last: Omit<ConsentRow, "sync_state"> | null }>;
}
export interface ImportResult {
  dry_run: boolean; applied: boolean;
  summary: { rows: number; new_classes: number; new_learners: number; updated: number; unchanged: number; missing_from_file: number; errors: number };
  errors: { line: number; column: string; message: string }[];
  new_classes: string[];
  actions: { line: number; action: "new" | "update" | "unchanged"; class: string; roll_no: number; local_id: string; name: string; previous_name: string | null }[];
  missing: { local_id: string; name: string; class: string }[];
}
export interface AuditItem {
  id: number; at: string; actor_name: string; actor_role: string | null; action: string; entity: string;
  entity_id: string | null; purpose: string; device_id: string | null; policy_version: string;
}

export function useSchoolApi(session: Session) {
  return useCallback(<T,>(path: string, purpose: Purpose, init?: RequestInit, as: "json" | "text" = "json") =>
    api<T>(path, session.token, init, purpose, as), [session.token]);
}

/** Fetch with loading/error state and a reload handle. */
export function useRemote<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    fn().then((d) => alive && setData(d)).catch((e) => alive && setError(e as ApiError));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

export type { ConsentNotice };

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type RequestKind = "access" | "correction" | "erasure";
export interface DataRequest {
  id: string; kind: RequestKind; status: "open" | "completed" | "declined";
  learner_id: string; learner_name: string; local_id: string; class_label: string | null; erased: boolean;
  requested_by: string; relationship: string; received_on: string; due_on: string; details: string | null;
  outcome_note: string | null; created_by: string | null; closed_by: string | null; closed_at: string | null;
  removed: { notes: number; family_updates: number } | null;
}
export interface SchoolLearner { id: string; display_name: string; local_id: string; class_label: string }
export interface DataExport {
  generated_at: string;
  request: DataRequest;
  school: { name: string; district: string };
  learner: { display_name: string; local_id: string; dob_month: string | null; languages: string[]; access_notes: string | null };
  enrolments: { class: string; academic_year: string; start_date: string; end_date: string | null }[];
  notes: { id: string; observed_at: string; domain: string; noticed: string; context: string | null; note: string | null;
    supersedes_id: string | null; author_name: string; concept_title: Record<string, string> }[];
  consent: { purpose_code: string; action: string; granted_by: string; relationship: string; effective_at: string;
    notice_version: string; notice_language: string; recorded_by_name: string }[];
  family_updates: { shared_at: string; channel: string; language: string; message: string; shared_by_name: string }[];
  access_log: { at: string; who: string; action: string; purpose: string }[];
  not_held: string[];
}
