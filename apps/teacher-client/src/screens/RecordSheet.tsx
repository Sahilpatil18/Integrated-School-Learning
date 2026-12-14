import { useEffect, useMemo, useState } from "react";
import { conceptTitle } from "../data";
import { useI18n } from "../i18n";
import { getMeta, recordObservation, type Concept, type Learner } from "../offline/db";
import { ulid } from "../offline/ulid";
import { haptic } from "../ui/hooks";
import { IconBook, IconCheck, IconMapPin, IconChevron } from "../ui/icons";
import { Avatar, DomainIcon, Sheet } from "../ui/kit";
import { CONTEXTS, DOMAINS, NOTICED } from "../vocab";
import type { RecordTarget, WS } from "../ws";

export function RecordSheet({ ws, target, onClose, onNext }: {
  ws: WS; target: RecordTarget | null; onClose: () => void; onNext: (t: RecordTarget) => void;
}) {
  const { t, lang } = useI18n();
  const alt = lang === "hi" ? "en" : "hi";
  const [learner, setLearner] = useState<Learner | null>(null);
  const [nextLearner, setNextLearner] = useState<Learner | null>(null);
  const [concept, setConcept] = useState<Concept | null>(null);
  const [domain, setDomain] = useState("learning");
  const [noticed, setNoticed] = useState("");
  const [context, setContext] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  // Reset the form for every new target; keep domain and context (teachers repeat them).
  useEffect(() => {
    if (!target) return;
    let alive = true;
    setNoticed(target.supersedes?.noticed ?? "");
    setNote(target.supersedes?.note ?? "");
    if (target.supersedes) { setDomain(target.supersedes.domain); setContext(target.supersedes.context); }
    setSaving(false);
    void (async () => {
      const l = await ws.db.get("learners", target.learnerId);
      const n = target.queue?.[0] ? await ws.db.get("learners", target.queue[0]) : undefined;
      const code = target.supersedes?.concept_id ?? (await getMeta<string>(ws.db, `topic:${target.classId}`));
      const c = code ? await ws.db.get("concepts", code) : undefined;
      if (!alive) return;
      setLearner(l ?? null);
      setNextLearner(n ?? null);
      setConcept(c ?? null);
    })();
    return () => { alive = false; };
  }, [target, ws.db]);

  const choices = useMemo(() => NOTICED[domain] ?? [], [domain]);
  const canSave = !!target && !!concept && !!noticed && !saving;

  async function save(goNext: boolean) {
    if (!target || !concept || !noticed) return;
    setSaving(true);
    await recordObservation(ws.db, {
      learner_id: target.learnerId,
      class_section_id: target.classId,
      concept_id: concept.code,
      domain, noticed, context,
      note: note.trim() || null,
      supersedes_id: target.supersedes?.id ?? null,
    }, ulid());
    haptic();
    ws.bump();
    void ws.engine.refreshCounts();
    void ws.engine.syncNow();
    if (goNext && target.queue && target.queue.length > 0 && nextLearner) {
      ws.toast(t("saved_next", { name: nextLearner.display_name.split(" ")[0] }));
      onNext({ classId: target.classId, learnerId: target.queue[0], queue: target.queue.slice(1) });
    } else {
      ws.toast(t("saved_device"));
      onClose();
    }
  }

  const correcting = !!target?.supersedes;
  const hasNext = !correcting && !!nextLearner;

  return (
    <Sheet
      open={!!target}
      onClose={onClose}
      labelledBy="rec-title"
      title={
        learner ? (
          <div className="rec-head" key={learner.id}>
            <Avatar name={learner.display_name} size={44} />
            <div>
              <h2 id="rec-title">{learner.display_name}</h2>
              <small>{correcting ? t("correct_note") : t("new_note")} · {learner.local_id}</small>
            </div>
          </div>
        ) : <h2 id="rec-title">{t("new_note")}</h2>
      }
      footer={
        <div className="rec-actions">
          <button className={`btn ${hasNext ? "btn-tonal" : "btn-primary"} btn-lg`} disabled={!canSave} onClick={() => void save(false)}>
            <IconCheck size={20} />{t("save")}
          </button>
          {hasNext && (
            <button className="btn btn-primary btn-lg grow" disabled={!canSave} onClick={() => void save(true)}>
              <span className="btn-stack"><span>{t("save_next")}</span><small>{nextLearner!.display_name}</small></span>
              <IconChevron size={20} />
            </button>
          )}
        </div>
      }
    >
      {correcting && <p className="callout">{t("original_kept")}</p>}

      {concept && (
        <p className="rec-topic"><IconBook size={16} /> {conceptTitle(concept, lang)}</p>
      )}

      <fieldset className="block">
        <legend className="block-title">{t("area")}</legend>
        <div className="domain-row">
          {DOMAINS.map((d) => (
            <button key={d.key} type="button" aria-pressed={domain === d.key} aria-label={d[lang]}
              className={`domain-tab tone-${d.key === "social_emotional" ? "social" : d.key}`}
              onClick={() => { setDomain(d.key); setNoticed(""); }}>
              <span className="domain-ic"><DomainIcon domain={d.key} size={20} /></span>
              <span aria-hidden="true">{lang === "en" && d.enShort ? d.enShort : d[lang]}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="block">
        <legend className="block-title">{t("what_noticed")}</legend>
        <div className="choice-grid">
          {choices.map((c) => (
            <button key={c.key} type="button" aria-pressed={noticed === c.key} className="choice" onClick={() => { setNoticed(c.key); haptic(6); }}>
              <span className="choice-tick" aria-hidden><IconCheck size={14} /></span>
              <span className="choice-text"><strong>{c[lang]}</strong><small lang={alt}>{c[alt]}</small></span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="block">
        <legend className="block-title"><IconMapPin size={16} /> {t("where")} <span className="opt">· {t("optional")}</span></legend>
        <div className="chips">
          {CONTEXTS.map((c) => (
            <button key={c.key} type="button" aria-pressed={context === c.key} className="chip"
              onClick={() => setContext(context === c.key ? null : c.key)}>{c[lang]}</button>
          ))}
        </div>
      </fieldset>

      <div className="block">
        <label className="block-title" htmlFor="rec-note">{t("note")} <span className="opt">· {t("optional")}</span></label>
        <div className="textarea-wrap">
          <textarea id="rec-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("note_placeholder")} />
          <span className="counter" aria-hidden>{note.length}/1000</span>
        </div>
      </div>
    </Sheet>
  );
}
