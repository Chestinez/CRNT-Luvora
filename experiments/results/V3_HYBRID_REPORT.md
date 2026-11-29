# V3 matching report

Eight authored topic contrasts each compare a mutual fit, forward conflict and reverse conflict. Each of five fixed seeds varies nuisance questionnaire traits with the same controlled textual labels. Forward and reciprocal judgments are distinct. B and C are included as secondary research comparisons. D simulates a reviewer correcting supported phrase suggestions. Real persistence and correction are covered by the browser suite.

| Method | Mutual nDCG | Forward pair wins / 80 | Coverage | Per-seed nDCG |
|---|---:|---:|---:|---|
| A | 0.625 | 44/80 | 0.963 | 0.644, 0.533, 0.565, 0.737, 0.644 |
| B | 0.690 | 62/80 | 0.970 | 0.690, 0.658, 0.674, 0.723, 0.707 |
| C1 | 0.733 | 57/80 | 0.974 | 0.674, 0.674, 0.704, 0.769, 0.845 |
| C2 | 0.982 | 79/80 | 0.974 | 1.000, 0.954, 0.954, 1.000, 1.000 |
| D-raw | 0.625 | 44/80 | 0.963 | 0.644, 0.533, 0.565, 0.737, 0.644 |
| D | 0.898 | 71/80 | 0.743 | 0.829, 0.891, 0.862, 0.954, 0.954 |
| D-reference | 0.929 | 76/80 | 0.706 | 0.845, 0.938, 0.908, 0.954, 1.000 |
| E2 | 0.898 | 71/80 | 0.743 | 0.829, 0.891, 0.862, 0.954, 0.954 |
| E3 | 0.898 | 71/80 | 0.743 | 0.829, 0.891, 0.862, 0.954, 0.954 |

720/720 frozen-input score and rank checks matched exactly.

Reviewed phrase evidence was available for 31/32 source statements. The reference control supplies every authored fact. Raw Qwen proposed evidence for 29/32. These counts describe extraction coverage before matching.

D preserves the original scorer when neither direction has new evidence. Confirmed comparisons share category budgets. E2 and E3 suppress text similarity when either participant has a confirmed feature in that category for the relevant direction. This avoids scoring duplicate evidence and explains the equal D/E rankings on this dataset.

C2 did well on these direct contradictions. Its earlier Round 3 and Round 2 scores varied across broader cases, and pair inference is substantially slower than precomputed features. The present fixture set is too narrow to promote it to the default.

## Selected ranking failures
- A — 35/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); clubbing (seed 42, first one-sided); quiet_evenings (seed 42, first opposed); outgoing (seed 42, first one-sided)
- D-raw — 35/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); clubbing (seed 42, first one-sided); quiet_evenings (seed 42, first opposed); outgoing (seed 42, first one-sided)
- D — 10/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); outgoing (seed 42, first one-sided); open_communication (seed 42, first opposed); hiking (seed 100, first opposed)
- D-reference — 7/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); outgoing (seed 42, first one-sided); open_communication (seed 42, first opposed); hiking (seed 100, first opposed)
- E2 — 10/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); outgoing (seed 42, first one-sided); open_communication (seed 42, first opposed); hiking (seed 100, first opposed)
- E3 — 10/40 did not put the mutual fit strictly first. hiking (seed 42, first one-sided); outgoing (seed 42, first one-sided); open_communication (seed 42, first opposed); hiking (seed 100, first opposed)
- C2 — 2/40 did not put the mutual fit strictly first. dogs (seed 100, first one-sided); dogs (seed 2026, first one-sided)

Keep the explicit structured path. The next matching benchmark needs multi-topic trade-offs, independently reviewed pair labels, and sparse cases where embedding fallback can actually contribute.
