import re
import sys
from pathlib import Path

import pytest

ELT_DIR = Path(__file__).resolve().parents[2] / "elt"
sys.path.insert(0, str(ELT_DIR))


class FakeSourceCursor:
    """Answers `SELECT ... FROM <table>` and `SELECT COUNT(*) ... FROM <table>` from dicts."""

    def __init__(self, tables, extra_counts):
        self.tables = tables
        self.extra_counts = extra_counts
        self.table = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql):
        self.table = re.search(r"FROM\s+(\w+)", sql).group(1)

    def fetchall(self):
        return list(self.tables[self.table])

    def fetchone(self):
        count = len(self.tables[self.table]) + self.extra_counts.get(self.table, 0)
        return {"row_count": count}


class FakeSource:
    def __init__(self, tables, extra_counts=None):
        self.tables = tables
        self.extra_counts = extra_counts or {}

    def cursor(self):
        return FakeSourceCursor(self.tables, self.extra_counts)

    def close(self):
        pass


class FakeWarehouseCursor:
    def __init__(self, warehouse):
        self.warehouse = warehouse
        self.last_sql = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self.last_sql = sql
        self.warehouse.executed.append((sql, params))

    def executemany(self, sql, rows):
        self.warehouse.executed_many.append((sql, list(rows)))

    def fetchone(self):
        match = re.search(r"SELECT COUNT\(\*\) AS row_count FROM (\w+)", self.last_sql)
        if match:
            return {"row_count": self.warehouse.counts.get(match.group(1), 0)}
        return {"count": self.warehouse.issue_count}


class FakeWarehouse:
    def __init__(self, counts=None, issue_count=0):
        self.counts = counts or {}
        self.issue_count = issue_count
        self.executed = []
        self.executed_many = []
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return FakeWarehouseCursor(self)

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        pass


@pytest.fixture
def fake_source():
    return FakeSource


@pytest.fixture
def fake_warehouse():
    return FakeWarehouse
