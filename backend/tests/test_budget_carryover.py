"""Arrastre de presupuestos: lo que sobra o se pasa en un ciclo cuenta en el siguiente."""
from datetime import date, datetime

from backend import models

from .conftest import add_tx


def _expense_cat(db):
    return db.query(models.Category).filter(
        models.Category.user_id.is_(None), models.Category.type == "expense"
    ).first()


def _budget(db, uid, cat, amount, created):
    b = models.Budget(user_id=uid, category_id=cat.id, amount=amount, is_recurring=True,
                      created_at=created)
    db.add(b)
    db.commit()
    return b


def _status(client, start, end):
    r = client.get("/api/budgets/status", params={"date_from": start, "date_to": end})
    assert r.status_code == 200, r.text
    return r.json()


def test_leftover_and_overspend_carry_into_next_cycle(user_client, db):
    client, uid = user_client
    cat = _expense_cat(db)
    _budget(db, uid, cat, 300, datetime(2026, 9, 1))
    add_tx(db, uid, date=date(2026, 9, 10), amount=-100, category_id=cat.id)   # sobra 200
    add_tx(db, uid, date=date(2026, 10, 10), amount=-400, category_id=cat.id)  # 310 de límite: -90
    add_tx(db, uid, date=date(2026, 11, 5), amount=-50, category_id=cat.id)

    [row] = _status(client, "2026-11-01", "2026-11-30")
    assert row["amount"] == 300
    assert row["carryover"] == 110
    assert row["budgeted"] == 410
    assert row["remaining"] == 360


def test_cycle_where_budget_was_created_does_not_carry(user_client, db):
    client, uid = user_client
    cat = _expense_cat(db)
    _budget(db, uid, cat, 300, datetime(2026, 10, 15))
    [row] = _status(client, "2026-11-01", "2026-11-30")
    assert row["carryover"] == 0
    assert row["budgeted"] == 300


def test_overspend_bigger_than_limit_shows_over_from_day_one(user_client, db):
    client, uid = user_client
    cat = _expense_cat(db)
    _budget(db, uid, cat, 100, datetime(2026, 10, 1))
    add_tx(db, uid, date=date(2026, 10, 10), amount=-350, category_id=cat.id)  # 103,33 de límite
    [row] = _status(client, "2026-11-01", "2026-11-30")
    assert row["budgeted"] == 0
    assert row["remaining"] < 0
    assert row["pct_used"] >= 100
