import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { LangProvider, useI18n } from "./i18n";
import { getMeta, openLocal, purgeLocal, type LocalDB, type MeContext } from "./offline/db";
import { SyncEngine, type SyncStatus } from "./offline/sync";
import { AccountSheet, applyTheme, type Theme } from "./screens/AccountSheet";
import { ClassScreen } from "./screens/ClassScreen";
import { Home } from "./screens/Home";
import { LearnerScreen } from "./screens/LearnerScreen";
import { Login } from "./screens/Login";
import { BrandMark, SyncChip } from "./screens/parts";
import { LocalConsent } from "./screens/LocalConsent";
import { RecordSheet } from "./screens/RecordSheet";
// The head-teacher workspace is its own chunk: teachers' phones never download it.
const SchoolApp = lazy(() => import("./school/SchoolApp").then((m) => ({ default: m.SchoolApp })));
// District officers get counts only, in their own chunk.
const DistrictApp = lazy(() => import("./district/DistrictApp").then((m) => ({ default: m.DistrictApp })));
// Loaded on first use: holds the family-message wording in three languages.
const FamilyShareSheet = lazy(() => import("./screens/FamilyShareSheet").then((m) => ({ default: m.FamilyShareSheet })));
import { SyncScreen } from "./screens/SyncScreen";
import { Today } from "./screens/Today";
import { transition } from "./ui/hooks";
import { IconBack, IconCloud, IconHome, IconToday } from "./ui/icons";
import { Avatar, Toast } from "./ui/kit";
import type { RecordTarget, Session, Tab, WS } from "./ws";

function loadSession(): Session | null {
  try { return JSON.parse(localStorage.getItem("isl.session") ?? "null"); } catch { return null; }
}

export default function App() {
  return (
    <LangProvider>
      <Root />
    </LangProvider>
  );
}

function Root() {
  const [session, setSession] = useState<Session | null>(loadSession);
  if (!session) return <Login onDone={(s) => transition(() => setSession(s))} />;
  const signOut = () => { localStorage.removeItem("isl.session"); transition(() => setSession(null)); };
  // Head teachers work from the school office, online: a separate workspace
  // that never downloads learner evidence to the device.
  if (session.role === "district_officer") {
    return (
      <Suspense fallback={<div className="boot"><BrandMark /><span className="spinner" /></div>}>
        <DistrictApp key={session.userId} session={session} onSignOut={signOut} />
      </Suspense>
    );
  }
  if (session.role === "head_teacher") {
    return (
      <Suspense fallback={<div className="boot"><BrandMark /><span className="spinner" /></div>}>
        <SchoolApp key={session.userId} session={session} onSignOut={signOut} />
      </Suspense>
    );
  }
  return <Workspace key={session.userId} session={session} onSignOut={signOut} />;
}

type Route = { kind: "class"; classId: string } | { kind: "learner"; classId: string; learnerId: string };

function Workspace({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const { t } = useI18n();
  const [db, setDb] = useState<LocalDB | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [ctx, setCtx] = useState<MeContext | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  const [stack, setStack] = useState<Route[]>([]);
  const [recordTarget, setRecordTarget] = useState<RecordTarget | null>(null);
  const [consentTarget, setConsentTarget] = useState<{ classId: string; learnerId: string } | null>(null);
  const [shareTarget, setShareTarget] = useState<{ classId: string; learnerId: string } | null>(null);
  const [shareUsed, setShareUsed] = useState(false);
  // Fetch the lazy family-share chunk while idle so the service worker caches it:
  // a teacher must be able to compose an update offline the first time too.
  useEffect(() => {
    const go = () => void import("./screens/FamilyShareSheet");
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(go); else window.setTimeout(go, 3000);
  }, []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem("isl.theme") as Theme) || "system");
  const bump = useCallback(() => setRev((r) => r + 1), []);
  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let eng: SyncEngine | null = null;
    let local: LocalDB | null = null;
    let unsub = () => {};
    let alive = true;
    void openLocal(session.userId).then(async (d) => {
      if (!alive) return d.close();
      local = d;
      setDb(d);
      setCtx((await getMeta<MeContext>(d, "context")) ?? null);
      eng = new SyncEngine(d, session.token);
      let lastKey = "";
      unsub = eng.subscribe((s) => {
        setStatus(s);
        // Re-read local data only when something that affects it changed.
        const key = `${s.lastSyncAt}|${s.queued}|${s.rejected}`;
        if (key !== lastKey) { lastKey = key; bump(); }
      });
      eng.start();
      setEngine(eng);
    });
    return () => { alive = false; unsub(); eng?.stop(); local?.close(); };
  }, [session, bump]);

  const setTheme = useCallback((v: Theme) => { applyTheme(v); setThemeState(v); }, []);

  const nav = useMemo(() => ({
    openClass: (classId: string) => transition(() => setStack([{ kind: "class", classId }])),
    openLearner: (classId: string, learnerId: string) =>
      transition(() => setStack((s) => [...(s[0]?.kind === "class" && s[0].classId === classId ? [s[0]] : [{ kind: "class" as const, classId }]), { kind: "learner", classId, learnerId }])),
    back: () => transition(() => setStack((s) => s.slice(0, -1))),
  }), []);

  if (!db || !engine || !status) {
    return <div className="boot"><BrandMark /><span className="spinner" aria-label={t("loading")} /></div>;
  }

  const switchTab = (next: Tab) => transition(() => { setTab(next); setStack([]); window.scrollTo(0, 0); });
  const ws: WS = {
    db, engine, status, ctx, session, rev, bump,
    toast: setToast,
    openClass: nav.openClass,
    openLearner: nav.openLearner,
    openTab: switchTab,
    back: nav.back,
    record: setRecordTarget,
    consent: setConsentTarget,
    share: (target) => { setShareUsed(true); setShareTarget(target); },
    openAccount: () => setAccountOpen(true),
  };

  async function signOut(remove: boolean) {
    if (status && status.queued > 0 && !confirm(t("unsent_confirm", { n: status.queued }))) return;
    setAccountOpen(false);
    engine?.stop();
    db?.close();
    if (remove) await purgeLocal(session.userId);
    onSignOut();
  }

  const route = stack[stack.length - 1];
  const badge = status.queued + status.rejected;

  return (
    <div className="shell">
      <header className="topbar">
        {route ? (
          <button className="icon-btn" onClick={nav.back} aria-label={t("back")}><IconBack /></button>
        ) : (
          <BrandMark compact />
        )}
        <div className="topbar-title">
          {route ? null : <span className="school">{ctx?.school?.name}</span>}
        </div>
        <SyncChip status={status} onClick={() => switchTab("sync")} />
        <button className="avatar-btn" onClick={() => setAccountOpen(true)} aria-label={t("account")}>
          <Avatar name={session.name} size={34} />
        </button>
      </header>

      <main className="content" key={route ? `${route.kind}-${"learnerId" in route ? route.learnerId : route.classId}` : tab}>
        {route?.kind === "class" && <ClassScreen ws={ws} classId={route.classId} />}
        {route?.kind === "learner" && <LearnerScreen ws={ws} classId={route.classId} learnerId={route.learnerId} />}
        {!route && tab === "home" && <Home ws={ws} />}
        {!route && tab === "today" && <Today ws={ws} />}
        {!route && tab === "sync" && <SyncScreen ws={ws} />}
      </main>

      <nav className="tabbar" aria-label="Main">
        {([
          ["home", IconHome, t("tab_home")],
          ["today", IconToday, t("tab_today")],
          ["sync", IconCloud, t("tab_sync")],
        ] as const).map(([key, Icon, text]) => {
          const active = !route && tab === key || (!!route && key === "home" && tab === "home");
          return (
            <button key={key} className={`tab ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined} onClick={() => switchTab(key)}>
              <span className="tab-pill"><Icon size={22} />{key === "sync" && badge > 0 && <span className="tab-badge">{badge}</span>}</span>
              <span className="tab-label">{text}</span>
            </button>
          );
        })}
      </nav>

      <RecordSheet ws={ws} target={recordTarget} onClose={() => setRecordTarget(null)} onNext={setRecordTarget} />
      <LocalConsent ws={ws} target={consentTarget} onClose={() => setConsentTarget(null)} />
      {shareUsed && (
        <Suspense fallback={null}>
          <FamilyShareSheet ws={ws} target={shareTarget} onClose={() => setShareTarget(null)} />
        </Suspense>
      )}
      <AccountSheet name={session.name} schoolName={ctx?.school?.name} canRemove={status.queued === 0 && status.rejected === 0} open={accountOpen} onClose={() => setAccountOpen(false)} theme={theme} setTheme={setTheme} onSignOut={(r) => void signOut(r)} />
      <Toast message={toast} onDone={clearToast} />
    </div>
  );
}
