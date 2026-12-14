import { useEffect, useMemo, useState } from "react";
import { consentState, NOTICE_LANGS, PURPOSES, RELATIONSHIPS, sortLedger } from "../consent";
import { useI18n } from "../i18n";
import { localIsoWithOffset, type ConsentNotice, type ConsentPurpose, type ConsentRow } from "../offline/db";
import { ulid } from "../offline/ulid";
import { IconCheck, IconHistory, IconLock, IconShield, IconShieldOff } from "../ui/icons";
import { Avatar, Sheet } from "../ui/kit";

export type ConsentDraft = Omit<ConsentRow, "sync_state" | "local_seq">;

export interface ConsentSubject { id: string; display_name: string; local_id: string; classId: string }

/** Capture or change a family's consent. Writes only new ledger rows: a grant
 *  for each newly agreed purpose, a withdrawal for each one switched off. */
export function ConsentSheet({ open, subject, ledger, notices, onClose, onSubmit }: {
  open: boolean;
  subject: ConsentSubject | null;
  ledger: ConsentRow[];
  notices: ConsentNotice[];
  onClose: () => void;
  onSubmit: (rows: ConsentDraft[]) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const state = useMemo(() => consentState(ledger), [ledger]);
  const versions = useMemo(() => [...new Set(notices.map((n) => n.version))].sort(), [notices]);
  const version = versions[versions.length - 1] ?? "";
  const [noticeLang, setNoticeLang] = useState("mr");
  const [name, setName] = useState("");
  const [rel, setRel] = useState("");
  const [choice, setChoice] = useState<Set<ConsentPurpose>>(new Set());
  const [evidence, setEvidence] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset whenever the sheet opens for a learner; prefill from the latest ledger row.
  useEffect(() => {
    if (!open || !subject) return;
    const last = sortLedger(ledger).slice(-1)[0];
    setName(last?.granted_by ?? "");
    setRel(last?.relationship ?? "");
    setNoticeLang(last?.notice_language ?? "mr");
    setChoice(new Set([...state].filter(([, r]) => r.action === "grant").map(([p]) => p)));
    setEvidence("");
    setConfirmed(false);
    setBusy(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, subject?.id]);

  const notice = notices.find((n) => n.version === version && n.language === noticeLang) ?? notices.find((n) => n.version === version);
  const explain = notices.find((n) => n.version === version && n.language === (lang === "hi" ? "hi" : "en")) ?? notice;
  const active = (p: ConsentPurpose) => state.get(p)?.action === "grant";
  const grants = PURPOSES.filter((p) => choice.has(p.key) && !active(p.key));
  const revokes = PURPOSES.filter((p) => !choice.has(p.key) && active(p.key));
  const changed = grants.length + revokes.length > 0;
  const canSave = !!subject && !!notice && changed && name.trim().length >= 2 && !!rel && confirmed && !busy;

  function toggle(p: ConsentPurpose) {
    setChoice((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  }

  async function save() {
    if (!subject || !notice || !canSave) return;
    setBusy(true);
    setError(null);
    const base = {
      learner_id: subject.id, class_section_id: subject.classId, notice_version: notice.version,
      notice_language: notice.language, granted_by: name.trim(), relationship: rel,
      effective_at: localIsoWithOffset(), evidence_ref: evidence.trim() || null,
    };
    const rows: ConsentDraft[] = [
      ...grants.map((p) => ({ ...base, id: ulid(), purpose_code: p.key, action: "grant" as const, revokes_id: null })),
      ...revokes.map((p) => ({ ...base, id: ulid(), purpose_code: p.key, action: "revoke" as const, revokes_id: state.get(p.key)!.id })),
    ];
    try {
      await onSubmit(rows);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const fmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
  const history = sortLedger(ledger).reverse();
  const relLabel = (k: string) => RELATIONSHIPS.find((r) => r.key === k)?.[lang] ?? k;
  const purposeLabel = (k: string) => PURPOSES.find((p) => p.key === k)?.[lang] ?? k;

  return (
    <Sheet open={open} onClose={onClose} labelledBy="consent-title"
      title={subject ? (
        <div className="rec-head">
          <Avatar name={subject.display_name} size={44} />
          <div><h2 id="consent-title">{subject.display_name}</h2><small>{t("family_consent")} · {subject.local_id}</small></div>
        </div>
      ) : <h2 id="consent-title">{t("family_consent")}</h2>}
      footer={
        <div className="consent-foot">
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-lg btn-block" disabled={!canSave} onClick={() => void save()}>
            {busy ? <span className="spinner" aria-hidden /> : <IconCheck size={20} />}
            {changed ? t("consent_save", { n: grants.length + revokes.length }) : t("consent_no_change")}
          </button>
        </div>
      }>
      <section className="step">
        <h3 className="step-title"><span className="step-num">1</span>{t("consent_step_read")}</h3>
        <div className="seg seg-sm" role="radiogroup" aria-label={t("notice_language")}>
          {NOTICE_LANGS.filter((l) => notices.some((n) => n.language === l.key)).map((l) => (
            <button key={l.key} role="radio" aria-checked={noticeLang === l.key} className="seg-item" lang={l.key} onClick={() => setNoticeLang(l.key)}>{l.label}</button>
          ))}
        </div>
        {notice ? (
          <article className="notice" lang={notice.language}>
            <header><strong>{notice.title}</strong><span className="tag">v{notice.version}</span></header>
            <p>{notice.body}</p>
          </article>
        ) : <p className="muted small">{t("notice_missing")}</p>}
      </section>

      <section className="step">
        <h3 className="step-title"><span className="step-num">2</span>{t("consent_step_who")}</h3>
        <label className="field-label" htmlFor="c-name">{t("consent_name")}</label>
        <input id="c-name" className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={200} />
        <div className="chips" role="group" aria-label={t("consent_relationship")} style={{ marginTop: 12 }}>
          {RELATIONSHIPS.map((r) => (
            <button key={r.key} type="button" className="chip" aria-pressed={rel === r.key} onClick={() => setRel(r.key)}>{r[lang]}</button>
          ))}
        </div>
      </section>

      <section className="step">
        <h3 className="step-title"><span className="step-num">3</span>{t("consent_step_what")}</h3>
        <ul className="perm-list">
          {PURPOSES.map((p) => {
            const on = choice.has(p.key);
            return (
              <li key={p.key} className={p.separate ? "perm-separate" : ""}>
                {p.separate && <p className="perm-note"><IconLock size={14} /> {t("consent_separate")}</p>}
                <button type="button" role="switch" aria-checked={on} className="perm" onClick={() => toggle(p.key)}>
                  <span className="perm-text">
                    <strong>{p[lang]}</strong>
                    {explain?.purposes[p.key] && <small>{explain.purposes[p.key]}</small>}
                    {p.required && <span className="pill muted">{t("consent_required_for_notes")}</span>}
                    {active(p.key) && !on && <span className="pill warn">{t("consent_will_withdraw")}</span>}
                  </span>
                  <span className="switch" aria-hidden><span className="switch-knob">{on && <IconCheck size={12} />}</span></span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="step">
        <h3 className="step-title"><span className="step-num">4</span>{t("consent_step_record")}</h3>
        <label className="field-label" htmlFor="c-evidence">{t("consent_evidence")} <span className="opt">· {t("optional")}</span></label>
        <input id="c-evidence" className="field" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder={t("consent_evidence_ph")} maxLength={200} />
        <label className="confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>{t("consent_confirm", { lang: NOTICE_LANGS.find((l) => l.key === noticeLang)?.label ?? noticeLang })}</span>
        </label>
      </section>

      {history.length > 0 && (
        <details className="ledger">
          <summary><IconHistory size={18} /> {t("consent_history", { n: history.length })}</summary>
          <ol>
            {history.map((r) => (
              <li key={r.id} className={r.action}>
                <span className={`mark ${r.action === "grant" ? "tone-ok" : "tone-warn"}`} style={{ width: 30, height: 30 }}>
                  {r.action === "grant" ? <IconShield size={16} /> : <IconShieldOff size={16} />}
                </span>
                <span className="ledger-text">
                  <strong>{r.action === "grant" ? t("consent_granted") : t("consent_withdrawn")} · {purposeLabel(r.purpose_code)}</strong>
                  <small>{r.granted_by} ({relLabel(r.relationship)}) · {fmt.format(new Date(r.effective_at))} · {NOTICE_LANGS.find((l) => l.key === r.notice_language)?.label ?? r.notice_language} v{r.notice_version}</small>
                  {r.sync_state === "queued" && <span className="pill warn">{t("state_queued")}</span>}
                </span>
              </li>
            ))}
          </ol>
          <p className="muted small">{t("ledger_note")}</p>
        </details>
      )}
    </Sheet>
  );
}
