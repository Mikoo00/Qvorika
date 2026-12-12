import json
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .accounts import NOTICE_VERSION, account_action, auth, current_user, mail_config, session_digest
from .core import APIError, DATABASE_CONFIGURED, LIMITS_POOL, POOL, ROOT, domain, fail, many, now, one, throttle
from .forms_api import FORM_ROWS, author_action, catalog, create_form, summary
from .staff_api import feedback, is_staff, staff
from .take_api import take_action

LOGGER = logging.getLogger("qvorika")
PUBLIC = ROOT / "public"
DIST = ROOT / "frontend" / "dist"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "0") == "1"
PUBLIC_ORIGIN = os.getenv("QVORIKA_PUBLIC_ORIGIN", "").rstrip("/")
FILE_ROUTES = {"/manifest.webmanifest", "/sw.js", "/offline.html", "/preferences.js", "/styles.css"}
MAX_BODY = 1024 * 1024
PRIVACY = None
DB_READY = False


@asynccontextmanager
async def lifespan(_app):
    global PRIVACY, DB_READY
    PRIVACY = domain("readPrivacySettings", os.getenv("QVORIKA_PRIVACY"))
    DB_READY = False
    if not DATABASE_CONFIGURED:
        LOGGER.error("DATABASE_URL is not configured; serving the frontend with API disabled.")
        yield
        return
    try:
        POOL.open()
        LIMITS_POOL.open()
        POOL.wait(timeout=10)
        with POOL.connection() as db:
            db.execute("SELECT pg_advisory_xact_lock(54782013)")
            db.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
            if not one(db, "SELECT id FROM forms WHERE slug='demo'"):
                create_form(db, None, domain("demoForm"), slug="demo", state="published")
        DB_READY = True
        LOGGER.info("Qvorika database startup completed.")
    except Exception:
        LOGGER.exception("Qvorika database startup failed; frontend remains available.")
        DB_READY = False
        try:
            LIMITS_POOL.close()
        except Exception:
            LOGGER.exception("Could not close the rate-limit connection pool after startup failure.")
        try:
            POOL.close()
        except Exception:
            LOGGER.exception("Could not close the main connection pool after startup failure.")
        yield
        return
    try:
        yield
    finally:
        DB_READY = False
        LIMITS_POOL.close()
        POOL.close()


app = FastAPI(title="Qvorika", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/assets", StaticFiles(directory=PUBLIC / "assets", check_dir=False), name="images")
if (DIST / "app-assets").is_dir():
    app.mount("/app-assets", StaticFiles(directory=DIST / "app-assets"), name="application")


@app.middleware("http")
async def response_headers(request, next_handler):
    response = await next_handler(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: https://upload.wikimedia.org https://thumb.wikimedia.org; "
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    if COOKIE_SECURE:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(APIError)
async def api_error(_request, error):
    return JSONResponse({"error": error.message}, error.status)


def set_cookie(response, name, value, max_age):
    response.set_cookie(name, value, max_age=max_age, secure=COOKIE_SECURE, httponly=True, samesite="lax")


def page_number(raw):
    return min(10000, max(1, int(raw))) if raw.isdecimal() and len(raw) < 10 else 1


def generate(user, data):
    brief = domain("aiBrief", data)
    visibility = domain("accessMode", data.get("visibility", "private"))
    show = domain("resultVisibility", data.get("showResults", True))
    anonymous = domain("anonymity", data.get("isAnonymous", True))
    invitation = data.get("invitationCode")
    if visibility == "private" and "invitationCode" in data:
        invitation = domain("requireInviteCode", invitation)
    if brief["model"] not in domain("aiAvailability")["models"]:
        fail(503, "Выбранная модель ещё не подключена на сайте.")
    throttle("ai:author", user["id"], 5, 60_000)
    throttle("ai:site", "all", 15, 60_000)
    generated = domain("generate", brief)
    details = generated["diagnostic"]
    stamp = now()
    outcome = details.get("outcome", "invalid_draft" if "error" in generated else "success")
    with POOL.connection() as db:
        db.execute("""INSERT INTO ai_events(route,model,outcome,hour,hits,last_seen) VALUES (%s,%s,%s,%s,1,%s)
                   ON CONFLICT(route,model,outcome,hour) DO UPDATE SET hits=ai_events.hits+1,last_seen=EXCLUDED.last_seen""",
                   (brief["model"], details.get("model", ""), outcome, stamp // 3_600_000, stamp))
        if "error" not in generated:
            form = {**generated["draft"], "isAnonymous": anonymous}
            form_id = create_form(db, user["id"], form, visibility, show, invitation)
    if "error" in generated:
        fail(generated["status"], generated["error"])
    return {"id": form_id, **generated["photos"]}


def dispatch(request, endpoint, data):
    method = request.method
    response = JSONResponse(None)
    if endpoint == "forms/generate" and method == "POST":
        with POOL.connection() as db:
            user = current_user(db, request)
        if not user:
            fail(401, "Войдите в кабинет автора.")
        return JSONResponse(generate(user, data))
    with POOL.connection() as db:
        user = current_user(db, request)
        if endpoint == "catalog" and method == "GET":
            q = request.query_params
            result = catalog(db, q.get("q", ""), page_number(q.get("page", "1")), q.get("search") == "similar")
        elif endpoint == "session" and method == "GET":
            result = {"user": user, "privacy": PRIVACY, "privacyNoticeVersion": NOTICE_VERSION,
                      "emailAvailable": bool(mail_config()), "serviceStaff": is_staff(user)}
        elif endpoint in {"register", "login"} and method == "POST":
            result = auth(db, request, response, endpoint, data, PRIVACY, set_cookie)
        elif endpoint in {"logout", "privacy/reset"} and method == "POST":
            db.execute("DELETE FROM sessions WHERE digest=%s", (session_digest(request),))
            set_cookie(response, "proba_session", "", 0)
            if endpoint == "privacy/reset":
                set_cookie(response, "proba_guest", "", 0)
            result = {"ok": True}
        elif endpoint == "privacy/account" and method == "GET":
            if not user:
                fail(401, "Войдите в кабинет автора.")
            account = one(db, "SELECT name,email,created,email_verified,registration_consent FROM users WHERE id=%s", user["id"])
            result = domain("accountDataExport", account)
        elif method == "POST" and re.fullmatch(r"account/(?:password|recovery-code|(?:verify|reset)/(?:request|confirm))", endpoint):
            result = account_action(db, request, user, endpoint.removeprefix("account/"), data)
        elif endpoint in {"feedback", "feedback/appeal"} and method == "POST":
            result = feedback(db, request, user, endpoint.removeprefix("feedback/"), data)
        elif endpoint == "staff" or endpoint.startswith("staff/"):
            result = staff(db, user, method, endpoint.removeprefix("staff").lstrip("/"), request.query_params, data)
        elif re.fullmatch(r"take/[a-z0-9-]+(?:/(?:start|draft|submit|status))?", endpoint):
            parts = endpoint.split("/")
            result = take_action(db, request, response, user, parts[1], parts[2] if len(parts) == 3 else "",
                                 method, data, set_cookie)
        elif endpoint == "forms" or endpoint.startswith("forms/"):
            if not user:
                fail(401, "Войдите в кабинет автора.")
            if endpoint == "forms/ai-status" and method == "GET":
                result = domain("aiAvailability")
            elif endpoint == "forms" and method == "GET":
                result = {"forms": [summary(row) for row in many(db, FORM_ROWS + " WHERE owner=%s ORDER BY updated DESC", user["id"])]}
            elif endpoint == "forms" and method == "POST":
                visibility = domain("accessMode", data.get("visibility", "private"))
                show = domain("resultVisibility", data.get("showResults", True))
                invitation = data.get("invitationCode")
                if visibility == "private" and "invitationCode" in data:
                    invitation = domain("requireInviteCode", invitation)
                result = {"id": create_form(db, user["id"], domain("normalize", data), visibility, show, invitation)}
            else:
                parts = endpoint.split("/", 2)
                if len(parts) < 2:
                    fail(404, "Форма не найдена.")
                result = author_action(db, user["id"], parts[1], parts[2] if len(parts) == 3 else "", method, data)
        else:
            fail(404, "Страница не найдена.")
    final = JSONResponse(result)
    for key, value in response.raw_headers:
        if key == b"set-cookie":
            final.raw_headers.append((key, value))
    return final


@app.get("/api/health")
def health():
    return JSONResponse(
        {"ok": True, "database": "ready" if DB_READY else "unavailable"},
        status_code=200 if DB_READY else 503,
    )


@app.api_route("/api/{endpoint:path}", methods=["GET", "POST", "PUT", "DELETE"])
async def route(request: Request, endpoint: str):
    if not DB_READY:
        return JSONResponse({"error": "База данных пока недоступна. Проверьте DATABASE_URL в настройках хостинга."}, 503)
    data = {}
    if request.method != "GET":
        origin = request.headers.get("origin")
        expected = PUBLIC_ORIGIN or f"{request.url.scheme}://{request.url.netloc}"
        if request.headers.get("sec-fetch-site") == "cross-site" or (origin and origin != expected):
            fail(403, "Запрос с другого сайта отклонён.")
        payload = bytearray()
        async for part in request.stream():
            payload.extend(part)
            if len(payload) > MAX_BODY:
                fail(413, "Запрос слишком большой.")
        if payload:
            if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
                fail(415, "Ожидается JSON.")
            try:
                data = json.loads(payload)
            except (UnicodeError, ValueError):
                fail(400, "Проверьте данные запроса.")
            if not isinstance(data, dict):
                fail(400, "Проверьте данные запроса.")
    try:
        return await run_in_threadpool(dispatch, request, endpoint, data)
    except APIError:
        raise
    except Exception as error:
        LOGGER.error("Request failed: %s", type(error).__name__)
        return JSONResponse({"error": "Не удалось обработать запрос."}, 500)


@app.get("/{path:path}")
def page(path: str):
    if "/" + path in FILE_ROUTES:
        destination = PUBLIC / path
    elif "." not in path and not path.startswith("api/"):
        destination = DIST / "index.html"
    else:
        fail(404, "Страница не найдена.")
    if not destination.is_file():
        fail(503, "Сначала соберите интерфейс командой pnpm --dir frontend build.")
    return FileResponse(destination)
