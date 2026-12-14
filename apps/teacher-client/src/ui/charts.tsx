// Small, dependency-free charts. One hue (magnitude only); identity always comes
// from text and icons, never colour. Every mark is focusable and drives a
// readout line (the hover/tap layer), and a visually-hidden table carries the data.
import { useState } from "react";
import { DomainMark } from "./kit";

/** withheld: a small number hidden for privacy (drawn hatched, never as zero). */
export interface DayCount { day: string; count: number; isToday?: boolean; withheld?: boolean }

export function DayBars({ data, locale, unit, caption, height = 96, fmtLong, fmtShort, withheldLabel = "<5" }: {
  data: DayCount[]; locale: string; unit: (n: number) => string; caption: string; height?: number;
  fmtLong?: (day: string) => string; fmtShort?: (day: string) => string; withheldLabel?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.count));
  const todayIdx = data.findIndex((d) => d.isToday);
  const [sel, setSel] = useState<number>(todayIdx >= 0 ? todayIdx : data.length - 1);
  const longF = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const shortF = new Intl.DateTimeFormat(locale, data.length > 7 ? { day: "numeric" } : { weekday: "narrow" });
  const date = (d: string) => new Date(d + "T12:00:00");
  const long = { format: (d: Date) => (fmtLong ? fmtLong(d.toLocaleDateString("en-CA")) : longF.format(d)) };
  const short = { format: (d: Date) => (fmtShort ? fmtShort(d.toLocaleDateString("en-CA")) : shortF.format(d)) };
  const val = (d: DayCount) => (d.withheld ? withheldLabel : unit(d.count));
  const cur = data[sel];
  return (
    <figure className="daybars">
      <figcaption className="chart-readout" aria-live="polite">
        <strong>{cur ? val(cur) : ""}</strong>
        <span>{cur ? long.format(date(cur.day)) : ""}</span>
      </figcaption>
      <div className="daybars-plot" style={{ height }} onPointerLeave={() => setSel(todayIdx >= 0 ? todayIdx : data.length - 1)}>
        {data.map((d, i) => (
          <button key={d.day} type="button"
            className={`daybar ${d.isToday ? "is-today" : ""} ${i === sel ? "is-sel" : ""} ${d.withheld ? "is-withheld" : ""}`}
            aria-label={`${long.format(date(d.day))}: ${val(d)}`}
            onPointerEnter={() => setSel(i)} onFocus={() => setSel(i)} onClick={() => setSel(i)}>
            <span className="daybar-fill" style={{ height: d.withheld ? "10%" : d.count ? `${Math.max(6, (d.count / max) * 100)}%` : 2 }} />
          </button>
        ))}
      </div>
      <div className="daybars-axis" aria-hidden>
        {data.map((d, i) => <span key={d.day} className={i === sel ? "is-sel" : ""}>{short.format(date(d.day))}</span>)}
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <tbody>{data.map((d) => <tr key={d.day}><th scope="row">{long.format(date(d.day))}</th><td>{val(d)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

export function AreaBars({ rows, label, valueLabel, withheldLabel = "<5" }: {
  rows: { domain: string; count: number | null }[]; label: (domain: string) => string; valueLabel: (n: number) => string;
  withheldLabel?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count ?? 0));
  return (
    <ul className="areabars">
      {rows.map((r) => (
        <li key={r.domain} className="areabar">
          <DomainMark domain={r.domain} size={30} />
          <span className="areabar-name">{label(r.domain)}</span>
          <span className="areabar-track" aria-hidden>
            {r.count === null ? <span className="areabar-fill is-withheld" style={{ width: "6%" }} />
              : r.count > 0 && <span className="areabar-fill" style={{ width: `${Math.max(4, (r.count / max) * 100)}%` }} />}
          </span>
          <span className={`areabar-value ${r.count === 0 ? "is-zero" : ""}`}>{r.count === null ? withheldLabel : valueLabel(r.count)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A horizontal proportion bar with its numbers written out (never colour alone). */
export function Meter({ value, max, tone = "primary" }: { value: number; max: number; tone?: "primary" | "ok" | "warn" }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <span className={`meter meter-${tone}`} role="img" aria-label={`${value} / ${max}`}>
      <span className="meter-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}
