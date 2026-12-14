import { useEffect, useMemo, useState } from "react";
import { consentState } from "../consent";
import { compose, FAMILY_LANGS, familyLanguage, PERIODS, type FamilyLang, type Period } from "../family";
import { useI18n, type Key } from "../i18n";
import { localIsoWithOffset, recordShare, type FamilyShare } from "../offline/db";
import { ulid } from "../offline/ulid";
import { useLoad } from "../ui/hooks";
import { IconChat, IconCopy, IconLock, IconPencil, IconPrint, IconRefresh, IconShare, IconSms } from "../ui/icons";
import { Avatar, Sheet } from "../ui/kit";
import type { WS } from "../ws";

type Channel = FamilyShare["channel"];

/** Compose, review and send a short progress update to a consenting family.
 *  Works offline: the record is kept on the device and synced later. */
export function FamilyShareSheet({ ws, target, onClose }: {
  ws: WS; target: { classId: string; learnerId: string } | null; onClose: () => void;
}) {
  const { t } = useI18n();
  const data = useLoad(async () => {
    if (!target) return null;
    const [learner, cls, notes, concepts, ledger] = await Promise.all([
      ws.db.get("learners", target.learnerId),
      ws.db.get("classes", target.classId),
      ws.db.getAllFromIndex("observations", "by_learner", target.learnerId),
      ws.db.getAll("concepts"),
      ws.db.getAllFromIndex("consents", "by_learner", target.learnerId),
    ]);
    return { learner, cls, notes, concepts: new Map(concepts.map((c) => [c.code, c])), ledger };
  }, [target]);

  const grant = data ? consentState(data.ledger).get("family_communication") : undefined;
  const allowed = grant?.action === "grant";
  const [period, setPeriod] = useState<Period>(30);
  const [lang, setLang] = useState<FamilyLang>("mr");
  const [personal, setPersonal] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target || !data?.learner) return;
    setLang(familyLanguage(grant?.notice_language, data.learner.languages));
    setPeriod(30);
    setPersonal("");
    setEdited(null);
    setEditing(false);
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.learnerId, data?.learner?.id]);

  const draft = useMemo(() => data?.learner ? compose({
    learnerName: data.learner.display_name,
    classLabel: data.cls ? `${data.cls.grade}${data.cls.section}` : "",
    teacherName: ws.session.name,
    notes: data.notes, concepts: data.concepts, period, lang, personal,
  }) : null, [data, period, lang, personal, ws.session.name]);

  const text = edited ?? draft?.text ?? "";
  const canShare = allowed && !!text.trim() && !busy;
  const nativeShare = typeof navigator !== "undefined" && "share" in navigator;

  async function send(channel: Channel) {
    if (!target || !draft || !canShare) return;
    // Open the channel first, inside the tap, so the browser does not block it.
    try {
      if (channel === "whatsapp") window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
      else if (channel === "sms") window.location.href = `sms:?&body=${encodeURIComponent(text)}`;
      else if (channel === "print") printText(text, lang);
      else if (channel === "copy") await navigator.clipboard.writeText(text);
      else if (channel === "other") await navigator.share({ text });
    } catch {
      return; // cancelled or not allowed: nothing was shared, nothing is recorded
    }
    setBusy(true);
    await recordShare(ws.db, {
      id: ulid(), learner_id: target.learnerId, class_section_id: target.classId,
      period_days: period, note_count: draft.noteCount, language: lang, channel,
      message: text, shared_at: localIsoWithOffset(), shared_by: ws.session.userId,
    });
    ws.bump();
    await ws.engine.refreshCounts();
    void ws.engine.syncNow();
    ws.toast(t(channel === "copy" ? "family_copied" : "family_shared"));
    onClose();
  }

  const learner = data?.learner;
  return (
    <Sheet open={!!target && !!learner} onClose={onClose} labelledBy="share-title"
      title={learner ? (
        <div className="rec-head">
          <Avatar name={learner.display_name} size={44} />
          <div><h2 id="share-title">{t("family_sheet_title")}</h2><small>{learner.display_name} · {learner.local_id}</small></div>
        </div>
      ) : <h2 id="share-title">{t("family_sheet_title")}</h2>}
      footer={allowed ? (
        <div className="share-foot">
          <button className="btn btn-whatsapp btn-lg btn-block" disabled={!canShare} onClick={() => void send("whatsapp")}>
            <IconChat size={20} /> {t("ch_whatsapp")}
          </button>
          <div className="share-alt" role="group" aria-label={t("family_send_how")}>
            <button className="btn btn-tonal" disabled={!canShare} onClick={() => void send("sms")}><IconSms size={18} /> {t("ch_sms")}</button>
            <button className="btn btn-tonal" disabled={!canShare} onClick={() => void send("print")}><IconPrint size={18} /> {t("ch_print")}</button>
            {nativeShare
              ? <button className="btn btn-tonal" disabled={!canShare} onClick={() => void send("other")}><IconShare size={18} /> {t("ch_other")}</button>
              : <button className="btn btn-tonal" disabled={!canShare} onClick={() => void send("copy")}><IconCopy size={18} /> {t("ch_copy")}</button>}
          </div>
        </div>
      ) : undefined}>
      {!allowed ? (
        <div className="gate">
          <span className="mark tone-warn" style={{ width: 44, height: 44 }}><IconLock size={22} /></span>
          <p>{t("family_no_consent")}</p>
        </div>
      ) : draft && (
        <>
          <section className="step">
            <h3 className="step-title">{t("family_period")}</h3>
            <div className="seg seg-sm" role="radiogroup" aria-label={t("family_period")}>
              {PERIODS.map((p) => (
                <button key={p} role="radio" aria-checked={period === p} className="seg-item"
                  onClick={() => { setPeriod(p); setEdited(null); }}>{t(`period_${p}` as Key)}</button>
              ))}
            </div>
            <p className="muted small share-basis">{t("family_based_on", { n: draft.noteCount })}</p>
          </section>

          <section className="step">
            <h3 className="step-title">{t("family_lang")}</h3>
            <div className="seg seg-sm" role="radiogroup" aria-label={t("family_lang")}>
              {FAMILY_LANGS.map((l) => (
                <button key={l.key} role="radio" aria-checked={lang === l.key} className="seg-item" lang={l.key}
                  onClick={() => { setLang(l.key); setEdited(null); }}>{l.label}</button>
              ))}
            </div>
          </section>

          <section className="step">
            <label className="step-title" htmlFor="share-personal">{t("family_personal")} <span className="opt">· {t("optional")}</span></label>
            <textarea id="share-personal" className="field" rows={2} maxLength={300} value={personal}
              placeholder={t("family_personal_ph")} onChange={(e) => { setPersonal(e.target.value); setEdited(null); }} />
          </section>

          <section className="step">
            <div className="share-preview-head">
              <h3 className="step-title">{t("family_preview")}</h3>
              {edited !== null
                ? <button className="text-btn" onClick={() => { setEdited(null); setEditing(false); }}><IconRefresh size={15} /> {t("family_reset")}</button>
                : <button className="text-btn" onClick={() => { setEdited(text); setEditing(true); }}><IconPencil size={15} /> {t("family_edit")}</button>}
            </div>
            {editing && edited !== null ? (
              <textarea className="field share-edit" lang={lang} rows={12} maxLength={4000} value={edited}
                aria-label={t("family_preview")} onChange={(e) => setEdited(e.target.value)} />
            ) : (
              <div className="bubble" lang={lang}>{text}</div>
            )}
            <p className="share-note"><IconLock size={14} /> {t("family_safe")}</p>
            <p className="share-note"><IconLock size={14} /> {t("family_no_phone")}</p>
          </section>
        </>
      )}
    </Sheet>
  );
}

function printText(text: string, lang: string) {
  const esc = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  const f = document.createElement("iframe");
  Object.assign(f.style, { position: "fixed", width: "0", height: "0", border: "0", right: "0", bottom: "0" });
  document.body.appendChild(f);
  const d = f.contentDocument!;
  d.open();
  d.write(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>&nbsp;</title>
<body style="font:16px/1.6 'Noto Sans','Noto Sans Devanagari',system-ui,sans-serif;margin:32px;white-space:pre-wrap">${esc}</body></html>`);
  d.close();
  f.contentWindow!.focus();
  f.contentWindow!.print();
  window.setTimeout(() => f.remove(), 2000);
}
