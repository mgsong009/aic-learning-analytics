Uses the pinned service dependencies (Python 3.11, `pip install -r pipeline/requirements.txt -r elt/requirements.txt pytest`); no database, Docker, or SBERT download needed.
Run each service on its own because both import a top-level `app` package: `pytest tests/pipeline` and `pytest tests/elt`.
Pipeline tests force the TF-IDF backend and compare scores against golden values recorded before the cleanup (4 decimals).
