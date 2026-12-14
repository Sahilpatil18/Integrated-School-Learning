import { useRef, useState } from "react";
import { useI18n } from "../i18n";
import { ApiError } from "../offline/api";
import { IconAlert, IconCheck, IconDownload, IconFile, IconInfo, IconUploadFile, IconUsers } from "../ui/icons";
import { download, useSchoolApi, type ImportResult } from "./api";
import type { SchoolCtx } from "./SchoolApp";

// Synthetic sample files (no real children). One clean, one with typical mistakes.
const SAMPLE_OK = `grade,section,roll_no,name,languages,dob_month
4,A,1,Kiran Jadhav,mr;hi,2017-05
4,A,2,Meera Kale,mr,2017-09
4,A,3,Sameer Shaikh,ur;mr,2017-02
4,A,4,Gayatri Mane,mr,2017-11
4,A,5,Rahul Pawar,mr;hi,2017-07
4,A,6,Anjali Deshmukh,mr,2017-03
3,B,31,Nikhil Salunkhe,mr,2018-06
`;
const SAMPLE_BAD = `grade,section,roll_no,name,languages,dob_month
4,A,1,Kiran Jadhav,mr;hi,2017-05
4,A,1,Meera Kale,mr,2017-09
12,A,3,Sameer Shaikh,ur,2017-02
4,A,4,=HYPERLINK("http://x"),mr,2017-11
4,A,5,Rahul Pawar,xx,2017-13
`;

type Stage = { kind: "idle" } | { kind: "checking" } | { kind: "preview"; name: string; csv: string; result: ImportResult }
  | { kind: "importing"; name: string; csv: string; result: ImportResult } | { kind: "done"; result: ImportResult };

export function Roster({ ctx }: { ctx: SchoolCtx }) {
  const { t } = useI18n();
  const call = useSchoolApi(ctx.session);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const base = `/v1/schools/${ctx.schoolId}/roster`;

  async function check(name: string, csv: string) {
    setError(null);
    setStage({ kind: "checking" });
    try {
      const result = await call<ImportResult>(`${base}/import`, "school_administration", { method: "POST", body: JSON.stringify({ csv, dry_run: true }) });
      setStage({ kind: "preview", name, csv, result });
    } catch (e) {
      setError((e as ApiError).message);
      setStage({ kind: "idle" });
    }
  }

  async function commit() {
    if (stage.kind !== "preview") return;
    setStage({ ...stage, kind: "importing" });
    try {
      const result = await call<ImportResult>(`${base}/import`, "school_administration", { method: "POST", body: JSON.stringify({ csv: stage.csv, dry_run: false }) });
      setStage({ kind: "done", result });
      ctx.toast(t("import_done_toast"));
    } catch (e) {
      setError((e as ApiError).message);
      setStage({ ...stage, kind: "preview" });
    }
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > 2_000_000) { setError(t("file_too_big")); return; }
    await check(f.name, await f.text());
    if (file.current) file.current.value = "";
  }

  const r = stage.kind === "preview" || stage.kind === "importing" || stage.kind === "done" ? stage.result : null;
  const changes = r?.actions.filter((a) => a.action !== "unchanged") ?? [];

  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{t("st_roster")}</p>
        <h1 className="display">{t("roster_title")}</h1>
        <p className="muted small" style={{ marginTop: 4 }}>{t("roster_sub")}</p>
      </section>

      {(stage.kind === "idle" || stage.kind === "checking") && (
        <section className="dropzone">
          <span className="mark tone-learning" style={{ width: 56, height: 56 }}><IconUploadFile size={28} /></span>
          <strong>{t("roster_choose")}</strong>
          <p className="muted small">{t("roster_choose_sub")}</p>
          <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => void pick(e.target.files?.[0])} />
          <button className="btn btn-primary btn-lg btn-block" disabled={stage.kind === "checking"} onClick={() => file.current?.click()}>
            {stage.kind === "checking" ? <span className="spinner" aria-hidden /> : <IconFile size={20} />}
            {stage.kind === "checking" ? t("roster_checking") : t("roster_pick")}
          </button>
          <div className="row" style={{ justifyContent: "center" }}>
            <button className="text-btn" onClick={() => void check("sample.csv", SAMPLE_OK)}>{t("roster_try_sample")}</button>
            <button className="text-btn" onClick={() => void check("sample-with-mistakes.csv", SAMPLE_BAD)}>{t("roster_try_bad")}</button>
          </div>
        </section>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}

      {r && stage.kind !== "done" && (
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>{t("roster_preview")}</h2>
              <p className="muted small">{"name" in stage ? stage.name : ""} · {t("roster_rows", { n: r.summary.rows + r.summary.errors })}</p>
            </div>
            <button className="text-btn" onClick={() => setStage({ kind: "idle" })}>{t("roster_other_file")}</button>
          </header>
          <SummaryTiles r={r} />

          {r.errors.length > 0 && (
            <div className="issues">
              <h3><IconAlert size={18} /> {t("roster_fix", { n: r.errors.length })}</h3>
              <ul>
                {r.errors.map((e, i) => (
                  <li key={i}><span className="line-no">{t("line_n", { n: e.line })}</span><span><strong>{e.column}</strong> — {e.message}</span></li>
                ))}
              </ul>
              <p className="muted small">{t("roster_nothing_imported")}</p>
            </div>
          )}

          {r.errors.length === 0 && changes.length > 0 && (
            <>
              <h3 className="sub-title">{t("roster_changes")}</h3>
              <ul className="change-list">
                {changes.slice(0, 40).map((a) => (
                  <li key={a.local_id}>
                    <span className={`pill ${a.action === "new" ? "ok" : "warn"}`}>{a.action === "new" ? t("tag_new") : t("tag_update")}</span>
                    <span className="change-text"><strong>{a.name}</strong>
                      <small>{a.local_id}{a.previous_name ? ` · ${t("was_named", { name: a.previous_name })}` : ""}{r.new_classes.includes(a.class) ? ` · ${t("new_class_n", { c: a.class })}` : ""}</small></span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {r.missing.length > 0 && (
            <p className="tip"><IconInfo size={18} /><span>{t("roster_missing", { n: r.missing.length })}</span></p>
          )}

          {r.errors.length === 0 && (
            <button className="btn btn-primary btn-lg btn-block" style={{ marginTop: 16 }}
              disabled={stage.kind === "importing" || changes.length === 0} onClick={() => void commit()}>
              {stage.kind === "importing" ? <span className="spinner" aria-hidden /> : <IconCheck size={20} />}
              {changes.length ? t("roster_import_n", { n: changes.length }) : t("roster_nothing_new")}
            </button>
          )}
        </section>
      )}

      {stage.kind === "done" && (
        <section className="panel done-card">
          <span className="mark tone-ok" style={{ width: 56, height: 56 }}><IconCheck size={28} /></span>
          <h2>{t("import_done")}</h2>
          <SummaryTiles r={stage.result} />
          {stage.result.new_classes.length > 0 && <p className="tip"><IconInfo size={18} /><span>{t("assign_teacher_hint", { c: stage.result.new_classes.join(", ") })}</span></p>}
          <div className="row" style={{ gap: 10, marginTop: 8 }}>
            <button className="btn btn-tonal" onClick={() => setStage({ kind: "idle" })}>{t("roster_another")}</button>
            <button className="btn btn-ghost" onClick={() => ctx.go("consent")}>{t("open_register")}</button>
          </div>
        </section>
      )}

      <h2 className="section-title">{t("roster_files")}</h2>
      <div className="tool-grid">
        <button className="tool" onClick={async () => download("roster.csv", await call<string>(`${base}/export`, "school_administration", {}, "text"))}>
          <span className="mark tone-language" style={{ width: 40, height: 40 }}><IconDownload size={20} /></span>
          <span><strong>{t("roster_export")}</strong><small>{t("roster_export_sub")}</small></span>
        </button>
        <button className="tool" onClick={async () => download("roster-template.csv", await call<string>(`${base}/template`, "school_administration", {}, "text"))}>
          <span className="mark tone-participation" style={{ width: 40, height: 40 }}><IconFile size={20} /></span>
          <span><strong>{t("roster_template")}</strong><small>{t("roster_template_sub")}</small></span>
        </button>
      </div>

      <section className="panel rules">
        <h3><IconUsers size={18} /> {t("roster_rules_title")}</h3>
        <ul>
          <li>{t("roster_rule_1")}</li>
          <li>{t("roster_rule_2")}</li>
          <li>{t("roster_rule_3")}</li>
          <li>{t("roster_rule_4")}</li>
        </ul>
      </section>
    </div>
  );
}

function SummaryTiles({ r }: { r: ImportResult }) {
  const { t } = useI18n();
  const tiles: [string, number, string][] = [
    [t("sum_new_learners"), r.summary.new_learners, "ok"],
    [t("sum_new_classes"), r.summary.new_classes, "info"],
    [t("sum_updated"), r.summary.updated, "warn"],
    [t("sum_unchanged"), r.summary.unchanged, "muted"],
    [t("sum_errors"), r.summary.errors, r.summary.errors ? "bad" : "muted"],
  ];
  return (
    <div className="sum-tiles">
      {tiles.map(([label, n, tone]) => (
        <div key={label} className={`sum-tile tone-${tone}`}><strong>{n}</strong><small>{label}</small></div>
      ))}
    </div>
  );
}
