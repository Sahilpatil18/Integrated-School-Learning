import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Observation } from "../offline/db";
import { useI18n } from "../i18n";
import {
  IconAbacus, IconAlert, IconBook, IconCheck, IconClose, IconCloudCheck, IconHand, IconHeart, IconLanguage, IconLeaf,
  IconLearning, IconLetters, IconRun, IconUpload,
} from "./icons";

/* ---------------------------------------------------------------- avatar */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function initials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .split(/\s+/)
    .filter((p) => /^\p{L}/u.test(p));
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  return (
    <span className={`avatar hue-${hash(name) % 8}`} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials(name)}
    </span>
  );
}

/* ---------------------------------------------------------------- progress ring */
export function Ring({ value, max, size = 56, stroke = 6, children }: {
  value: number; max: number; size?: number; stroke?: number; children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="ring-track" />
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="ring-value"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="ring-label">{children}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- domain & subject marks */
const DOMAIN_ICON: Record<string, typeof IconLearning> = {
  learning: IconLearning, language: IconLanguage, social_emotional: IconHeart, physical: IconRun, participation: IconHand,
};
const DOMAIN_TONE: Record<string, string> = {
  learning: "learning", language: "language", social_emotional: "social", physical: "physical", participation: "participation",
};

export function DomainMark({ domain, size = 36 }: { domain: string; size?: number }) {
  const Icon = DOMAIN_ICON[domain] ?? IconLearning;
  return (
    <span className={`mark tone-${DOMAIN_TONE[domain] ?? "learning"}`} style={{ width: size, height: size }} aria-hidden>
      <Icon size={size * 0.56} />
    </span>
  );
}
export function DomainIcon({ domain, size = 18 }: { domain: string; size?: number }) {
  const Icon = DOMAIN_ICON[domain] ?? IconLearning;
  return <Icon size={size} />;
}

const SUBJECT_ICON: Record<string, typeof IconLeaf> = { EVS: IconLeaf, MATH: IconAbacus, LANG: IconLetters };
export function SubjectMark({ subject, size = 40 }: { subject: string; size?: number }) {
  const Icon = SUBJECT_ICON[subject] ?? IconBook;
  return (
    <span className={`mark subj-${subject.toLowerCase()}`} style={{ width: size, height: size }} aria-hidden>
      <Icon size={size * 0.55} />
    </span>
  );
}

/* ---------------------------------------------------------------- sync state pill */
export function StatePill({ o }: { o: Pick<Observation, "sync_state"> }) {
  const { t } = useI18n();
  if (o.sync_state === "synced")
    return <span className="pill ok"><IconCloudCheck size={15} />{t("state_synced")}</span>;
  if (o.sync_state === "queued")
    return <span className="pill warn"><IconUpload size={15} />{t("state_queued")}</span>;
  return <span className="pill bad"><IconAlert size={15} />{t("state_rejected")}</span>;
}

/* ---------------------------------------------------------------- bottom sheet */
export function Sheet({ open, onClose, title, children, footer, labelledBy }: {
  open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode; labelledBy?: string;
}) {
  const { t } = useI18n();
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      lastFocus.current = document.activeElement as HTMLElement;
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      setClosing(true);
      const tm = window.setTimeout(() => { setMounted(false); setClosing(false); lastFocus.current?.focus?.(); }, 220);
      return () => window.clearTimeout(tm);
    }
  }, [open, mounted]);

  useEffect(() => {
    if (!mounted || closing) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => { document.removeEventListener("keydown", onKey); document.body.classList.remove("no-scroll"); };
  }, [mounted, closing, onClose]);

  if (!mounted) return null;
  // Portal to <body>: animated/transitioning ancestors create stacking contexts
  // that would otherwise trap the sheet under the top bar and tab bar.
  return createPortal(
    <div className={`sheet-root ${closing ? "closing" : ""}`}>
      <div className="sheet-scrim" onClick={onClose} />
      <div className="sheet-panel" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} ref={panel}>
        <div className="sheet-grip" aria-hidden />
        {title !== undefined && (
          <div className="sheet-head">
            <div className="sheet-title">{title}</div>
            <button className="icon-btn" onClick={onClose} aria-label={t("close")}><IconClose /></button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/* ---------------------------------------------------------------- empty & skeleton */
export function Empty({ icon, title, children }: { icon: ReactNode; title?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">{icon}</span>
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
    </div>
  );
}

export function Skeleton({ rows = 4, height = 64 }: { rows?: number; height?: number }) {
  return (
    <div className="skeleton-list" aria-hidden>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height }} />)}
    </div>
  );
}

/* ---------------------------------------------------------------- toast */
export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const tm = window.setTimeout(onDone, 2600);
    return () => window.clearTimeout(tm);
  }, [message, onDone]);
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {message && (
        <div className="toast" key={message}>
          <span className="toast-check"><IconCheck size={16} /></span>
          {message}
        </div>
      )}
    </div>
  );
}
