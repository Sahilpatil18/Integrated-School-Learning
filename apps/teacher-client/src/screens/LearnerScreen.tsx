import { consentState, NOTICE_LANGS, PURPOSES, RELATIONSHIPS } from "../consent";
import { conceptTitle, current } from "../data";
import { useI18n, type Key } from "../i18n";
import type { Concept, FamilyShare, Observation } from "../offline/db";
import { AreaBars } from "../ui/charts";
import { timeOf, todayPrefix, useLoad } from "../ui/hooks";
import { IconChat, IconChevron, IconFamily, IconHistory, IconLock, IconMapPin, IconNote, IconPencil, IconPlus, IconShield, IconShieldOff } from "../ui/icons";
import { Avatar, DomainMark, Empty, Skeleton, StatePill } from "../ui/kit";
import { CONTEXTS, DOMAINS, label, noticedLabel } from "../vocab";
import type { WS } from "../ws";

const LANG_NAMES: Record<string, string> = { mr: "मराठी", hi: "हिन्दी", en: "English" };

export function LearnerScreen({ ws, classId, learnerId }: { ws: WS; classId: string; learnerId: string }) {
  const { t, lang } = useI18n();
  const data = useLoad(async () => {
    const learner = await ws.db.get("learners", learnerId);
    const obs = (await ws.db.getAllFromIndex("observations", "by_learner", learnerId)).sort((a, b) => b.observed_at.localeCompare(a.observed_at));
    const replaced = new Set(obs.map((o) => o.supersedes_id).filter(Boolean) as string[]);
    const concepts = new Map((await ws.db.getAll("concepts")).map((c) => [c.code, c]));
    const ledger = await ws.db.getAllFromIndex("consents", "by_learner", learnerId);
    const shares = (await ws.db.getAllFromIndex("shares", "by_learner", learnerId)).sort((a, b) => b.shared_at.localeCompare(a.shared_at));
    const byDay = new Map<string, Observation[]>();
    for (const o of obs) byDay.set(o.observed_at.slice(0, 10), [...(byDay.get(o.observed_at.slice(0, 10)) ?? []), o]);
    const counts = new Map<string, number>();
    for (const o of current(obs)) counts.set(o.domain, (counts.get(o.domain) ?? 0) + 1);
    return { learner, obs, replaced, concepts, ledger, shares, byDay: [...byDay.entries()], counts };
  }, [ws.rev, learnerId]);

  if (!data) return <div className="page"><Skeleton rows={4} height={96} /></div>;
  const fmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { weekday: "short", day: "numeric", month: "short" });
  const dfmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
  const state = consentState(data.ledger);
  const canNote = state.get("instruction")?.action === "grant";
  const canShare = state.get("family_communication")?.action === "grant";
  const pendingSync = data.ledger.some((r) => r.sync_state === "queued");
  const lastGrant = [...state.values()].filter((r) => r.action === "grant").sort((a, b) => b.effective_at.localeCompare(a.effective_at))[0];
  const domainName = (d: string) => { const x = DOMAINS.find((y) => y.key === d); return x ? (lang === "en" && x.enShort ? x.enShort : x[lang]) : d; };
  const total = [...data.counts.values()].reduce((a, b) => a + b, 0);

  return (
    <div className="page">
      <section className="profile">
        <Avatar name={data.learner?.display_name ?? "?"} size={72} />
        <div className="profile-text">
          <h1 className="display sm">{data.learner?.display_name}</h1>
          <p className="muted">{data.learner?.local_id} · {t("n_notes", { n: total })}</p>
          {!!data.learner?.languages.length && (
            <div className="lang-tags" aria-label={t("languages")}>
              {data.learner.languages.map((l) => <span key={l} className="tag" lang={l}>{LANG_NAMES[l] ?? l}</span>)}
            </div>
          )}
        </div>
      </section>

      {canNote ? (
        <button className="btn btn-primary btn-lg btn-block" onClick={() => ws.record({ classId, learnerId })}>
          <IconPlus size={20} /> {t("new_note")}
        </button>
      ) : (
        <div className="gate">
          <span className="mark tone-warn" style={{ width: 44, height: 44 }}><IconShieldOff size={22} /></span>
          <div>
            <strong>{t("consent_needed_title")}</strong>
            <p className="muted small">{t("consent_needed_body")}</p>
          </div>
          <button className="btn btn-primary btn-block" onClick={() => ws.consent({ classId, learnerId })}>
            <IconShield size={20} /> {t("record_consent")}
          </button>
        </div>
      )}

      <section className="panel consent-card">
        <header className="panel-head">
          <div>
            <h2>{t("family_consent")}</h2>
            <p className="muted small">
              {lastGrant
                ? t("consent_by", { who: lastGrant.granted_by, rel: RELATIONSHIPS.find((r) => r.key === lastGrant.relationship)?.[lang] ?? lastGrant.relationship, date: dfmt.format(new Date(lastGrant.effective_at)) })
                : t("consent_none_yet")}
            </p>
          </div>
          {pendingSync && <span className="pill warn">{t("state_queued")}</span>}
        </header>
        <ul className="perm-status">
          {PURPOSES.map((p) => {
            const row = state.get(p.key);
            const on = row?.action === "grant";
            const withdrawn = row?.action === "revoke";
            return (
              <li key={p.key}>
                <span className={`mark ${on ? "tone-ok" : withdrawn ? "tone-warn" : "tone-muted"}`} style={{ width: 30, height: 30 }}>
                  {on ? <IconShield size={16} /> : p.separate && !row ? <IconLock size={15} /> : <IconShieldOff size={16} />}
                </span>
                <span className="perm-status-name">{p[lang]}</span>
                <span className={`perm-status-val ${on ? "ok" : withdrawn ? "warn" : ""}`}>
                  {on ? t("consent_given") : withdrawn ? t("consent_withdrawn") : p.separate ? t("consent_off") : t("consent_not_given")}
                </span>
              </li>
            );
          })}
        </ul>
        <button className="text-btn panel-action" onClick={() => ws.consent({ classId, learnerId })}>
          {t("update_consent")} <IconChevron size={16} />
        </button>
      </section>

      <FamilyPanel shares={data.shares} canShare={canShare} onShare={() => ws.share({ classId, learnerId })} />

      {total > 0 && (
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>{t("notes_by_area")}</h2>
              <p className="muted small">{t("notes_by_area_sub")}</p>
            </div>
          </header>
          <AreaBars rows={DOMAINS.map((d) => ({ domain: d.key, count: data.counts.get(d.key) ?? 0 }))}
            label={domainName} valueLabel={(n) => (n === 0 ? t("none_yet") : String(n))} />
        </section>
      )}

      {data.obs.length === 0 ? (
        <Empty icon={<IconNote size={28} />}>{t("no_notes")}</Empty>
      ) : (
        data.byDay.map(([day, list]) => (
          <section key={day} className="day">
            <h2 className="day-title">{day === todayPrefix() ? t("tab_today") : fmt.format(new Date(day + "T12:00:00"))}</h2>
            <ol className="timeline">
              {list.map((o) => (
                <NoteCard key={o.id} o={o} concept={data.concepts.get(o.concept_id)} replaced={data.replaced.has(o.id)}
                  onCorrect={() => ws.record({ classId, learnerId, supersedes: o })} />
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  );
}

function FamilyPanel({ shares, canShare, onShare }: { shares: FamilyShare[]; canShare: boolean; onShare: () => void }) {
  const { t, lang } = useI18n();
  const dfmt = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });
  const last = shares[0];
  const channel = (c: string) => t(`ch_${c}` as Key);
  return (
    <section className="panel family-card">
      <header className="panel-head">
        <div>
          <h2>{t("family_title")}</h2>
          <p className="muted small">
            {last ? t("family_last", { date: dfmt.format(new Date(last.shared_at)), channel: channel(last.channel) }) : t("family_none")}
          </p>
        </div>
        <span className="mark tone-language" style={{ width: 40, height: 40 }}><IconFamily size={20} /></span>
      </header>
      {canShare ? (
        <button className="btn btn-tonal btn-block" onClick={onShare}><IconChat size={19} /> {t("family_share_btn")}</button>
      ) : (
        <p className="tip"><IconLock size={16} /> <span>{t("family_no_consent")}</span></p>
      )}
      {shares.length > 0 && (
        <details className="ledger share-history">
          <summary><IconHistory size={18} /> {t("family_history", { n: shares.length })}</summary>
          <ol>
            {shares.map((f) => (
              <li key={f.id}>
                <details className="share-item">
                  <summary>
                    <strong>{dfmt.format(new Date(f.shared_at))} · {channel(f.channel)}</strong>
                    <small>{NOTICE_LANGS.find((l) => l.key === f.language)?.label ?? f.language} · {t(`period_${f.period_days}` as Key) || ""}</small>
                    {f.sync_state === "queued" && <span className="pill warn">{t("state_queued")}</span>}
                    {f.sync_state === "rejected" && <span className="pill bad">{t("state_rejected")}</span>}
                  </summary>
                  <div className="bubble" lang={f.language}>{f.message}</div>
                </details>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export function NoteCard({ o, concept, replaced, onCorrect, who, showDate }: {
  o: Observation; concept?: Concept; replaced?: boolean; onCorrect?: () => void; who?: React.ReactNode; showDate?: boolean;
}) {
  const { t, lang } = useI18n();
  const isToday = o.observed_at.startsWith(todayPrefix());
  const when = showDate && !isToday
    ? new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }).format(new Date(o.observed_at.slice(0, 10) + "T12:00:00")) + " · " + timeOf(o.observed_at)
    : timeOf(o.observed_at);
  return (
    <li className={`note ${replaced ? "is-replaced" : ""}`}>
      <DomainMark domain={o.domain} size={38} />
      <div className="note-body">
        {who}
        <div className="note-top">
          <strong>{noticedLabel(o.domain, o.noticed, lang)}</strong>
          <time>{when}</time>
        </div>
        <div className="note-meta">
          {concept && <span>{conceptTitle(concept, lang)}</span>}
          {o.context && <span><IconMapPin size={13} /> {label(CONTEXTS, o.context, lang)}</span>}
        </div>
        {o.note && <p className="note-text">{o.note}</p>}
        <div className="note-foot">
          {replaced ? <span className="pill muted">{t("corrected")}</span> : <StatePill o={o} />}
          {onCorrect && !replaced && (
            <button className="text-btn" onClick={onCorrect}><IconPencil size={15} /> {t("correct")}</button>
          )}
        </div>
      </div>
    </li>
  );
}
