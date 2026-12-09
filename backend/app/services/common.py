from typing import List, Optional


def round_avg(value, digits: int = 1) -> Optional[float]:
    """Round an average (e.g. a SQL AVG() result) to ``digits`` places, mapping empty values to None."""
    return round(float(value), digits) if value is not None else None


def mean(values: List[float]) -> float:
    """Arithmetic mean of a non-empty list."""
    return sum(values) / len(values)
