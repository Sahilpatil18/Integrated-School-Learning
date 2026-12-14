import { useMemo, useState } from "react";
import { conceptTitle, otherLang, roster } from "../data";
import { useI18n } from "../i18n";
import { setMeta, type Concept } from "../offline/db";
import { useLoad } from "../ui/hooks";
import { IconBook, IconCheck, IconChevron, IconNote, IconSearch, IconShieldOff, IconUpload, IconUsers } from "../ui/icons";
import { Avatar, DomainIcon, Empty, Ring, Sheet, Skeleton, SubjectMark } from "../ui/kit";
import { NextStepsPanel } from "./NextSteps";
import type { WS } from "../ws";

type Filter = "all" | "not_yet" | "waiting" | "consent";

export function ClassScreen({ ws, classId }: { ws: WS; classId: string }) {
  const { t, lang } = useI18n();
  const data = useLoad(() => roster(ws.db, classId), [ws.rev, classId]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [topicOpen, setTopicOpen] = useState(false);

  const visible = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.learners.filter((l) => {
      if (needle && !l.display_name.toLowerCase().includes(needle) && !l.local_id.toLowerCase().includes(needle)) return false;
      if (filter === "not_yet" && data.today.has(l.id)) return false;
      if (filter === "waiting" && !data.pending.has(l.id)) return false;
      if (filter === "consent" && data.consented.has(l.id)) return false;
      return true;
    });
  }, [data, q, filter]);

  if (!data) return <div className="page"><Skeleton rows={6} /></div>;
  const noticed = data.learners.filter((l) => data.today.has(l.id)).length;
  const missing = data.learners.filter((l) => !data.consented.has(l.id)).length;
  const filters: Filter[] = missing > 0 ? ["all", "not_yet", "consent", "waiting"] : ["all", "not_yet", "waiting"];

  function start(learnerId: string) {
    if (!data) return;
    if (!data.consented.has(learnerId)) { ws.consent({ classId, learnerId }); return; }
    if (!data.topic) { setTopicOpen(true); return; }
    // "Save & next" only walks through children whose family has consented.
    const notYet = data.learners.filter((l) => !data.today.has(l.id) && l.id !== learnerId && data.consented.has(l.id)).map((l) => l.id);
    const from = data.learners.findIndex((l) => l.id === learnerId);
    // Next learners in roster order after this one, then wrap around.
    const queue = [...notYet.filter((id) => data.learners.findIndex((l) => l.id === id) > from),
                   ...notYet.filter((id) => data.learners.findIndex((l) => l.id === id) < from)];
    ws.record({ classId, learnerId, queue });
  }

  async function chooseTopic(c: Concept) {
    await setMeta(ws.db, `topic:${classId}`, c.code);
    setTopicOpen(false);
    ws.bump();
  }

  return (
    <div className="page">
      <section className="class-head">
        <div>
          <p className="overline">{data.cls?.academic_year}</p>
          <h1 className="display">{t("class_n", { n: data.cls ? `${data.cls.grade}${data.cls.section}` : "" })}</h1>
          <p className="muted">{t("coverage", { a: noticed, b: data.learners.length })}</p>
          <div className="head-pills">
            <span className="pill muted"><IconUsers size={14} />{t("learners_n", { n: data.learners.length })}</span>
            {missing > 0 && <span className="pill warn"><IconShieldOff size={14} />{t("n_need_consent", { n: missing })}</span>}
            {data.pending.size > 0 && <span className="pill warn"><IconUpload size={14} />{t("n_waiting", { n: data.pending.size })}</span>}
          </div>
        </div>
        <Ring value={noticed} max={data.learners.length} size={64} stroke={6}>
          <span className="ring-num">{data.learners.length ? Math.round((noticed / data.learners.length) * 100) : 0}<small>%</small></span>
        </Ring>
      </section>

      {data.learners.length === 0 ? (
        <Empty icon={<IconBook size={28} />} title={t("not_downloaded")}>{t("not_downloaded_hint")}</Empty>
      ) : (
        <>
          {data.topic ? (
            <button className="topic-card" onClick={() => setTopicOpen(true)}>
              <SubjectMark subject={data.topic.subject} size={44} />
              <span className="topic-text">
                <small>{t("todays_topic")} · {t(`subject_${data.topic.subject}` as never)}</small>
                <strong>{conceptTitle(data.topic, lang)}</strong>
                <span className="alt" lang={otherLang(lang)}>{conceptTitle(data.topic, otherLang(lang))}</span>
              </span>
              <span className="link-like">{t("change")}</span>
            </button>
          ) : (
            <button className="topic-card cta" onClick={() => setTopicOpen(true)}>
              <span className="mark tone-learning" style={{ width: 44, height: 44 }}><IconBook size={24} /></span>
              <span className="topic-text"><strong>{t("choose_topic")}</strong><small>{t("choose_topic_first")}</small></span>
              <IconChevron />
            </button>
          )}

          <NextStepsPanel ws={ws} classId={classId} />

          <div className="toolbar">
            <label className="search">
              <IconSearch size={19} />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search_learners")} aria-label={t("search_learners")} />
            </label>
            <div className="seg" role="radiogroup" aria-label="Filter">
              {filters.map((f) => (
                <button key={f} role="radio" aria-checked={filter === f} className="seg-item" onClick={() => setFilter(f)}>
                  {t(f === "all" ? "filter_all" : f === "not_yet" ? "filter_not_yet" : f === "consent" ? "filter_consent" : "filter_waiting")}
                </button>
              ))}
            </div>
          </div>

          {visible.length === 0 ? (
            <Empty icon={<IconCheck size={28} />}>
              {q ? t("no_match", { q }) : filter === "not_yet" ? t("everyone_noticed") : filter === "consent" ? t("everyone_consented") : t("sync_all_good")}
            </Empty>
          ) : (
            <ul className="roster">
              {visible.map((l) => {
                const today = data.today.get(l.id) ?? [];
                const domains = [...new Set(today.map((o) => o.domain))].slice(0, 3);
                const ok = data.consented.has(l.id);
                return (
                  <li key={l.id} className={`roster-row ${ok ? "" : "needs-consent"}`}>
                    <button className="roster-main" onClick={() => start(l.id)}
                      aria-label={ok ? undefined : `${l.display_name}: ${t("consent_needed_short")}`}>
                      <span className="avatar-wrap">
                        <Avatar name={l.display_name} size={46} />
                        {today.length > 0 && <span className="avatar-check" aria-hidden><IconCheck size={12} /></span>}
                      </span>
                      <span className="roster-text">
                        <strong>{l.display_name}</strong>
                        <small>
                          {l.local_id}
                          {today.length > 0 && <> · {t("n_notes_short", { n: today.length })}</>}
                        </small>
                        {!ok && <span className="pill warn roster-pill"><IconShieldOff size={13} />{t("consent_needed_short")}</span>}
                      </span>
                      <span className="roster-meta">
                        {domains.map((d) => <span key={d} className={`dot-icon tone-${d === "social_emotional" ? "social" : d}`}><DomainIcon domain={d} size={14} /></span>)}
                        {data.pending.has(l.id) && <span className="pending" title={t("state_queued")}><IconUpload size={15} /></span>}
                      </span>
                    </button>
                    <button className="icon-btn" onClick={() => ws.openLearner(classId, l.id)} aria-label={`${t("notes")}: ${l.display_name}`}>
                      <IconNote size={20} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <TopicSheet open={topicOpen} onClose={() => setTopicOpen(false)} concepts={data.concepts}
        selected={data.topic?.code ?? null} onChoose={(c) => void chooseTopic(c)} />
    </div>
  );
}

function TopicSheet({ open, onClose, concepts, selected, onChoose }: {
  open: boolean; onClose: () => void; concepts: Concept[]; selected: string | null; onChoose: (c: Concept) => void;
}) {
  const { t, lang } = useI18n();
  const groups = useMemo(() => {
    const m = new Map<string, Concept[]>();
    for (const c of concepts) m.set(c.subject, [...(m.get(c.subject) ?? []), c]);
    return [...m.entries()];
  }, [concepts]);
  return (
    <Sheet open={open} onClose={onClose} title={<h2 id="topic-title">{t("choose_topic")}</h2>} labelledBy="topic-title">
      {groups.map(([subject, list]) => (
        <section key={subject} className="topic-group">
          <h3 className="group-title"><SubjectMark subject={subject} size={28} />{t(`subject_${subject}` as never)}</h3>
          <ul className="option-list" role="radiogroup">
            {list.map((c) => (
              <li key={c.code}>
                <button role="radio" aria-checked={selected === c.code} className="option" onClick={() => onChoose(c)}>
                  <span className="option-text">
                    <strong>{conceptTitle(c, lang)}</strong>
                    <span className="alt" lang={otherLang(lang)}>{conceptTitle(c, otherLang(lang))}</span>
                    <code>{c.code}</code>
                  </span>
                  <span className="radio" aria-hidden>{selected === c.code && <IconCheck size={16} />}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Sheet>
  );
}
