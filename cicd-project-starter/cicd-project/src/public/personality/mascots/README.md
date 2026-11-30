# Luvora MBTI result mascots

`mbti-atlas.png` is one transparent 4 × 4 sprite sheet generated with the built-in image tool from the approved Luvora MBTI chart. No source chart text or background is included.

The original extraction prompt is in `mbti-atlas.prompt.txt`; the final spacing refinement is in `mbti-atlas-refinement.prompt.txt`. The source is the user-approved chart supplied in the design conversation. The resulting PNG has real alpha transparency. Render cells using `catalog.js`; do not depend on filenames for sixteen separate PNGs.

| Row             | Column 1         | Column 2        | Column 3          | Column 4         |
| --------------- | ---------------- | --------------- | ----------------- | ---------------- |
| Purple Analysts | INTJ Architect   | INTP Logician   | ENTJ Commander    | ENTP Debater     |
| Green Diplomats | INFJ Advocate    | INFP Mediator   | ENFJ Protagonist  | ENFP Campaigner  |
| Teal Sentinels  | ISTJ Logistician | ISFJ Defender   | ESTJ Executive    | ESFJ Consul      |
| Gold Explorers  | ISTP Virtuoso    | ISFP Adventurer | ESTP Entrepreneur | ESFP Entertainer |

Results containing an X use the neutral Luvora mascot, never an arbitrary four-letter type. The atlas is presentation only and does not change scoring or matching.

The result UI scales each cell to 120% around its center, using only its transparent gutter. Keep characters away from cell borders when replacing this asset.
