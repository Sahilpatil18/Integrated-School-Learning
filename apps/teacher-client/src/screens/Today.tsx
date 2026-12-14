import { todayNotes } from "../data";
import { useI18n } from "../i18n";
import { useLoad } from "../ui/hooks";
import { IconToday } from "../ui/icons";
import { Avatar, Empty, Skeleton } from "../ui/kit";
import { NoteCard } from "./LearnerScreen";
import type { WS } from "../ws";

export function Today({ ws }: { ws: WS }) {
  const { t } = useI18n();
  const data = useLoad(() => todayNotes(ws.db), [ws.rev]);
  if (!data) return <div className="page"><Skeleton rows={5} height={96} /></div>;
  const learnersToday = new Set(data.notes.map((n) => n.learner_id)).size;
  return (
    <div className="page">
      <section className="hello">
        <p className="overline">{t("today_summary", { n: data.notes.length, k: learnersToday })}</p>
        <h1 className="display">{t("today_title")}</h1>
      </section>
      {data.notes.length === 0 ? (
        <Empty icon={<IconToday size={28} />}>{t("today_empty")}</Empty>
      ) : (
        <ol className="timeline">
          {data.notes.map((o) => {
            const l = data.learners.get(o.learner_id);
            const c = data.classes.get(o.class_section_id);
            return (
              <NoteCard key={o.id} o={o} concept={data.concepts.get(o.concept_id)}
                who={
                  <button className="who" onClick={() => ws.openLearner(o.class_section_id, o.learner_id)}>
                    <Avatar name={l?.display_name ?? "?"} size={22} />
                    <span>{l?.display_name}</span>
                    {c && <span className="who-class">{c.grade}{c.section}</span>}
                  </button>
                } />
            );
          })}
        </ol>
      )}
    </div>
  );
}
