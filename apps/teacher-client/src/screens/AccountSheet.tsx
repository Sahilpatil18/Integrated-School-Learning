import { useI18n } from "../i18n";
import { IconAuto, IconLogout, IconMoon, IconSun, IconTrash } from "../ui/icons";
import { Avatar, Sheet } from "../ui/kit";
import { LangSwitch } from "./parts";

export type Theme = "system" | "light" | "dark";

export function applyTheme(theme: Theme): void {
  localStorage.setItem("isl.theme", theme);
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}

export function AccountSheet({ name, schoolName, canRemove, open, onClose, theme, setTheme, onSignOut }: {
  name: string; schoolName?: string | null; canRemove: boolean;
  open: boolean; onClose: () => void; theme: Theme; setTheme: (t: Theme) => void; onSignOut: (remove: boolean) => void;
}) {
  const { t } = useI18n();
  const themes: { v: Theme; l: string; I: typeof IconSun }[] = [
    { v: "system", l: t("theme_system"), I: IconAuto },
    { v: "light", l: t("theme_light"), I: IconSun },
    { v: "dark", l: t("theme_dark"), I: IconMoon },
  ];
  return (
    <Sheet open={open} onClose={onClose} labelledBy="acct-title" title={<h2 id="acct-title">{t("account")}</h2>}>
      <div className="acct-head">
        <Avatar name={name} size={56} />
        <div>
          <strong>{name}</strong>
          <p className="muted small">{schoolName}</p>
        </div>
      </div>

      <div className="setting">
        <span className="setting-label">{t("language")}</span>
        <LangSwitch />
      </div>
      <div className="setting">
        <span className="setting-label">{t("theme")}</span>
        <div className="seg seg-sm" role="radiogroup" aria-label={t("theme")}>
          {themes.map(({ v, l, I }) => (
            <button key={v} role="radio" aria-checked={theme === v} className="seg-item" onClick={() => setTheme(v)}>
              <I size={16} /> {l}
            </button>
          ))}
        </div>
      </div>

      <div className="acct-actions">
        <button className="btn btn-tonal btn-block" onClick={() => onSignOut(false)}><IconLogout size={18} /> {t("sign_out")}</button>
        {canRemove && (
          <button className="btn btn-ghost btn-block btn-wrap danger" onClick={() => onSignOut(true)}><IconTrash size={20} /> <span>{t("sign_out_remove")}</span></button>
        )}
      </div>
    </Sheet>
  );
}
