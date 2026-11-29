# Design decisions

| Problem | Choice | Why | Limitation / next step |
|---|---|---|---|
| Matching | Both-way hard filtering, then harmonic reciprocal score | Prevents one-sided alignment from looking strong | Test alternatives against consented outcomes |
| Storage | PostgreSQL with pgvector | One local database for profile and vector experiments | Compare exact and ANN query costs at larger scale |
| Discovery | Full eligible ranking snapshot | Keeps low-ranked people reachable and pages stable | Add invalidation on blocks and profile edits |
| Data | Separate own traits and desired traits | Avoids confusing similarity with attraction | Add onboarding and confidence per feature |
| Adaptation | Learned rank boost, separate from explicit score | Allows correction without changing stated preferences | Study event bias and add session decay |
| Match policy | Environment setting with a cap | Can compare one, limited, and unlimited matches | Move policy into versioned configuration |
| Embeddings | Optional mock utility and pgvector table | Tests storage shape without paid APIs | Integrate a validated local model and benchmark |
| Stories | Public approved-post browsing first | Gives the social surface a real route | Add pair-aware ranking and consent workflow |
