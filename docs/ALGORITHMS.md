# Matching, step by step

## 1. What is a vector?

A vector here is an ordered list of numbers. `[20, 80, 60]` could mean sociability 20, communication 80, and planning 60. The order and scale must be the same for everyone. A person's *own* vector describes them; their *desired partner* vector describes what they seek. Comparing two own vectors only measures similarity. Dating discovery needs directional preference comparisons.

## 2. Filter before scoring

`eligibility(viewer, candidate)` checks each person's hard rules against the other person. If either fails, scoring is irrelevant. Unknown optional traits are not hard failures. The prototype defaults to an adult-only requirement, single availability, and at most three active matches. A low soft score never excludes an eligible profile.

## 3. Calculate a direction

For each numeric trait, the prototype uses `1 - abs(desired - actual) / 100`. A desired sociability of 80 and actual 60 gives `0.8`. A relationship goal match gives 1 or 0. Shared interests use Jaccard overlap: common interests divided by distinct interests. Only available features enter the weighted average. Coverage reports how much of the possible weight was present. These weights are illustrative, not evidence of romantic validity.

## 4. Calculate the reverse direction

Run exactly the same function with the people exchanged. If A's preference aligns with B at `0.9`, and B's preference aligns with A at `0.5`, the harmonic mean is `2 × 0.9 × 0.5 / (0.9 + 0.5) = 0.643`. The arithmetic mean would be `0.7`; the harmonic mean penalizes this one-sided result. The badge is **preference alignment**, never a probability of success.

## 5. Build a complete ranking

Compatibility scores every hard-eligible person, sorts by reciprocal alignment with a stable ID tie break, and stores the ordered IDs and scores in `ranking_snapshots`. Pagination reads this frozen order. A new visit creates a new snapshot. This keeps lower-scoring eligible people reachable. It is practical for 120 profiles but expensive when everyone is scored for each viewer.

## 6. Learn without rewriting stated preferences

An intentional `profile_saved` event contributes weight `0.7`; a `connection_requested` contributes `1`. A view or impression alone contributes nothing. The feature signal uses `(candidate trait - 50)/50`, decayed as `2^(-ageDays/45)`, and shrunk toward zero by `effectiveEvidence/(effectiveEvidence+3)`. For example, saving a profile with sociability 10 produces a negative, initially small signal for sociability. In For You mode, a quieter candidate then gets a ranking boost relative to an outgoing candidate with the same explicit alignment. The badge remains unchanged. Reset deletes the romantic events and model.

## 7. Where embeddings fit

`user_embeddings` stores 384-dimensional vectors in pgvector. The included `embedMock` hashes tokens into 384 slots for plumbing tests; it cannot understand synonyms or meaning. A genuine 384-dimensional local sentence embedding model could replace it. Compare only the same category, opposite desired/self roles, and identical model/version. Cosine similarity is a text-relevance feature, not romantic compatibility. The live ranking currently runs without embeddings.

## What needs real evidence

The weights, trait questions, event signals, and relationship outcomes have no empirical validation. Synthetic users only test software behavior. Future research needs consented real-world feedback, exposure-bias analysis, privacy review, and a clear definition of a helpful recommendation.
