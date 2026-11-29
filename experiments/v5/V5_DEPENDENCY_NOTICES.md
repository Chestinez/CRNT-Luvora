# V5 dependency notices

The normal Node/Express/PostgreSQL runtime uses the existing dependencies. Research adapter source is original glue code. The patch includes no third-party recommender source, weights, datasets or copied model artifacts. External model scripts expect independently installed packages in a research-only Python environment.

The BGE and E5 trait experiment reuses the repository's existing pinned ONNX model helpers. Exact model revisions are recorded in `results/traits.json`. All dating profiles, interactions and trait prompts in this benchmark are fictional. The bandit log uses simulated outcomes and actual probabilities from its synthetic randomizer.

For an isolated research machine with package access, use a compatible Python environment, run `npm run experiment:v5`, and install the selected package separately in a venv. Example target versions are Implicit 0.7.2, LightFM 1.17, RecBole 1.2.1 and MABWiser 2.7.4. Then invoke `python experiments/v5/external.py lightfm` or select another adapter. External results are scoped to the single exported cohort and should be compared with Node results for that same cohort. The export omits historical actions against prior profile revisions to keep metadata aligned. Record the exact installed versions, retained training size and observed failure messages before comparing. Research use of LightFM and RecBole does not establish deployment rights. See [the library audit](V5_LIBRARY_AUDIT.md).

