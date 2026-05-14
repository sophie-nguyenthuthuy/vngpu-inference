from datetime import datetime, timezone

from vngpu_billing.invoices import previous_month_bounds


def test_previous_month_bounds_normal_case() -> None:
    now = datetime(2026, 5, 14, 10, 0, tzinfo=timezone.utc)
    start, end = previous_month_bounds(now)
    assert start == datetime(2026, 4, 1, tzinfo=timezone.utc)
    assert end == datetime(2026, 5, 1, tzinfo=timezone.utc)


def test_previous_month_bounds_january() -> None:
    now = datetime(2026, 1, 14, 10, 0, tzinfo=timezone.utc)
    start, end = previous_month_bounds(now)
    assert start == datetime(2025, 12, 1, tzinfo=timezone.utc)
    assert end == datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_previous_month_bounds_leap_year() -> None:
    now = datetime(2024, 3, 5, 0, 0, tzinfo=timezone.utc)
    start, end = previous_month_bounds(now)
    # Feb 2024 had 29 days
    assert start == datetime(2024, 2, 1, tzinfo=timezone.utc)
    assert end == datetime(2024, 3, 1, tzinfo=timezone.utc)
