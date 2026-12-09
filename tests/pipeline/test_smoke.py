"""Golden-value smoke tests for the scoring pipeline (TF-IDF backend).

The expected values were recorded from the code as it was before the cleanup,
so any change here means the scores changed.
"""

import random

import pandas as pd
import pytest

import aic_pipeline as ap
from app.pipeline_runner import run_analysis

RESPONSE_KEYS = {
    "job_id", "pi", "ui", "oi", "aic", "topic_score", "weight_pi", "weight_ui", "weight_oi",
    "pi_depth_tokens", "pi_depth_norm", "pi_critical_ratio", "pi_avg_sent_len", "pi_ttr",
    "pi_complexity", "ui_cos_similarity", "ui_distance", "ui_newinfo_ratio",
    "oi_topic_score_raw", "embedding_backend", "pipeline_steps",
}


def analyze(before, user, essay, **config):
    result = run_analysis({
        "job_id": "j1",
        "submission": {
            "sample_id": "s", "course": "c", "student_id": "u",
            "chatgpt_before": before, "user": user, "essay": essay,
        },
        "config": config,
    })
    assert set(result) == RESPONSE_KEYS
    return {
        k: round(v, 4) if isinstance(v, float) else v
        for k, v in result.items()
        if k not in ("job_id", "pipeline_steps")
    }


EQUAL = {"weight_pi": 0.3333, "weight_ui": 0.3333, "weight_oi": 0.3333}

CASES = {
    "english": (
        ("Climate change is caused by greenhouse gases emitted by humans.",
         "Why is that? However, how do we compare the evidence? Analyze it.",
         "I argue that greenhouse emissions from industry and agriculture drive warming, "
         "however policy can mitigate it through carbon pricing."),
        {"pi": 0.2929, "ui": 0.1266, "oi": 0.1967, "aic": 0.2054, "topic_score": 0.0316,
         "pi_depth_tokens": 12, "pi_depth_norm": 0.1071, "pi_critical_ratio": 0.4167,
         "pi_avg_sent_len": 0.1667, "pi_ttr": 0.6667, "pi_complexity": 0.4167,
         "ui_cos_similarity": 0.0316, "ui_distance": 0.9684, "ui_newinfo_ratio": 0.9474,
         "oi_topic_score_raw": 0.0316},
    ),
    "identical_before_and_essay": (
        ("Same text here.", "ok", "Same text here."),
        {"pi": 0.1111, "ui": 0.0, "oi": 0.0, "aic": 0.037, "topic_score": 1.0,
         "pi_depth_tokens": 1, "pi_depth_norm": 0.0099, "pi_critical_ratio": 0.0,
         "pi_avg_sent_len": 0.0476, "pi_ttr": 0.6667, "pi_complexity": 0.3571,
         "ui_cos_similarity": 1.0, "ui_distance": 0.0, "ui_newinfo_ratio": 0.0,
         "oi_topic_score_raw": 1.0},
    ),
    "empty": (
        ("", "", ""),
        {"pi": 0.0, "ui": 0.0, "oi": 0.0, "aic": 0.0, "topic_score": 1.0,
         "pi_depth_tokens": 0, "pi_depth_norm": 0.0, "pi_critical_ratio": 0.0,
         "pi_avg_sent_len": 0.0, "pi_ttr": 0.0, "pi_complexity": 0.0,
         "ui_cos_similarity": 1.0, "ui_distance": 0.0, "ui_newinfo_ratio": 0.0,
         "oi_topic_score_raw": 1.0},
    ),
    "korean": (
        ("기후 변화는 인간이 배출한 온실가스 때문이다.",
         "왜 그런가요? 비교해 주세요.",
         "나는 산업과 농업의 배출이 온난화를 일으킨다고 주장한다."),
        {"pi": 0.129, "ui": 0.0, "oi": 0.0, "aic": 0.043, "topic_score": 0.0,
         "pi_depth_tokens": 4, "pi_depth_norm": 0.0385, "pi_critical_ratio": 0.0,
         "pi_avg_sent_len": 0.0909, "pi_ttr": 0.6667, "pi_complexity": 0.3788,
         "ui_cos_similarity": 0.0, "ui_distance": 1.0, "ui_newinfo_ratio": 1.0,
         "oi_topic_score_raw": 0.0},
    ),
}


@pytest.mark.parametrize("name", list(CASES))
def test_single_analysis_golden(name):
    inputs, expected = CASES[name]
    assert analyze(*inputs) == {**expected, **EQUAL, "embedding_backend": "tfidf"}


def test_single_analysis_is_repeatable():
    inputs, _ = CASES["english"]
    assert analyze(*inputs) == analyze(*inputs)


def test_stop_words_only_input_fails():
    with pytest.raises(RuntimeError, match="empty vocabulary"):
        analyze("the and of", "the", "the and of")


def test_wrong_pi_weight_length_fails():
    with pytest.raises(RuntimeError, match="not enough values to unpack"):
        analyze("a", "b", "c", pi_weights=[0.5, 0.5])


# --- batch scoring (min-max normalisation, per-course centroids, fitted weights) ---

WORDS = "climate energy policy carbon emission tax market solar wind coal health economy".split()


def batch_frame():
    rng = random.Random(0)
    rows = []
    for i in range(12):
        before = " ".join(rng.choices(WORDS, k=12)) + "."
        essay = " ".join(rng.choices(WORDS, k=20)) + ". however why."
        rows.append({
            "sample_id": i, "course": "A" if i < 6 else "B", "student_id": i,
            "chatgpt_before": before,
            "user": "why however " + " ".join(rng.choices(WORDS, k=5)),
            "essay": essay, "rating": (i % 5) + 1,
        })
    return pd.DataFrame(rows)


def test_batch_scoring_golden():
    df = batch_frame()
    for col in ["chatgpt_before", "user", "essay"]:
        df[col] = df[col].fillna("").apply(ap.safe_text)
    df["rating_num"] = df["rating"].apply(ap.to_num)

    df = ap.compute_PI(df, ["however", "why"], weights=[0.4, 0.3, 0.3])
    backend = ap.EmbeddingBackend(prefer="tfidf")
    df = ap.compute_UI_OI(df, backend, {"ui_oi": {
        "topic_score_alpha": 1.0, "topic_score_beta": 1.0, "min_course_samples": 3}})
    df, weights = ap.fit_weights_and_aic(df, {"weights": {
        "mode": "auto", "min_ratings": 10, "clip_negative": True, "n_folds": 5}})

    def r(values):
        return [round(float(v), 4) for v in values]

    assert backend.kind == "tfidf"
    assert r(weights) == [0.1206, 0.2742, 0.6052]
    assert r(df["PI"]) == [0.2357, 0.0857, 0.0857, 0.2357, 0.0857, 0.1607,
                           0.1607, 0.1607, 0.2357, 0.2357, 0.1607, 0.1607]
    assert r(df["UI"]) == [0.209, 0.4348, 0.3762, 0.9338, 0.0885, 0.8337,
                           0.1303, 0.3009, 0.0, 1.0, 0.3934, 0.2943]
    assert r(df["OI"]) == [0.8537, 0.6276, 0.8868, 0.6927, 0.7726, 0.6933,
                           0.8938, 1.0, 0.7638, 0.9469, 0.0, 0.7222]
    assert r(df["AIC"]) == [0.6024, 0.5094, 0.6502, 0.7037, 0.5022, 0.6675,
                            0.596, 0.7071, 0.4907, 0.8757, 0.1273, 0.5372]
    assert r(df["topic_score"]) == [0.4107, 0.3618, 0.4203, 0.3739, 0.3906, 0.3741,
                                    0.4225, 0.4721, 0.3887, 0.4418, 0.2765, 0.3798]
    assert ap.validate(df)["AIC"] == {
        "pearson": 0.426, "pearson_ci": [-0.4061, 0.8235],
        "spearman": 0.2211, "spearman_ci": [-0.4866, 0.8273],
    }


@pytest.mark.parametrize("rated", [True, False], ids=["rated", "unrated"])
def test_batch_cli_writes_all_outputs(tmp_path, rated):
    import argparse
    import json

    df = batch_frame()
    if not rated:
        df["rating"] = ""
    df.to_csv(tmp_path / "input.csv", index=False)
    out_dir = tmp_path / "out"
    (tmp_path / "config.yaml").write_text(
        f"paths: {{input_csv: {tmp_path / 'input.csv'}, out_dir: {out_dir}}}\n"
        "pi: {critical_keywords: [however, why], weights: [0.4, 0.3, 0.3]}\n"
        "ui_oi: {topic_score_alpha: 1.0, topic_score_beta: 1.0, min_course_samples: 3}\n"
        "backend: {prefer: tfidf}\n"
        "weights: {mode: auto, min_ratings: 10, clip_negative: true, n_folds: 5}\n"
        "misc: {random_seed: 42}\n",
        encoding="utf-8",
    )

    ap.main(argparse.Namespace(config=str(tmp_path / "config.yaml")))

    assert sorted(p.name.split("_")[1] for p in out_dir.iterdir()) == [
        "metadata", "results", "validation"]
    metadata = json.loads(next(out_dir.glob("AIC_metadata_*.json")).read_text(encoding="utf-8"))
    weights = [round(w, 4) for w in metadata["aic_weights"]["values"]]
    if rated:
        assert metadata["n_rated"] == 12
        assert weights == [0.1206, 0.2742, 0.6052]
    else:
        assert metadata["n_rated"] == 0
        assert weights == [0.3333, 0.3333, 0.3333]
        assert metadata["validation"]["AIC"]["pearson"] is None


def test_preload_reports_the_backend_actually_used(capsys):
    import app.pipeline_runner as runner

    runner._backend = None
    runner.preload_model()

    out = capsys.readouterr().out
    assert runner._backend.kind == "tfidf"
    assert "Embedding fallback activated: tfidf" in out
    assert "initialized: sbert" not in out
