import { useMemo, useState } from "react";
import { PURPOSES } from "../consent";
import { useI18n } from "../i18n";
import type { ConsentRow } from "../offline/db";
import { ConsentSheet, type ConsentSubject } from "../screens/ConsentSheet";
import { Meter } from "../ui/charts";
import { IconAlert, IconChevron, IconSearch, IconShield, IconShieldOff } from "../ui/icons";
import { Avatar, Empty, Skeleton } from "../ui/kit";
import { useRemote, useSchoolApi, type ConsentNotice, type Overview, type RegisterItem } from "./api";
import type { SchoolCtx } from "./SchoolApp";

type Filter = "all" | "missing" | "partial";

export function Register({ ctx }: { ctx: SchoolCtx }) {
  const { t, lang } = useI18n();
  const call = useSchoolApi(ctx.session);
  const classes = useRemote(() => call<Overview>(`/v1/schools/${ctx.schoolId}/overview`, "school_planning"), [ctx.schoolId]);
  const notices = useRemote(() => call<{ items: Omit<ConsentNotice, "key">[] }>("/v1/consent/notices", "school_administration"), []);
  const [picked, setPicked] = useState<string | null>(ctx.classId);
  const classId = picked ?? classes.data?.classes[0]?.id ?? null;
  const reg = useRemote(
    () => (classId ? call<{ items: RegisterItem[] }>(`/v1/classes/${classId}/consent-register`, "school_administration") : Promise.resolve({ items: [] })),
    [classId]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [subject, setSubject] = useState<ConsentSubject | null>(null);
  const [ledger, setLedger] = useState<ConsentRow[]>([]);

  const items = reg.data?.items ?? [];
  const status = (x: RegisterItem) => !x.consent.instruction.active ? "missing"
    : PURPOSES.some((p) => x.consent[p.key].last?.action === "revoke") ? "partial" : "ok";
  const visible = useMemo(() => items.filter((x) => {
    const s = status(x);
    if (filter === "missing" && s !== "missing") return false;
    if (filter === "partial" && s !== "partial") return false;
    const n = q.trim().toLowerCase();
    return !n || x.display_name.toLowerCase().includes(n) || x.local_id.toLowerCase().includes(n);
  }), [items, q, filter]);
  const ok = items.filter((x) => x.consent.instruction.active).length;

  async function open(x: RegisterItem) {
    if (!classId) return;
    const r = await call<{ ledger: Omit<ConsentRow, "sync_state">[] }>(`/v1/learners/${x.id}/consent?class_id=${classId}`, "school_administration");
    setLedger(r.ledger.map((row) => ({ ...row, sync_state: "synced" as const })));
    setSubject({ id: x.id, display_name: x.display_name, local_id: x.local_id, classId });
  }

  if (classes.error) return <div className="page"><Empty icon={<IconAlert size={28} />} title={t("load_failed")}>{classes.error.message}</Empty></div>;

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{t("st_consent")}</p>
        <h1 className="display">{t("register_title")}</h1>
        <p className="muted small" style={{ marginTop: 4 }}>{t("register_sub")}</p>
      </section>

      {classes.data && (
        <div className="seg class-seg" role="radiogroup" aria-label={t("classes_title")}>
          {classes.data.classes.map((c) => (
            <button key={c.id} role="radio" aria-checked={classId === c.id} className="seg-item" onClick={() => setPicked(c.id)}>
              {c.label}{c.consent_missing > 0 && <span className="seg-count">{c.consent_missing}</span>}
            </button>
          ))}
        </div>
      )}

      {!reg.data ? <Skeleton rows={6} /> : (
        <>
          <section className="panel register-summary">
            <div className="summary-line">
              <strong>{ok}/{items.length}</strong>
              <span className="muted small">{t("register_ok")}</span>
            </div>
            <Meter value={ok} max={items.length} tone={ok === items.length ? "ok" : "warn"} />
          </section>

          <div className="toolbar">
            <label className="search">
              <IconSearch size={19} />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search_learners")} aria-label={t("search_learners")} />
            </label>
            <div className="seg" role="radiogroup" aria-label="Filter">
              {(["all", "missing", "partial"] as Filter[]).map((f) => (
                <button key={f} role="radio" aria-checked={filter === f} className="seg-item" onClick={() => setFilter(f)}>
                  {t(f === "all" ? "filter_all" : f === "missing" ? "filter_missing" : "filter_partial")}
                </button>
              ))}
            </div>
          </div>

          {visible.length === 0 ? <Empty icon={<IconShield size={28} />}>{t("everyone_consented")}</Empty> : (
            <ul className="roster">
              {visible.map((x) => {
                const s = status(x);
                return (
                  <li key={x.id} className="roster-row">
                    <button className="roster-main" onClick={() => void open(x)}>
                      <Avatar name={x.display_name} size={46} />
                      <span className="roster-text">
                        <strong>{x.display_name}</strong>
                        <small>{x.local_id}</small>
                        <span className="purpose-dots" aria-label={PURPOSES.map((p) => `${p[lang]}: ${x.consent[p.key].active ? t("consent_given") : t("consent_not_given")}`).join("; ")}>
                          {PURPOSES.map((p) => (
                            <span key={p.key} className={`pdot ${x.consent[p.key].active ? "on" : x.consent[p.key].last?.action === "revoke" ? "off" : ""}`} aria-hidden>
                              {x.consent[p.key].active ? <IconShield size={12} /> : <IconShieldOff size={12} />}
                            </span>
                          ))}
                        </span>
                      </span>
                      <span className={`pill ${s === "ok" ? "ok" : s === "missing" ? "warn" : "muted"}`}>
                        {s === "ok" ? <IconShield size={13} /> : <IconShieldOff size={13} />}
                        {t(s === "ok" ? "status_ok" : s === "missing" ? "status_missing" : "status_partial")}
                      </span>
                      <IconChevron size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ConsentSheet open={!!subject} subject={subject} ledger={ledger}
        notices={(notices.data?.items ?? []).map((n) => ({ ...n, key: `${n.version}:${n.language}` }))}
        onClose={() => setSubject(null)}
        onSubmit={async (rows) => {
          for (const r of rows) {
            const { class_section_id, ...rest } = r;
            const body = JSON.stringify({ ...rest, class_section_id });
            const path = r.action === "grant" ? "/v1/consent" : `/v1/consent/${r.revokes_id}/revoke`;
            await call(path, "school_administration", { method: "POST", body, headers: { "Idempotency-Key": r.id } });
          }
          ctx.toast(t("consent_saved_server"));
          setSubject(null);
          reg.reload();
        }} />
    </div>
  );
}
