import sys
from pathlib import Path

# Force the TF-IDF backend: SBERT needs a model download, which these tests must not depend on.
sys.modules["sentence_transformers"] = None

PIPELINE_DIR = Path(__file__).resolve().parents[2] / "pipeline"
sys.path.insert(0, str(PIPELINE_DIR))
