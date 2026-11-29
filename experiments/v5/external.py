"""Optional isolated research runner. Uses only generated Luvora fixtures."""
import argparse
from collections import defaultdict
from importlib.metadata import version
import json
from math import log2
from pathlib import Path
import random
import time

HERE = Path(__file__).resolve().parent / "results"


def comparisons(data):
    # Last explicit observation per pair. A missing interaction contributes no row.
    return {(row["viewer"], row["target"]): row["label"] for row in data["train"]}


def lightfm_score(data):
    from lightfm import LightFM
    from lightfm.data import Dataset
    import numpy as np

    people = data["profiles"]
    ids = [row["id"] for row in people]
    tags = sorted({tag for row in people for tag in row["tags"]})
    ds = Dataset()
    ds.fit(ids, ids, item_features=tags)
    item_features = ds.build_item_features((row["id"], row["tags"]) for row in people)
    mapping, _, items, _ = ds.mapping()
    ratings = comparisons(data)
    interactions, sample_weights = ds.build_interactions((u, i, abs(y)) for (u, i), y in ratings.items())
    for offset, (u, i) in enumerate(zip(interactions.row, interactions.col)):
        interactions.data[offset] = ratings[(ids[u], ids[i])]
    model = LightFM(no_components=16, loss="logistic", random_state=57)
    model.fit(interactions, item_features=item_features, sample_weight=sample_weights, epochs=24, num_threads=1)
    return lambda viewer, candidates: model.predict(mapping[viewer], np.array([items[i] for i in candidates]),
                                                    item_features=item_features, num_threads=1)


def recbole_score(data):
    import torch
    from recbole.model.general_recommender.bpr import BPR

    torch.manual_seed(57)
    torch.set_num_threads(1)
    ids = [row["id"] for row in data["profiles"]]
    indices = {value: index for index, value in enumerate(ids)}

    class Shape:
        def num(self, _field):
            return len(ids)

    config = {"USER_ID_FIELD": "viewer", "ITEM_ID_FIELD": "target", "NEG_PREFIX": "neg_",
              "embedding_size": 16, "device": torch.device("cpu")}
    model = BPR(config, Shape())
    by_user = defaultdict(lambda: {1: [], -1: []})
    for (viewer, target), label in comparisons(data).items():
        by_user[viewer][label].append(target)
    pairs = [(indices[viewer], indices[pos], indices[neg])
             for viewer, rows in by_user.items() for pos in rows[1] for neg in rows[-1]]
    if not pairs:
        raise ValueError("No observed positive/rejection pairs")
    features = torch.tensor(pairs, dtype=torch.long)
    optimizer = torch.optim.Adam(model.parameters(), lr=0.02)
    for _ in range(15):
        for indices_batch in torch.randperm(len(features)).split(512):
            u, pos, neg = features[indices_batch].T
            optimizer.zero_grad()
            loss = model.calculate_loss({"viewer": u, "target": pos, "neg_target": neg})
            loss.backward()
            optimizer.step()
    model.eval()

    def predict(viewer, candidates):
        with torch.no_grad():
            return model.predict({"viewer": torch.full((len(candidates),), indices[viewer], dtype=torch.long),
                                  "target": torch.tensor([indices[i] for i in candidates])}).tolist()
    return predict


def implicit_score(data):
    from implicit.nearest_neighbours import CosineRecommender
    from scipy.sparse import csr_matrix

    size = data["size"]
    pairs = [(u, i) for (u, i), label in comparisons(data).items() if label == 1]
    users, items = zip(*pairs)
    matrix = csr_matrix(([1.0] * len(users), (users, items)), shape=(size, size))
    model = CosineRecommender(K=30, num_threads=1)
    model.fit(matrix, show_progress=False)

    def predict(viewer, candidates):
        scores = (matrix[viewer] @ model.similarity).toarray()[0]
        return [scores[candidate] for candidate in candidates]
    return predict


def ranking_result(data, train):
    start = time.perf_counter()
    predict = train(data)
    trained = time.perf_counter()
    ndcgs = []
    for query in data["queries"]:
        pool = query["eligible"]
        predictions = predict(query["viewer"], [item["id"] for item in pool])
        ordered = sorted(zip(pool, predictions), key=lambda row: (-row[1], row[0]["id"]))
        grades = [item["label"]["mutual"] for item in pool]
        dcg = lambda values: sum((2 ** label - 1) / log2(index + 2) for index, label in enumerate(values[:10]))
        ideal = dcg(sorted(grades, reverse=True))
        if ideal:
            ndcgs.append(dcg([item["label"]["mutual"] for item, _ in ordered]) / ideal)
    return {"nDCG@10": sum(ndcgs) / len(ndcgs) if ndcgs else None, "queries": len(ndcgs),
            "trainingMs": (trained - start) * 1000, "predictionMs": (time.perf_counter() - trained) * 1000,
            "dataset": data["datasetId"], "trainingRows": len(data["train"])}


def bandit_result(engine):
    if engine == "obp":
        import numpy as np
        from obp.ope import InverseProbabilityWeighting

        log = json.loads((HERE / "bandit-log.json").read_text(encoding="utf-8"))
        distribution = np.zeros((len(log), 4, 1))
        distribution[:, 2, 0] = 1
        estimate = InverseProbabilityWeighting().estimate_policy_value(
            reward=np.array([row["reward"] for row in log]),
            action=np.array([row["arm"] for row in log]),
            pscore=np.array([row["probability"] for row in log]), action_dist=distribution,
        )
        return {"fixedArm2IPS": float(estimate), "rounds": len(log)}
    from mabwiser.mab import MAB, LearningPolicy

    rng = random.Random(45)
    arms = [0, 1, 2, 3]
    rewards = [0.23, 0.37, 0.51, 0.42]
    result = {}
    for name, policy in {"epsilon": LearningPolicy.EpsilonGreedy(epsilon=0.2), "ucb": LearningPolicy.UCB1(alpha=1)}.items():
        rng.seed(45)
        model = MAB(arms, policy, seed=45)
        warmup = [int(rng.random() < rewards[arm]) for arm in arms]
        model.fit(arms, warmup)
        total = sum(warmup)
        for _ in range(596):
            arm = model.predict()
            reward = int(rng.random() < rewards[arm])
            model.partial_fit([arm], [reward])
            total += reward
        result[name] = total / 600
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("engine", choices=["lightfm", "recbole", "implicit", "mabwiser", "obp"])
    args = parser.parse_args()
    engine = args.engine
    try:
        released = version(engine)
        train = {"lightfm": lightfm_score, "recbole": recbole_score, "implicit": implicit_score}.get(engine)
        data = json.loads((HERE / "model-input.json").read_text(encoding="utf-8")) if train else None
        metrics = ranking_result(data, train) if train else bandit_result(engine)
        result = {"status": "ran", "engine": engine, "version": released, "metrics": metrics}
    except (ImportError, FileNotFoundError) as exc:
        result = {"status": "blocked", "engine": engine, "error": str(exc)}
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "ran" else 2


if __name__ == "__main__":
    raise SystemExit(main())

