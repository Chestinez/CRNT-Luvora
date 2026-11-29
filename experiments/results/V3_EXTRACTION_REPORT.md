# V3 extraction report

The earlier Round 3 result was F1 0.191 and 0/24 negations on a different fixture bank. This comparison reruns the legacy prompt on the new bank so the improvement can also be measured on common inputs.

## Pipeline diagnosis

The legacy Transformers.js text generation pipeline applies the Qwen tokenizer chat template, includes the assistant generation prompt, left pads batches and suppresses duplicate special tokens. Its JavaScript pipeline trims decoded prompt characters. The legacy setup was greedy with two generated tokens and parsed digits 0–8. The Round 3 raw-output audit found code 3 in 170/188 records, and the same outputs in the single/batched check. The collapse was already in the decoded model response.

V3 explicitly formats messages with the model chat template and slices the generated token sequence directly. The staged run uses greedy one-token decisions restricted to valid option token IDs. It identifies supported topics and evidence spans with deterministic rules, asks separately for subject and stance, and records literal strength and conditions with rules. We compared two stance prompts on six development inputs, selected contrast by exact F1, and evaluated it on the disjoint validation and test inputs. The alternative uses the same frozen contrast prompt. Prompt changes, option constraints and token decoding changed together. The data do not isolate their individual effects or the effect of quantization.

Official prompt formatting is documented in the [Qwen model card](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct). The tested SmolLM2 weights are Apache-2.0 and use the published q4 ONNX artifact. [SmolLM2 model card](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct)

## Held-out extraction

Fourteen author-labelled descriptions contain 12 expected facts. The evaluation tests explicit supported topics, with unseen wording in the held-out split. Whole-statement abstention is permitted. Rules and challenge cases were authored together, so rule performance estimates behavior on this vocabulary and does not establish general language understanding.

| Method | Precision | Recall | F1 | Negation | Role* | Unsupported | Hard false positives | Abstained on unknown | Valid | Median ms |
|---|---:|---:|---:|---|---|---|---:|---|---|---:|
| Qwen legacy | 0.333 | 0.083 | 0.133 | 0/5 | 1/2 | 1/3 | 0 | 3/4 | 14/14 | 3217.3 |
| Qwen staged contrast | 0.333 | 0.250 | 0.286 | 3/5 | 7/8 | 1/9 | 0 | 3/4 | 14/14 | 2239.4 |
| SmolLM2 staged contrast | 0.091 | 0.083 | 0.087 | 1/5 | 2/10 | 1/11 | 0 | 3/4 | 14/14 | 1794.6 |
| Explicit phrase rules | 1.000 | 0.917 | 0.957 | 5/5 | 11/11 | 0/11 | 0 | 4/4 | 14/14 | 0.0 |

*Role counts only proposals with a referenced feature key. Exact matching also checks value and hard flag. A valid decision token does not guarantee a supported fact.

| Qwen prompt | Development F1 | Validation F1 | Held-out F1 |
|---|---:|---:|---:|
| legacy | 0.400 | 0.286 | 0.133 |
| staged | 0.250 | — | — |
| contrast | 0.286 | 0.200 | 0.286 |

## Category and failure review

| Topic category | Expected held-out facts | Staged Qwen exact | Rules exact |
|---|---:|---:|---:|
| values | 3 | 1 | 3 |
| interests | 1 | 0 | 1 |
| lifestyle | 5 | 1 | 5 |
| personality | 2 | 1 | 2 |
| communication | 1 | 0 | 0 |
- test-2 — “I don't dislike hiking.” → abstained. Expected hiking/self/conditional.
- test-3 — “I hate nightclubs and I prefer quiet nights.” → clubbing/self/no, quiet_evenings/self/no. Expected clubbing/self/no, quiet_evenings/self/yes.
- test-4 — “I'm very quiet, but I want someone outgoing.” → outgoing/self/no. Expected outgoing/self/no, outgoing/desired/yes.
- test-5 — “I enjoy travelling when I have enough time and money.” → travel/self/no. Expected travel/self/conditional.
- test-6 — “My sister loves clubbing. I like staying home.” → quiet_evenings/self/no. Expected quiet_evenings/self/yes.
- test-7 — “I like living with dogs. I dislike living with dogs.” → dogs/self/no. Expected no supported fact.
- test-9 — “My future partner must want a dog-free home.” → dogs/self/no. Expected dogs/desired/no.
- test-11 — “I do not mind dogs.” → dogs/self/no. Expected dogs/self/conditional.
- test-12 — “I would prefer someone who communicates openly.” → abstained. Expected open_communication/desired/yes.
- test-13 — “I spend a lot of time with my friends after work. I like my own routines and keep a busy schedule. I refuse to travel abroad.” → abstained. Expected travel/self/no.

Two fixed control inputs were generated three times. Qwen runs matched 3/3, SmolLM2 3/3.

Use direct structured entry and narrowly scoped phrase checks by default. Keep Qwen opt-in and require review. SmolLM2 did not improve accuracy. Evaluate more out-of-vocabulary and mixed-role cases with independent reviewers before changing this policy.
