import { useState } from "react";
import { relativeTime, useI18n } from "../i18n";
import { ApiError } from "../offline/api";
import { IconAlert, IconCheck, IconChevron, IconSchool, IconUsers } from "../ui/icons";
import { Avatar, Sheet, Skeleton } from "../ui/kit";
import { useRemote, useSchoolApi, type Staff as StaffData } from "./api";
import type { SchoolCtx } from "./SchoolApp";

type Target = { kind: "teacher"; id: string } | { kind: "class"; id: string };

/** Who teaches which class. Each switch is one audited change on the server. */
export function StaffPanel({ ctx, onChanged }: { ctx: SchoolCtx; onChanged: () => void }) {
  const { t } = useI18n();
  const call = useSchoolApi(ctx.session);
  const { data, reload } = useRemote(() => call<StaffData>(`/v1/schools/${ctx.schoolId}/staff`, "school_administration"), [ctx.schoolId]);
  const [target, setTarget] = useState<Target | null>(null);
  const [view, setView] = useState<StaffData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const staff = view ?? data;

  async function toggle(classId: string, userId: string, on: boolean) {
    setBusy(`${classId}:${userId}`);
    setError(null);
    try {
      const next = await call<StaffData & { changed: boolean }>(`/v1/classes/${classId}/teachers/${userId}`, "school_administration",
        { method: on ? "PUT" : "DELETE" });
      setView(next);
      onChanged();
      if (next.changed) ctx.toast(t("assign_saved"));
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  if (!staff) return <Skeleton rows={2} height={72} />;
  const unstaffed = staff.classes.filter((c) => c.teacher_ids.length === 0);
  const label = (id: string) => staff.classes.find((c) => c.id === id)?.label ?? "";
  const teacher = target?.kind === "teacher" ? staff.teachers.find((x) => x.id === target.id) : undefined;
  const cls = target?.kind === "class" ? staff.classes.find((x) => x.id === target.id) : undefined;

  return (
    <section className="panel">
      <header className="panel-head">
        <div><h2>{t("staff_title")}</h2><p className="muted small">{t("staff_sub")}</p></div>
        <span className="mark tone-participation" style={{ width: 40, height: 40 }}><IconUsers size={20} /></span>
      </header>

      {unstaffed.length > 0 && (
        <ul className="todo-list" style={{ marginBottom: 10 }}>
          {unstaffed.map((c) => (
            <li key={c.id}>
              <button className="todo todo-warn" onClick={() => setTarget({ kind: "class", id: c.id })}>
                <span className="mark tone-warn" style={{ width: 40, height: 40 }}><IconAlert size={20} /></span>
                <span className="todo-text"><strong>{t("no_teacher_for", { cls: c.label })}</strong><small>{t("no_teacher_for_sub")}</small></span>
                <IconChevron size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <ul className="staff-list">
        {staff.teachers.map((x) => (
          <li key={x.id}>
            <button className="staff-row" onClick={() => setTarget({ kind: "teacher", id: x.id })} aria-label={`${x.name}: ${t("staff_edit")}`}>
              <Avatar name={x.name} size={44} />
              <span className="staff-text">
                <strong>{x.name}</strong>
                <span className="staff-classes">
                  {x.classes.length
                    ? x.classes.map((c) => <span key={c} className="tag">{label(c)}</span>)
                    : <span className="pill warn">{t("staff_classes_none")}</span>}
                </span>
                <small>{t("staff_notes_week", { n: x.notes_7d })} · {x.last_active ? t("staff_last_active", { when: relativeTime(x.last_active, t) }) : t("staff_never")}</small>
              </span>
              <IconChevron size={18} />
            </button>
          </li>
        ))}
      </ul>

      <Sheet open={!!target} onClose={() => { setTarget(null); setError(null); if (view) reload(); }} labelledBy="assign-title"
        title={teacher ? (
          <div className="rec-head"><Avatar name={teacher.name} size={44} />
            <div><h2 id="assign-title">{t("assign_title", { name: teacher.name.split(" ")[0] })}</h2><small>{t("staff_notes_week", { n: teacher.notes_7d })}</small></div></div>
        ) : cls ? (
          <div className="rec-head"><span className="class-badge">{cls.label}</span>
            <div><h2 id="assign-title">{t("assign_for_class", { cls: cls.label })}</h2></div></div>
        ) : <h2 id="assign-title">{t("staff_title")}</h2>}>
        <p className="muted small" style={{ marginBottom: 14 }}>{teacher ? t("assign_sub") : t("assign_class_sub")}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <ul className="perm-list">
          {teacher && staff.classes.map((c) => {
            const on = teacher.classes.includes(c.id);
            const key = `${c.id}:${teacher.id}`;
            return (
              <li key={c.id}>
                <button type="button" role="switch" aria-checked={on} className="perm" disabled={!!busy}
                  onClick={() => void toggle(c.id, teacher.id, !on)}>
                  <span className="class-badge sm">{c.label}</span>
                  <span className="perm-text">
                    <strong>{t("class_n", { n: c.label })}</strong>
                    <small>{c.teacher_ids.filter((id) => id !== teacher.id).map((id) => staff.teachers.find((x) => x.id === id)?.name).filter(Boolean).join(", ") || "—"}</small>
                  </span>
                  {busy === key ? <span className="spinner dark" aria-hidden /> :
                    <span className="switch" aria-hidden><span className="switch-knob">{on && <IconCheck size={12} />}</span></span>}
                </button>
              </li>
            );
          })}
          {cls && staff.teachers.map((x) => {
            const on = cls.teacher_ids.includes(x.id);
            const key = `${cls.id}:${x.id}`;
            return (
              <li key={x.id}>
                <button type="button" role="switch" aria-checked={on} className="perm" disabled={!!busy}
                  onClick={() => void toggle(cls.id, x.id, !on)}>
                  <Avatar name={x.name} size={36} />
                  <span className="perm-text">
                    <strong>{x.name}</strong>
                    <small>{x.classes.length ? x.classes.map(label).join(", ") : t("staff_classes_none")}</small>
                  </span>
                  {busy === key ? <span className="spinner dark" aria-hidden /> :
                    <span className="switch" aria-hidden><span className="switch-knob">{on && <IconCheck size={12} />}</span></span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="share-note"><IconSchool size={14} /> {t("staff_sub")}</p>
      </Sheet>
    </section>
  );
}
