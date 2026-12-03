from datetime import date
from types import SimpleNamespace as NS

from backend.services.subscriptions import change_text, group_change


def g(period=30):
    return NS(is_active=True, is_dismissed=False, period_days=period)


def tx(d, amount, i=0):
    return NS(date=d, amount=-amount, id=i)


def test_price_up_with_stable_history():
    txs = [tx(date(2026, 8, 1), 12.99), tx(date(2026, 9, 1), 12.99), tx(date(2026, 10, 1), 12.99), tx(date(2026, 11, 1), 14.99)]
    c = group_change(g(), txs, date(2026, 11, 10))
    assert c["kind"] == "up" and c["previous"] == 12.99 and c["amount"] == 14.99
    assert change_text("Netflix", c)[0] == "Netflix ha subido 2 €"


def test_variable_bill_is_ignored():
    txs = [tx(date(2026, 8, 1), 40), tx(date(2026, 9, 1), 52), tx(date(2026, 10, 1), 45), tx(date(2026, 11, 1), 49)]
    assert group_change(g(), txs, date(2026, 11, 10)) is None


def test_small_change_is_ignored():
    txs = [tx(date(2026, 10, 1), 10.0), tx(date(2026, 11, 1), 10.2)]
    assert group_change(g(), txs, date(2026, 11, 10)) is None


def test_old_price_change_expires():
    txs = [tx(date(2026, 9, 1), 9.99), tx(date(2026, 10, 1), 11.99)]
    assert group_change(g(), txs, date(2026, 10, 25), date(2026, 10, 25))["kind"] == "up"
    assert group_change(g(), txs, date(2026, 11, 20), date(2026, 10, 25)) is None


def test_missed_charge_needs_newer_data():
    txs = [tx(date(2026, 9, 1), 9.99), tx(date(2026, 10, 1), 9.99)]
    # Cargo esperado el 31/10; sin movimientos nuevos de la cuenta no se puede saber.
    assert group_change(g(), txs, date(2026, 11, 20), date(2026, 11, 5)) is None
    c = group_change(g(), txs, date(2026, 11, 20), date(2026, 11, 18))
    assert c["kind"] == "missed" and c["date"] == date(2026, 10, 31)


def test_inactive_group_has_no_change():
    txs = [tx(date(2026, 10, 1), 5), tx(date(2026, 11, 1), 9)]
    assert group_change(NS(is_active=False, is_dismissed=False, period_days=30), txs, date(2026, 11, 5)) is None
