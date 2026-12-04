from datetime import date
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from .. import models, schemas, auth
from ..database import get_db

router = APIRouter(prefix="/api/budgets", tags=["budgets"])

EXPENSE_TYPES = {
    "CARD_TRANSACTION", "CARD_TRANSACTION_INTERNATIONAL",
    "TRANSFER_INSTANT_OUTBOUND", "TRANSFER_OUTBOUND",
}


def _month_range(month_str: str):
    """'2024-01' → (date(2024,1,1), date(2024,1,31))"""
    y, m = int(month_str[:4]), int(month_str[5:7])
    start = date(y, m, 1)
    if m == 12:
        end = date(y + 1, 1, 1)
    else:
        end = date(y, m + 1, 1)
    from datetime import timedelta
    return start, end - timedelta(days=1)


def _spending(db: Session, user_id: int, start: date, end: date) -> dict:
    """Gasto por categoría entre dos fechas (sin internos ni excluidos)."""
    net_amount = func.coalesce(models.Transaction.effective_amount, models.Transaction.amount)
    rows = (
        db.query(
            models.Transaction.category_id,
            func.sum(func.abs(net_amount)).label("total"),
        )
        .filter(
            models.Transaction.user_id == user_id,
            models.Transaction.account_category == "CASH",
            models.Transaction.is_internal_transfer == False,
            models.Transaction.exclude_from_stats == False,
            models.Transaction.type.in_(EXPENSE_TYPES),
            models.Transaction.date >= start,
            models.Transaction.date <= end,
        )
        .group_by(models.Transaction.category_id)
        .all()
    )
    return {r.category_id: round(r.total, 2) for r in rows}


def _ids(b: models.Budget) -> list:
    """Categorías de un presupuesto; sin ninguna, el de los movimientos sin categoría."""
    return b.category_ids or [None]


def _spent(spending: dict, b: models.Budget) -> float:
    return round(sum(spending.get(c, 0.0) for c in _ids(b)), 2)


def _apply(budget: models.Budget, data: dict) -> None:
    """Aplica categoría(s) y nombre. Con una sola categoría deja de ser grupo."""
    ids = data.pop("category_ids", None)
    name = data.pop("name", None)
    if ids is None and data.get("category_id") is not None:
        ids = [data["category_id"]]
    for k, v in data.items():
        setattr(budget, k, v)
    if ids is not None:
        budget.category_ids = ids
    if name is not None:
        budget.name = name.strip() or None
    if not budget.is_group:
        budget.name = None


def _carryover(db: Session, user: models.User, budgets: list, start: date) -> dict:
    """Lo que sobró (+) o se pasó (-) cada presupuesto recurrente en los ciclos
    cerrados anteriores a `start`, sumado. Cuenta desde el primer ciclo que empieza
    después de crear el presupuesto, así el ciclo a medias de la creación no suma."""
    if not budgets:
        return {}
    from ..services import cycles as cyc
    prior = [c for c in cyc.cycles(db, user, start) if c.end < start]
    out: dict = {}
    for c in prior:
        alive = [b for b in budgets if b.created_at is None or b.created_at.date() <= c.start]
        if not alive:
            continue
        spent = _spending(db, user.id, c.start, c.end)
        days = (c.end - c.start).days + 1
        for b in alive:
            left = b.amount * days / 30 - _spent(spent, b)
            out[b.id] = out.get(b.id, 0.0) + left
    return {k: round(v, 2) for k, v in out.items()}


# ── CRUD ─────────────────────────────────────────────────────────────────────

@router.get("", response_model=List[schemas.BudgetOut])
def list_budgets(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.Budget)
        .options(joinedload(models.Budget.category))
        .filter(models.Budget.user_id == current_user.id)
        .order_by(models.Budget.id)
        .all()
    )


@router.post("", response_model=schemas.BudgetOut, status_code=201)
def create_budget(
    data: schemas.BudgetCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    budget = models.Budget(user_id=current_user.id)
    _apply(budget, data.model_dump())
    db.add(budget)
    db.commit()
    db.refresh(budget)
    # reload with category
    db.refresh(budget)
    return db.query(models.Budget).options(joinedload(models.Budget.category)).filter(models.Budget.id == budget.id).first()


@router.put("/{budget_id}", response_model=schemas.BudgetOut)
def update_budget(
    budget_id: int,
    data: schemas.BudgetUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    budget = db.query(models.Budget).filter(
        models.Budget.id == budget_id,
        models.Budget.user_id == current_user.id,
    ).first()
    if not budget:
        raise HTTPException(404, "Budget not found")
    _apply(budget, data.model_dump(exclude_none=True))
    db.commit()
    return db.query(models.Budget).options(joinedload(models.Budget.category)).filter(models.Budget.id == budget_id).first()


@router.delete("/{budget_id}", status_code=204)
def delete_budget(
    budget_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    budget = db.query(models.Budget).filter(
        models.Budget.id == budget_id,
        models.Budget.user_id == current_user.id,
    ).first()
    if not budget:
        raise HTTPException(404, "Budget not found")
    db.delete(budget)
    db.commit()


# ── Status ────────────────────────────────────────────────────────────────────

@router.get("/status", response_model=List[schemas.BudgetStatus])
def budget_status(
    month: Optional[str] = Query(None, description="'2024-01'; defaults to current month"),
    date_from: Optional[str] = Query(None, description="YYYY-MM-DD; overrides month for range"),
    date_to:   Optional[str] = Query(None, description="YYYY-MM-DD; overrides month for range"),
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    today = date.today()
    if date_from and date_to:
        from datetime import date as _date
        start = _date.fromisoformat(date_from)
        end   = _date.fromisoformat(date_to)
        month_str = f"{start.year}-{start.month:02d}"
        cycle_days = (end - start).days + 1
    else:
        month_str = month or f"{today.year}-{today.month:02d}"
        start, end = _month_range(month_str)
        cycle_days = (end - start).days + 1

    # Budgets that apply to this month: recurring ones + specific ones for this month
    budgets = (
        db.query(models.Budget)
        .options(joinedload(models.Budget.category))
        .filter(
            models.Budget.user_id == current_user.id,
            (models.Budget.is_recurring == True) | (models.Budget.month == month_str),
        )
        .all()
    )

    spending = _spending(db, current_user.id, start, end)
    carry = _carryover(db, current_user, [b for b in budgets if b.is_recurring], start)

    cat_ids = {c for b in budgets for c in b.category_ids}
    cats = {c.id: c for c in db.query(models.Category).filter(models.Category.id.in_(cat_ids)).all()} if cat_ids else {}

    result = []
    for b in budgets:
        cat = b.category
        names = [cats[c].name for c in b.category_ids if c in cats]
        label = (b.name or ", ".join(names)) if b.is_group else (cat.name if cat else "Sin categoría")
        spent = _spent(spending, b)
        # Prorate monthly budget amount to the actual cycle length
        prorated = round(b.amount * cycle_days / 30, 2)
        carried = carry.get(b.id, 0.0)
        available = round(prorated + carried, 2)
        remaining = round(available - spent, 2)
        if available > 0:
            pct = round((spent / available) * 100, 1)
        else:
            # Lo arrastrado ya se come todo el ciclo: va pasado desde el primer día.
            pct = round(100 + (spent / prorated) * 100, 1) if prorated > 0 else 100.0
        result.append(schemas.BudgetStatus(
            budget_id=b.id,
            category_id=b.category_id,
            category_name=label,
            category_ids=b.category_ids,
            category_names=names,
            name=b.name,
            category_color=cat.color if cat else "#94a3b8",
            category_icon=cat.icon if cat else "💰",
            amount=b.amount,
            limit=prorated,
            carryover=carried,
            budgeted=max(0.0, available),  # un exceso mayor que el límite deja 0, no un límite negativo
            spent=spent,
            remaining=remaining,
            pct_used=pct,
        ))

    return sorted(result, key=lambda x: x.pct_used, reverse=True)
