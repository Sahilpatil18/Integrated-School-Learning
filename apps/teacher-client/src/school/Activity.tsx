import { useState } from "react";
import { relativeTime, useI18n, type Key } from "../i18n";
import { IconActivity, IconAlert, IconDevice, IconFamily, IconFile, IconHistory, IconNote, IconShield, IconShieldOff, IconSparkle, IconTrash, IconUsers } from "../ui/icons";
import { Empty, Skeleton } from "../ui/kit";
import { useRemote, useSchoolApi, type AuditItem } from "./api";
import type { SchoolCtx } from "./SchoolApp";

type Kind = "all" | "notes" | "consent" | "family" | "roster" | "audit";
const PAGE = 15;

const ACTION: Record<string, { key: Key; icon: typeof IconNote; tone: string }> = {
  "observation.create": { key: "act_obs_create", icon: IconNote, tone: "learning" },
  "observation.supersede": { key: "act_obs_supersede", icon: IconNote, tone: "warn" },
  "consent.grant": { key: "act_consent_grant", icon: IconShield, tone: "ok" },
  "consent.revoke": { key: "act_consent_revoke", icon: IconShieldOff, tone: "warn" },
  "consent.read": { key: "act_consent_read", icon: IconShield, tone: "muted" },
  "roster.import": { key: "act_roster_import", icon: IconUsers, tone: "participation" },
  "roster.export": { key: "act_roster_export", icon: IconUsers, tone: "muted" },
  "roster.read": { key: "act_roster_read", icon: IconUsers, tone: "muted" },
  "audit.read": { key: "act_audit_read", icon: IconHistory, tone: "muted" },
  "family.share": { key: "act_family_share", icon: IconFamily, tone: "language" },
  "staff.assign": { key: "act_staff_assign", icon: IconUsers, tone: "participation" },
  "staff.unassign": { key: "act_staff_unassign", icon: IconUsers, tone: "warn" },
  "dsr.create": { key: "act_dsr_create", icon: IconFile, tone: "language" },
  "dsr.export": { key: "act_dsr_export", icon: IconFile, tone: "warn" },
  "dsr.erase": { key: "act_dsr_erase", icon: IconTrash, tone: "bad" },
  "dsr.close": { key: "act_dsr_close", icon: IconFile, tone: "ok" },
  "dsr.decline": { key: "act_dsr_decline", icon: IconFile, tone: "muted" },
  "nextstep.accept": { key: "act_nextstep_accept", icon: IconSparkle, tone: "learning" },
  "nextstep.edit": { key: "act_nextstep_edit", icon: IconSparkle, tone: "learning" },
  "nextstep.reject": { key: "act_nextstep_reject", icon: IconSparkle, tone: "muted" },
  "nextstep.done": { key: "act_nextstep_done", icon: IconSparkle, tone: "ok" },
  "nextstep.dropped": { key: "act_nextstep_dropped", icon: IconSparkle, tone: "muted" },
};

export function Activity({ ctx }: { ctx: SchoolCtx }) {
  const { t } = useI18n();
  const call = useSchoolApi(ctx.session);
  const [kind, setKind] = useState<Kind>("all");
  const [shown, setShown] = useState(PAGE);
  const { data, error } = useRemote(
    () => call<{ items: AuditItem[]; counts: Record<string, number> }>(
      `/v1/schools/${ctx.schoolId}/audit?limit=80${kind === "all" ? "" : `&kind=${kind}`}`, "school_administration"),
    [kind]);
  const c = data?.counts ?? {};
  const sum = (prefix: string) => Object.entries(c).filter(([k]) => k.startsWith(prefix)).reduce((a, [, v]) => a + v, 0);

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{t("st_activity")}</p>
        <h1 className="display">{t("audit_title")}</h1>
        <p className="muted small" style={{ marginTop: 4 }}>{t("audit_sub")}</p>
      </section>

      <section className="stats stats-2">
        <div className="stat"><span className="stat-icon tone-learning"><IconNote size={20} /></span>
          <span className="stat-value">{sum("observation.")}</span><span className="stat-label">{t("audit_notes")}</span></div>
        <div className="stat"><span className="stat-icon tone-ok"><IconShield size={20} /></span>
          <span className="stat-value">{sum("consent.grant") + sum("consent.revoke")}</span><span className="stat-label">{t("audit_consent")}</span></div>
        <div className="stat"><span className="stat-icon tone-language"><IconFamily size={20} /></span>
          <span className="stat-value">{sum("family.")}</span><span className="stat-label">{t("audit_family")}</span></div>
        <div className="stat"><span className="stat-icon tone-participation"><IconHistory size={20} /></span>
          <span className="stat-value">{sum("audit.") + sum("consent.read") + sum("roster.")}</span><span className="stat-label">{t("audit_access")}</span></div>
      </section>

      <div className="seg activity-seg" role="radiogroup" aria-label="Filter">
        {(["all", "notes", "consent", "family", "roster", "audit"] as Kind[]).map((k) => (
          <button key={k} role="radio" aria-checked={kind === k} className="seg-item" onClick={() => { setKind(k); setShown(PAGE); }}>{t(`audit_f_${k}` as Key)}</button>
        ))}
      </div>

      {error ? <Empty icon={<IconAlert size={28} />} title={t("load_failed")}>{error.message}</Empty>
        : !data ? <Skeleton rows={6} height={72} />
        : data.items.length === 0 ? <Empty icon={<IconActivity size={28} />}>{t("audit_empty")}</Empty>
        : (
          <>
          <ol className="audit-list">
            {data.items.slice(0, shown).map((a) => {
              const meta = ACTION[a.action] ?? { key: "act_other" as Key, icon: IconActivity, tone: "muted" };
              const Icon = meta.icon;
              return (
                <li key={a.id} className="audit-row">
                  <span className={`mark tone-${meta.tone}`} style={{ width: 38, height: 38 }}><Icon size={19} /></span>
                  <div className="audit-body">
                    <p><strong>{a.actor_name}</strong> {t(meta.key)}</p>
                    <p className="audit-meta">
                      <span className="tag">{t(`purpose_${a.purpose}` as Key)}</span>
                      {a.device_id && <span><IconDevice size={13} /> {a.device_id}</span>}
                      <time dateTime={a.at}>{relativeTime(a.at, t)}</time>
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          {data.items.length > shown && (
            <button className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={() => setShown((s) => s + PAGE)}>
              {t("show_more", { n: Math.min(PAGE, data.items.length - shown) })}
            </button>
          )}
          </>
        )}
      <p className="assurance"><IconHistory size={16} /> {t("audit_assurance")}</p>
    </div>
  );
}
