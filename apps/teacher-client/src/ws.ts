import type { LocalDB, MeContext, Observation } from "./offline/db";
import type { SyncEngine, SyncStatus } from "./offline/sync";

export interface Session { token: string; userId: string; name: string; role?: string; schoolId?: string | null }

export type Tab = "home" | "today" | "sync";

export interface RecordTarget {
  classId: string;
  learnerId: string;
  supersedes?: Observation;
  /** Learners still to notice, in roster order — powers "Save & next". */
  queue?: string[];
}

/** Everything a screen needs from the workspace. */
export interface WS {
  db: LocalDB;
  engine: SyncEngine;
  status: SyncStatus;
  ctx: MeContext | null;
  session: Session;
  rev: number;
  bump: () => void;
  toast: (msg: string) => void;
  openClass: (classId: string) => void;
  openLearner: (classId: string, learnerId: string) => void;
  openTab: (tab: Tab) => void;
  record: (target: RecordTarget) => void;
  consent: (target: { classId: string; learnerId: string }) => void;
  share: (target: { classId: string; learnerId: string }) => void;
  back: () => void;
  openAccount: () => void;
}
