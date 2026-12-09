from typing import Optional


def round_avg(value) -> Optional[float]:
    """Round a SQL AVG() result to one decimal place, mapping empty values to None."""
    return round(float(value), 1) if value is not None else None
