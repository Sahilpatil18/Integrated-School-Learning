import { classSummaries, conceptTitle, dashboard } from "../data";
import { useI18n } from "../i18n";
import { AreaBars, DayBars, Meter } from "../ui/charts";
import { greetingKey, useLoad } from "../ui/hooks";
import {
  IconAlert, IconChevron, IconCloudOff, IconFamily, IconNote, IconSchool, IconShieldOff, IconSparkle, IconUpload,
} from "../ui/icons";
import { Empty, Ring, Skeleton, SubjectMark } from "../ui/kit";
import { DOMAINS } from "../vocab";
import type { WS } from "../ws";
import { NoteCard } from "./LearnerScreen";
import { suggestionCounts } from "../respond";

export function Home({ ws }: { ws: WS }) {
  const { t, lang } = useI18n();
  const data = useLoad(() => classSummaries(ws.db, ws.ctx?.classes ?? []), [ws.rev]);
  const dash = useLoad(() => dashboard(ws.db, ws.session.userId), [ws.rev]);
  const steps = useLoad(() => suggestionCounts(ws.db), [ws.rev]);
  const stepClass = steps?.[0] && data?.find((c) => c.id === steps[0].classId);
  const firstName = ws.session.name.split(" ")[0];
  const locale = lang === "hi" ? "hi-IN" : "en-IN";
  const date = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  const notes = data?.reduce((a, c) => a + c.notesToday, 0) ?? 0;
  const noticed = data?.reduce((a, c) => a + c.noticedToday, 0) ?? 0;
  const total = data?.reduce((a, c) => a + c.learners, 0) ?? 0;
  const left = total - noticed;
  // Continue where the most learners are still waiting to be noticed.
  const focus = data?.slice().sort((a, b) => (b.learners - b.noticedToday) - (a.learners - a.noticedToday))[0];
  const consentClass = data?.find((c) => c.consentMissing > 0);
  const domainName = (d: string) => { const x = DOMAINS.find((y) => y.key === d); return x ? (lang === "en" && x.enShort ? x.enShort : x[lang]) : d; };
  const quiet = dash && dash.weekTotal > 0 ? [...dash.domains].sort((a, b) => a.count - b.count)[0] : null;
  const loud = dash ? Math.max(...dash.domains.map((d) => d.count)) : 0;

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{date}</p>
        <h1 className="display">{t(greetingKey())}, {firstName}</h1>
      </section>

      {data && total > 0 && focus && (
        <section className="focus-card">
          <div className="focus-top">
            <div>
              <p className="focus-label">{t("focus_label")}</p>
              <h2 className="focus-title">{left > 0 ? t("focus_left", { n: left }) : t("focus_done")}</h2>
              <p className="focus-sub">{t("coverage", { a: noticed, b: total })}</p>
            </div>
            <Ring value={noticed} max={total} size={64} stroke={6}>
              <span className="ring-num">{total ? Math.round((noticed / total) * 100) : 0}<small>%</small></span>
            </Ring>
          </div>
          <button className="btn focus-btn btn-block" onClick={() => ws.openClass(focus.id)}>
            {t("focus_continue", { c: `${focus.grade}${focus.section}` })} <IconChevron size={18} />
          </button>
        </section>
      )}

      <section className="stats" aria-label={t("notes_today")}>
        <div className="stat">
          <span className="stat-icon tone-learning"><IconNote size={20} /></span>
          <span className="stat-value">{notes}</span>
          <span className="stat-label">{t("notes_today")}</span>
        </div>
        <div className="stat">
          <span className="stat-icon tone-participation"><IconSparkle size={20} /></span>
          <span className="stat-value">{dash?.weekTotal ?? "–"}</span>
          <span className="stat-label">{t("notes_week")}</span>
        </div>
        <div className="stat">
          <span className={`stat-icon ${ws.status.queued ? "tone-warn" : "tone-ok"}`}>
            {ws.status.online ? <IconUpload size={20} /> : <IconCloudOff size={20} />}
          </span>
          <span className="stat-value">{ws.status.queued}</span>
          <span className="stat-label">{t("waiting")}</span>
        </div>
      </section>

      {(!!dash?.consentMissing || ws.status.rejected > 0 || !!dash?.familyDue.count || !!stepClass) && (
        <section aria-label={t("needs_attention")}>
          <h2 className="section-title">{t("needs_attention")}</h2>
          <ul className="todo-list">
            {stepClass && steps?.[0] && (
              <li>
                <button className="todo" onClick={() => ws.openClass(stepClass.id)}>
                  <span className="mark tone-learning" style={{ width: 40, height: 40 }}><IconSparkle size={20} /></span>
                  <span className="todo-text"><strong>{steps[0].count === 1 ? t("ns_home_todo_one", { c: `${stepClass.grade}${stepClass.section}` }) : t("ns_home_todo", { n: steps[0].count, c: `${stepClass.grade}${stepClass.section}` })}</strong><small>{t("ns_home_todo_sub")}</small></span>
                  <IconChevron size={18} />
                </button>
              </li>
            )}
            {!!dash?.consentMissing && consentClass && (
              <li>
                <button className="todo" onClick={() => ws.openClass(consentClass.id)}>
                  <span className="mark tone-warn" style={{ width: 40, height: 40 }}><IconShieldOff size={20} /></span>
                  <span className="todo-text"><strong>{t("todo_consent", { n: dash.consentMissing })}</strong><small>{t("todo_consent_sub")}</small></span>
                  <IconChevron size={18} />
                </button>
              </li>
            )}
            {!!dash?.familyDue.count && dash.familyDue.first && (
              <li>
                <button className="todo" onClick={() => ws.openLearner(dash.familyDue.first!.classId, dash.familyDue.first!.learnerId)}>
                  <span className="mark tone-language" style={{ width: 40, height: 40 }}><IconFamily size={20} /></span>
                  <span className="todo-text"><strong>{t("family_due", { n: dash.familyDue.count })}</strong><small>{t("family_due_sub")}</small></span>
                  <IconChevron size={18} />
                </button>
              </li>
            )}
            {ws.status.rejected > 0 && (
              <li>
                <button className="todo" onClick={() => ws.openTab("sync")}>
                  <span className="mark tone-bad" style={{ width: 40, height: 40 }}><IconAlert size={20} /></span>
                  <span className="todo-text"><strong>{t("todo_rejected", { n: ws.status.rejected })}</strong><small>{t("todo_rejected_sub")}</small></span>
                  <IconChevron size={18} />
                </button>
              </li>
            )}
          </ul>
        </section>
      )}

      <h2 className="section-title">{t("my_classes")}</h2>
      {!data ? <Skeleton rows={2} height={132} /> : data.length === 0 ? (
        <Empty icon={<IconSchool size={28} />} title={t("no_class_title")}>{t("no_class_body")}</Empty>
      ) : (
        <ul className="class-list">
          {data.map((c, i) => (
            <li key={c.id} style={{ animationDelay: `${i * 50}ms` }}>
              <button className={`class-card accent-${i % 4}`} onClick={() => ws.openClass(c.id)}>
                <span className="class-card-top">
                  <span className="class-badge">{c.grade}{c.section}</span>
                  <span className="class-card-text">
                    <strong>{t("class_n", { n: `${c.grade}${c.section}` })}</strong>
                    <small>{c.learners ? t("learners_n", { n: c.learners }) : t("not_downloaded")} · {c.academic_year}</small>
                  </span>
                  <span className="class-count"><strong>{c.noticedToday}</strong><small>/{c.learners}</small></span>
                </span>
                <span className="class-meter">
                  <Meter value={c.noticedToday} max={c.learners} />
                  <small>{t("noticed_today")}</small>
                </span>
                <span className="class-card-bottom">
                  {c.topic ? (
                    <span className="topic-chip"><SubjectMark subject={c.topic.subject} size={22} />{conceptTitle(c.topic, lang)}</span>
                  ) : (
                    <span className="topic-chip muted">{t("choose_topic")}</span>
                  )}
                  {c.consentMissing > 0 && <span className="pill warn"><IconShieldOff size={14} />{c.consentMissing}</span>}
                  <IconChevron size={18} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {dash && !!data?.length && (
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>{t("week_title")}</h2>
              <p className="muted small">{t("week_sub", { n: dash.weekTotal, k: dash.weekLearners })}</p>
            </div>
          </header>
          <DayBars data={dash.week} locale={locale} caption={t("week_title")} unit={(n) => t("n_notes", { n })} />
        </section>
      )}

      {dash && !!data?.length && (
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>{t("balance_title")}</h2>
              <p className="muted small">{t("balance_sub")}</p>
            </div>
          </header>
          <AreaBars rows={dash.domains} label={domainName} valueLabel={(n) => (n === 0 ? t("none_yet") : String(n))} />
          {quiet && loud > 0 && quiet.count < loud / 5 && (
            <p className="tip"><IconSparkle size={18} /><span>{t(`tip_${quiet.domain}` as never, { area: domainName(quiet.domain) })}</span></p>
          )}
        </section>
      )}

      {dash && dash.recent.length > 0 && (
        <section>
          <div className="section-row">
            <h2 className="section-title">{t("recent_notes")}</h2>
            <button className="text-btn" onClick={() => ws.openTab("today")}>{t("see_today")}</button>
          </div>
          <ol className="timeline">
            {dash.recent.map(({ o, learner, cls, concept }) => (
              <NoteCard key={o.id} o={o} concept={concept} showDate
                who={learner && (
                  <button className="who" onClick={() => ws.openLearner(o.class_section_id, o.learner_id)}>
                    {learner.display_name}{cls && <span className="who-class">{cls.grade}{cls.section}</span>}
                  </button>
                )} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
