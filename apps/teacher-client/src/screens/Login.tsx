import { useState } from "react";
import { api, ApiError } from "../offline/api";
import { openLocal, setMeta, type MeContext } from "../offline/db";
import { useI18n } from "../i18n";
import { IconChevron, IconShield } from "../ui/icons";
import { Avatar } from "../ui/kit";
import { BrandMark, LangSwitch } from "./parts";
import type { Session } from "../ws";

const DEMO = [
  { code: "dev-teacher-meena", name: "Meena Patil", detail: "Teacher · Class 3A" },
  { code: "dev-teacher-arjun", name: "Arjun Shinde", detail: "Teacher · Class 3A · 3B" },
  { code: "dev-teacher-kavita", name: "Kavita Deshpande", detail: "Teacher · New, no class yet" },
  { code: "dev-head-sunita", name: "Sunita Kulkarni", detail: "Head teacher · School office" },
  { code: "dev-district-officer", name: "District Officer (demo)", detail: "District · Counts only" },
];

export function Login({ onDone }: { onDone: (s: Session) => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(value: string) {
    setBusy(true);
    setError(null);
    try {
      // Every request states a purpose. School staff sign in under classroom
      // instruction; a district officer may only act under district planning.
      const ctx = await api<MeContext>("/v1/me/context", value.trim()).catch((e: ApiError) => {
        if (e.status === 403 && e.code === "purpose_not_permitted") {
          return api<MeContext>("/v1/me/context", value.trim(), undefined, "district_planning");
        }
        throw e;
      });
      if (!["teacher", "head_teacher", "district_officer"].includes(ctx.actor.role)) {
        throw new ApiError(403, "role", t("role_unsupported"));
      }
      if (ctx.actor.role === "teacher") {
        const db = await openLocal(ctx.actor.id);
        await setMeta(db, "context", ctx);
        db.close();
      }
      const s = { token: value.trim(), userId: ctx.actor.id, name: ctx.actor.name, role: ctx.actor.role, schoolId: ctx.school?.id ?? null };
      localStorage.setItem("isl.session", JSON.stringify(s));
      onDone(s);
    } catch (err) {
      const e = err as ApiError;
      setError(e.status === 0 ? t("signin_offline") : e.message);
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-glow" aria-hidden />
      <header className="login-top">
        <BrandMark />
        <LangSwitch />
      </header>

      <section className="login-hero">
        <h1>{t("signin_title")}</h1>
        <p>{t("signin_sub")}</p>
      </section>

      <form className="login-card" onSubmit={(e) => { e.preventDefault(); void signIn(code); }}>
        <label className="field-label" htmlFor="code">{t("signin_code")}</label>
        <input id="code" className="field" value={code} onChange={(e) => setCode(e.target.value)}
          autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="••••••••" />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block btn-lg" disabled={busy || !code.trim()}>
          {busy ? <span className="spinner" aria-hidden /> : null}
          {busy ? t("signing_in") : t("signin_btn")}
        </button>

        <div className="divider"><span>{t("demo_codes")}</span></div>
        <ul className="demo-list">
          {DEMO.map((d) => (
            <li key={d.code}>
              <button type="button" className="demo-row" disabled={busy} onClick={() => { setCode(d.code); void signIn(d.code); }}>
                <Avatar name={d.name} size={40} />
                <span className="demo-text"><strong>{d.name}</strong><small>{d.detail}</small></span>
                <IconChevron size={18} />
              </button>
            </li>
          ))}
        </ul>
      </form>

      <p className="login-foot"><IconShield size={16} /> {t("privacy_note")}</p>
    </div>
  );
}
