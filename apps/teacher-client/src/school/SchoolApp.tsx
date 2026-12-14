import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { AccountSheet, applyTheme, type Theme } from "../screens/AccountSheet";
import { BrandMark } from "../screens/parts";
import { transition } from "../ui/hooks";
import { IconActivity, IconChart, IconCloudOff, IconFile, IconShield, IconUsers } from "../ui/icons";
import { Avatar, Toast } from "../ui/kit";
import type { Session } from "../ws";
import { Activity } from "./Activity";
import { Overview } from "./Overview";
import { Register } from "./Register";
import { Requests } from "./Requests";
import { Roster } from "./Roster";

export type SchoolTab = "overview" | "consent" | "roster" | "requests" | "activity";

export interface SchoolCtx {
  session: Session;
  schoolId: string;
  toast: (m: string) => void;
  go: (tab: SchoolTab, classId?: string) => void;
  classId: string | null;
}

export function SchoolApp({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<SchoolTab>("overview");
  const [classId, setClassId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem("isl.theme") as Theme) || "system");
  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  const go = (next: SchoolTab, cid?: string) => transition(() => { setTab(next); if (cid) setClassId(cid); window.scrollTo(0, 0); });
  const ctx: SchoolCtx = { session, schoolId: session.schoolId ?? "", toast: setToast, go, classId };

  const tabs: [SchoolTab, typeof IconChart, string][] = [
    ["overview", IconChart, t("st_overview")],
    ["consent", IconShield, t("st_consent")],
    ["roster", IconUsers, t("st_roster")],
    ["requests", IconFile, t("st_requests")],
    ["activity", IconActivity, t("st_activity")],
  ];

  return (
    <div className="shell">
      <header className="topbar">
        <BrandMark compact />
        <div className="topbar-title"><span className="school">{schoolName ?? t("head_teacher")}</span></div>
        {!online && <span className="sync-chip tone-muted"><IconCloudOff size={17} /><span>{t("offline")}</span></span>}
        <button className="avatar-btn" onClick={() => setAccountOpen(true)} aria-label={t("account")}>
          <Avatar name={session.name} size={34} />
        </button>
      </header>

      <main className="content" key={tab}>
        {!online && <p className="banner"><IconCloudOff size={18} /> {t("school_offline")}</p>}
        {tab === "overview" && <Overview ctx={ctx} onSchool={setSchoolName} />}
        {tab === "consent" && <Register ctx={ctx} />}
        {tab === "roster" && <Roster ctx={ctx} />}
        {tab === "requests" && <Requests ctx={ctx} />}
        {tab === "activity" && <Activity ctx={ctx} />}
      </main>

      <nav className="tabbar" aria-label="Main">
        {tabs.map(([key, Icon, text]) => (
          <button key={key} className={`tab ${tab === key ? "is-active" : ""}`} aria-current={tab === key ? "page" : undefined} onClick={() => go(key)}>
            <span className="tab-pill"><Icon size={22} /></span>
            <span className="tab-label">{text}</span>
          </button>
        ))}
      </nav>

      <AccountSheet name={session.name} schoolName={schoolName} canRemove={false} open={accountOpen}
        onClose={() => setAccountOpen(false)} theme={theme}
        setTheme={(v) => { applyTheme(v); setThemeState(v); }} onSignOut={() => { setAccountOpen(false); onSignOut(); }} />
      <Toast message={toast} onDone={clearToast} />
    </div>
  );
}
