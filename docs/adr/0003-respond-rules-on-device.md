# ADR-0003: Next-step suggestions run as rules on the device

Status: accepted        Date: 2026-12-14        Supersedes: —

## Context
Slice 2 ("Respond", build guide §3, sprint 4) needs a suggested next step
(re-teach, practice or stretch) with the evidence and the reason attached, and
the teacher accepts, edits or rejects it. Teachers work offline for whole days,
and the guide requires a rules-based path that keeps working when any AI layer
is unavailable (P6).

## Options considered
1. Server computes suggestions on request (Appendix C `POST /v1/plans/{id}/recommendations`).
   Needs the network at the moment a teacher wants one.
2. Rules run on the device, over the notes already stored there.  ← chosen
3. A model. Out of scope until the concept graph and the evaluation set exist (P3).

## Decision
* `src/respond.ts` holds versioned rules (`RULE_VERSION`, `rule_id`), a pure
  function of the class's notes from the last 21 days. Only learning and
  language notes, only children with active instruction consent.
* A suggestion is not stored. The teacher's **decision** is: an append-only
  `next_step` row (rule id and version, confidence, the suggested text, the
  decision, the final text, and a reason code if rejected) plus one
  `next_step_learner` row per child, each with the ids of the notes cited.
* Stored text never names a child. The group is kept separately, so an erasure
  removes one child (the `next_step_learner` row, an erasable table) without
  destroying the rest of the record.
* The server re-checks everything the device claims: the teacher's scope,
  consent for every child, and that each cited note is about that child, in
  that class, on that topic. A step with no evidence is refused.
* Status uses a validated state machine: planned → done | dropped. A repeat of
  the current state (two offline devices) is acknowledged without a duplicate
  row. Any other transition is refused with `illegal_transition`.

## Consequences
* Suggestions work offline and are identical on every device holding the same notes.
* Reason codes for rejections are the training signal for improving the rules
  (§13.3), and they are visible to the school only as counts.
* A rule change ships with a client release. `rule_version` on every decision
  keeps old decisions interpretable.
* The suggestion wording exists in English and Hindi only. It needs review by a
  native-speaker language lead, plus a Marathi version, before the pilot.
