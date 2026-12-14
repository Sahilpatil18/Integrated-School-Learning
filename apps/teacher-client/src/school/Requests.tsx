import { useEffect, useMemo, useState } from "react";
import { PURPOSES, RELATIONSHIPS } from "../consent";
import { useI18n, type Key } from "../i18n";
import { ApiError } from "../offline/api";
import { ulid } from "../offline/ulid";
import { IconAlert, IconCheck, IconChevron, IconDownload, IconFile, IconHistory, IconPencil, IconPlus, IconPrint, IconSearch, IconShield, IconTrash } from "../ui/icons";
import { Avatar, Empty, Sheet, Skeleton } from "../ui/kit";
import { CONTEXTS, DOMAINS, label, noticedLabel, type Lang } from "../vocab";
import { useRemote, useSchoolApi, type DataExport, type DataRequest, type RequestKind, type SchoolLearner } from "./api";
import type { SchoolCtx } from "./SchoolApp";

const KINDS: { key: RequestKind; icon: typeof IconFile; tone: string }[] = [
  { key: "access", icon: IconFile, tone: "language" },
  { key: "correction", icon: IconPencil, tone: "participation" },
  { key: "erasure", icon: IconTrash, tone: "bad" },
];
const kindOf = (k: RequestKind) => KINDS.find((x) => x.key === k)!;

function daysUntil(day: string): number {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(day + "T00:00:00").getTime() - today.getTime()) / 86_400_000);
}

export function Requests({ ctx }: { ctx: SchoolCtx }) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(ctx.session);
  const { data, error, reload } = useRemote(
    () => call<{ items: DataRequest[]; due_days: number }>(`/v1/schools/${ctx.schoolId}/data-requests`, "data_rights"), [ctx.schoolId]);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const dfmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });

  const items = data?.items ?? [];
  const open = items.filter((r) => r.status === "open");
  const soon = open.filter((r) => daysUntil(r.due_on) <= 7);
  const current = items.find((r) => r.id === openId) ?? null;

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{t("st_requests")}</p>
        <h1 className="display">{t("dsr_title")}</h1>
        <p className="muted small" style={{ marginTop: 4 }}>{t("dsr_sub", { n: data?.due_days ?? 30 })}</p>
      </section>

      <section className="stats">
        <div className="stat"><span className="stat-icon tone-language"><IconFile size={20} /></span>
          <span className="stat-value">{open.length}</span><span className="stat-label">{t("dsr_open")}</span></div>
        <div className="stat"><span className={`stat-icon ${soon.length ? "tone-warn" : "tone-ok"}`}><IconAlert size={20} /></span>
          <span className="stat-value">{soon.length}</span><span className="stat-label">{t("dsr_due_soon")}</span></div>
        <div className="stat"><span className="stat-icon tone-ok"><IconCheck size={20} /></span>
          <span className="stat-value">{items.length - open.length}</span><span className="stat-label">{t("dsr_done")}</span></div>
      </section>

      <button className="btn btn-primary btn-lg btn-block" style={{ marginTop: 16 }} onClick={() => setCreating(true)}><IconPlus size={20} /> {t("dsr_new")}</button>

      {error ? <Empty icon={<IconAlert size={28} />} title={t("load_failed")}>{error.message}</Empty>
        : !data ? <Skeleton rows={3} height={88} />
        : items.length === 0 ? <Empty icon={<IconShield size={28} />}>{t("dsr_empty")}</Empty>
        : (
          <ul className="request-list">
            {items.map((r) => {
              const k = kindOf(r.kind);
              const Icon = k.icon;
              const days = daysUntil(r.due_on);
              return (
                <li key={r.id}>
                  <button className={`request-row ${r.status !== "open" ? "is-closed" : ""}`} onClick={() => setOpenId(r.id)}>
                    <span className={`mark tone-${k.tone}`} style={{ width: 44, height: 44 }}><Icon size={21} /></span>
                    <span className="request-text">
                      <span className="request-top">
                        <strong>{t(`kind_${r.kind}` as Key)}</strong>
                        <DuePill r={r} days={days} />
                      </span>
                      <span className="request-who">{r.learner_name}{r.class_label && <span className="who-class">{r.class_label}</span>}</span>
                      <small>{t("dsr_asked_by", { who: r.requested_by, rel: relName(r.relationship, lang), date: dfmt.format(new Date(r.received_on + "T12:00:00")) })}</small>
                    </span>
                    <IconChevron size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      <p className="assurance"><IconHistory size={16} /> {t("dsr_audit_note")}</p>

      <NewRequestSheet ctx={ctx} open={creating} onClose={() => setCreating(false)}
        onCreated={(id) => { setCreating(false); reload(); setOpenId(id); ctx.toast(t("dsr_saved")); }} />
      <RequestSheet ctx={ctx} r={current} onClose={() => setOpenId(null)} onChanged={reload} />
    </div>
  );
}

const relName = (k: string, lang: Lang) => RELATIONSHIPS.find((r) => r.key === k)?.[lang] ?? k;

function DuePill({ r, days }: { r: DataRequest; days: number }) {
  const { t } = useI18n();
  if (r.status === "completed") return <span className="pill ok"><IconCheck size={13} />{t("dsr_status_completed")}</span>;
  if (r.status === "declined") return <span className="pill muted">{t("dsr_status_declined")}</span>;
  if (days < 0) return <span className="pill bad"><IconAlert size={13} />{t("dsr_overdue", { n: -days })}</span>;
  if (days === 0) return <span className="pill warn">{t("dsr_due_today")}</span>;
  return <span className={`pill ${days <= 7 ? "warn" : "muted"}`}>{t("dsr_due_in", { n: days })}</span>;
}

// ------------------------------------------------------------------ new request
function NewRequestSheet({ ctx, open, onClose, onCreated }: {
  ctx: SchoolCtx; open: boolean; onClose: () => void; onCreated: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(ctx.session);
  const [learners, setLearners] = useState<SchoolLearner[] | null>(null);
  const [q, setQ] = useState("");
  const [learner, setLearner] = useState<SchoolLearner | null>(null);
  const [kind, setKind] = useState<RequestKind | null>(null);
  const [who, setWho] = useState("");
  const [rel, setRel] = useState("");
  const [received, setReceived] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQ(""); setLearner(null); setKind(null); setWho(""); setRel(""); setDetails(""); setError(null); setBusy(false);
    setReceived(new Date().toLocaleDateString("en-CA"));
    if (!learners) void call<{ items: SchoolLearner[] }>(`/v1/schools/${ctx.schoolId}/learners`, "data_rights").then((r) => setLearners(r.items));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!learners || !s) return [];
    return learners.filter((l) => l.display_name.toLowerCase().includes(s) || l.local_id.toLowerCase().includes(s)).slice(0, 6);
  }, [learners, q]);

  const ok = !!learner && !!kind && who.trim().length >= 2 && !!rel && !!received && !busy;

  async function save() {
    if (!ok || !learner || !kind) return;
    setBusy(true); setError(null);
    try {
      const r = await call<DataRequest>(`/v1/schools/${ctx.schoolId}/data-requests`, "data_rights", {
        method: "POST",
        body: JSON.stringify({ id: ulid(), learner_id: learner.id, kind, requested_by: who.trim(), relationship: rel,
          received_on: received, details: details.trim() || null }),
      });
      onCreated(r.id);
    } catch (e) {
      setError((e as ApiError).message); setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} labelledBy="dsr-new" title={<h2 id="dsr-new">{t("dsr_new")}</h2>}
      footer={
        <div className="consent-foot">
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-lg btn-block" disabled={!ok} onClick={() => void save()}>
            {busy ? <span className="spinner" aria-hidden /> : <IconCheck size={20} />} {t("dsr_save")}
          </button>
        </div>
      }>
      <section className="step">
        <h3 className="step-title"><span className="step-num">1</span>{t("dsr_child")}</h3>
        {learner ? (
          <div className="picked">
            <Avatar name={learner.display_name} size={40} />
            <span className="picked-text"><strong>{learner.display_name}</strong><small>{learner.local_id} · {t("class_n", { n: learner.class_label })}</small></span>
            <button className="text-btn" onClick={() => setLearner(null)}>{t("change")}</button>
          </div>
        ) : (
          <>
            <label className="search">
              <IconSearch size={18} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("dsr_search")} aria-label={t("dsr_search")} autoComplete="off" />
            </label>
            {!!matches.length && (
              <ul className="pick-list">
                {matches.map((l) => (
                  <li key={l.id}><button className="pick-row" onClick={() => setLearner(l)}>
                    <Avatar name={l.display_name} size={34} />
                    <span><strong>{l.display_name}</strong><small>{l.local_id}</small></span>
                  </button></li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="step">
        <h3 className="step-title"><span className="step-num">2</span>{t("dsr_kind")}</h3>
        <ul className="perm-list">
          {KINDS.map((k) => {
            const Icon = k.icon;
            return (
              <li key={k.key}>
                <button type="button" role="radio" aria-checked={kind === k.key} className="perm kind-opt" onClick={() => setKind(k.key)}>
                  <span className={`mark tone-${k.tone}`} style={{ width: 36, height: 36 }}><Icon size={18} /></span>
                  <span className="perm-text"><strong>{t(`kind_${k.key}` as Key)}</strong><small>{t(`kind_${k.key}_desc` as Key)}</small></span>
                  <span className="radio-dot" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="step">
        <h3 className="step-title"><span className="step-num">3</span>{t("dsr_who")}</h3>
        <label className="field-label" htmlFor="dsr-who">{t("consent_name")}</label>
        <input id="dsr-who" className="field" value={who} onChange={(e) => setWho(e.target.value)} maxLength={200} autoComplete="off" />
        <div className="chips" role="group" aria-label={t("consent_relationship")} style={{ marginTop: 12 }}>
          {RELATIONSHIPS.map((r) => (
            <button key={r.key} type="button" className="chip" aria-pressed={rel === r.key} onClick={() => setRel(r.key)}>{r[lang]}</button>
          ))}
        </div>
        <label className="field-label" htmlFor="dsr-date" style={{ marginTop: 14 }}>{t("dsr_received")}</label>
        <input id="dsr-date" type="date" className="field" value={received} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setReceived(e.target.value)} />
        <label className="field-label" htmlFor="dsr-details" style={{ marginTop: 14 }}>{t("dsr_details")} <span className="opt">· {t("optional")}</span></label>
        <textarea id="dsr-details" className="field" rows={2} maxLength={2000} value={details} placeholder={t("dsr_details_ph")} onChange={(e) => setDetails(e.target.value)} />
      </section>
    </Sheet>
  );
}

// ------------------------------------------------------------------ one request
function RequestSheet({ ctx, r, onClose, onChanged }: { ctx: SchoolCtx; r: DataRequest | null; onClose: () => void; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(ctx.session);
  const [exp, setExp] = useState<DataExport | null>(null);
  const [note, setNote] = useState("");
  const [declining, setDeclining] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<DataRequest | null>(null);

  useEffect(() => {
    if (r) { setShown(r); setExp(null); setNote(""); setDeclining(false); setConfirm(""); setError(null); setBusy(false); }
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const req = r ?? shown;
  const dfmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });

  async function act<T>(fn: () => Promise<T>, done?: (v: T) => void) {
    setBusy(true); setError(null);
    try { const v = await fn(); done?.(v); }
    catch (e) { setError((e as ApiError).message); }
    finally { setBusy(false); }
  }
  const closeAs = (outcome: "completed" | "declined", text: string) => act(
    () => call<DataRequest>(`/v1/data-requests/${req!.id}/close`, "data_rights", { method: "POST", body: JSON.stringify({ outcome, note: text }) }),
    (v) => { setShown(v); onChanged(); ctx.toast(t("dsr_closed")); onClose(); });

  if (!req) return null;
  const k = kindOf(req.kind);
  const Icon = k.icon;
  const isOpen = req.status === "open";
  const nameOk = confirm.trim().replace(/\s+/g, " ").toLowerCase() === req.learner_name.trim().replace(/\s+/g, " ").toLowerCase();

  return (
    <Sheet open={!!r} onClose={onClose} labelledBy="dsr-title"
      title={<div className="rec-head"><span className={`mark tone-${k.tone}`} style={{ width: 44, height: 44 }}><Icon size={21} /></span>
        <div><h2 id="dsr-title">{t(`kind_${req.kind}` as Key)}</h2><small>{req.learner_name}{req.class_label ? ` · ${req.class_label}` : ""}</small></div></div>}>
      <dl className="facts">
        <div><dt>{t("dsr_who")}</dt><dd>{req.requested_by} ({relName(req.relationship, lang)})</dd></div>
        <div><dt>{t("dsr_received")}</dt><dd>{dfmt.format(new Date(req.received_on + "T12:00:00"))}</dd></div>
        <div><dt>{t("dsr_outcome")}</dt><dd><DuePill r={req} days={daysUntil(req.due_on)} /></dd></div>
        {req.details && <div className="wide"><dt>{t("dsr_details")}</dt><dd>{req.details}</dd></div>}
      </dl>

      {!isOpen && (
        <div className={`outcome ${req.status}`}>
          <strong>{req.status === "completed" ? t("dsr_status_completed") : t("dsr_status_declined")}</strong>
          {req.outcome_note && <p>{req.outcome_note}</p>}
          {req.closed_by && req.closed_at && <small>{t("dsr_closed_by", { who: req.closed_by, date: dfmt.format(new Date(req.closed_at)) })}</small>}
        </div>
      )}

      {isOpen && req.kind === "access" && (
        exp ? (
          <div className="copy-ready">
            <p className="copy-title"><IconCheck size={18} /> {t("dsr_copy_ready")}</p>
            <p className="muted small">{t("dsr_copy_counts", { notes: exp.notes.length, consent: exp.consent.length, updates: exp.family_updates.length, log: exp.access_log.length })}</p>
            <div className="tool-row">
              <button className="btn btn-tonal" onClick={() => printExport(exp, lang)}><IconPrint size={18} /> {t("dsr_print")}</button>
              <button className="btn btn-tonal" onClick={() => downloadJson(exp)}><IconDownload size={18} /> {t("dsr_download")}</button>
            </div>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void closeAs("completed", t("dsr_given_note"))}>
              <IconCheck size={19} /> {t("dsr_mark_given")}
            </button>
          </div>
        ) : (
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}
            onClick={() => void act(() => call<DataExport>(`/v1/data-requests/${req.id}/export`, "data_rights"), setExp)}>
            {busy ? <span className="spinner" aria-hidden /> : <IconFile size={20} />} {t("dsr_prepare")}
          </button>
        )
      )}

      {isOpen && req.kind === "correction" && !declining && (
        <section className="step">
          <label className="step-title" htmlFor="dsr-fix">{t("dsr_correction_note")}</label>
          <textarea id="dsr-fix" className="field" rows={3} value={note} placeholder={t("dsr_correction_ph")} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} disabled={busy || note.trim().length < 3}
            onClick={() => void closeAs("completed", note.trim())}><IconCheck size={19} /> {t("dsr_mark_done")}</button>
        </section>
      )}

      {isOpen && req.kind === "erasure" && !declining && (
        <section className="danger-zone">
          <p className="danger-title"><IconAlert size={18} /> {t("dsr_erase_title")}</p>
          <p>{t("dsr_erase_removes")}</p>
          <p className="muted">{t("dsr_erase_keeps")}</p>
          <label className="field-label" htmlFor="dsr-confirm">{t("dsr_erase_confirm")}: <strong>{req.learner_name}</strong></label>
          <input id="dsr-confirm" className="field" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          <button className="btn btn-danger btn-block" style={{ marginTop: 12 }} disabled={!nameOk || busy}
            onClick={() => void act(
              () => call<DataRequest>(`/v1/data-requests/${req.id}/erase`, "data_rights", { method: "POST", body: JSON.stringify({ confirm_name: confirm }) }),
              (v) => { setShown(v); onChanged(); ctx.toast(t("dsr_erased")); })}>
            {busy ? <span className="spinner" aria-hidden /> : <IconTrash size={19} />} {t("dsr_erase_btn")}
          </button>
        </section>
      )}

      {isOpen && (
        declining ? (
          <section className="step">
            <label className="step-title" htmlFor="dsr-why">{t("dsr_decline_reason")}</label>
            <textarea id="dsr-why" className="field" rows={3} value={note} placeholder={t("dsr_decline_ph")} onChange={(e) => setNote(e.target.value)} />
            <div className="tool-row" style={{ marginTop: 12 }}>
              <button className="btn btn-ghost" onClick={() => setDeclining(false)}>{t("cancel")}</button>
              <button className="btn btn-tonal" disabled={busy || note.trim().length < 3} onClick={() => void closeAs("declined", note.trim())}>{t("dsr_decline")}</button>
            </div>
          </section>
        ) : (
          <button className="text-btn decline-link" onClick={() => { setDeclining(true); setNote(""); }}>{t("dsr_decline")}</button>
        )
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Sheet>
  );
}

// ------------------------------------------------------------------ the family's copy
function downloadJson(exp: DataExport) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(exp, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `data-copy-${exp.learner.local_id}.json` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printExport(exp: DataExport, lang: Lang) {
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const d = (iso: string) => new Date(iso).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
  const area = (k: string) => DOMAINS.find((x) => x.key === k)?.[lang] ?? k;
  const purpose = (k: string) => PURPOSES.find((p) => p.key === k)?.[lang] ?? k;
  const L = exp.learner;
  const rows = (cells: string[][]) => cells.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  const html = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${esc(L.display_name)}</title>
<style>body{font:14px/1.5 'Noto Sans','Noto Sans Devanagari',system-ui,sans-serif;margin:28px;color:#111}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #ccc;padding-bottom:4px}
table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #eee;padding:5px 6px;vertical-align:top}
.m{color:#555}.msg{white-space:pre-wrap;background:#f5f5f5;padding:8px;border-radius:6px}</style>
<h1>${esc(L.display_name)} · ${esc(L.local_id)}</h1>
<p class="m">${esc(exp.school.name)}, ${esc(exp.school.district)} · ${d(exp.generated_at)}</p>
<p>This is everything the school's app holds about your child. You may ask the school to correct anything that is wrong.</p>
<h2>About the child</h2><table>${rows([["Birth month", esc(L.dob_month ?? "—")], ["Languages", esc(L.languages.join(", ") || "—")],
  ...exp.enrolments.map((e) => [`Class ${esc(e.class)} (${esc(e.academic_year)})`, `from ${esc(e.start_date)}${e.end_date ? ` to ${esc(e.end_date)}` : ""}`])])}</table>
<h2>Classroom notes (${exp.notes.length})</h2><table>${rows(exp.notes.map((n) => [d(n.observed_at), esc(area(n.domain)),
  `${esc(noticedLabel(n.domain, n.noticed, lang))}${n.context ? ` <span class="m">· ${esc(label(CONTEXTS, n.context, lang))}</span>` : ""}${n.note ? `<br>${esc(n.note)}` : ""}${n.supersedes_id ? ' <span class="m">(correction)</span>' : ""}`,
  `<span class="m">${esc(n.concept_title?.[lang] ?? n.concept_title?.en ?? "")}<br>${esc(n.author_name)}</span>`]))}</table>
<h2>Consent given or withdrawn (${exp.consent.length})</h2><table>${rows(exp.consent.map((c) => [d(c.effective_at),
  `${c.action === "grant" ? "Given" : "Withdrawn"}: ${esc(purpose(c.purpose_code))}`, `${esc(c.granted_by)} (${esc(c.relationship)}) <span class="m">· notice v${esc(c.notice_version)} ${esc(c.notice_language)}</span>`]))}</table>
<h2>Updates sent to the family (${exp.family_updates.length})</h2>${exp.family_updates.map((f) => `<p class="m">${d(f.shared_at)} · ${esc(f.channel)} · ${esc(f.shared_by_name)}</p><div class="msg">${esc(f.message)}</div>`).join("") || "<p>None.</p>"}
<h2>Who looked at or changed these records (${exp.access_log.length})</h2><table>${rows(exp.access_log.map((a) => [d(a.at), esc(a.who), esc(a.action), `<span class="m">${esc(a.purpose)}</span>`]))}</table>
<h2>Not held by the app</h2><p>${exp.not_held.map(esc).join(" · ")}</p>`;
  const f = document.createElement("iframe");
  Object.assign(f.style, { position: "fixed", width: "0", height: "0", border: "0", right: "0", bottom: "0" });
  document.body.appendChild(f);
  const doc = f.contentDocument!;
  doc.open(); doc.write(html); doc.close();
  f.contentWindow!.focus(); f.contentWindow!.print();
  window.setTimeout(() => f.remove(), 2000);
}
