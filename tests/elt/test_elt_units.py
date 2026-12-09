"""Unit tests for the ELT helpers that do not need a database."""

import re

import pytest

from app import main as elt
from app.validation import (
    ValidationIssue,
    ValidationReport,
    collect_validation_report,
    format_validation_report,
)

SOURCE_TABLES = ["users", "classes", "assignments", "submissions", "metrics"]
RAW_TABLES = ["raw_users", "raw_classes", "raw_assignments", "raw_submissions", "raw_metrics"]


def test_required_env(monkeypatch):
    monkeypatch.setenv("ELT_TEST_VAR", "value")
    assert elt.required_env("ELT_TEST_VAR") == "value"
    monkeypatch.setenv("ELT_TEST_VAR", "")
    with pytest.raises(RuntimeError, match="ELT_TEST_VAR"):
        elt.required_env("ELT_TEST_VAR")


def test_execute_many_skips_empty_batches(fake_warehouse):
    warehouse = fake_warehouse()
    assert elt.execute_many(warehouse, "INSERT", iter([])) == 0
    assert warehouse.executed_many == []
    assert elt.execute_many(warehouse, "INSERT", iter([{"a": 1}, {"a": 2}])) == 2
    assert warehouse.executed_many == [("INSERT", [{"a": 1}, {"a": 2}])]


def test_load_raw_copies_every_source_table(fake_source, fake_warehouse):
    tables = {name: [{"id": i} for i in range(n)] for n, name in enumerate(SOURCE_TABLES, 1)}
    warehouse = fake_warehouse()

    counts = elt.load_raw(fake_source(tables), warehouse)

    assert counts == dict(zip(RAW_TABLES, [1, 2, 3, 4, 5]))
    targets = [re.search(r"INSERT INTO (\w+)", sql).group(1) for sql, _ in warehouse.executed_many]
    assert targets == RAW_TABLES
    assert all("ON CONFLICT" in sql for sql, _ in warehouse.executed_many)


def warehouse_counts(raw=1, stg=1, mart=1):
    counts = {name: raw for name in RAW_TABLES}
    counts.update({
        "stg_submission_metrics": stg,
        "mart_student_assignment_metrics": mart,
        "mart_assignment_summary": 1,
        "mart_class_summary": 1,
    })
    return counts


def test_validation_passes_when_counts_match(fake_source, fake_warehouse):
    source = fake_source({name: [{}] for name in SOURCE_TABLES})
    report = collect_validation_report(source, fake_warehouse(warehouse_counts()))
    assert report.passed
    assert report.source_counts == {name: 1 for name in SOURCE_TABLES}
    assert list(report.warehouse_counts) == RAW_TABLES + [
        "stg_submission_metrics",
        "mart_student_assignment_metrics",
        "mart_assignment_summary",
        "mart_class_summary",
    ]


def test_validation_reports_every_mismatch(fake_source, fake_warehouse):
    source = fake_source({name: [{}] for name in SOURCE_TABLES}, extra_counts={"users": 1})
    warehouse = fake_warehouse(warehouse_counts(stg=0, mart=2), issue_count=3)

    report = collect_validation_report(source, warehouse)

    assert not report.passed
    assert [f.check_name for f in report.failures] == [
        "users->raw_users",
        "staging submissions",
        "student assignment mart",
        "assignment mart counts",
        "class mart counts",
    ]
    assert report.failures[0].message == "source=2, warehouse=1"


def test_format_validation_report():
    report = ValidationReport(
        source_counts={"users": 2},
        warehouse_counts={"raw_users": 1},
        failures=[ValidationIssue("users->raw_users", "source=2, warehouse=1")],
    )
    text = format_validation_report(report, raw_loaded_counts={"raw_users": 1}, title="T")
    assert text == "\n".join([
        "T",
        "",
        "Extract/upsert rows:",
        "  raw_users: 1",
        "",
        "Source row counts:",
        "  users: 2",
        "",
        "Warehouse row counts:",
        "  raw_users: 1",
        "",
        "Validation: FAIL",
        "  - users->raw_users: source=2, warehouse=1",
    ])
    passed = ValidationReport(source_counts={}, warehouse_counts={}, failures=[])
    assert format_validation_report(passed).endswith("Validation: PASS")
