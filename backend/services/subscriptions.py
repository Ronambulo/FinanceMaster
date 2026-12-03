"""Cambios en suscripciones: subidas o bajadas de precio y cargos que no llegan.

Solo se avisa de un cambio de precio cuando el precio anterior era estable (los
cargos previos coinciden), así un recibo variable como la luz no salta cada mes.
"""
from datetime import date, timedelta
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from .. import models
from . import notify

# Un cambio de precio se muestra durante este tiempo desde el cargo nuevo.
PRICE_WINDOW_DAYS = 45
# Margen antes de dar por perdido un cargo, según la frecuencia.
GRACE = {7: 4, 14: 5, 30: 10, 365: 30}


def _ack_key(gid: int, kind: str, ref: date) -> str:
    return f"subchange-ack:{gid}:{kind}:{ref.isoformat()}"


def _push_key(gid: int, kind: str, ref: date) -> str:
    return f"subchange:{gid}:{kind}:{ref.isoformat()}"


def group_change(g: models.RecurringGroup, txs: List[models.Transaction], today: date,
                 data_until: Optional[date] = None) -> Optional[Dict]:
    """El cambio vigente de un recurrente activo, o None. `txs` son sus movimientos;
    `data_until`, el último movimiento de esa cuenta (sin datos nuevos no se sabe si falta un cargo)."""
    if not g.is_active or g.is_dismissed or not txs:
        return None
    txs = sorted(txs, key=lambda t: (t.date, t.id or 0))
    last = txs[-1]
    period = g.period_days or 30

    expected = last.date + timedelta(days=period)
    grace = GRACE.get(period, max(3, period // 3))
    data_until = data_until or today
    if min(today, data_until) > expected + timedelta(days=grace) and (today - expected).days <= max(90, period * 2):
        return {"kind": "missed", "amount": round(abs(last.amount), 2), "previous": None,
                "date": expected, "last_date": last.date}

    if len(txs) >= 2 and (today - last.date).days <= PRICE_WINDOW_DAYS:
        prev = round(abs(txs[-2].amount), 2)
        cur = round(abs(last.amount), 2)
        earlier = [round(abs(t.amount), 2) for t in txs[-4:-2]]
        stable = all(abs(a - prev) < 0.01 for a in earlier)
        diff = cur - prev
        if stable and abs(diff) >= max(0.5, prev * 0.03):
            return {"kind": "up" if diff > 0 else "down", "amount": cur, "previous": prev,
                    "date": last.date, "last_date": last.date}
    return None


def changes(db: Session, user_id: int, today: Optional[date] = None, include_acked: bool = False) -> Dict[int, Dict]:
    """Cambios por id de recurrente; sin los que el usuario ya ha visto."""
    today = today or date.today()
    groups = db.query(models.RecurringGroup).filter(
        models.RecurringGroup.user_id == user_id,
        models.RecurringGroup.is_active == True,  # noqa: E712
    ).all()
    if not groups:
        return {}
    by_group: Dict[int, List[models.Transaction]] = {}
    for t in db.query(models.Transaction).filter(
        models.Transaction.user_id == user_id,
        models.Transaction.recurring_group_id.in_([g.id for g in groups]),
    ).all():
        by_group.setdefault(t.recurring_group_id, []).append(t)
    from sqlalchemy import func
    T = models.Transaction
    latest = dict(db.query(T.source, func.max(T.date)).filter(T.user_id == user_id).group_by(T.source).all())
    acked = set()
    if not include_acked:
        acked = {k for (k,) in db.query(models.EventLog.key).filter(
            models.EventLog.user_id == user_id, models.EventLog.key.like("subchange-ack:%")).all()}
    out = {}
    for g in groups:
        txs = by_group.get(g.id, [])
        src = max(txs, key=lambda t: t.date).source if txs else None
        c = group_change(g, txs, today, latest.get(src))
        if c and _ack_key(g.id, c["kind"], c["date"]) not in acked:
            out[g.id] = c
    return out


def acknowledge(db: Session, user_id: int, group_id: int, today: Optional[date] = None) -> bool:
    c = changes(db, user_id, today).get(group_id)
    if not c:
        return False
    notify.mark(db, user_id, _ack_key(group_id, c["kind"], c["date"]))
    # Visto en la app: no hace falta mandar el aviso.
    notify.mark(db, user_id, _push_key(group_id, c["kind"], c["date"]))
    return True


def _eur(v: float) -> str:
    s = f"{abs(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{s[:-3] if s.endswith(',00') else s} €"


def change_text(name: str, c: Dict) -> tuple:
    if c["kind"] == "missed":
        return f"{name} no se ha cobrado", "Si lo has dado de baja, puedes pausarlo"
    diff = abs(c["amount"] - (c["previous"] or 0))
    verb = "ha subido" if c["kind"] == "up" else "ha bajado"
    return f"{name} {verb} {_eur(diff)}", f"Antes {_eur(c['previous'] or 0)}, ahora {_eur(c['amount'])}"


def push_changes(db: Session, user: models.User, today: Optional[date] = None) -> int:
    """Manda un aviso por cada cambio nuevo (una sola vez)."""
    from .alerts import _notify_on
    if not _notify_on(user, "recurring") or not notify.has_subscription(db, user.id):
        return 0
    sent = 0
    names = {g.id: g.display_name for g in db.query(models.RecurringGroup).filter(
        models.RecurringGroup.user_id == user.id).all()}
    today = today or date.today()
    for gid, c in changes(db, user.id, today).items():
        # Solo lo reciente: al activar esto no llegan avisos de cambios viejos.
        if (today - c["date"]).days > (25 if c["kind"] == "missed" else 10):
            continue
        if not notify.once(db, user.id, _push_key(gid, c["kind"], c["date"])):
            continue
        title, body = change_text(names.get(gid, "Una suscripción"), c)
        notify.send(db, user.id, title, body, url="/recurrentes", tag=f"subchange-{gid}")
        sent += 1
    return sent
