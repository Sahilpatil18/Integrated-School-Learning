// Family update composer. Builds a short, strengths-first message from the
// teacher's notes. Rules (project plan: families as partners, no labels):
//  * only strengths are listed; "needs support" notes are never quoted;
//  * the teacher's free-text notes are never copied in automatically;
//  * no counts, scores, ranks or comparisons with other children;
//  * the teacher reviews and can edit every word before anything is sent.
// Hindi and Marathi wording is a DRAFT for native-speaker review (plan WS4).
import { current } from "./data";
import type { Concept, Observation } from "./offline/db";

export type FamilyLang = "mr" | "hi" | "en";
export const FAMILY_LANGS: { key: FamilyLang; label: string }[] = [
  { key: "mr", label: "मराठी" },
  { key: "hi", label: "हिन्दी" },
  { key: "en", label: "English" },
];
export const PERIODS = [14, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

type L = Record<FamilyLang, string>;

/** Strength phrases, written as activities (never as traits of the child). */
const STRENGTHS: Record<string, L> = {
  explains_in_own_words: { en: "Explaining ideas in their own words", hi: "अपने शब्दों में बातें समझाना", mr: "स्वतःच्या शब्दांत समजावून सांगणे" },
  gives_local_example: { en: "Giving examples from around the village and home", hi: "आसपास और घर से उदाहरण देना", mr: "गावातील आणि घरातील उदाहरणे देणे" },
  applies_to_new_problem: { en: "Using what they learned on a new problem", hi: "सीखी हुई बात को नई समस्या पर लागू करना", mr: "शिकलेली गोष्ट नवीन प्रश्नात वापरणे" },
  uses_home_language_to_explain: { en: "Explaining in our home language", hi: "घर की भाषा में समझाना", mr: "घरच्या भाषेत समजावून सांगणे" },
  uses_new_vocabulary: { en: "Using new words", hi: "नए शब्दों का प्रयोग करना", mr: "नवीन शब्द वापरणे" },
  reads_with_understanding: { en: "Reading with understanding", hi: "समझकर पढ़ना", mr: "समजून वाचणे" },
  helps_peer: { en: "Helping classmates", hi: "साथियों की मदद करना", mr: "वर्गमित्रांना मदत करणे" },
  works_well_in_group: { en: "Working well with others in a group", hi: "समूह में मिलकर काम करना", mr: "गटात मिळून काम करणे" },
  fine_motor_confident: { en: "Drawing and writing with confidence", hi: "आत्मविश्वास से चित्र बनाना और लिखना", mr: "आत्मविश्वासाने चित्र काढणे आणि लिहिणे" },
  active_in_play: { en: "Taking an active part in play", hi: "खेल में सक्रिय भाग लेना", mr: "खेळात सक्रिय सहभाग घेणे" },
  asks_questions: { en: "Asking questions", hi: "प्रश्न पूछना", mr: "प्रश्न विचारणे" },
  volunteers_answer: { en: "Coming forward to answer", hi: "खुद आगे आकर उत्तर देना", mr: "स्वतःहून पुढे येऊन उत्तर देणे" },
};
export const isStrength = (noticed: string) => noticed in STRENGTHS;

const TIPS: Record<string, L> = {
  learning: {
    en: "Ask {name} to explain one thing they learned today, and listen.",
    hi: "{name} से रोज़ एक सीखी हुई बात समझाने को कहें, और ध्यान से सुनें।",
    mr: "{name} ला आज शिकलेली एक गोष्ट समजावून सांगायला सांगा आणि लक्षपूर्वक ऐका.",
  },
  language: {
    en: "Read or tell a story together for 10 minutes, in any language you speak at home.",
    hi: "रोज़ 10 मिनट साथ में पढ़ें या कहानी सुनाएँ, घर की किसी भी भाषा में।",
    mr: "रोज 10 मिनिटे एकत्र वाचा किंवा गोष्ट सांगा, घरी बोलल्या जाणाऱ्या कोणत्याही भाषेत.",
  },
  social_emotional: {
    en: "Ask who they worked with today and what they did together.",
    hi: "पूछें कि आज किसके साथ काम किया और साथ में क्या किया।",
    mr: "आज कोणासोबत काम केले आणि एकत्र काय केले, ते विचारा.",
  },
  physical: {
    en: "Make time for outdoor play, drawing, or helping with a small task at home.",
    hi: "बाहर खेलने, चित्र बनाने या घर के छोटे काम में हाथ बँटाने का समय दें।",
    mr: "बाहेर खेळणे, चित्र काढणे किंवा घरातील लहान कामात मदत करणे यासाठी वेळ द्या.",
  },
  participation: {
    en: "Praise questions at home. Asking is how children learn.",
    hi: "घर पर सवाल पूछने की तारीफ़ करें। पूछकर ही बच्चे सीखते हैं।",
    mr: "घरी प्रश्न विचारल्याबद्दल कौतुक करा. विचारूनच मुले शिकतात.",
  },
};

const TEXT = {
  hello: { en: "Namaste! A short update about {name} from class {cls}.", hi: "नमस्ते! कक्षा {cls} से {name} के बारे में एक छोटा-सा संदेश।", mr: "नमस्कार! वर्ग {cls} मधून {name} बद्दल थोडक्यात माहिती." },
  noticed: {
    en: "In the last {period} at school, we noticed {name}:",
    hi: "पिछले {period} स्कूल में हमने {name} को यह करते देखा:",
    mr: "मागील {period} शाळेत आम्ही {name} ला हे करताना पाहिले:",
  },
  settling: {
    en: "{name} is taking part in our class activities. We will share more soon.",
    hi: "{name} कक्षा की गतिविधियों में भाग ले रहे हैं। हम जल्द ही और बताएँगे।",
    mr: "{name} वर्गातील उपक्रमांत सहभागी होत आहे. लवकरच अधिक माहिती देऊ.",
  },
  topics: { en: "What we are learning:", hi: "हम क्या सीख रहे हैं:", mr: "आम्ही काय शिकत आहोत:" },
  tip: { en: "One idea for home:", hi: "घर के लिए एक सुझाव:", mr: "घरासाठी एक कल्पना:" },
  thanks: { en: "Thank you for your support.", hi: "आपके सहयोग के लिए धन्यवाद।", mr: "आपल्या सहकार्याबद्दल धन्यवाद." },
  sign: { en: "{teacher}, class teacher", hi: "{teacher}, कक्षा शिक्षक", mr: "{teacher}, वर्गशिक्षक" },
  consent: {
    en: "You agreed to receive these updates. Tell the school any time if you want them to stop.",
    hi: "आपने ये संदेश पाने की अनुमति दी है। रोकना चाहें तो कभी भी स्कूल को बताएँ।",
    mr: "हे संदेश मिळण्यास आपण परवानगी दिली आहे. थांबवायचे असल्यास कधीही शाळेला सांगा.",
  },
} satisfies Record<string, L>;

const PERIOD_TEXT: Record<Period, L> = {
  14: { en: "2 weeks", hi: "2 हफ़्तों में", mr: "2 आठवड्यांत" },
  30: { en: "month", hi: "महीने", mr: "महिन्यात" },
  90: { en: "3 months", hi: "3 महीनों में", mr: "3 महिन्यांत" },
};

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

export interface ComposeInput {
  learnerName: string;
  classLabel: string;
  teacherName: string;
  notes: Observation[];
  concepts: Map<string, Concept>;
  period: Period;
  lang: FamilyLang;
  personal: string;
  now?: Date;
}

export interface Composed {
  text: string;
  noteCount: number;
  strengths: string[];       // noticed keys used, most frequent first
  topics: string[];
  tipArea: string;
}

/** Notes inside the period, corrections applied. */
export function inPeriod(notes: Observation[], period: Period, now = new Date()): Observation[] {
  const from = new Date(now.getTime() - period * 86_400_000).toISOString().slice(0, 10);
  return current(notes).filter((o) => o.observed_at.slice(0, 10) >= from);
}

export function compose(i: ComposeInput): Composed {
  const notes = inPeriod(i.notes, i.period, i.now);
  const name = i.learnerName.split(" ")[0];
  const L = i.lang;

  const freq = new Map<string, number>();
  for (const o of notes) if (isStrength(o.noticed)) freq.set(o.noticed, (freq.get(o.noticed) ?? 0) + 1);
  const strengths = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);

  const topicCodes = [...new Set(notes.map((o) => o.concept_id))].slice(0, 3);
  const topics = topicCodes
    .map((c) => i.concepts.get(c)?.title[L])
    .filter((x): x is string => !!x);

  // Tip: the area the teacher is working on with the child (support notes),
  // otherwise the area with the fewest notes, otherwise learning. Stated as a
  // general idea, never as a problem.
  const support = notes.filter((o) => !isStrength(o.noticed));
  const areaCount = new Map<string, number>();
  for (const o of notes) areaCount.set(o.domain, (areaCount.get(o.domain) ?? 0) + 1);
  const tipArea = support[0]?.domain
    ?? (Object.keys(TIPS).find((a) => !areaCount.has(a)) ?? "learning");

  const lines: string[] = [fill(TEXT.hello[L], { name, cls: i.classLabel }), ""];
  if (strengths.length) {
    lines.push(fill(TEXT.noticed[L], { name, period: PERIOD_TEXT[i.period][L] }));
    for (const k of strengths) lines.push(`• ${STRENGTHS[k][L]}`);
  } else {
    lines.push(fill(TEXT.settling[L], { name }));
  }
  if (topics.length) lines.push("", `${TEXT.topics[L]} ${topics.join("; ")}`);
  lines.push("", TEXT.tip[L], fill(TIPS[tipArea][L], { name }));
  if (i.personal.trim()) lines.push("", i.personal.trim());
  lines.push("", TEXT.thanks[L], `— ${fill(TEXT.sign[L], { teacher: i.teacherName })}`, "", `(${TEXT.consent[L]})`);
  return { text: lines.join("\n"), noteCount: notes.length, strengths, topics, tipArea };
}

/** Best guess at the family's language: the notice they consented in, then the child's languages. */
export function familyLanguage(noticeLang: string | undefined, childLangs: string[]): FamilyLang {
  const ok = (l?: string): l is FamilyLang => l === "mr" || l === "hi" || l === "en";
  if (ok(noticeLang)) return noticeLang;
  return childLangs.find(ok) ?? "mr";
}
