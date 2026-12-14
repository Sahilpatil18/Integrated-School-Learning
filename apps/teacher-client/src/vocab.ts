// Controlled vocabulary for quick observations. Strengths-first wording: the
// app records what a child did, never a label for who the child is.
// Keys are stable (they are stored); labels are translatable.
export interface Choice { key: string; en: string; hi: string; /** shorter English label for tight tab rows */ enShort?: string }

export const DOMAINS: Choice[] = [
  { key: "learning", en: "Learning", hi: "सीखना" },
  { key: "language", en: "Language", hi: "भाषा" },
  { key: "social_emotional", en: "Social & emotional", enShort: "Social", hi: "सामाजिक-भावनात्मक" },
  { key: "physical", en: "Physical", hi: "शारीरिक" },
  { key: "participation", en: "Participation", enShort: "Taking part", hi: "भागीदारी" },
];

export const NOTICED: Record<string, Choice[]> = {
  learning: [
    { key: "explains_in_own_words", en: "Explains in own words", hi: "अपने शब्दों में समझाया" },
    { key: "gives_local_example", en: "Gives a local example", hi: "स्थानीय उदाहरण दिया" },
    { key: "applies_to_new_problem", en: "Applies it to a new problem", hi: "नई समस्या पर लागू किया" },
    { key: "needs_support_with_step", en: "Needs support with a step", hi: "एक चरण में मदद चाहिए" },
    { key: "shows_misconception", en: "Shows a common misconception", hi: "आम गलतफहमी दिखी" },
  ],
  language: [
    { key: "uses_home_language_to_explain", en: "Explains in home language", hi: "घर की भाषा में समझाया" },
    { key: "uses_new_vocabulary", en: "Uses new vocabulary", hi: "नए शब्दों का प्रयोग" },
    { key: "reads_with_understanding", en: "Reads with understanding", hi: "समझकर पढ़ा" },
    { key: "needs_support_reading", en: "Needs support reading", hi: "पढ़ने में मदद चाहिए" },
  ],
  social_emotional: [
    { key: "helps_peer", en: "Helps a classmate", hi: "साथी की मदद की" },
    { key: "works_well_in_group", en: "Works well in group", hi: "समूह में अच्छा काम" },
    { key: "seems_withdrawn_today", en: "Seems withdrawn today", hi: "आज चुप-चुप लगा" },
  ],
  physical: [
    { key: "fine_motor_confident", en: "Confident with drawing / writing", hi: "चित्र/लेखन में आत्मविश्वास" },
    { key: "active_in_play", en: "Active in play", hi: "खेल में सक्रिय" },
  ],
  participation: [
    { key: "asks_questions", en: "Asks questions", hi: "प्रश्न पूछे" },
    { key: "volunteers_answer", en: "Volunteers an answer", hi: "खुद से उत्तर दिया" },
    { key: "did_not_participate_today", en: "Did not take part today", hi: "आज भाग नहीं लिया" },
  ],
};

export const CONTEXTS: Choice[] = [
  { key: "whole_class", en: "Whole class", hi: "पूरी कक्षा" },
  { key: "group_activity", en: "Group activity", hi: "समूह गतिविधि" },
  { key: "one_to_one", en: "One-to-one", hi: "एक-से-एक" },
  { key: "written_work", en: "Written work", hi: "लिखित कार्य" },
  { key: "outdoor", en: "Outdoors", hi: "बाहर" },
];

export type Lang = "en" | "hi";

export const label = (list: Choice[], key: string | null, lang: Lang = "en") => {
  const c = list.find((x) => x.key === key);
  return c ? c[lang] : key ?? "";
};
export const noticedLabel = (domain: string, key: string, lang: Lang = "en") => label(NOTICED[domain] ?? [], key, lang);

/** Domain tone name (maps to CSS tokens --d-<tone>). Always paired with an icon. */
export const DOMAIN_TONE: Record<string, string> = {
  learning: "learning",
  language: "language",
  social_emotional: "social",
  physical: "physical",
  participation: "participation",
};
