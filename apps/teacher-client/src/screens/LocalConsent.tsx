import { useI18n } from "../i18n";
import { recordConsentRows } from "../offline/db";
import { useLoad } from "../ui/hooks";
import type { WS } from "../ws";
import { ConsentSheet } from "./ConsentSheet";

/** Teacher capture: written to this device first, sent on the next sync (works offline). */
export function LocalConsent({ ws, target, onClose }: {
  ws: WS; target: { classId: string; learnerId: string } | null; onClose: () => void;
}) {
  const { t } = useI18n();
  const data = useLoad(async () => {
    if (!target) return null;
    const [learner, ledger, notices] = await Promise.all([
      ws.db.get("learners", target.learnerId),
      ws.db.getAllFromIndex("consents", "by_learner", target.learnerId),
      ws.db.getAll("notices"),
    ]);
    return { learner, ledger, notices };
  }, [target, ws.rev]);

  const subject = target && data?.learner
    ? { id: data.learner.id, display_name: data.learner.display_name, local_id: data.learner.local_id, classId: target.classId }
    : null;

  return (
    <ConsentSheet open={!!target && !!subject} subject={subject} ledger={data?.ledger ?? []} notices={data?.notices ?? []}
      onClose={onClose}
      onSubmit={async (rows) => {
        await recordConsentRows(ws.db, rows);
        ws.bump();
        await ws.engine.refreshCounts();
        void ws.engine.syncNow();
        ws.toast(t("consent_saved"));
        onClose();
      }} />
  );
}
