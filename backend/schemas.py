from datetime import datetime, date
from datetime import date as DateType  # para campos que se llaman `date`
from datetime import datetime as DateTimeType, timezone as _tz  # para campos que se llaman `datetime`
from typing import Optional, List
from pydantic import BaseModel, EmailStr, field_validator
from .models import CategoryType, DebtDirection, GoalType, GoalCategory


def _naive_utc(v):
    """Las horas se guardan en UTC sin zona, como las de los bancos."""
    if isinstance(v, DateTimeType) and v.tzinfo is not None:
        return v.astimezone(_tz.utc).replace(tzinfo=None)
    return v


# ── Auth ─────────────────────────────────────────────────────────────────────
class UserCreate(BaseModel):
    email: Optional[EmailStr] = None
    username: str
    password: str
    display_name: Optional[str] = None
    # Token del enlace de invitación (opcional).
    invite: Optional[str] = None

class UserLogin(BaseModel):
    email: str  # correo o nombre de usuario
    password: str

class UserOut(BaseModel):
    id: int
    email: str
    username: str
    display_name: Optional[str] = None
    created_at: datetime
    is_admin: bool = False
    ai_enabled: bool = False
    ai_model: Optional[str] = None
    model_config = {"from_attributes": True}

class Token(BaseModel):
    access_token: str
    token_type: str
    user: UserOut


# ── Admin ────────────────────────────────────────────────────────────────────
class AdminUserOut(UserOut):
    is_active: bool
    last_login_at: Optional[datetime] = None
    # Recuentos para el panel (solo cantidades, nunca contenido).
    tx_count: int = 0
    account_count: int = 0

class AdminSetAdmin(BaseModel):
    is_admin: bool

class AdminSetPassword(BaseModel):
    password: str

class AdminCreateUser(BaseModel):
    username: str
    password: str
    display_name: Optional[str] = None
    email: Optional[EmailStr] = None

class AdminSetActive(BaseModel):
    is_active: bool

class AdminSetAi(BaseModel):
    ai_enabled: bool
    ai_model: Optional[str] = None


# ── Categories ───────────────────────────────────────────────────────────────
class CategoryCreate(BaseModel):
    name: str
    icon: str = "💰"
    color: str = "#6366f1"
    type: CategoryType

class CategoryUpdate(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    type: Optional[CategoryType] = None

class CategoryOut(BaseModel):
    id: int
    user_id: Optional[int]
    name: str
    icon: str
    color: str
    type: CategoryType
    is_system: bool
    model_config = {"from_attributes": True}

class CategoryRuleCreate(BaseModel):
    keyword: str
    category_id: int
    field: str = "name"
    priority: int = 0

class CategoryRuleUpdate(BaseModel):
    keyword: Optional[str] = None
    category_id: Optional[int] = None
    field: Optional[str] = None
    priority: Optional[int] = None

class CategoryRuleOut(BaseModel):
    id: int
    keyword: str
    category_id: int
    field: str
    priority: int
    category: CategoryOut
    model_config = {"from_attributes": True}


# ── Transactions ─────────────────────────────────────────────────────────────
class TransactionCreate(BaseModel):
    date: date
    type: str
    name: Optional[str] = None
    amount: float
    currency: str = "EUR"
    description: Optional[str] = None
    category_id: Optional[int] = None
    fee: Optional[float] = None
    # Cuenta a la que se asigna (n26, revolut…); por defecto efectivo/manual.
    source: Optional[str] = None
    note: Optional[str] = None
    is_internal_transfer: Optional[bool] = None
    # Momento exacto (con zona); `date` sigue siendo el día local.
    datetime: Optional[DateTimeType] = None
    _dt = field_validator("datetime")(lambda v: _naive_utc(v))

class TransferCreate(BaseModel):
    amount: float
    date: DateType
    from_source: str
    to_source: str
    note: Optional[str] = None
    datetime: Optional[DateTimeType] = None
    _dt = field_validator("datetime")(lambda v: _naive_utc(v))

class QuickTransactionCreate(BaseModel):
    """Entrada simplificada para clientes externos (p.ej. un Atajo de iOS) que
    no conocen los códigos de tipo internos ni los ids de categoría."""
    amount: float  # siempre positivo; el signo se deriva de `type`
    type: str = "expense"  # "expense" | "income"
    name: Optional[str] = None  # si no se manda (o va vacío), se usa un título por defecto
    category_name: Optional[str] = None
    date: Optional[DateType] = None
    note: Optional[str] = None

    @field_validator("amount", mode="before")
    @classmethod
    def _parse_amount(cls, v):
        # El teclado del Atajo de iOS usa coma decimal en es-ES; el endpoint
        # debe aceptar tanto "12,50" como "12.50".
        if isinstance(v, str):
            v = v.strip()
            v = v.replace(".", "").replace(",", ".") if "," in v and "." in v else v.replace(",", ".")
        return v

class TransactionUpdate(BaseModel):
    category_id: Optional[int] = None
    # Solo para movimientos manuales: los importados vienen del banco.
    amount: Optional[float] = None
    date: Optional[DateType] = None
    type: Optional[str] = None
    name: Optional[str] = None
    description: Optional[str] = None
    is_internal_transfer: Optional[bool] = None
    exclude_from_stats: Optional[bool] = None
    is_pending: Optional[bool] = None
    is_auto_categorized: Optional[bool] = None
    is_ai_categorized: Optional[bool] = None
    source: Optional[str] = None
    note: Optional[str] = None
    datetime: Optional[DateTimeType] = None
    _dt = field_validator("datetime")(lambda v: _naive_utc(v))

class SplitPart(BaseModel):
    category_id: Optional[int] = None
    amount: float  # en positivo; el signo lo pone el movimiento original

class MerchantOut(BaseModel):
    key: str
    name: str
    brand: Optional[str] = None
    color: Optional[str] = None
    logo: Optional[str] = None


class TransactionOut(BaseModel):
    id: int
    external_id: Optional[str]
    date: date
    datetime: Optional[datetime]
    type: str
    account_category: Optional[str]
    asset_class: Optional[str]
    name: Optional[str]
    symbol: Optional[str]
    shares: Optional[float]
    price: Optional[float]
    amount: float
    fee: Optional[float]
    tax: Optional[float]
    currency: str
    description: Optional[str]
    counterparty_name: Optional[str]
    mcc_code: Optional[str]
    category_id: Optional[int]
    category: Optional[CategoryOut]
    is_auto_categorized: bool
    is_ai_categorized: bool = False
    category_source: Optional[str] = None
    merchant: Optional[MerchantOut] = None
    is_internal_transfer: bool
    exclude_from_stats: bool = False
    is_pending: bool = False
    recurring_group_id: Optional[int]
    link_group_id: Optional[int] = None
    is_link_primary: bool = False
    effective_amount: Optional[float] = None
    source: Optional[str] = None
    note: Optional[str] = None
    split_parent_id: Optional[int] = None
    split_count: int = 0
    is_manual: Optional[bool] = None
    split_parts: Optional[List[SplitPart]] = None
    linked_transactions: Optional[List["TransactionOut"]] = None
    created_at: Optional[datetime] = None
    model_config = {"from_attributes": True}

class SplitRequest(BaseModel):
    parts: List[SplitPart]

class ConfirmRequest(BaseModel):
    ids: List[int]

class LinkTransactionsRequest(BaseModel):
    transaction_ids: List[int]

class ImportResult(BaseModel):
    imported: int
    skipped_duplicates: int
    errors: int

class PreferencesUpdate(BaseModel):
    ui_mode: Optional[str] = None
    theme: Optional[str] = None
    modules: Optional[dict] = None
    currency: Optional[str] = None
    month_start: Optional[int] = None
    ultra_modules: Optional[dict] = None
    cat_icons: Optional[str] = None
    home_cards: Optional[List[str]] = None
    notify: Optional[dict] = None


class BulkCategoryRequest(BaseModel):
    ids: List[int]
    category_id: int
    # Cambiar también el resto de movimientos del mismo comercio
    include_same_merchant: bool = False
    # Crear una regla para que los próximos de ese comercio entren ya así
    create_rule: bool = False


class PreviousCategory(BaseModel):
    id: int
    category_id: Optional[int] = None
    is_auto_categorized: bool = False
    is_ai_categorized: bool = False


class BulkCategoryResult(BaseModel):
    updated: int
    previous: List[PreviousCategory]
    rule_ids: List[int] = []


class BulkCategoryUndo(BaseModel):
    previous: List[PreviousCategory]
    rule_ids: List[int] = []


class TransactionGroup(BaseModel):
    key: str
    label: str
    income: float = 0.0
    expense: float = 0.0
    count: int = 0
    icon: Optional[str] = None
    color: Optional[str] = None
    # Por comercio: la categoría más reciente, para pintar su ficha.
    category_name: Optional[str] = None
    merchant: Optional[MerchantOut] = None


class TransactionListResponse(BaseModel):
    items: List[TransactionOut]
    total: int
    page: int
    page_size: int
    income_sum: float = 0.0
    expense_sum: float = 0.0


# ── Recurring ────────────────────────────────────────────────────────────────
class AmountOption(BaseModel):
    amount: float
    count: int
    last_date: date

class RecurringChange(BaseModel):
    kind: str  # up | down | missed
    amount: float
    previous: Optional[float] = None
    date: DateType
    last_date: DateType

class RecurringGroupOut(BaseModel):
    id: int
    normalized_name: str
    display_name: str
    avg_amount: Optional[float]
    amount_is_manual: bool = False
    period_days: Optional[int]
    category_id: Optional[int]
    category: Optional[CategoryOut]
    next_expected_date: Optional[date]
    is_active: bool
    is_dismissed: Optional[bool] = False
    transaction_count: int = 0
    amount_options: List[AmountOption] = []
    merchant: Optional[MerchantOut] = None
    change: Optional[RecurringChange] = None
    model_config = {"from_attributes": True}

class RecurringGroupUpdate(BaseModel):
    display_name: Optional[str] = None
    category_id: Optional[int] = None
    is_active: Optional[bool] = None
    is_dismissed: Optional[bool] = None
    next_expected_date: Optional[date] = None
    avg_amount: Optional[float] = None
    amount_is_manual: Optional[bool] = None


# ── Debts ────────────────────────────────────────────────────────────────────
class DebtCreate(BaseModel):
    name: str
    description: Optional[str] = None
    total_amount: float
    direction: DebtDirection
    due_date: Optional[date] = None

class DebtUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    due_date: Optional[date] = None
    is_settled: Optional[bool] = None

class DebtPaymentCreate(BaseModel):
    amount: float
    payment_date: date
    transaction_id: Optional[int] = None
    note: Optional[str] = None

class DebtPaymentOut(BaseModel):
    id: int
    amount: float
    payment_date: date
    transaction_id: Optional[int]
    note: Optional[str]
    model_config = {"from_attributes": True}

class DebtOut(BaseModel):
    id: int
    name: str
    description: Optional[str]
    total_amount: float
    direction: DebtDirection
    due_date: Optional[date]
    is_settled: bool
    paid_amount: float = 0.0
    remaining_amount: float = 0.0
    payments: List[DebtPaymentOut] = []
    model_config = {"from_attributes": True}


# ── Goals ────────────────────────────────────────────────────────────────────
class GoalCreate(BaseModel):
    name: str
    type: GoalType
    target_amount: Optional[float] = None
    target_percent: Optional[float] = None
    category: Optional[GoalCategory] = None
    deadline: Optional[date] = None
    auto_mode: Optional[str] = None      # "off" | "amount" | "percent"
    auto_value: Optional[float] = None

class GoalUpdate(BaseModel):
    name: Optional[str] = None
    target_amount: Optional[float] = None
    target_percent: Optional[float] = None
    deadline: Optional[date] = None
    current_amount: Optional[float] = None
    is_active: Optional[bool] = None
    auto_mode: Optional[str] = None      # "off" | "amount" | "percent"
    auto_value: Optional[float] = None

class GoalOut(BaseModel):
    id: int
    name: str
    type: GoalType
    target_amount: Optional[float]
    target_percent: Optional[float]
    category: Optional[GoalCategory]
    deadline: Optional[date]
    current_amount: float
    is_active: bool
    auto_mode: Optional[str] = None
    auto_value: Optional[float] = None
    progress_pct: float = 0.0
    model_config = {"from_attributes": True}

class SavingsAllocationOut(BaseModel):
    month: str
    savings_pct: float
    investment_pct: float
    expenses_pct: float
    model_config = {"from_attributes": True}

class SavingsAllocationUpdate(BaseModel):
    month: str
    savings_pct: float
    investment_pct: float
    expenses_pct: float


# ── Portfolio ─────────────────────────────────────────────────────────────────
class TradeEvent(BaseModel):
    date: str
    shares: float
    price_eur: float
    total_eur: float


class PortfolioPosition(BaseModel):
    symbol: str
    name: str
    asset_class: str
    shares: float
    avg_buy_price: float
    total_invested: float
    realized_pnl: float
    dividends_received: float
    first_purchase_date: Optional[str] = None
    buy_dates: List[str] = []
    sell_dates: List[str] = []
    buy_events: List[TradeEvent] = []
    sell_events: List[TradeEvent] = []
    current_price: Optional[float] = None
    market_value: Optional[float] = None
    unrealized_pnl: Optional[float] = None
    unrealized_pnl_pct: Optional[float] = None
    is_manual: bool = False
    manual_id: Optional[int] = None
    # Banco/broker donde está la posición (trade_republic, myinvestor, manual…)
    broker: Optional[str] = None
    # Tipo deducido solo y si el usuario lo ha cambiado a mano
    asset_class_auto: Optional[str] = None
    asset_class_manual: bool = False


class AssetTypeUpdate(BaseModel):
    symbol: str
    asset_class: Optional[str] = None  # None vuelve al automático


class StockSearchResult(BaseModel):
    ticker: str
    name: str
    exchange: str = ""
    currency: str = "USD"
    type_disp: str = ""


class ManualPositionCreate(BaseModel):
    ticker: str
    name: str
    shares: float
    avg_price_eur: float
    currency: str = "EUR"


class ManualPositionUpdate(BaseModel):
    shares: Optional[float] = None
    avg_price_eur: Optional[float] = None


class ManualPositionOut(BaseModel):
    id: int
    ticker: str
    name: str
    shares: float
    avg_price_eur: float
    currency: str
    created_at: str

    class Config:
        from_attributes = True

class PortfolioDividend(BaseModel):
    symbol: str
    name: str
    total: float
    count: int

class PortfolioPerformance(BaseModel):
    total_invested: float
    total_realized_pnl: float
    total_fees: float
    total_dividends: float
    total_market_value: float = 0.0
    total_unrealized_pnl: float = 0.0
    positions: List[PortfolioPosition]
    dividends_by_asset: List[PortfolioDividend]


# ── Dashboard ─────────────────────────────────────────────────────────────────
class DashboardOverview(BaseModel):
    balance: float
    income_month: float
    expenses_month: float
    savings_month: float
    income_total: float
    expenses_total: float
    interest_month: float = 0.0
    interest_total: float = 0.0

class CategoryBreakdown(BaseModel):
    category_id: Optional[int]
    category_name: str
    category_color: str
    category_icon: str
    total: float
    count: int

class MonthlyTrend(BaseModel):
    month: str
    income: float
    expenses: float
    savings: float

class UpcomingRecurring(BaseModel):
    id: int
    display_name: str
    avg_amount: float
    next_expected_date: Optional[date]
    days_until: Optional[int]
    category: Optional[CategoryOut]
    merchant: Optional[MerchantOut] = None


# ── Budgets ───────────────────────────────────────────────────────────────────
class BudgetCreate(BaseModel):
    category_id: Optional[int] = None
    category_ids: Optional[List[int]] = None  # varias: presupuesto de grupo
    name: Optional[str] = None                # nombre del grupo
    amount: float
    month: Optional[str] = None   # "2024-01"; None when is_recurring=True
    is_recurring: bool = True

class BudgetUpdate(BaseModel):
    category_id: Optional[int] = None
    category_ids: Optional[List[int]] = None
    name: Optional[str] = None
    amount: Optional[float] = None
    month: Optional[str] = None
    is_recurring: Optional[bool] = None

class BudgetOut(BaseModel):
    id: int
    category_id: Optional[int]
    category_ids: List[int] = []
    name: Optional[str] = None
    category: Optional[CategoryOut]
    amount: float
    month: Optional[str]
    is_recurring: bool
    model_config = {"from_attributes": True}

class BudgetStatus(BaseModel):
    budget_id: int
    category_id: Optional[int]
    category_name: str
    category_color: str
    category_icon: str
    category_ids: List[int] = []    # varias si es un grupo
    category_names: List[str] = []
    name: Optional[str] = None      # nombre propio del grupo
    amount: float = 0.0     # límite mensual tal cual se guardó
    limit: float = 0.0      # límite prorrateado a este ciclo, sin arrastre
    carryover: float = 0.0  # sobrante (+) o exceso (-) de ciclos anteriores
    budgeted: float         # disponible este ciclo: límite prorrateado + arrastre
    spent: float
    remaining: float
    pct_used: float  # 0–100+

class MonthlyDetailRow(BaseModel):
    """Single transaction row for the monthly detail view."""
    id: int
    date: date
    name: Optional[str]
    category_id: Optional[int]
    category_name: str
    category_color: str
    category_icon: str
    amount: float
    exclude_from_stats: bool
    recurring_group_id: Optional[int] = None

class MonthlyInvestmentSummary(BaseModel):
    """Investment purchases total for a monthly-cycle period (informational, not part of savings)."""
    invested: float
    count: int


class RecurringGroupCreate(BaseModel):
    transaction_id: int
    display_name: str
    period_days: int

class PendingRecurring(BaseModel):
    group_id: int
    display_name: str
    avg_amount: float
    category_name: str
    category_color: str
    category_icon: str
    next_expected_date: Optional[date] = None
    merchant: Optional[MerchantOut] = None


class PricePoint(BaseModel):
    date: str
    close: float

class PriceHistory(BaseModel):
    symbol: str
    points: List[PricePoint]


# ── Net Worth History ──────────────────────────────────────────────────────────
class NetWorthPoint(BaseModel):
    month: str
    cash: float
    portfolio: float
    debt: float
    net_worth: float


# ── Insights ──────────────────────────────────────────────────────────────────
class InsightOut(BaseModel):
    id: int
    type: str
    title: str
    message: str
    severity: str
    is_read: bool
    created_at: datetime
    model_config = {"from_attributes": True}
