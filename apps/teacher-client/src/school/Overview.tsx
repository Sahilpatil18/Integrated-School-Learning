import { useEffect } from "react";
import { useI18n } from "../i18n";
import { DayBars, Meter } from "../ui/charts";
import { greetingKey } from "../ui/hooks";
import { IconAlert, IconChevron, IconFamily, IconNote, IconShield, IconShieldOff, IconSparkle, IconUsers } from "../ui/icons";
import { Empty, Ring, Skeleton } from "../ui/kit";
import { useRemote, useSchoolApi, type Overview as OverviewData } from "./api";
import type { SchoolCtx } from "./SchoolApp";
import { StaffPanel } from "./Staff";

export function Overview({ ctx, onSchool }: { ctx: SchoolCtx; onSchool: (name: string) => void }) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(ctx.session);
  const { data, error, reload } = useRemote(() => call<OverviewData>(`/v1/schools/${ctx.schoolId}/overview`, "school_planning"), [ctx.schoolId]);
  useEffect(() => { if (data) onSchool(data.school.name); }, [data, onSchool]);
  const locale = lang === "hi" ? "hi-IN" : "en-IN";
  const date = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const firstName = ctx.session.name.split(" ")[0];

  if (error) return <div className="page"><Empty icon={<IconAlert size={28} />} title={t("load_failed")}>{error.message}</Empty></div>;
  if (!data) return <div className="page"><Skeleton rows={4} height={120} /></div>;
  const T = data.totals;
  const pct = T.learners ? Math.round((T.consent_ok / T.learners) * 100) : 0;
  const today = new Date().toLocaleDateString("en-CA");

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{date}</p>
        <h1 className="display">{t(greetingKey())}, {firstName}</h1>
        <p className="muted small" style={{ marginTop: 4 }}>{data.school.name} · {data.school.district} · {data.academic_year}</p>
      </section>

      <section className="focus-card">
        <div className="focus-top">
          <div>
            <p className="focus-label">{t("consent_coverage")}</p>
            <h2 className="focus-title">{T.consent_missing > 0 ? t("consent_missing_n", { n: T.consent_missing }) : t("consent_all_done")}</h2>
            <p className="focus-sub">{t("consent_ok_of", { a: T.consent_ok, b: T.learners })}</p>
          </div>
          <Ring value={T.consent_ok} max={T.learners} size={64} stroke={6}><span className="ring-num">{pct}<small>%</small></span></Ring>
        </div>
        {T.consent_missing > 0 && (
          <button className="btn focus-btn btn-block" onClick={() => ctx.go("consent", data.classes.find((c) => c.consent_missing > 0)?.id)}>
            {t("open_register")} <IconChevron size={18} />
          </button>
        )}
      </section>

      <section className="stats">
        <div className="stat"><span className="stat-icon tone-learning"><IconUsers size={20} /></span>
          <span className="stat-value">{T.learners}</span><span className="stat-label">{t("st_learners", { n: T.classes })}</span></div>
        <div className="stat"><span className="stat-icon tone-participation"><IconNote size={20} /></span>
          <span className="stat-value">{T.notes_7d}</span><span className="stat-label">{t("notes_week")}</span></div>
        <div className="stat"><span className="stat-icon tone-language"><IconShield size={20} /></span>
          <span className="stat-value">{T.teachers}</span><span className="stat-label">{t("st_teachers")}</span></div>
      </section>

      <section className="panel">
        <header className="panel-head"><div><h2>{t("school_rhythm")}</h2><p className="muted small">{t("school_rhythm_sub")}</p></div></header>
        <DayBars data={data.notes_by_day.map((d) => ({ ...d, isToday: d.day === today }))} locale={locale}
          caption={t("school_rhythm")} unit={(n) => t("n_notes", { n })} height={88} />
      </section>

      <section className="panel">
        <header className="panel-head">
          <div><h2>{t("audit_family")}</h2><p className="muted small">{t("family_school_sub")}</p></div>
          <span className="mark tone-language" style={{ width: 40, height: 40 }}><IconFamily size={20} /></span>
        </header>
        <p className="big-figure"><strong>{T.family_updated_30d}</strong><span>/ {T.family_ok}</span></p>
        <ul className="mini-meters">
          {data.classes.map((c) => (
            <li key={c.id}>
              <span className="mini-label">{c.label}</span>
              <Meter value={c.family_updated_30d} max={c.family_ok || 1} />
              <span className="mini-val">{c.family_updated_30d}/{c.family_ok}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <header className="panel-head">
          <div><h2>{t("ov_steps")}</h2><p className="muted small">{t("ov_steps_sub")}</p></div>
          <span className="mark tone-learning" style={{ width: 40, height: 40 }}><IconSparkle size={20} /></span>
        </header>
        <div className="step-figures">
          <p className="big-figure"><strong>{T.steps_planned_30d}</strong><span>{t("ov_steps_planned")}</span></p>
          <p className="big-figure"><strong>{T.steps_done_30d}</strong><span>{t("ov_steps_done")}</span></p>
          <p className="big-figure"><strong>{T.steps_reviewed_30d}</strong><span>{t("ov_steps_reviewed")}</span></p>
        </div>
        <ul className="mini-meters">
          {data.classes.map((c) => (
            <li key={c.id}>
              <span className="mini-label">{c.label}</span>
              <Meter value={c.steps_done_30d} max={c.steps_planned_30d || 1} tone="ok" />
              <span className="mini-val">{c.steps_done_30d}/{c.steps_planned_30d}</span>
            </li>
          ))}
        </ul>
      </section>
      <h2 className="section-title">{t("classes_title")}</h2>
      <ul className="class-list">
        {data.classes.map((c, i) => (
          <li key={c.id} style={{ animationDelay: `${i * 50}ms` }}>
            <button className={`class-card accent-${i % 4}`} onClick={() => ctx.go("consent", c.id)}>
              <span className="class-card-top">
                <span className="class-badge">{c.label}</span>
                <span className="class-card-text">
                  <strong>{t("class_n", { n: c.label })}</strong>
                  <small>{c.teachers.length ? c.teachers.join(", ") : t("no_teacher")}</small>
                </span>
                <IconChevron size={18} />
              </span>
              <span className="class-facts">
                <span><strong>{c.learners}</strong><small>{t("learners_short")}</small></span>
                <span><strong>{c.notes_7d}</strong><small>{t("notes_7d_short")}</small></span>
                <span><strong>{c.noticed_7d}</strong><small>{t("noticed_7d_short")}</small></span>
              </span>
              <span className="class-meter">
                <Meter value={c.consent_ok} max={c.learners} tone={c.consent_missing ? "warn" : "ok"} />
                <small className={c.consent_missing ? "warn-text" : ""}>
                  {c.consent_missing ? <><IconShieldOff size={13} /> {t("consent_missing_n", { n: c.consent_missing })}</> : <><IconShield size={13} /> {t("consent_all_done")}</>}
                </small>
              </span>
              {!c.teachers.length && <span className="pill warn"><IconAlert size={14} />{t("no_teacher_hint")}</span>}
            </button>
          </li>
        ))}
      </ul>

      <StaffPanel ctx={ctx} onChanged={reload} />
      <p className="assurance"><IconShield size={16} /> {t("head_privacy")}</p>
    </div>
  );
}
