"""Synthetic data generator. Child data never leaves the pilot environment, so
local, CI and staging run on generated learners only (build guide §6.1).

Usage:  python -m app.seed            (seeds DATABASE_URL, idempotent)
"""
from __future__ import annotations

import random
import time
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select

from .db import database
from .models import (
    AppUser, AuditLog, ClassSection, ClassTeacher, Concept, Consent, ConsentNotice, Enrolment, FamilyShare,
    Learner, NextStep, NextStepEvent, NextStepLearner, Observation, School, Tenant, next_seq,
)

IST = timezone(timedelta(hours=5, minutes=30))
NOTICE_VERSION = "2027.1"
# Notice texts are a synthetic DRAFT. Real notices need legal review and a
# native-speaker language lead for every language before any pilot.
NOTICES = {
    "en": ("Classroom notes: what we record and why",
           "ZP Primary School uses a classroom app to help teachers notice how each child is learning. "
           "With your permission:\n"
           "• Your child's teacher may write short notes about what your child did in class — never marks, ranks or labels.\n"
           "• Notes stay with the school. Only your child's teachers can read them.\n"
           "• You can ask to see, correct or remove your child's notes at any time.\n"
           "• You can say yes to some parts and no to others, and change your mind at any time by telling the school.\n"
           "Saying no will never affect your child's admission, mid-day meal or any benefit.",
           {"instruction": "Teachers write short classroom notes to plan teaching for your child.",
            "family_communication": "The school may share notes about your child's progress with you.",
            "aggregate_planning": "Counts without names may help the school and district plan support.",
            "model_improvement": "Notes, with names removed, may be used to improve the app's suggestions. "
                                 "This is separate and stays off unless you agree."}),
    "hi": ("कक्षा के नोट: हम क्या दर्ज करते हैं और क्यों",
           "जि.प. प्राथमिक शाला कक्षा में एक ऐप का उपयोग करती है, ताकि शिक्षक देख सकें कि हर बच्चा कैसे सीख रहा है। "
           "आपकी अनुमति से:\n"
           "• आपके बच्चे के शिक्षक कक्षा में बच्चे ने क्या किया, इस पर छोटे नोट लिख सकते हैं — कभी अंक, रैंक या लेबल नहीं।\n"
           "• नोट स्कूल के पास ही रहते हैं। केवल आपके बच्चे के शिक्षक उन्हें पढ़ सकते हैं।\n"
           "• आप कभी भी अपने बच्चे के नोट देखने, सुधारने या हटाने के लिए कह सकते हैं।\n"
           "• आप कुछ बातों के लिए हाँ और कुछ के लिए ना कह सकते हैं, और स्कूल को बताकर कभी भी अपना निर्णय बदल सकते हैं।\n"
           "ना कहने से आपके बच्चे के प्रवेश, मध्याह्न भोजन या किसी भी लाभ पर कोई असर नहीं पड़ेगा।",
           {"instruction": "शिक्षक आपके बच्चे के लिए पढ़ाई की योजना बनाने हेतु कक्षा के छोटे नोट लिखते हैं।",
            "family_communication": "स्कूल आपके बच्चे की प्रगति के बारे में नोट आपके साथ साझा कर सकता है।",
            "aggregate_planning": "नाम के बिना केवल गिनती, स्कूल और ज़िले को सहायता की योजना बनाने में मदद कर सकती है।",
            "model_improvement": "नाम हटाकर नोट ऐप के सुझाव बेहतर बनाने में उपयोग हो सकते हैं। "
                                 "यह अलग है और आपकी सहमति के बिना बंद रहता है।"}),
    "mr": ("वर्गातील नोंदी: आम्ही काय नोंदवतो आणि का",
           "जि.प. प्राथमिक शाळा वर्गात एक ॲप वापरते, जेणेकरून प्रत्येक मूल कसे शिकत आहे हे शिक्षकांना लक्षात येईल. "
           "तुमच्या परवानगीने:\n"
           "• तुमच्या मुलाचे शिक्षक वर्गात मुलाने काय केले याबद्दल छोट्या नोंदी लिहू शकतात — कधीही गुण, क्रमांक किंवा लेबल नाही.\n"
           "• नोंदी शाळेकडेच राहतात. फक्त तुमच्या मुलाचे शिक्षक त्या वाचू शकतात.\n"
           "• तुम्ही केव्हाही तुमच्या मुलाच्या नोंदी पाहण्याची, दुरुस्त करण्याची किंवा काढून टाकण्याची विनंती करू शकता.\n"
           "• तुम्ही काही गोष्टींना होय आणि काहींना नाही म्हणू शकता, आणि शाळेला सांगून केव्हाही निर्णय बदलू शकता.\n"
           "नाही म्हटल्याने तुमच्या मुलाच्या प्रवेशावर, मध्यान्ह भोजनावर किंवा कोणत्याही लाभावर परिणाम होणार नाही.",
           {"instruction": "तुमच्या मुलासाठी अध्यापनाचे नियोजन करण्यासाठी शिक्षक वर्गातील छोट्या नोंदी लिहितात.",
            "family_communication": "शाळा तुमच्या मुलाच्या प्रगतीबद्दलच्या नोंदी तुमच्याशी शेअर करू शकते.",
            "aggregate_planning": "नावांशिवाय फक्त आकडेवारी शाळा व जिल्ह्याला मदतीचे नियोजन करण्यास उपयोगी पडू शकते.",
            "model_improvement": "नावे काढून नोंदी ॲपच्या सूचना सुधारण्यासाठी वापरल्या जाऊ शकतात. "
                                 "हे वेगळे आहे आणि तुमच्या संमतीशिवाय बंद राहते."}),
}
PARENT_FIRST = ["Sunita", "Rajesh", "Kavita", "Santosh", "Manisha", "Ganesh", "Lata", "Vijay", "Asha", "Suresh"]
RELATIONSHIPS = ["mother", "father", "mother", "guardian", "mother", "father", "grandparent"]

# Synthetic classroom history, weighted so one area is visibly under-noticed
# (the home screen's "balance" card should have something true to say).
HISTORY_NOTICED = [
    ("learning", "explains_in_own_words", 14), ("learning", "gives_local_example", 10),
    ("learning", "applies_to_new_problem", 7), ("learning", "needs_support_with_step", 9),
    ("learning", "shows_misconception", 4), ("language", "uses_home_language_to_explain", 8),
    ("language", "uses_new_vocabulary", 6), ("language", "reads_with_understanding", 6),
    ("language", "needs_support_reading", 4), ("social_emotional", "helps_peer", 7),
    ("social_emotional", "works_well_in_group", 6), ("social_emotional", "seems_withdrawn_today", 2),
    ("physical", "fine_motor_confident", 1), ("physical", "active_in_play", 1),
    ("participation", "asks_questions", 6), ("participation", "volunteers_answer", 6),
    ("participation", "did_not_participate_today", 2),
]
HISTORY_CONTEXTS = ["whole_class", "group_activity", "group_activity", "one_to_one", "written_work", "outdoor", None]
HISTORY_NOTES = [
    "Used the village well as her example.", "Counted mangoes in tens without help.",
    "Explained the water cycle in Marathi to her group.", "Needed help carrying over in tens.",
    "Asked why leaves change colour.", "Read the story aloud and retold the ending.",
    "Helped a new classmate find the page.", "Drew the food chain with arrows.", None, None, None, None,
]

TENANT_ID = "00000000-0000-4000-8000-000000000001"
SCHOOL_ID = "00000000-0000-4000-8000-000000000101"

TEACHERS = [
    # id, name, token, classes
    ("00000000-0000-4000-8000-000000001001", "Meena Patil", "dev-teacher-meena", ["3A"]),
    ("00000000-0000-4000-8000-000000001002", "Arjun Shinde", "dev-teacher-arjun", ["3A", "3B"]),
    # Joined mid-year, not yet given a class: the head teacher assigns one.
    ("00000000-0000-4000-8000-000000001005", "Kavita Deshpande", "dev-teacher-kavita", []),
]
HEAD_TEACHER = ("00000000-0000-4000-8000-000000001003", "Sunita Kulkarni", "dev-head-sunita")
# A second, smaller school in the same district, so district figures compare schools.
SCHOOL2_ID = "00000000-0000-4000-8000-000000000102"
TEACHERS2 = [("00000000-0000-4000-8000-000000001006", "Rahul Gaikwad", "dev-teacher-rahul", ["3A"])]
DISTRICT = ("00000000-0000-4000-8000-000000001004", "District Officer (demo)", "dev-district-officer")

FIRST = ["Aarav", "Ananya", "Ravi", "Sneha", "Kabir", "Pooja", "Omkar", "Sakshi", "Rohan", "Isha",
         "Yash", "Gauri", "Tanvi", "Aditya", "Shruti", "Pranav", "Neha", "Siddhi", "Vedant", "Asmita",
         "Harsh", "Komal", "Rutuja", "Sahil", "Prachi", "Atharva", "Diya", "Kunal", "Mrunal", "Tejas"]
LAST = ["Pawar", "Jadhav", "More", "Shinde", "Gaikwad", "Bhosale", "Kale", "Deshmukh", "Salunkhe", "Mane"]

CONCEPTS = [
    ("EVS.3.INT-01", 3, "EVS", "Plants and animals depend on one another", "पौधे और जानवर एक-दूसरे पर निर्भर हैं", ["EVS.2.LIV-03"]),
    ("EVS.3.WAT-01", 3, "EVS", "Where our water comes from", "हमारा पानी कहाँ से आता है", []),
    ("EVS.3.FOOD-02", 3, "EVS", "Food from plants and animals", "पौधों और जानवरों से भोजन", []),
    ("MATH.3.NUM-04", 3, "MATH", "Place value up to 999", "999 तक स्थानीय मान", ["MATH.2.NUM-03"]),
    ("MATH.3.ADD-02", 3, "MATH", "Addition with carrying", "हासिल वाला जोड़", ["MATH.3.NUM-04"]),
    ("LANG.3.READ-01", 3, "LANG", "Reads a short story aloud with understanding", "छोटी कहानी समझकर पढ़ना", []),
]

_ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def ulid(rng: random.Random, ms: int | None = None) -> str:
    ms = int(time.time() * 1000) if ms is None else ms
    t = ""
    for _ in range(10):
        t = _ULID_ALPHABET[ms % 32] + t
        ms //= 32
    return t + "".join(rng.choice(_ULID_ALPHABET) for _ in range(16))


def _ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def _seed_notices(s) -> None:
    for lang, (title, body, purposes) in NOTICES.items():
        s.add(ConsentNotice(version=NOTICE_VERSION, language=lang, tenant_id=TENANT_ID, title=title, body=body,
                            purposes=purposes, published_at="2026-06-01", server_seq=next_seq(s)))
    s.flush()


def _seed_consent(s, rng: random.Random, learners: list[tuple[Learner, str, int, int]], revoke_one: bool = True) -> None:
    """Most families have consented; the last learner in each class has not yet
    (the UI must show and handle that); one family withdrew family_communication."""
    for learner, label, n, per_class in learners:
        if n == per_class - 1:
            continue  # consent form not yet returned
        surname = learner.display_name.split()[-1]
        parent = f"{rng.choice(PARENT_FIRST)} {surname}"
        rel = RELATIONSHIPS[n % len(RELATIONSHIPS)]
        lang = "mr" if n % 3 else "hi"
        when = datetime(2026, 6, 15 + n % 5, 10, 30, tzinfo=IST)
        purposes = ["instruction", "aggregate_planning"]
        if n % 7 != 3:
            purposes.insert(1, "family_communication")
        if n == 4:
            purposes.append("model_improvement")
        grants = {}
        for p in purposes:
            cid = ulid(rng, _ms(when))
            grants[p] = cid
            s.add(Consent(id=cid, tenant_id=TENANT_ID, subject_id=learner.id, purpose_code=p, action="grant",
                          notice_version=NOTICE_VERSION, notice_language=lang, granted_by=parent, relationship=rel,
                          granted_at=when.astimezone(timezone.utc).replace(tzinfo=None),
                          evidence_ref=f"Paper form {label}-{n + 1:02d}", recorded_by=HEAD_TEACHER[0],
                          device_id="office-desktop", server_seq=next_seq(s)))
        if revoke_one and label == "3A" and n == 1 and "family_communication" in grants:
            later = datetime(2026, 9, 10, 11, 0, tzinfo=IST)
            s.flush()
            s.add(Consent(id=ulid(rng, _ms(later)), tenant_id=TENANT_ID, subject_id=learner.id,
                          purpose_code="family_communication", action="revoke", notice_version=NOTICE_VERSION,
                          notice_language=lang, granted_by=parent, relationship=rel,
                          revoked_at=later.astimezone(timezone.utc).replace(tzinfo=None),
                          revokes_id=grants["family_communication"], evidence_ref="Letter to school",
                          recorded_by=HEAD_TEACHER[0], device_id="office-desktop", server_seq=next_seq(s)))
    s.flush()


def _seed_history(s, rng: random.Random, classes: dict[str, ClassSection],
                  learners: list[tuple[Learner, str, int, int]], days: int = 21,
                  authors: dict[str, str] | None = None, per_day: tuple[int, int] = (4, 9),
                  shares: tuple[int, int] = (9, 5)) -> int:
    """Synthetic past notes (never today's), by each class's teacher."""
    authors = authors or {"3A": TEACHERS[0][0], "3B": TEACHERS[1][0]}
    concepts = [c[0] for c in CONCEPTS]
    weights = [w for *_, w in HISTORY_NOTICED]
    count = 0
    today = date.today()
    for back in range(days, 0, -1):
        day = today - timedelta(days=back)
        if day.weekday() == 6:      # Sunday
            continue
        for label, cls in classes.items():
            pool = [l for l, lab, n, per in learners if lab == label and n != per - 1]
            topic = concepts[(back // 3) % len(concepts)]
            for learner in rng.sample(pool, k=min(len(pool), rng.randint(*per_day))):
                domain, noticed, _ = rng.choices(HISTORY_NOTICED, weights=weights)[0]
                at = datetime(day.year, day.month, day.day, rng.randint(9, 13), rng.randint(0, 59), tzinfo=IST)
                oid = ulid(rng, _ms(at))
                s.add(Observation(
                    id=oid, tenant_id=TENANT_ID, learner_id=learner.id, class_section_id=cls.id, concept_id=topic,
                    domain=domain, noticed=noticed, context=rng.choice(HISTORY_CONTEXTS), note=rng.choice(HISTORY_NOTES),
                    observed_at=at.astimezone(timezone.utc).replace(tzinfo=None), observed_offset_min=330,
                    author_id=authors[label], device_id=f"tablet-{label.lower()}", client_seq=count + 1,
                    server_seq=next_seq(s)))
                s.add(AuditLog(tenant_id=TENANT_ID, actor_id=authors[label], device_id=f"tablet-{label.lower()}",
                               action="observation.create", entity="observation", entity_id=oid,
                               purpose="classroom_instruction", policy_version="2027.01-s2",
                               at=at.astimezone(timezone.utc).replace(tzinfo=None)))
                count += 1
    s.flush()
    _seed_family_shares(s, rng, classes, learners, authors, shares)
    return count


def _seed_family_shares(s, rng: random.Random, classes: dict[str, ClassSection],
                        learners: list[tuple[Learner, str, int, int]], authors: dict[str, str],
                        counts: tuple[int, int] = (9, 5)) -> None:
    """A few progress updates already sent home (only where the family agreed)."""
    today = date.today()
    for label, cls in classes.items():
        eligible = [(l, n) for l, lab, n, per in learners
                    if lab == label and n != per - 1 and n % 7 != 3 and not (label == "3A" and n == 1)]
        teacher = next(t[1] for t in TEACHERS + TEACHERS2 if t[0] == authors[label])
        for learner, n in rng.sample(eligible, k=min(len(eligible), counts[0] if label == "3A" else counts[1])):
            day = today - timedelta(days=rng.randint(2, 20))
            at = datetime(day.year, day.month, day.day, 16, rng.randint(0, 59), tzinfo=IST)
            first = learner.display_name.split()[0]
            msg = (f"Namaste! A short update about {first} from class {label}.\n\n"
                   f"Over the last 2 weeks we noticed {first} explaining ideas in their own words and "
                   f"helping classmates during group work.\n\n"
                   f"At home: ask {first} to explain one thing they learned today.\n\n— {teacher}, class teacher")
            fid = ulid(rng, _ms(at))
            s.add(FamilyShare(id=fid, tenant_id=TENANT_ID, learner_id=learner.id, class_section_id=cls.id,
                              period_days=14, note_count=rng.randint(2, 6), language="en",
                              channel=rng.choice(["whatsapp", "whatsapp", "print", "sms"]), message=msg,
                              shared_by=authors[label], device_id=f"tablet-{label.lower()}",
                              shared_at=at.astimezone(timezone.utc).replace(tzinfo=None), shared_offset_min=330,
                              server_seq=next_seq(s)))
            s.add(AuditLog(tenant_id=TENANT_ID, actor_id=authors[label], device_id=f"tablet-{label.lower()}",
                           action="family.share", entity="family_share", entity_id=fid,
                           purpose="family_communication", policy_version="2027.01-s3",
                           at=at.astimezone(timezone.utc).replace(tzinfo=None)))
    s.flush()


def seed(learners_per_class: int = 30, rng_seed: int = 7, history: bool = False) -> dict:
    rng = random.Random(rng_seed)
    base_ms = 1_798_761_600_000  # fixed epoch so seeded IDs are stable
    with database.session() as s:
        if s.get(Tenant, TENANT_ID):
            return {"seeded": False}
        s.add(Tenant(id=TENANT_ID, name="Demo State (synthetic)"))
        s.flush()
        s.add(School(id=SCHOOL_ID, tenant_id=TENANT_ID, name="ZP Primary School, Demo Village",
                     district="Demo District", medium="mr", languages=["mr", "hi", "en"],
                     external_refs={"udise_code": "00000000000"}))
        s.flush()

        classes: dict[str, ClassSection] = {}
        for i, label in enumerate(["3A", "3B"]):
            c = ClassSection(id=ulid(rng, base_ms + i), tenant_id=TENANT_ID, school_id=SCHOOL_ID,
                             grade=int(label[0]), section=label[1:], academic_year="2026-27",
                             server_seq=next_seq(s))
            s.add(c)
            classes[label] = c

        for code, grade, subject, en, hi, prereq in CONCEPTS:
            s.add(Concept(code=code, grade=grade, subject=subject, title={"en": en, "hi": hi},
                          prerequisites=prereq, misconceptions=[], release="2027.01-seed",
                          server_seq=next_seq(s)))

        for uid, name, token, cls in TEACHERS:
            s.add(AppUser(id=uid, tenant_id=TENANT_ID, school_id=SCHOOL_ID, name=name, role="teacher",
                          preferred_language="mr", dev_token=token))
        s.add(AppUser(id=HEAD_TEACHER[0], tenant_id=TENANT_ID, school_id=SCHOOL_ID, name=HEAD_TEACHER[1],
                      role="head_teacher", dev_token=HEAD_TEACHER[2]))
        s.add(AppUser(id=DISTRICT[0], tenant_id=TENANT_ID, school_id=None, name=DISTRICT[1],
                      role="district_officer", dev_token=DISTRICT[2]))
        s.flush()
        for uid, _, _, cls in TEACHERS:
            for label in cls:
                s.add(ClassTeacher(class_section_id=classes[label].id, user_id=uid))

        roll = 0
        made: list[tuple[Learner, str, int, int]] = []
        for ci, (label, c) in enumerate(classes.items()):
            for n in range(learners_per_class):
                roll += 1
                lid = ulid(rng, base_ms + 1000 + roll)
                learner = Learner(id=lid, tenant_id=TENANT_ID, school_id=SCHOOL_ID, local_id=f"{label}-{n + 1:02d}",
                                  display_name=f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                                  dob_month=f"2018-{rng.randint(1, 12):02d}", languages=["mr", "hi"],
                                  server_seq=next_seq(s))
                s.add(learner)
                s.flush()
                s.add(Enrolment(id=ulid(rng, base_ms + 5000 + roll), tenant_id=TENANT_ID, learner_id=lid,
                                class_section_id=c.id, start_date="2026-06-15", server_seq=next_seq(s)))
                made.append((learner, label, n, learners_per_class))
        s.flush()
        # A separate generator, so adding governance data never changes learner names.
        _seed_notices(s)
        _seed_consent(s, random.Random(rng_seed + 1), made)
        notes = _seed_history(s, random.Random(rng_seed + 2), classes, made) if history else 0
        if history:
            _seed_next_steps(s, random.Random(rng_seed + 4), classes)
        school2 = _seed_school2(s, random.Random(rng_seed + 3), learners_per_class, history)
        return {"seeded": True, "classes": {k: v.id for k, v in classes.items()}, "history_notes": notes,
                "school2": school2}


SUPPORT_KEYS = ("needs_support_with_step", "shows_misconception", "needs_support_reading")
TIP = {"needs_support_with_step": "break it into small steps, show each one with something they can see or touch, do one together, then let them try",
       "shows_misconception": "start from the common mix-up and let them test it with objects or drawings",
       "needs_support_reading": "read a short passage together, then let them retell it in their own words"}


def _seed_next_steps(s, rng: random.Random, classes: dict[str, ClassSection]) -> None:
    """Past decisions on suggested next steps, so the demo shows a planned step,
    a finished one and a turned-down one (same rules the device runs)."""
    today = date.today()
    titles = {c[0]: c[3] for c in CONCEPTS}
    plan = {"3A": [("accepted", 9, 6), ("accepted", 2, None)], "3B": [("rejected", 4, None)]}
    authors = {"3A": TEACHERS[0][0], "3B": TEACHERS[1][0]}
    used: set[str] = set()
    for label, cls in classes.items():
        notes = s.execute(select(Observation).where(Observation.class_section_id == cls.id,
                                                    Observation.noticed.in_(SUPPORT_KEYS))).scalars().all()
        for decision, days_ago, done_days_ago in plan.get(label, []):
            decided = datetime.combine(today - timedelta(days=days_ago), datetime.min.time()).replace(
                hour=15, minute=30, tzinfo=IST)
            cutoff = decided.astimezone(timezone.utc).replace(tzinfo=None)
            groups: dict[str, dict[str, list[Observation]]] = {}
            for o in notes:
                if o.observed_at < cutoff and o.concept_id not in used:
                    groups.setdefault(o.concept_id, {}).setdefault(o.learner_id, []).append(o)
            if not groups:
                continue
            concept, members = max(groups.items(), key=lambda kv: len(kv[1]))
            used.add(concept)
            members = dict(list(members.items())[:4])
            n = len(members)
            first = next(iter(members.values()))[0]
            rule = "reteach.small_group" if n >= 3 else "practice.guided"
            topic, tip = titles[concept], TIP[first.noticed]
            text = (f"Re-teach “{topic}” to a small group of {n}: {tip}." if n >= 3 else
                    f"Give {n} learners a few minutes of guided practice on “{topic}”: {tip}." if n > 1 else
                    f"Give one learner a few minutes of guided practice on “{topic}”: {tip}.")
            sid = ulid(rng, _ms(decided))
            s.add(NextStep(id=sid, tenant_id=TENANT_ID, class_section_id=cls.id, concept_id=concept,
                           kind="reteach" if n >= 3 else "practice", audience="group", rule_id=rule,
                           rule_version="2027.01-v0", origin="rule", confidence="check", language="en",
                           suggested_text=text, decision=decision, final_text=text if decision == "accepted" else None,
                           reason_code="not_now" if decision == "rejected" else None, decided_by=authors[label],
                           device_id=f"tablet-{label.lower()}", decided_at=cutoff, decided_offset_min=330,
                           server_seq=next_seq(s)))
            s.flush()
            for lid, obs in members.items():
                s.add(NextStepLearner(next_step_id=sid, learner_id=lid, tenant_id=TENANT_ID,
                                      evidence_ids=[o.id for o in obs[:3]]))
            s.add(AuditLog(tenant_id=TENANT_ID, actor_id=authors[label], device_id=f"tablet-{label.lower()}",
                           action=f"nextstep.{'accept' if decision == 'accepted' else 'reject'}", entity="next_step",
                           entity_id=sid, purpose="classroom_instruction", policy_version="2027.01-s5", at=cutoff))
            if done_days_ago is not None:
                at = decided + timedelta(days=days_ago - done_days_ago)
                at_utc = at.astimezone(timezone.utc).replace(tzinfo=None)
                s.add(NextStepEvent(id=ulid(rng, _ms(at)), tenant_id=TENANT_ID, next_step_id=sid,
                                    class_section_id=cls.id, to_status="done", note=None, actor_id=authors[label],
                                    device_id=f"tablet-{label.lower()}", at=at_utc, at_offset_min=330,
                                    server_seq=next_seq(s)))
                s.add(AuditLog(tenant_id=TENANT_ID, actor_id=authors[label], device_id=f"tablet-{label.lower()}",
                               action="nextstep.done", entity="next_step", entity_id=sid,
                               purpose="classroom_instruction", policy_version="2027.01-s5", at=at_utc))
    s.flush()


def _seed_school2(s, rng: random.Random, per_class: int, history: bool) -> dict:
    s.add(School(id=SCHOOL2_ID, tenant_id=TENANT_ID, name="ZP Primary School, Demo Hamlet",
                 district="Demo District", medium="mr", languages=["mr", "hi"],
                 external_refs={"udise_code": "00000000001"}))
    s.flush()
    cls = ClassSection(id=ulid(rng, 1_798_761_700_000), tenant_id=TENANT_ID, school_id=SCHOOL2_ID, grade=3,
                       section="A", academic_year="2026-27", server_seq=next_seq(s))
    s.add(cls)
    for uid, name, token, _ in TEACHERS2:
        s.add(AppUser(id=uid, tenant_id=TENANT_ID, school_id=SCHOOL2_ID, name=name, role="teacher",
                      preferred_language="mr", dev_token=token))
    s.flush()
    s.add(ClassTeacher(class_section_id=cls.id, user_id=TEACHERS2[0][0]))
    made = []
    for n in range(per_class):
        lid = ulid(rng, 1_798_761_800_000 + n)
        l = Learner(id=lid, tenant_id=TENANT_ID, school_id=SCHOOL2_ID, local_id=f"3A-{n + 1:02d}",
                    display_name=f"{rng.choice(FIRST)} {rng.choice(LAST)}", dob_month=f"2018-{rng.randint(1, 12):02d}",
                    languages=["mr"], server_seq=next_seq(s))
        s.add(l)
        s.flush()
        s.add(Enrolment(id=ulid(rng, 1_798_761_900_000 + n), tenant_id=TENANT_ID, learner_id=lid,
                        class_section_id=cls.id, start_date="2026-06-15", server_seq=next_seq(s)))
        made.append((l, "3A", n, per_class))
    s.flush()
    _seed_consent(s, rng, made, revoke_one=False)
    notes = _seed_history(s, rng, {"3A": cls}, made, authors={"3A": TEACHERS2[0][0]}, per_day=(1, 4),
                          shares=(2, 0)) if history else 0
    return {"school_id": SCHOOL2_ID, "class_id": cls.id, "history_notes": notes}


if __name__ == "__main__":
    from . import config

    database.configure(config.DATABASE_URL)
    database.init_schema()
    result = seed(history=True)
    print("Seed:", result)
    print("Dev login tokens (synthetic users):")
    for _, name, token, cls in TEACHERS:
        print(f"  {token:24s} {name} (teacher, classes {', '.join(cls) or 'none yet'})")
    for _, name, token, cls in TEACHERS2:
        print(f"  {token:24s} {name} (teacher, second school, class {', '.join(cls)})")
    print(f"  {HEAD_TEACHER[2]:24s} {HEAD_TEACHER[1]} (head teacher)")
    print(f"  {DISTRICT[2]:24s} {DISTRICT[1]} (district officer)")
