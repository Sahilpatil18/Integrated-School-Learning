// District workspace: online only, counts only. The server applies the rules
// (planning consent, small numbers withheld); this screen never sees a child.
import { useState } from "react";
import { relativeTime, useI18n } from "../i18n";
import { AccountSheet, applyTheme, type Theme } from "../screens/AccountSheet";
import { BrandMark } from "../screens/parts";
import { useSchoolApi, useRemote } from "../school/api";
import { AreaBars, DayBars, Meter } from "../ui/charts";
import { greetingKey } from "../ui/hooks";
import { IconAlert, IconChart, IconFamily, IconLock, IconSchool, IconShield, IconUsers } from "../ui/icons";
import { Avatar, Empty, Ring, Skeleton } from "../ui/kit";
import { DOMAINS } from "../vocab";
import type { Session } from "../ws";

type N = number | null;   // null = withheld (fewer than the small-cell threshold)
interface SchoolRow {
  id: string; name: string; medium: string; classes: number; teachers: number; classes_without_teacher: number;
  learners: N; planning_ok: N; noticed_30d: N; noticed_pct: N; notes_30d: N; family_updated_30d: N;
  instruction_pct: N; last_activity: string | null;
}
interface District {
  academic_year: string; small_cell: number;
  totals: { schools: number; classes: number; teachers: number; classes_without_teacher: number; learners: N;
    planning_ok: N; noticed_30d: N; noticed_pct: N; notes_30d: N; family_updated_30d: N; instruction_pct: N; planning_pct: N };
  schools: SchoolRow[];
  notes_by_week: { week_end: string; count: N }[];
  domains: { domain: string; count: N }[];
}

const MEDIUM: Record<string, string> = { mr: "मराठी", hi: "हिन्दी", en: "English" };

export function DistrictApp({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(session);
  const { data, error } = useRemote(() => call<District>("/v1/district/overview", "district_planning"), []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem("isl.theme") as Theme) || "system");
  const locale = lang === "hi" ? "hi-IN" : "en-IN";
  const date = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const short = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const lt = (n: number) => t("district_withheld", { n });
  const show = (v: N, n: number) => (v === null ? `<${n}` : String(v));
  const domainName = (d: string) => { const x = DOMAINS.find((y) => y.key === d); return x ? (lang === "en" && x.enShort ? x.enShort : x[lang]) : d; };

  return (
    <div className="shell">
      <header className="topbar">
        <BrandMark compact />
        <div className="topbar-title"><span className="school">{t("district_title")}</span></div>
        <button className="avatar-btn" onClick={() => setAccountOpen(true)} aria-label={t("account")}>
          <Avatar name={session.name} size={34} />
        </button>
      </header>

      <main className="content no-tabbar">
        <div className="page">
          <section className="hello">
            <p className="overline">{date}</p>
            <h1 className="display">{t(greetingKey())}</h1>
            <p className="muted small" style={{ marginTop: 4 }}>{t("district_title")} · Demo District · {data?.academic_year ?? ""}</p>
          </section>

          {error ? <Empty icon={<IconAlert size={28} />} title={t("load_failed")}>{error.message}</Empty>
            : !data ? <Skeleton rows={4} height={120} />
            : (() => {
              const T = data.totals, k = data.small_cell;
              return (
                <>
                  <section className="focus-card">
                    <div className="focus-top">
                      <div>
                        <p className="focus-label">{t("district_noticed")}</p>
                        <h2 className="focus-title">{T.noticed_pct === null ? `<${k}` : `${T.noticed_pct}%`}</h2>
                        <p className="focus-sub">{t("district_noticed_sub")}</p>
                      </div>
                      <Ring value={T.noticed_pct ?? 0} max={100} size={64} stroke={6}>
                        <span className="ring-num">{T.noticed_pct ?? "–"}<small>%</small></span>
                      </Ring>
                    </div>
                  </section>

                  <section className="stats">
                    <div className="stat"><span className="stat-icon tone-learning"><IconSchool size={20} /></span>
                      <span className="stat-value">{T.schools}</span><span className="stat-label">{t("district_schools")}</span></div>
                    <div className="stat"><span className="stat-icon tone-participation"><IconChart size={20} /></span>
                      <span className="stat-value">{T.classes}</span><span className="stat-label">{t("district_classes")}</span></div>
                    <div className="stat"><span className="stat-icon tone-language"><IconUsers size={20} /></span>
                      <span className="stat-value">{T.teachers}</span><span className="stat-label">{t("district_teachers")}</span></div>
                  </section>

                  {T.classes_without_teacher > 0 && (
                    <div className="todo todo-static">
                      <span className="mark tone-warn" style={{ width: 40, height: 40 }}><IconAlert size={20} /></span>
                      <span className="todo-text"><strong>{t("district_unstaffed", { n: T.classes_without_teacher })}</strong><small>{t("district_unstaffed_sub")}</small></span>
                    </div>
                  )}

                  <section className="panel">
                    <header className="panel-head"><div><h2>{t("district_weeks")}</h2><p className="muted small">{t("district_weeks_sub")}</p></div></header>
                    <DayBars height={96} locale={locale} caption={t("district_weeks")} withheldLabel={lt(k)}
                      unit={(n) => t("n_notes", { n })}
                      fmtLong={(d) => t("district_week_to", { date: short.format(new Date(d + "T12:00:00")) })}
                      fmtShort={(d) => short.format(new Date(d + "T12:00:00")).split(" ")[0]}
                      data={data.notes_by_week.map((w, i) => ({ day: w.week_end, count: w.count ?? 0, withheld: w.count === null,
                        isToday: i === data.notes_by_week.length - 1 }))} />
                  </section>

                  <section className="panel">
                    <header className="panel-head"><div><h2>{t("district_areas")}</h2><p className="muted small">{t("district_areas_sub")}</p></div></header>
                    <AreaBars rows={data.domains} label={domainName} withheldLabel={`<${k}`}
                      valueLabel={(n) => (n === 0 ? t("none_yet") : String(n))} />
                  </section>

                  <h2 className="section-title">{t("district_schools")}</h2>
                  <ul className="class-list">
                    {data.schools.map((sc, i) => (
                      <li key={sc.id} style={{ animationDelay: `${i * 50}ms` }}>
                        <article className={`class-card school-card accent-${i % 4}`}>
                          <span className="class-card-top">
                            <span className="class-badge"><IconSchool size={24} /></span>
                            <span className="class-card-text">
                              <strong>{sc.name}</strong>
                              <small>{t("district_medium", { m: MEDIUM[sc.medium] ?? sc.medium })} · {sc.last_activity ? t("district_last_active", { when: relativeTime(sc.last_activity, t) }) : t("staff_never")}</small>
                            </span>
                          </span>
                          <span className="class-facts">
                            <span><strong>{show(sc.learners, k)}</strong><small>{t("learners_short")}</small></span>
                            <span><strong>{sc.classes}</strong><small>{t("district_classes")}</small></span>
                            <span><strong>{sc.teachers}</strong><small>{t("district_teachers")}</small></span>
                          </span>
                          <ul className="mini-meters school-meters">
                            <li>
                              <span className="mini-label"><IconChart size={16} /></span>
                              <span className="mini-text">{t("district_school_noticed")}<Meter value={sc.noticed_pct ?? 0} max={100} /></span>
                              <span className="mini-val">{sc.noticed_pct === null ? `<${k}` : `${sc.noticed_pct}%`}</span>
                            </li>
                            <li>
                              <span className="mini-label"><IconShield size={16} /></span>
                              <span className="mini-text">{t("district_school_consent")}<Meter value={sc.instruction_pct ?? 0} max={100} tone={(sc.instruction_pct ?? 0) >= 90 ? "ok" : "warn"} /></span>
                              <span className="mini-val">{sc.instruction_pct === null ? `<${k}` : `${sc.instruction_pct}%`}</span>
                            </li>
                            <li>
                              <span className="mini-label"><IconFamily size={16} /></span>
                              <span className="mini-text">{t("district_school_family")}</span>
                              <span className="mini-val">{show(sc.family_updated_30d, k)}</span>
                            </li>
                          </ul>
                          {sc.classes_without_teacher > 0 && (
                            <span className="pill warn"><IconAlert size={14} />{t("district_unstaffed", { n: sc.classes_without_teacher })}</span>
                          )}
                        </article>
                      </li>
                    ))}
                  </ul>
                  <p className="assurance"><IconLock size={16} /> {t("district_privacy", { n: k })}</p>
                </>
              );
            })()}
        </div>
      </main>

      <AccountSheet name={session.name} schoolName={t("district_title")} canRemove={false} open={accountOpen}
        onClose={() => setAccountOpen(false)} theme={theme}
        setTheme={(v) => { applyTheme(v); setThemeState(v); }} onSignOut={() => { setAccountOpen(false); onSignOut(); }} />
    </div>
  );
}
