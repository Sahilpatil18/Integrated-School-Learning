import { relativeTime, useI18n } from "../i18n";
import { deviceId } from "../offline/api";
import { useLoad } from "../ui/hooks";
import { PURPOSES } from "../consent";
import { IconAlert, IconCloudCheck, IconCloudOff, IconDevice, IconRefresh, IconShield, IconShieldOff, IconTrash, IconUpload } from "../ui/icons";
import { DomainMark } from "../ui/kit";
import { noticedLabel } from "../vocab";
import type { WS } from "../ws";

export function SyncScreen({ ws }: { ws: WS }) {
  const { t, lang } = useI18n();
  const s = ws.status;
  const rejected = useLoad(() => ws.db.getAllFromIndex("observations", "by_state", "rejected"), [ws.rev]);
  const rejectedConsent = useLoad(() => ws.db.getAllFromIndex("consents", "by_state", "rejected"), [ws.rev]);
  const rejectedShares = useLoad(() => ws.db.getAllFromIndex("shares", "by_state", "rejected"), [ws.rev]);
  const rejectedSteps = useLoad(async () => [
    ...(await ws.db.getAllFromIndex("steps", "by_state", "rejected")).map((s) => ({ store: "steps" as const, id: s.id, text: s.final_text ?? s.suggested_text, detail: s.reject_detail ?? s.reject_code })),
    ...(await ws.db.getAllFromIndex("step_events", "by_state", "rejected")).map((e) => ({ store: "step_events" as const, id: e.id, text: e.to_status, detail: e.reject_detail ?? e.reject_code })),
  ], [ws.rev]);
  const learners = useLoad(async () => new Map((await ws.db.getAll("learners")).map((l) => [l.id, l])), [ws.rev]);

  let tone = "ok", Icon = IconCloudCheck, headline = t("sync_all_good");
  if (s.authExpired) { tone = "bad"; Icon = IconAlert; headline = t("sync_auth"); }
  else if (s.queued > 0 && !s.online) { tone = "warn"; Icon = IconCloudOff; headline = t("sync_pending", { n: s.queued }); }
  else if (s.queued > 0) { tone = "warn"; Icon = IconUpload; headline = t("sync_pending", { n: s.queued }); }
  else if (!s.online) { tone = "muted"; Icon = IconCloudOff; headline = t("sync_offline"); }

  return (
    <div className="page">
      <section className="hello"><h1 className="display">{t("sync_title")}</h1></section>

      <section className={`sync-hero tone-${tone}`}>
        <span className={`sync-orb ${s.syncing ? "is-syncing" : ""}`}><Icon size={34} /></span>
        <p className="sync-headline">{headline}</p>
        <p className="muted small">{t("last_synced", { t: relativeTime(s.lastSyncAt, t) })}</p>
        <button className="btn btn-primary btn-lg btn-block" onClick={() => void ws.engine.syncNow()} disabled={s.syncing || s.authExpired}>
          <IconRefresh size={20} className={s.syncing ? "spin" : ""} />
          {s.syncing ? t("sending") : t("sync_now")}
        </button>
      </section>

      <div className="kv-grid">
        <div className="kv"><span className="kv-label">{t("waiting")}</span><span className="kv-value">{s.queued}</span></div>
        <div className="kv"><span className="kv-label">{t("needs_attention")}</span><span className={`kv-value ${s.rejected ? "bad" : ""}`}>{s.rejected}</span></div>
        <div className="kv"><span className="kv-label">{t("connection")}</span>
          <span className="kv-value kv-status"><span className={`live-dot ${s.online ? "on" : ""}`} aria-hidden="true" />{s.online ? t("online") : t("offline")}</span></div>
      </div>

      {!!rejectedConsent?.length && (
        <section>
          <h2 className="section-title"><IconShieldOff size={18} /> {t("consent_not_accepted")}</h2>
          <ul className="attention">
            {rejectedConsent.map((c) => (
              <li key={c.id} className="attention-row">
                <span className="mark tone-bad" style={{ width: 36, height: 36 }}><IconShieldOff size={18} /></span>
                <div className="attention-body">
                  <strong>{learners?.get(c.learner_id)?.display_name ?? ""} — {PURPOSES.find((p) => p.key === c.purpose_code)?.[lang]}</strong>
                  <p className="form-error small">{c.reject_detail ?? c.reject_code}</p>
                  <button className="btn btn-ghost btn-sm danger" onClick={async () => {
                    if (confirm(t("remove_confirm"))) { await ws.db.delete("consents", c.id); ws.bump(); await ws.engine.refreshCounts(); }
                  }}><IconTrash size={16} /> {t("remove")}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!rejectedShares?.length && (
        <section>
          <h2 className="section-title"><IconAlert size={18} /> {t("rejected_share")}</h2>
          <ul className="attention">
            {rejectedShares.map((f) => (
              <li key={f.id} className="attention-row">
                <span className="mark tone-bad" style={{ width: 36, height: 36 }}><IconAlert size={18} /></span>
                <div className="attention-body">
                  <strong>{learners?.get(f.learner_id)?.display_name ?? ""} — {t("rejected_share")}</strong>
                  <p className="form-error small">{f.reject_detail ?? f.reject_code}</p>
                  <button className="btn btn-ghost btn-sm danger" onClick={async () => {
                    if (confirm(t("remove_confirm"))) { await ws.db.delete("shares", f.id); ws.bump(); await ws.engine.refreshCounts(); }
                  }}><IconTrash size={16} /> {t("remove")}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!rejectedSteps?.length && (
        <section>
          <h2 className="section-title"><IconAlert size={18} /> {t("rejected_step")}</h2>
          <ul className="attention">
            {rejectedSteps.map((r) => (
              <li key={r.id} className="attention-row">
                <span className="mark tone-bad" style={{ width: 36, height: 36 }}><IconAlert size={18} /></span>
                <div className="attention-body">
                  <strong>{r.text}</strong>
                  <p className="form-error small">{r.detail}</p>
                  <button className="btn btn-ghost btn-sm danger" onClick={async () => {
                    if (confirm(t("remove_confirm"))) { await ws.db.delete(r.store, r.id); ws.bump(); await ws.engine.refreshCounts(); }
                  }}><IconTrash size={16} /> {t("remove")}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!rejected?.length && (
        <section>
          <h2 className="section-title"><IconAlert size={18} /> {t("needs_attention")}</h2>
          <p className="muted small">{t("attention_desc")}</p>
          <ul className="attention">
            {rejected.map((o) => (
              <li key={o.id} className="attention-row">
                <DomainMark domain={o.domain} size={36} />
                <div className="attention-body">
                  <strong>{learners?.get(o.learner_id)?.display_name ?? ""} — {noticedLabel(o.domain, o.noticed, lang)}</strong>
                  <p className="form-error small">{o.reject_detail ?? o.reject_code}</p>
                  <div className="row">
                    <button className="btn btn-tonal btn-sm" onClick={async () => {
                      await ws.db.put("observations", { ...o, sync_state: "queued", reject_code: undefined, reject_detail: undefined });
                      ws.bump(); await ws.engine.refreshCounts(); void ws.engine.syncNow();
                    }}><IconRefresh size={16} /> {t("try_again")}</button>
                    <button className="btn btn-ghost btn-sm danger" onClick={async () => {
                      if (confirm(t("remove_confirm"))) { await ws.db.delete("observations", o.id); ws.bump(); await ws.engine.refreshCounts(); }
                    }}><IconTrash size={16} /> {t("remove")}</button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="device-card">
        <span className="mark tone-muted" style={{ width: 40, height: 40 }}><IconDevice size={22} /></span>
        <div>
          <strong>{t("this_device")}</strong>
          <p className="muted small">{t("device_id")}: <code>{deviceId()}</code></p>
        </div>
      </section>
      <p className="assurance"><IconShield size={16} /> {t("privacy_note")}</p>
    </div>
  );
}
