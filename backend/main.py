import sys
import asyncio

# On Windows, SelectorEventLoop doesn't support subprocesses (needed by Playwright/pytr).
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

import os
import mimetypes

mimetypes.add_type("application/manifest+json", ".webmanifest")

# Load .env before any other module reads os.environ (works even with --reload worker)
_env_path = os.path.join(os.path.dirname(__file__), ".env")
if os.path.isfile(_env_path):
    with open(_env_path) as _f:
        for _line in _f:
            _line = _line.strip()
            if _line and not _line.startswith("#") and "=" in _line:
                _k, _, _v = _line.partition("=")
                os.environ.setdefault(_k.strip(), _v.strip())

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from .database import engine
from . import models
from .routers import auth, transactions, categories, recurring, debts, goals, portfolio, dashboard, budgets, ai, webhooks, trade_republic, myinvestor, integrations, admin, export, account, passkeys, push, shares, merchants
from .services.categorizer import seed_system_categories
from .database import SessionLocal
from sqlalchemy import text

models.Base.metadata.create_all(bind=engine)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # ── Startup ────────────────────────────────────────────────────────────────
    # Incremental migrations for columns added after initial schema
    with engine.connect() as conn:
        for stmt in [
            "ALTER TABLE transactions ADD COLUMN exclude_from_stats BOOLEAN DEFAULT FALSE",
            "ALTER TABLE recurring_groups ADD COLUMN amount_is_manual BOOLEAN DEFAULT FALSE",
            "ALTER TABLE recurring_groups ADD COLUMN is_dismissed BOOLEAN DEFAULT FALSE",
            "ALTER TABLE transactions ADD COLUMN link_group_id INTEGER",
            "ALTER TABLE transactions ADD COLUMN is_link_primary BOOLEAN DEFAULT FALSE",
            "ALTER TABLE transactions ADD COLUMN effective_amount REAL",
            "ALTER TABLE users ADD COLUMN is_admin BOOLEAN DEFAULT FALSE",
            "ALTER TABLE users ADD COLUMN ai_enabled BOOLEAN DEFAULT FALSE",
            "ALTER TABLE users ADD COLUMN ai_model VARCHAR",
            "ALTER TABLE transactions ADD COLUMN source VARCHAR",
            "ALTER TABLE users ADD COLUMN preferences TEXT",
            "ALTER TABLE users ADD COLUMN display_name VARCHAR",
            "ALTER TABLE transactions ADD COLUMN note TEXT",
            "ALTER TABLE transactions ADD COLUMN split_parent_id INTEGER",
            "ALTER TABLE transactions ADD COLUMN is_manual BOOLEAN",
            "ALTER TABLE users ADD COLUMN last_login_at DATETIME",
            "ALTER TABLE goals ADD COLUMN auto_mode VARCHAR",
            "ALTER TABLE goals ADD COLUMN auto_value REAL",
            "ALTER TABLE transactions ADD COLUMN category_source VARCHAR",
            "ALTER TABLE budgets ADD COLUMN name VARCHAR",
            "ALTER TABLE budgets ADD COLUMN category_ids TEXT",
        ]:
            try:
                conn.execute(text(stmt))
                conn.commit()
            except Exception:
                pass

        # Rellena el banco de los movimientos anteriores a la columna `source`
        # a partir del formato de su external_id (idempotente: solo toca NULL).
        for stmt in [
            "UPDATE transactions SET source = 'myinvestor' WHERE source IS NULL AND external_id LIKE 'myinvestor-%'",
            "UPDATE transactions SET source = 'wise' WHERE source IS NULL AND external_id LIKE 'wise^_%' ESCAPE '^'",
            "UPDATE transactions SET source = 'trade_republic' WHERE source IS NULL "
            "AND external_id LIKE '________-____-____-____-____________%'",
            "UPDATE transactions SET source = 'manual' WHERE source IS NULL AND external_id IS NULL",
            # Manuales: los creados a mano, aunque luego se les asigne una cuenta.
            "UPDATE transactions SET is_manual = CASE WHEN source = 'manual' THEN 1 ELSE 0 END WHERE is_manual IS NULL",
        ]:
            try:
                conn.execute(text(stmt))
                conn.commit()
            except Exception:
                pass

        # Indexes on frequently-filtered columns, added after the initial
        # schema — IF NOT EXISTS makes this a no-op on DBs that already have
        # them (new installs get them via models.Base.metadata.create_all).
        for stmt in [
            "CREATE INDEX IF NOT EXISTS ix_transactions_user_id ON transactions (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_date ON transactions (date)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_user_date ON transactions (user_id, date)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_category_id ON transactions (category_id)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_account_category ON transactions (account_category)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_recurring_group_id ON transactions (recurring_group_id)",
            "CREATE INDEX IF NOT EXISTS ix_transactions_link_group_id ON transactions (link_group_id)",
            "CREATE INDEX IF NOT EXISTS ix_debts_user_id ON debts (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_goals_user_id ON goals (user_id)",
            "CREATE INDEX IF NOT EXISTS ix_budgets_user_id ON budgets (user_id)",
        ]:
            try:
                conn.execute(text(stmt))
                conn.commit()
            except Exception:
                pass

    db = SessionLocal()
    try:
        seed_system_categories(db)
        # Bootstrap del admin por email: idempotente y auto-reparable si la
        # BD se resetea, sin necesidad de tocar la BD a mano.
        admin_user = db.query(models.User).filter(models.User.email == "enriquerodridel@gmail.com").first()
        if admin_user and not admin_user.is_admin:
            admin_user.is_admin = True
            db.commit()
        # Repara filas escritas por bugs ya corregidos. La BD vive en un volumen
        # que sobrevive al despliegue, así que el código nuevo por sí solo no
        # las arregla. Es idempotente y sin red.
        from .services.data_repair import run_data_repairs
        run_data_repairs(db)
    finally:
        db.close()

    # Start background scheduler
    try:
        from .services.scheduler import start as scheduler_start
        scheduler_start()
    except Exception as exc:
        import logging
        logging.getLogger("main").warning("Scheduler not started: %s", exc)

    # Recategoriza lo no confirmado y descarga logos, sin bloquear el arranque.
    if os.environ.get("FM_DISABLE_BACKGROUND") != "1":
        from .services.recategorize import kick
        kick()

    yield

    # ── Shutdown ───────────────────────────────────────────────────────────────
    try:
        from .services.scheduler import stop as scheduler_stop
        scheduler_stop()
    except Exception:
        pass


app = FastAPI(title="FinanceMaster API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(passkeys.router)
app.include_router(auth.router)
app.include_router(transactions.router)
app.include_router(categories.router)
app.include_router(recurring.router)
app.include_router(debts.router)
app.include_router(goals.router)
app.include_router(portfolio.router)
app.include_router(dashboard.router)
app.include_router(budgets.router)
app.include_router(ai.router)
app.include_router(webhooks.router)
app.include_router(trade_republic.router)
app.include_router(myinvestor.router)
app.include_router(integrations.router)
app.include_router(admin.router)
app.include_router(export.router)
app.include_router(account.router)
app.include_router(push.router)
app.include_router(shares.router)
app.include_router(merchants.router)


# Serve React frontend
_NO_CACHE = {"sw.js", "version.json", "manifest.webmanifest", "index.html"}
_NO_CACHE_HEADERS = {"Cache-Control": "no-cache, no-store, must-revalidate"}
static_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static"))
if os.path.isdir(static_dir):
    app.mount("/assets", StaticFiles(directory=os.path.join(static_dir, "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        # Sirve directamente cualquier archivo estático real en la raíz del build
        # (manifest.webmanifest, sw.js, registerSW.js, workbox-*.js, icon.png...);
        # si no existe, se asume ruta del router de React y se devuelve index.html.
        # sw.js, version.json, el manifest y el HTML nunca desde caché: así la PWA
        # instalada ve cada despliegue en la siguiente apertura.
        candidate = os.path.normpath(os.path.join(static_dir, full_path))
        if full_path and candidate.startswith(static_dir) and os.path.isfile(candidate):
            if full_path in _NO_CACHE:
                return FileResponse(candidate, headers=_NO_CACHE_HEADERS)
            return FileResponse(candidate)
        return FileResponse(os.path.join(static_dir, "index.html"), headers=_NO_CACHE_HEADERS)
