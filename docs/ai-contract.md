# Live-AI authority boundary and output contract (#31)

> **AI interprets. The product controls evidence and state.**

This is the contract for the first live-AI version. Code: `src/ai/contract.js` (shapes), `src/ai/validate.js` (the gate), `src/ai/context.js` (what a model is given), `src/ai/baseline.js` (the deterministic producer and fallback). Evidence semantics: `docs/evidence-contract.md`.

## Who owns what

| The model may | The product (application logic) owns |
|---|---|
| Propose working taste hypotheses from typed evidence | Whether an action is experienced taste, intent, setting or lookup |
| Write the "Why this one?" for a pick, citing evidence | Provenance and source of every piece of evidence |
| Notice possible contradictions, exceptions, cross-domain links | User-confirmed vs model-inferred status (a model can never mark anything user-confirmed) |
| Propose refinements after feedback | Confidence thresholds (the same as the Taste Profile, #26) |
| Choose among eligible candidates | Which items are eligible (not seen, not reacted to, area on, in the curated pool) |
| Generate questions for reflective flows (later: Tastebreak) | All state changes and persistence; domain and context scoping; user corrections and their authority |

A model's answer is only ever a **proposal**. It is validated, stamped and then shown; it is never written into evidence.

## What the model is given
`buildContext(state)`: typed evidence records (`ref: "ev:<itemId>"`, kind, class, domains, source; see `evidence.js`), the eligible candidates, whether a curveball is allowed, user-confirmed statements about patterns, and contexts the user gave (none yet). Never a prose summary, and never anything it could mistake for permission to change state.

## Response shapes

**Hypotheses** `{ hypotheses: [...], insufficientEvidence }`. Each hypothesis: `label`, `claim`, `evidence` (refs, at least one), `counter` (refs), `domains`, `crossDomain` (untested / tentative / supported), `level` (emerging / supported / strong), `conditional`, `context` (null unless the user gave one). `insufficientEvidence: true` with an empty list is a valid answer.

**Picks** `{ picks: [...] }`. Each pick: `itemId` (one of the candidates), `anchor` (#28 Stage 1: setting / character / structure / tone / theme / pacing / voice, chosen before the why), `why`, `cites` (refs, at least one), `tests` (hypothesis id or null), `kind` (pick / curveball).

## What the validator does (hard rules)

| Situation | What happens |
|---|---|
| Invalid structure | That proposal is rejected; if nothing valid is left, fall back |
| A citation points at evidence that doesn't exist | Rejected |
| Support cites intent (Save, Not interested, or a legacy untried More/Less) | Rejected: interest is not experience |
| Support cites something the user disliked | Rejected: contradicts explicit evidence |
| Claims a domain with no cited support there | Rejected |
| Cross-domain status beyond what the evidence shows | Rejected: cross-domain links start as hypotheses. The live profile clamps it first (#228): only things the user tried count, so a link resting on starter favorites alone is "untested", one tried thing in each of two areas is at most "tentative". Favorites picked during setup are starter favorites only until setup ends; after that they count as tried (Dec 23, see evidence-contract.md) |
| A refresh leaves out an earlier pattern | **Carried forward** (#228) unless two or more tried-and-disliked items fall in its areas or the user said "not me"; it is re-checked like any proposal. One miss never rewrites the profile |
| Confidence above what the evidence allows | **Kept, but lowered** to the product's level, and noted |
| The user said this pattern is "not me" | Rejected: user-confirmed outranks inference |
| States a single identity ("your aesthetic is...") | Rejected |
| Genre-only or too short to test ("likes fantasy") | Rejected |
| Invents a context the user never gave | Rejected |
| Pick not among the eligible candidates (invented, already seen, area off) | Rejected |
| Pick with no citations, or resting only on intent | Rejected |
| Circular reasoning ("matches your taste") | Rejected |
| An unknown anchor, or a third pick in one set with the same anchor (#28 Stage 1) | Rejected; the rest of the set is kept |
| More than one curveball, or a curveball when they are off | Rejected |
| A curveball on explicitly adult-tagged content ("Smut", "Erotica") when nothing the user tried carries such a tag (#257) | Rejected; the no-AI fallback skips to the next candidate for that slot. Regular picks are unaffected |
| A cross-medium test (a `bridge` candidate, #252): a second one in the set, one into an area that is off, one that doesn't cite the item it was found from, or one whose why doesn't say it's a test | Rejected. Bridge candidates are only offered with Surprise Me on and the filter on All, at most one per set |
| A pattern uses a reason word ("flat", "too slow", "exposition") that no cited item carries, or pairs it with a different dimension than the user did (#256) | Rejected: user reasons belong to their own item and dimension |
| A pattern states a general rule ("always", "even when", "regardless of") from fewer than three items (#256) | **Kept, but marked conditional**, and noted |
| Model error, timeout, or too little survives | **Fall back** to the deterministic result and say so |

Everything accepted is stamped `authority: "inferred"`, `source: "model"` and the contract version.

## Why-line check (after validation, picks only)
`checkWhyLines` (`src/ai/why-lines.js`, Nov 14) runs on the accepted picks. It never drops a pick. When a pick's why is **generic** (circular, or fewer than two specific words once titles, reaction verbs, genre words and filler are removed), **repeats** another pick's wording (it would reach the stress eval's per-set gate: same two-word opening, a 3-word phrase or stock-word family already in two earlier lines, or the "you loved in <title>" frame already in two), or names **no cited item** by a recognisable form of its title, the why is replaced with a plain line that names a liked cited item ("Because you liked Circe."; a cross-medium test keeps "A book test, found from Arrival."). Earlier lines are kept and later ones replaced. The pick carries `ai.whyReplaced` (the reasons), the response `meta.whyReplaced` (the count), and the server log a `whyLines` stage with counts only. The wording measures are shared with the stress eval (`src/ai/phrasing.js`).

## Failing conservatively
`acceptOrFallback(result, deterministic)`: on an error, a timeout, or fewer valid items than needed, the product uses the deterministic answer (`src/ai/baseline.js`) and records why. It never fills gaps with invented certainty. Too little evidence is an acceptable answer.

## Not yet
- Contexts (taste modes) aren't collected, so any context a model offers is rejected.

(Since this was written: the live calls shipped as `api/recommendations.mjs` and `api/hypotheses.mjs`, with transport in `src/server/anthropic.mjs`, and pattern statements can be made from the Taste Profile and My Tastemake. Current models and setup: `docs/HANDOFF.md`.)
