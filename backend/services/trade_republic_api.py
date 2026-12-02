"""
Trade Republic API client using pytr (unofficial WebSocket protocol).
Login flow (v2 web login):
  1. connect(phone, pin) → {"status": "awaiting_2fa", "countdown": N, "method": "app" | "authenticator"}
               OR → {"status": "connected"}  (if saved session exists)
  2a. method "app": the user confirms in the TR mobile app; a background thread
      waits and flips is_connected() — poll /tr/status.
  2b. method "authenticator": verify_2fa(code) → {"status": "connected"}
  3. get_timeline() / get_portfolio() for data
"""
import asyncio
import hashlib
import logging
import functools
import os
import pathlib
import shutil
import threading
from typing import Optional
from datetime import datetime

log = logging.getLogger(__name__)


def _sessions_dir() -> pathlib.Path:
    """Carpeta persistente para las cookies de TR (junto a la base de datos).

    pytr las deja por defecto en ~/.pytr, que en Docker vive dentro del
    contenedor y se pierde en cada reinicio o actualización: por eso había que
    volver a confirmar el login cada vez."""
    from ..database import DATABASE_URL
    base = None
    if DATABASE_URL.startswith("sqlite:///"):
        path = DATABASE_URL[len("sqlite:///"):]
        if path and path != ":memory:":
            base = pathlib.Path(os.path.abspath(path)).parent
    if base is None:
        base = pathlib.Path(__file__).resolve().parent.parent / "data"
    d = base / "tr_sessions"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _device_id() -> str:
    """ID de dispositivo fijo para esta instalación.

    pytr lo deriva del nombre del equipo y la MAC, que en Docker cambian cada vez
    que se recrea el contenedor: TR veía un dispositivo nuevo tras cada
    actualización y pedía confirmar el acceso. Se genera una vez y se guarda."""
    path = _sessions_dir() / "device_id"
    try:
        value = path.read_text(encoding="utf-8").strip()
        if len(value) == 128:
            return value
    except OSError:
        pass
    value = hashlib.sha512(os.urandom(64)).hexdigest()  # mismo formato que el de la web
    path.write_text(value, encoding="utf-8")
    return value


DEVICE_COOKIE = "tr_device"


def _cookies_file(phone: str) -> pathlib.Path:
    name = hashlib.sha256(phone.encode()).hexdigest()[:16]
    path = _sessions_dir() / f"cookies.{name}.txt"
    if not path.exists():
        # Sesiones guardadas antes en ~/.pytr: se copian para no pedir login otra vez.
        try:
            from pytr.api import BASE_DIR
            legacy = BASE_DIR / f"cookies.{phone}.txt"
            if legacy.exists():
                shutil.copy2(legacy, path)
        except Exception:
            pass
    return path


def _parse_tr_number(text: str) -> "float | None":
    """Parse a number from TR's German-formatted string (e.g. '0,110756' or '1.234,56')."""
    raw = str(text).replace("\xa0", "").strip()
    for sym in ("€", "$", "£", "%", "+", "-"):
        raw = raw.replace(sym, "").strip()
    if not raw:
        return None
    if "," in raw and "." in raw:
        if raw.rindex(",") > raw.rindex("."):
            raw = raw.replace(".", "").replace(",", ".")  # German: 1.234,56
        else:
            raw = raw.replace(",", "")  # English: 1,234.56
    elif "," in raw:
        raw = raw.replace(",", ".")  # German decimal: 0,110756
    try:
        return float(raw)
    except (ValueError, TypeError):
        return None


def _extract_shares_from_detail(detail: dict) -> "float | None":
    """
    Extract share count from TR timelineDetailV2 response.

    Handles:
      A) Row title "Acciones"/"Stück" etc. → detail.text = "0,110756"
      B) Row title "Transacción" etc. → detail.displayValue.prefix = "0,110756 × "
         or detail.text = "0,110756 × 116,76 €"
      C) OPI/IPO: "Transacción" row has nested detail.action.payload.sections
         with an "Acciones" row inside
    """
    if not isinstance(detail, dict):
        return None

    SHARE_TITLES = ("acciones", "stück", "shares", "cantidad", "qty", "units", "anzahl", "participaciones", "stukken")
    TX_TITLES    = ("transacci", "transaktion", "transaction", "order ejecutad", "orden", "suscripci", "opi", "asignaci")

    def _search_sections(sections: list) -> "float | None":
        for section in sections:
            if not isinstance(section, dict):
                continue
            data = section.get("data")
            if not isinstance(data, list):
                continue
            for row in data:
                if not isinstance(row, dict):
                    continue
                title = str(row.get("title", "")).lower()
                row_detail = row.get("detail") or {}
                if not isinstance(row_detail, dict):
                    continue

                # A) Direct shares row
                if any(k in title for k in SHARE_TITLES):
                    text = row_detail.get("text") or (row_detail.get("displayValue") or {}).get("text")
                    if text:
                        v = _parse_tr_number(str(text))
                        if v is not None and v > 0:
                            return v

                # B) Transaction row with × separator
                if any(k in title for k in TX_TITLES):
                    prefix = (row_detail.get("displayValue") or {}).get("prefix") or ""
                    for sep in ("×", "x ", "X "):
                        if sep in prefix:
                            v = _parse_tr_number(prefix.split(sep)[0].strip())
                            if v is not None and v > 0:
                                return v
                            break
                    text = row_detail.get("text") or ""
                    for sep in ("×", " x ", " X "):
                        if sep in text:
                            v = _parse_tr_number(text.split(sep)[0].strip())
                            if v is not None and v > 0:
                                return v
                            break

                    # C) Nested infoPage payload (OPI/IPO subscriptions)
                    nested_payload = (row_detail.get("action") or {}).get("payload")
                    if isinstance(nested_payload, dict):
                        v = _search_sections(nested_payload.get("sections") or [])
                        if v is not None:
                            return v
        return None

    return _search_sections(detail.get("sections") or [])


def _extract_isin_from_detail(detail: dict) -> "str | None":
    """Extract ISIN from sections[0].action.payload when type=='instrumentDetail'."""
    if not isinstance(detail, dict):
        return None
    for section in detail.get("sections", []):
        if not isinstance(section, dict):
            continue
        action = section.get("action") or {}
        if isinstance(action, dict) and action.get("type") == "instrumentDetail":
            payload = action.get("payload")
            if isinstance(payload, str) and len(payload) == 12:
                return payload
    return None


class TRConnectionError(Exception):
    pass


# errorCodes del login v2 de Trade Republic → mensaje para el usuario
_LOGIN_ERROR_ES = {
    "PROCESS_GONE": "La solicitud de inicio de sesión ha caducado. Vuelve a conectar.",
    "ALREADY_PROCESSED": "El inicio de sesión se rechazó o ya se usó. Vuelve a conectar.",
    "NOT_FOUND": "Trade Republic no reconoce esta solicitud de inicio de sesión. Vuelve a conectar.",
    "TOO_MANY_REQUESTS": "Demasiados intentos. Espera un poco e inténtalo de nuevo.",
    "VALIDATION_CODE_INVALID": "El código del autenticador no es correcto.",
    "VALIDATION_CODE_ALREADY_USED": "Ese código del autenticador ya se ha usado. Espera al siguiente.",
    "INVALID_CREDENTIALS": "Teléfono o PIN incorrectos.",
    "MISSING_REQUIRED_HEADER": "Trade Republic ha cambiado su inicio de sesión. Actualiza pytr (pip install -U pytr).",
}


def _format_wait(seconds: int) -> str:
    if seconds < 90:
        return f"{seconds} segundos"
    if seconds < 5400:
        return f"{round(seconds / 60)} minutos"
    if seconds < 172800:
        return f"{round(seconds / 3600)} horas"
    return f"{round(seconds / 86400)} días"


def _translate_login_error(e: Exception) -> str:
    """pytr lanza ValueError con los textos en inglés de pytr.api.LOGIN_ERRORS; se traducen."""
    try:
        from pytr.api import LOGIN_ERRORS
        for code, text in LOGIN_ERRORS.items():
            if str(e) == text:
                return _LOGIN_ERROR_ES.get(code, text)
    except ImportError:
        pass
    return str(e)


def _one_at_a_time(fn):
    """La conexión con TR es un único WebSocket: dos lecturas a la vez
    (p. ej. sincronizar mientras Cuentas pide las posiciones) rompen con
    "cannot call recv while another coroutine is already running recv". Cada
    operación que lee del socket espera a que termine la anterior."""
    @functools.wraps(fn)
    async def wrapper(self, *args, **kwargs):
        async with self.ws_lock():
            return await fn(self, *args, **kwargs)
    return wrapper


class TradeRepublicAPI:
    def __init__(self, phone: str, pin: str):
        self.phone = phone
        self.pin = pin
        self._client = None
        self._connected = False
        self._awaiting_2fa = False
        # 'app' = confirmar en la app de TR (push); 'authenticator' = código TOTP
        self._login_method: Optional[str] = None
        self._login_error: Optional[str] = None
        self._last_sync: Optional[datetime] = None
        self._ws_lock: Optional[asyncio.Lock] = None
        self._ws_lock_loop = None

    def ws_lock(self) -> asyncio.Lock:
        """Candado del WebSocket (uno por bucle de eventos)."""
        loop = asyncio.get_running_loop()
        if self._ws_lock is None or self._ws_lock_loop is not loop:
            self._ws_lock = asyncio.Lock()
            self._ws_lock_loop = loop
        return self._ws_lock

    def _build_client(self):
        from pytr.api import TradeRepublicApi
        # Trade Republic retiró el login web v1 (responde MISSING_REQUIRED_HEADER).
        # El v2 no necesita token WAF ni Playwright.
        client = TradeRepublicApi(
            phone_no=self.phone,
            pin=self.pin,
            locale="es",
            save_cookies=True,
            cookies_file=str(_cookies_file(self.phone)),
            use_v2_login=True,
        )
        device_id = _device_id()
        client._stable_device_id = lambda: device_id
        return client

    def _keep_device_cookie(self, client):
        """resume_websession() borra todas las cookies si la sesión caducó, también
        la que hace que TR reconozca el dispositivo (dura un año). Se repone desde el
        fichero antes de iniciar un login nuevo."""
        try:
            from http.cookiejar import MozillaCookieJar
            path = client._cookies_file
            if not path.exists():
                return
            jar = MozillaCookieJar(str(path))
            jar.load(ignore_discard=True)
            for cookie in jar:
                if cookie.name == DEVICE_COOKIE:
                    client._websession.cookies.set_cookie(cookie)
        except Exception as e:
            log.debug("TR: no se pudo conservar la cookie del dispositivo: %s", e)

    def _save_session(self):
        """pytr solo guarda las cookies al iniciar sesión; TR las renueva por el
        camino y, si no se vuelven a guardar, las del fichero acaban caducando."""
        try:
            if self._client is not None:
                self._client.save_websession()
        except Exception as e:
            log.debug("TR: no se pudo guardar la sesión: %s", e)

    def resume_only(self) -> bool:
        """Synchronous. Recupera la sesión guardada sin iniciar un login nuevo
        (nunca manda una confirmación a la app)."""
        try:
            client = self._build_client()
            if client.resume_websession():
                self._client = client
                self._connected = True
                self._save_session()
                return True
        except Exception as e:
            log.info("TR: no se pudo recuperar la sesión guardada: %s", e)
        return False

    def keep_alive(self) -> bool:
        """Synchronous. Renueva la sesión con TR y guarda las cookies nuevas."""
        client = self._client
        if client is None or not self._connected:
            return False
        try:
            client._session_expires_at = 0  # fuerza la renovación de la sesión
            client.settings()
            self._save_session()
            return True
        except Exception as e:
            log.info("TR: la sesión no responde (%s); se intenta recuperar", e)
        try:
            if client.resume_websession():
                self._save_session()
                return True
        except Exception:
            pass
        if client is self._client:
            self._connected = False
        return False

    def connect(self) -> dict:
        """
        Synchronous — run in executor from async context.
        Tries saved session first; falls back to the v2 web login.
        Returns {"status": "connected"} or
                {"status": "awaiting_2fa", "countdown": N, "method": "app" | "authenticator"}.
        """
        try:
            self._client = self._build_client()

            if self._client.resume_websession():
                self._connected = True
                self._save_session()
                log.info("TR: resumed saved session")
                return {"status": "connected"}

            self._keep_device_cookie(self._client)
            log.info("TR: initiating web login (v2)…")
            countdown = self._client.initiate_weblogin()
            self._awaiting_2fa = True
            self._login_error = None

            if self._client.weblogin_needs_authenticator:
                self._login_method = "authenticator"
                log.info("TR: login pendiente de código del autenticador")
            else:
                # El usuario confirma en la app del móvil; se espera en segundo plano
                # y el frontend consulta /tr/status hasta que quede conectado.
                self._login_method = "app"
                log.info("TR: login pendiente de confirmación en la app (%ss)", countdown)
                threading.Thread(target=self._await_app_confirmation, daemon=True).start()

            return {"status": "awaiting_2fa", "countdown": countdown, "method": self._login_method}

        except ImportError:
            raise TRConnectionError("pytr no instalado. Ejecuta: pip install pytr")
        except Exception as e:
            log.error("TR connect error: %s", e, exc_info=True)
            if hasattr(e, "response") and e.response is not None:
                try:
                    data = e.response.json()
                    errors = data.get("errors", [])
                    if errors:
                        err = errors[0]
                        code = err.get("errorCode", "")
                        if code == "TOO_MANY_REQUESTS":
                            wait = int((err.get("meta") or {}).get("nextAttemptInSeconds", 30))
                            raise TRConnectionError(f"Demasiados intentos. Espera {_format_wait(wait)} e inténtalo de nuevo.")
                        if code in _LOGIN_ERROR_ES:
                            raise TRConnectionError(_LOGIN_ERROR_ES[code])
                        raise TRConnectionError(f"Error de Trade Republic: {code}")
                except TRConnectionError:
                    raise
                except Exception:
                    pass
            raise TRConnectionError(f"Error al conectar: {_translate_login_error(e)}")

    def _await_app_confirmation(self):
        """Hilo: bloquea hasta que el usuario confirma en la app de TR o caduca la solicitud."""
        client = self._client
        try:
            client.complete_weblogin()
            if client is not self._client:
                return  # se reemplazó o desconectó mientras esperaba
            self._connected = True
            self._awaiting_2fa = False
            log.info("TR: login confirmado en la app, sesión activa")
        except TimeoutError:
            self._awaiting_2fa = False
            self._login_error = "No se confirmó el inicio de sesión a tiempo. Vuelve a conectar."
        except Exception as e:
            log.warning("TR: confirmación en la app fallida: %s", e)
            self._awaiting_2fa = False
            self._login_error = _translate_login_error(e)

    def verify_2fa(self, code: str) -> dict:
        """Synchronous — run in executor. Solo para cuentas con autenticador."""
        if not self._client:
            raise TRConnectionError("No hay sesión activa. Llama a connect() primero.")
        if self._connected:
            return {"status": "connected"}
        if self._login_method == "app":
            raise TRConnectionError("Confirma el inicio de sesión en la app de Trade Republic.")
        try:
            self._client.complete_weblogin(code)
            self._connected = True
            self._awaiting_2fa = False
            log.info("TR: 2FA verificado, sesión activa")
            return {"status": "connected"}
        except Exception as e:
            raise TRConnectionError(_translate_login_error(e))

    def login_method(self) -> Optional[str]:
        return self._login_method

    def login_error(self) -> Optional[str]:
        return self._login_error

    async def _recv(self, sub_id: int, timeout: float = 30.0):
        """Receive a single WebSocket response for a subscription."""
        import asyncio
        return await asyncio.wait_for(
            self._client._recv_subscription(str(sub_id)),
            timeout=timeout,
        )

    async def _reconnect_ws(self) -> bool:
        """Try to resume the WS session after a 3003 close. Returns True on success."""
        try:
            ok = await asyncio.get_event_loop().run_in_executor(
                None, self._client.resume_websession
            )
            if ok:
                self._save_session()
                log.info("TR: WebSocket reconectado correctamente")
            return bool(ok)
        except Exception as e:
            log.warning("TR: reconexión fallida: %s", e)
            return False

    @_one_at_a_time
    async def get_timeline_raw(self, skip_ids: Optional[set[str]] = None, force_detail_ids: Optional[set[str]] = None) -> list:
        """
        Fetches ALL transactions with proper eventType.

        Steps:
          1. Paginate timelineTransactions to collect all list items.
          2. Fetch timelineDetailV2 in small batches (≤ BATCH_SIZE at a time)
             to avoid overwhelming TR's WS server (which closes with 3003 when
             too many concurrent subscriptions are open at once).
          3. If WS closes mid-batch, reconnect and re-subscribe remaining IDs.
          4. Merge eventType / isin / mcc_code into the list items.
        """
        # Max concurrent WS subscriptions — keep low to avoid 3003 disconnects
        BATCH_SIZE = 10

        if not self._connected or not self._client:
            raise TRConnectionError("No conectado a Trade Republic")
        try:
            # ── 1. Paginate timeline list ──────────────────────────────────
            all_items: list = []
            cursor: str | None = None
            while True:
                if cursor:
                    sub_id = await self._client.timeline_transactions(after=cursor)
                else:
                    sub_id = await self._client.timeline_transactions()

                payload = await self._recv(sub_id, timeout=30.0)
                try:
                    await self._client.unsubscribe(str(sub_id))
                except Exception:
                    pass

                if isinstance(payload, list):
                    all_items.extend(payload)
                    break
                if isinstance(payload, dict):
                    items = payload.get("items", payload.get("transactions", []))
                    all_items.extend(items)
                    cursor = (payload.get("cursors") or {}).get("after")
                    if not cursor or not items:
                        break
                else:
                    break

            all_items = [item for item in all_items if isinstance(item, dict)]
            log.info("TR: fetched %d timeline items", len(all_items))

            # ── 2 & 3. Fetch details in small batches ─────────────────────
            events_needing_detail = [
                e for e in all_items
                if isinstance(e.get("action"), dict)
                and e["action"].get("type") == "timelineDetail"
                and e.get("id")
                and not (skip_ids and e["id"] in skip_ids and not (force_detail_ids and e["id"] in force_detail_ids))
            ]
            log.info("TR: %d events need detail fetch", len(events_needing_detail))

            detail_map: dict[str, dict] = {}

            for batch_start in range(0, len(events_needing_detail), BATCH_SIZE):
                batch = events_needing_detail[batch_start:batch_start + BATCH_SIZE]

                # Subscribe to this batch
                sub_to_eid: dict[str, str] = {}
                for event in batch:
                    eid = event["id"]
                    dsub = await self._client.timeline_detail_v2(eid)
                    sub_to_eid[str(dsub)] = eid

                # Receive responses for this batch
                pending = set(sub_to_eid.keys())
                while pending:
                    try:
                        sid_str, _, response = await asyncio.wait_for(
                            self._client.recv(), timeout=20.0
                        )
                        if sid_str in pending:
                            detail_map[sub_to_eid[sid_str]] = response
                            pending.discard(sid_str)
                            try:
                                await self._client.unsubscribe(sid_str)
                            except Exception:
                                pass
                    except asyncio.TimeoutError:
                        log.warning("TR: timeout in detail batch %d, skipping %d",
                                    batch_start // BATCH_SIZE, len(pending))
                        break
                    except Exception as ws_err:
                        err_str = str(ws_err)
                        is_ws_close = any(x in err_str for x in ("3003", "1000", "1001", "closed", "close"))
                        if not is_ws_close:
                            raise
                        log.warning("TR: WS cerrado (%s) en batch %d, intentando reconectar…",
                                    err_str[:60], batch_start // BATCH_SIZE)
                        reconnected = await self._reconnect_ws()
                        if not reconnected:
                            log.warning("TR: reconexión fallida, saltando %d detalles restantes", len(pending))
                            break
                        # Re-subscribe to pending event IDs after reconnect
                        new_sub_to_eid: dict[str, str] = {}
                        for old_sid in list(pending):
                            eid = sub_to_eid[old_sid]
                            try:
                                new_dsub = await self._client.timeline_detail_v2(eid)
                                new_sub_to_eid[str(new_dsub)] = eid
                            except Exception:
                                pass
                        sub_to_eid.update(new_sub_to_eid)
                        pending = set(new_sub_to_eid.keys())

                # Brief pause between batches so TR doesn't rate-limit us
                if batch_start + BATCH_SIZE < len(events_needing_detail):
                    await asyncio.sleep(0.3)

            log.info("TR: received %d/%d details", len(detail_map), len(events_needing_detail))

            # ── 4. Merge eventType + isin + mcc into list items ───────────
            for event in all_items:
                eid = event.get("id")
                detail = detail_map.get(eid)
                if not detail or not isinstance(detail, dict):
                    continue

                if "eventType" not in event:
                    event["eventType"] = detail.get("eventType", "")
                if not event.get("isin"):
                    instrument = detail.get("instrument") or {}
                    if isinstance(instrument, dict):
                        event["isin"] = instrument.get("isin") or detail.get("isin")

                # Extract shares/quantity for trade events (search deep in detail structure)
                if not event.get("shares") and not event.get("quantity"):
                    sh = _extract_shares_from_detail(detail)
                    if sh is not None:
                        event["shares"] = sh

                # Extract MCC code from detail (card transactions)
                if not event.get("mcc_code"):
                    mcc = (
                        detail.get("mcc")
                        or detail.get("merchantCategoryCode")
                        or detail.get("mccCode")
                    )
                    if mcc is None:
                        sections = detail.get("sections", [])
                        if isinstance(sections, list):
                            for section in sections:
                                if isinstance(section, dict):
                                    data = section.get("data") or {}
                                    if isinstance(data, dict):
                                        mcc = (
                                            data.get("mcc")
                                            or data.get("merchantCategoryCode")
                                            or section.get("mcc")
                                        )
                                        if mcc is not None:
                                            break
                    if mcc is not None:
                        event["mcc_code"] = str(mcc)

            self._last_sync = datetime.utcnow()
            return all_items

        except TRConnectionError:
            raise
        except Exception as e:
            self._connected = False
            raise TRConnectionError(f"Error al obtener timeline: {e}")

    @_one_at_a_time
    async def get_portfolio_positions(self) -> dict:
        """
        Fetch current open positions directly from TR's portfolio WebSocket endpoint.
        Returns the raw portfolio payload (positions + cash).
        """
        if not self._connected or not self._client:
            raise TRConnectionError("No conectado a Trade Republic")
        try:
            sub_id = await self._client.portfolio()
            payload = await asyncio.wait_for(
                self._client._recv_subscription(str(sub_id)),
                timeout=20.0,
            )
            try:
                await self._client.unsubscribe(str(sub_id))
            except Exception:
                pass
            return payload if isinstance(payload, dict) else {"positions": []}
        except TRConnectionError:
            raise
        except Exception as e:
            self._connected = False
            raise TRConnectionError(f"Error al obtener posiciones: {e}")

    @_one_at_a_time
    async def get_compact_portfolio(self) -> dict:
        """Fetch compact portfolio (lighter payload) from TR."""
        if not self._connected or not self._client:
            raise TRConnectionError("No conectado a Trade Republic")
        try:
            sub_id = await self._client.compact_portfolio()
            payload = await asyncio.wait_for(
                self._client._recv_subscription(str(sub_id)),
                timeout=20.0,
            )
            try:
                await self._client.unsubscribe(str(sub_id))
            except Exception:
                pass
            return payload if isinstance(payload, dict) else {}
        except TRConnectionError:
            raise
        except Exception as e:
            self._connected = False
            raise TRConnectionError(f"Error al obtener portfolio compacto: {e}")

    def is_connected(self) -> bool:
        return self._connected

    def is_awaiting_2fa(self) -> bool:
        return self._awaiting_2fa and not self._connected

    def last_sync(self) -> Optional[datetime]:
        return self._last_sync

    def disconnect(self):
        self._client = None
        self._connected = False


# ── In-memory session store (per user_id) ────────────────────────────────────
_clients: dict[int, TradeRepublicAPI] = {}


def get_client(user_id: int) -> Optional[TradeRepublicAPI]:
    return _clients.get(user_id)


def set_client(user_id: int, client: TradeRepublicAPI):
    _clients[user_id] = client


def remove_client(user_id: int):
    c = _clients.pop(user_id, None)
    if c:
        c.disconnect()


# ── Mantener la sesión viva ──────────────────────────────────────────────────
# Ficheros de cookies que ya fallaron al recuperarse: no se reintentan hasta
# que cambien (un login nuevo los reescribe).
_restore_failed: dict[int, float] = {}


def keep_sessions_alive():
    """Tarea periódica (scheduler): renueva las sesiones abiertas y recupera las
    guardadas tras un reinicio, para que abrir la app no pida login."""
    for client in list(_clients.values()):
        if client.is_connected():
            client.keep_alive()

    from ..database import SessionLocal
    from .. import models
    from ..routers.trade_republic import _decrypt

    db = SessionLocal()
    try:
        conns = db.query(models.BankConnection).filter(
            models.BankConnection.bank_name == "trade_republic",
            models.BankConnection.encrypted_phone.isnot(None),
        ).all()
        creds = []
        for conn in conns:
            try:
                creds.append((conn.user_id, _decrypt(conn.encrypted_phone), _decrypt(conn.encrypted_pin)))
            except Exception:
                continue
    finally:
        db.close()

    for uid, phone, pin in creds:
        current = _clients.get(uid)
        if current and (current.is_connected() or current.is_awaiting_2fa()):
            continue
        path = _cookies_file(phone)
        if not path.exists():
            continue
        mtime = path.stat().st_mtime
        if _restore_failed.get(uid) == mtime:
            continue
        client = TradeRepublicAPI(phone=phone, pin=pin)
        if client.resume_only():
            _restore_failed.pop(uid, None)
            if _clients.get(uid) is current:
                _clients[uid] = client
            log.info("TR: sesión recuperada en segundo plano (usuario %s)", uid)
        else:
            _restore_failed[uid] = mtime
