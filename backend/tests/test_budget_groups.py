"""Presupuestos de un grupo de categorías."""
from datetime import date, datetime

from backend import models
from backend.services import account_backup

from .conftest import add_tx


def _cats(db, n=3):
    return db.query(models.Category).filter(
        models.Category.user_id.is_(None), models.Category.type == "expense"
    ).order_by(models.Category.id).limit(n).all()


def _status(client, start="2026-11-01", end="2026-11-30"):
    r = client.get("/api/budgets/status", params={"date_from": start, "date_to": end})
    assert r.status_code == 200, r.text
    return r.json()


def test_group_budget_adds_up_its_categories(user_client, db):
    client, uid = user_client
    a, b, c = _cats(db)
    r = client.post("/api/budgets", json={"category_ids": [a.id, b.id], "name": "Salir", "amount": 300})
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["category_ids"] == [a.id, b.id] and out["name"] == "Salir"
    assert out["category_id"] == a.id  # las versiones anteriores siguen viendo una categoría

    add_tx(db, uid, date=date(2026, 11, 5), amount=-40, category_id=a.id)
    add_tx(db, uid, date=date(2026, 11, 6), amount=-60, category_id=b.id)
    add_tx(db, uid, date=date(2026, 11, 7), amount=-500, category_id=c.id)  # fuera del grupo

    [row] = _status(client)
    assert row["category_name"] == "Salir" and row["name"] == "Salir"
    assert row["category_ids"] == [a.id, b.id]
    assert row["category_names"] == [a.name, b.name]
    assert row["spent"] == 100
    assert row["remaining"] == 200


def test_group_without_name_uses_category_names(user_client, db):
    client, _ = user_client
    a, b, _c = _cats(db)
    client.post("/api/budgets", json={"category_ids": [a.id, b.id], "amount": 100})
    [row] = _status(client)
    assert row["category_name"] == f"{a.name}, {b.name}"


def test_group_carryover_counts_every_category(user_client, db):
    client, uid = user_client
    a, b, _c = _cats(db)
    bud = models.Budget(user_id=uid, amount=300, is_recurring=True, created_at=datetime(2026, 10, 1))
    bud.category_ids = [a.id, b.id]
    db.add(bud)
    db.commit()
    add_tx(db, uid, date=date(2026, 10, 10), amount=-100, category_id=a.id)
    add_tx(db, uid, date=date(2026, 10, 11), amount=-100, category_id=b.id)  # 310 de límite: sobran 110
    [row] = _status(client)
    assert row["carryover"] == 110


def test_editing_to_one_category_stops_being_a_group(user_client, db):
    client, _ = user_client
    a, b, c = _cats(db)
    bid = client.post("/api/budgets", json={"category_ids": [a.id, b.id], "name": "Salir", "amount": 100}).json()["id"]

    r = client.put(f"/api/budgets/{bid}", json={"category_ids": [b.id, c.id]})
    assert r.json()["category_ids"] == [b.id, c.id] and r.json()["name"] == "Salir"

    r = client.put(f"/api/budgets/{bid}", json={"category_id": c.id})
    assert r.json()["category_ids"] == [c.id] and r.json()["name"] is None
    [row] = _status(client)
    assert row["category_name"] == c.name


def test_single_category_budget_unchanged(user_client, db):
    client, uid = user_client
    a, *_ = _cats(db)
    client.post("/api/budgets", json={"category_id": a.id, "amount": 100})
    add_tx(db, uid, date=date(2026, 11, 5), amount=-30, category_id=a.id)
    [row] = _status(client)
    assert row["category_name"] == a.name
    assert row["category_ids"] == [a.id]
    assert row["spent"] == 30


def test_backup_keeps_group_categories(user_client, db):
    client, uid = user_client
    mine = [models.Category(user_id=uid, name=n, type=models.CategoryType.expense) for n in ("Bares", "Cine")]
    db.add_all(mine)
    db.commit()
    sys_cat = _cats(db, 1)[0]
    client.post("/api/budgets", json={"category_ids": [mine[0].id, mine[1].id, sys_cat.id], "name": "Ocio", "amount": 200})

    db.expire_all()
    user = db.query(models.User).get(uid)
    doc = account_backup.parse_backup(account_backup.backup_bytes(db, user))
    # Categorías ajenas por medio para que los ids nuevos no coincidan con los viejos
    db.add(models.Category(user_id=uid + 1000, name="ajena", type=models.CategoryType.expense))
    db.commit()
    account_backup.restore(db, uid, doc)
    db.expire_all()

    [bud] = db.query(models.Budget).filter(models.Budget.user_id == uid).all()
    names = [db.query(models.Category).get(i).name for i in bud.category_ids]
    assert names == ["Bares", "Cine", sys_cat.name]
    assert bud.name == "Ocio"
    assert bud.category_id == bud.category_ids[0]
