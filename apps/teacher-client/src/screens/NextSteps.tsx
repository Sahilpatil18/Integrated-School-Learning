// Respond: suggested next steps for a class, with the evidence and the reason,
// and the teacher's decision (plan it, change it, or "not this" with a reason).
import { useMemo, useState } from "react";
import { conceptTitle } from "../data";
import { relativeTime, useI18n, type Key } from "../i18n";
import { localIsoWithOffset, recordStep, recordStepEvent, type NextStep, type StepKind } from "../offline/db";
import { ulid } from "../offline/ulid";
import {
  classSteps, REJECT_REASONS, RULE_VERSION, suggestionText, suggestionWhy, type ClassSteps, type Suggestion,
} from "../respond";
import { useLoad } from "../ui/hooks";
import { IconCheck, IconChevron, IconClose, IconInfo, IconPencil, IconRefresh, IconSparkle, IconUsers } from "../ui/icons";
import { Avatar, DomainIcon, Sheet } from "../ui/kit";
import { noticedLabel } from "../vocab";
import type { WS } from "../ws";

const KIND: Record<StepKind, { icon: typeof IconRefresh; tone: string; key: Key }> = {
  reteach: { icon: IconRefresh, tone: "learning", key: "ns_kind_reteach" },
  practice: { icon: IconPencil, tone: "language", key: "ns_kind_practice" },
  stretch: { icon: IconSparkle, tone: "participation", key: "ns_kind_stretch" },
};

export function NextStepsPanel({ ws, classId }: { ws: WS; classId: string }) {
  const { t, lang } = useI18n();
  const data = useLoad(() => classSteps(ws.db, classId), [ws.rev, classId]);
  const [open, setOpen] = useState<Suggestion | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return null;
  const { suggestions, planned, done } = data;
  if (!suggestions.length && !planned.length && !done.length) return null;

  async function decide(s: Suggestion, decision: NextStep["decision"], extra: Partial<NextStep> = {}) {
    await recordStep(ws.db, {
      id: ulid(), class_section_id: classId, concept_id: s.concept.code, kind: s.kind, audience: s.audience,
      rule_id: s.rule_id, rule_version: RULE_VERSION, origin: "rule", confidence: s.confidence, language: lang,
      suggested_text: suggestionText(s, lang, t), decision, final_text: null, reason_code: null,
      learners: s.learners, decided_at: localIsoWithOffset(), decided_by: ws.session.userId, ...extra,
    });
    setOpen(null);
    ws.toast(t(decision === "rejected" ? "ns_saved_reject" : "ns_saved_plan"));
    ws.bump();
    void ws.engine.syncNow();
  }

  async function mark(step: NextStep, to: "done" | "dropped") {
    await recordStepEvent(ws.db, { id: ulid(), next_step_id: step.id, class_section_id: classId, to_status: to,
      note: null, at: localIsoWithOffset(), actor_id: ws.session.userId });
    ws.toast(t(to === "done" ? "ns_saved_done" : "ns_saved_dropped"));
    ws.bump();
    void ws.engine.syncNow();
  }

  return (
    <section className="panel steps-panel" aria-labelledby="ns-title">
      <div className="panel-head">
        <div>
          <h2 id="ns-title">{t("ns_title")}</h2>
          <p className="muted small">{t("ns_sub")}</p>
          {done.length > 0 && <span className="pill ok steps-done"><IconCheck size={13} />{t("ns_done_month", { n: done.length })}</span>}
        </div>
        <span className="mark tone-learning" style={{ width: 40, height: 40 }} aria-hidden><IconSparkle size={20} /></span>
      </div>

      {suggestions.length > 0 && (
        <ul className="step-list">
          {(all ? suggestions : suggestions.slice(0, 2)).map((s) => (
            <li key={s.key}>
              <SuggestionCard s={s} data={data} onOpen={() => setOpen(s)} onAccept={() => void decide(s, "accepted")} />
            </li>
          ))}
        </ul>
      )}
      {!all && suggestions.length > 2 && (
        <button className="text-btn steps-more" onClick={() => setAll(true)}>{t("show_more", { n: suggestions.length - 2 })}</button>
      )}

      {planned.length > 0 && (
        <>
          <h3 className="sub-title">{t("ns_planned")}</h3>
          <ul className="step-list">
            {planned.map((p) => (
              <li key={p.id} className="planned-row">
                <KindMark kind={p.kind} />
                <div className="planned-text">
                  <p>{p.final_text ?? p.suggested_text}</p>
                  <small>
                    <GroupLabel audience={p.audience} n={p.learners.length} /> · {t("ns_planned_on", { when: relativeTime(p.decided_at, t) })}
                    {p.sync_state === "queued" && <> · {t("state_queued")}</>}
                  </small>
                  <div className="planned-actions">
                    <button className="btn btn-tonal btn-sm" onClick={() => void mark(p, "done")}><IconCheck size={16} /> {t("ns_mark_done")}</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => void mark(p, "dropped")}>{t("ns_mark_drop")}</button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {open && <StepSheet s={open} data={data} onClose={() => setOpen(null)} onDecide={decide} />}
    </section>
  );
}

function KindMark({ kind, size = 40 }: { kind: StepKind; size?: number }) {
  const k = KIND[kind];
  const Icon = k.icon;
  return <span className={`mark tone-${k.tone}`} style={{ width: size, height: size }} aria-hidden><Icon size={size * 0.5} /></span>;
}

function GroupLabel({ audience, n }: { audience: "group" | "class"; n: number }) {
  const { t } = useI18n();
  if (audience === "class") return <>{t("ns_whole_class")}</>;
  return <>{n === 1 ? t("ns_learner_one") : t("ns_learners_n", { n })}</>;
}

function SuggestionCard({ s, data, onOpen, onAccept }: { s: Suggestion; data: ClassSteps; onOpen: () => void; onAccept: () => void }) {
  const { t, lang } = useI18n();
  const k = KIND[s.kind];
  const names = s.learners.map((m) => data.learners.get(m.learner_id)?.display_name ?? "").filter(Boolean);
  return (
    <article className={`step-card kind-${s.kind}`}>
      <header className="step-card-top">
        <span className={`step-kind tone-${k.tone}`}><k.icon size={15} />{t(k.key)}</span>
        <span className={`pill ${s.confidence === "strong" ? "ok" : "muted"}`}>{t(s.confidence === "strong" ? "ns_conf_strong" : "ns_conf_check")}</span>
      </header>
      <p className="step-text">{suggestionText(s, lang, t)}</p>
      <div className="step-group">
        <span className="avatar-stack" aria-hidden>
          {names.slice(0, 4).map((n) => <Avatar key={n} name={n} size={32} />)}
        </span>
        <small><GroupLabel audience={s.audience} n={s.learners.length} />{s.audience === "group" && names.length <= 3 && <>: {names.map((n) => n.split(" ")[0]).join(", ")}</>}</small>
      </div>
      <div className="step-actions">
        <button className="btn btn-ghost btn-sm" onClick={onOpen}><IconInfo size={16} /> {t("ns_open")}</button>
        <button className="btn btn-primary btn-sm" onClick={onAccept}><IconCheck size={16} /> {t("ns_accept")}</button>
      </div>
    </article>
  );
}

type Mode = "view" | "edit" | "reject";

function StepSheet({ s, data, onClose, onDecide }: {
  s: Suggestion; data: ClassSteps; onClose: () => void;
  onDecide: (s: Suggestion, d: NextStep["decision"], extra?: Partial<NextStep>) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const [mode, setMode] = useState<Mode>("view");
  const [text, setText] = useState(() => suggestionText(s, lang, t));
  const [keep, setKeep] = useState(() => new Set(s.learners.map((m) => m.learner_id)));
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locale = lang === "hi" ? "hi-IN" : "en-IN";
  const fmt = useMemo(() => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }), [locale]);
  const evidence = [...s.evidence].sort((a, b) => b.observed_at.localeCompare(a.observed_at));
  const original = suggestionText(s, lang, t);

  async function run(fn: () => Promise<void>) { setBusy(true); try { await fn(); } finally { setBusy(false); } }

  const saveEdit = () => run(async () => {
    const learners = s.learners.filter((m) => keep.has(m.learner_id));
    const changedGroup = learners.length !== s.learners.length;
    const changedText = text.trim() !== original;
    if (!changedGroup && !changedText) { await onDecide(s, "accepted"); return; }
    await onDecide({ ...s, learners }, "edited", {
      learners, final_text: text.trim(),
      reason_code: changedGroup && !changedText ? "changed_group" : (reason ?? (changedGroup ? "changed_group" : "changed_activity")),
    });
  });

  const footer = mode === "view" ? (
    <div className="step-foot">
      <button className="btn btn-ghost" disabled={busy} onClick={() => setMode("reject")}><IconClose size={18} /> {t("ns_reject")}</button>
      <button className="btn btn-tonal" disabled={busy} onClick={() => setMode("edit")}><IconPencil size={18} /> {t("ns_edit")}</button>
      <button className="btn btn-primary grow-btn" disabled={busy} onClick={() => void run(() => onDecide(s, "accepted"))}><IconCheck size={18} /> {t("ns_accept")}</button>
    </div>
  ) : mode === "edit" ? (
    <button className="btn btn-primary btn-lg btn-block" disabled={busy || keep.size === 0 || !text.trim()} onClick={() => void saveEdit()}>
      <IconCheck size={20} /> {t("ns_edit_save")}
    </button>
  ) : (
    <button className="btn btn-primary btn-lg btn-block" disabled={busy || !reason}
      onClick={() => void run(() => onDecide(s, "rejected", { reason_code: reason }))}>
      {t("ns_reject_save")}
    </button>
  );

  return (
    <Sheet open onClose={onClose} labelledBy="ns-sheet" footer={footer}
      title={<div className="rec-head"><KindMark kind={s.kind} size={44} /><div><h2 id="ns-sheet">{t(mode === "edit" ? "ns_edit_title" : mode === "reject" ? "ns_reject_title" : KIND[s.kind].key)}</h2>
        <small>{conceptTitle(s.concept, lang)}</small></div></div>}>
      {mode === "view" && (
        <>
          <p className="step-quote">{original}</p>
          <section className="why-box">
            <h3><IconInfo size={18} /> {t("ns_why_title")}</h3>
            <p>{suggestionWhy(s, t)}</p>
            <p className="muted small">{t("ns_made_by")}</p>
          </section>
          <h3 className="sub-title"><IconUsers size={17} /> {t("ns_who")}{s.audience === "class" && <span className="muted"> · {t("ns_whole_class")}</span>}</h3>
          <div className="chips">
            {s.learners.map((m) => <span key={m.learner_id} className="tag">{data.learners.get(m.learner_id)?.display_name}</span>)}
          </div>
          <h3 className="sub-title">{t("ns_evidence")}</h3>
          <ul className="evidence-list">
            {evidence.map((o) => (
              <li key={o.id}>
                <span className={`dot-icon tone-${o.domain === "social_emotional" ? "social" : o.domain}`}><DomainIcon domain={o.domain} size={14} /></span>
                <div>
                  <strong>{data.learners.get(o.learner_id)?.display_name}</strong>
                  <span>{noticedLabel(o.domain, o.noticed, lang)}</span>
                  {o.note && <q>{o.note}</q>}
                </div>
                <time dateTime={o.observed_at}>{fmt.format(new Date(o.observed_at))}</time>
              </li>
            ))}
          </ul>
        </>
      )}

      {mode === "edit" && (
        <>
          <label className="field-label" htmlFor="ns-text">{t("ns_edit_text")}</label>
          <textarea id="ns-text" value={text} maxLength={600} rows={4} onChange={(e) => setText(e.target.value)} />
          <p className="share-note"><IconInfo size={15} /> {t("ns_edit_hint")}</p>
          {s.audience === "group" && (
            <>
              <h3 className="sub-title">{t("ns_edit_group")}</h3>
              <div className="chips">
                {s.learners.map((m) => (
                  <button key={m.learner_id} className="chip" aria-pressed={keep.has(m.learner_id)}
                    onClick={() => setKeep((k) => { const n = new Set(k); if (n.has(m.learner_id)) n.delete(m.learner_id); else n.add(m.learner_id); return n; })}>
                    {data.learners.get(m.learner_id)?.display_name}
                  </button>
                ))}
              </div>
              {keep.size === 0 && <p className="form-error">{t("ns_needs_group")}</p>}
            </>
          )}
          <button className="text-btn" onClick={() => setMode("view")}><IconChevron size={16} style={{ transform: "rotate(180deg)" }} /> {t("back")}</button>
        </>
      )}

      {mode === "reject" && (
        <>
          <div className="option-list" role="radiogroup" aria-labelledby="ns-sheet">
            {REJECT_REASONS.map((r) => (
              <button key={r} role="radio" aria-checked={reason === r} className="option" onClick={() => setReason(r)}>
                <span className="option-text"><strong>{t(`ns_reason_${r}` as Key)}</strong></span>
                <span className="radio" aria-hidden>{reason === r && <IconCheck size={16} />}</span>
              </button>
            ))}
          </div>
          <p className="share-note"><IconInfo size={15} /> {t("ns_reject_hint")}</p>
          <button className="text-btn" onClick={() => setMode("view")}><IconChevron size={16} style={{ transform: "rotate(180deg)" }} /> {t("back")}</button>
        </>
      )}
    </Sheet>
  );
}
