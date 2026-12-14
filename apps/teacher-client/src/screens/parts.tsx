import { useI18n, type Lang } from "../i18n";
import type { SyncStatus } from "../offline/sync";
import { IconAlert, IconCloudCheck, IconCloudOff, IconRefresh, IconUpload } from "../ui/icons";

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <svg width="34" height="34" viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="12" fill="#5046e5" />
        <rect x="1" y="1" width="38" height="38" rx="11" fill="none" stroke="#ffffff" strokeOpacity=".12" />
        <path d="M10 26c0-6 4.5-10.5 10-10.5S30 20 30 26" fill="none" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="20" cy="26" r="4" fill="#f5a524" />
        <path d="M20 8.5v3.4M11.5 12l2.2 2.4M28.5 12l-2.2 2.4" stroke="#f5a524" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      {!compact && <span className="brand-name">Classroom</span>}
    </span>
  );
}

export function LangSwitch() {
  const { lang, setLang } = useI18n();
  const opts: { v: Lang; l: string }[] = [{ v: "en", l: "EN" }, { v: "hi", l: "हिं" }];
  return (
    <div className="seg seg-sm" role="radiogroup" aria-label="Language">
      {opts.map((o) => (
        <button key={o.v} role="radio" aria-checked={lang === o.v} className="seg-item" onClick={() => setLang(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}

/** Compact sync indicator for the top bar. Text + icon, never colour alone. */
export function SyncChip({ status, onClick }: { status: SyncStatus; onClick: () => void }) {
  const { t } = useI18n();
  let tone = "ok", Icon = IconCloudCheck, text = t("all_saved");
  if (status.authExpired || status.rejected > 0) { tone = "bad"; Icon = IconAlert; text = status.rejected > 0 ? String(status.rejected) : "!"; }
  else if (status.syncing) { tone = "info"; Icon = IconRefresh; text = t("sending"); }
  else if (status.queued > 0) { tone = "warn"; Icon = status.online ? IconUpload : IconCloudOff; text = t("n_waiting", { n: status.queued }); }
  else if (!status.online) { tone = "muted"; Icon = IconCloudOff; text = t("offline"); }
  return (
    <button className={`sync-chip tone-${tone} ${status.syncing ? "is-syncing" : ""}`} onClick={onClick} aria-label={`${t("tab_sync")}: ${text}`}>
      <Icon size={17} />
      <span>{text}</span>
    </button>
  );
}
