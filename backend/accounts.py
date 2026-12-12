import os
import re
import secrets
from urllib.parse import urlsplit

import httpx

from .account_rules import NOTICE_VERSION
from .core import POOL, digest, domain, fail, now, one, password_hash, password_matches, throttle, uid

EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
SESSION_SECONDS = 14 * 86400


def public_user(row):
    return {key: row[key] for key in ("id", "name", "email", "email_verified")}


def session_digest(request):
    token = request.cookies.get("proba_session", "")
    return digest(token) if re.fullmatch(r"[a-zA-Z0-9_-]{43,64}", token) else None


def current_user(db, request):
    token = session_digest(request)
    if not token:
        return None
    return one(db, """SELECT users.id,name,email,email_verified FROM sessions JOIN users ON users.id=sessions.owner
                 WHERE digest=%s AND expires>%s""", token, now())


def email_for(value):
    email = value.strip().lower() if isinstance(value, str) else ""
    if len(email) > 254 or not EMAIL.fullmatch(email):
        fail(400, "Укажите корректный email.")
    return email


def bounded_password(value):
    return isinstance(value, str) and 8 <= len(value) <= 128 and "\x00" not in value


def mail_config():
    key = os.getenv("RESEND_API_KEY")
    sender = os.getenv("QVORIKA_MAIL_FROM")
    origin = urlsplit(os.getenv("QVORIKA_PUBLIC_ORIGIN", ""))
    if key and sender and origin.scheme == "https" and origin.hostname and not origin.username and not origin.password:
        return key, sender, f"{origin.scheme}://{origin.netloc}"
    return None


def issue_token(db, owner, purpose, duration):
    token = secrets.token_hex(32)
    expires = now() + duration
    db.execute("""INSERT INTO account_tokens(digest,owner,purpose,expires) VALUES (%s,%s,%s,%s)
        ON CONFLICT(owner,purpose) DO UPDATE SET digest=EXCLUDED.digest,expires=EXCLUDED.expires""",
        (digest(token), owner, purpose, expires))
    return token, expires


def send_mail_token(db, user, purpose):
    config = mail_config()
    if not config:
        fail(503, "Отправка писем ещё не настроена.")
    key, sender, origin = config
    token, _ = issue_token(db, user["id"], purpose, (30 if purpose == "reset" else 60) * 60_000)
    url = f"{origin}/auth?mode={purpose}#{token}"
    subject = "Кворика: сброс пароля" if purpose == "reset" else "Кворика: подтверждение email"
    try:
        httpx.post("https://api.resend.com/emails", headers={"Authorization": f"Bearer {key}"},
                   json={"from": sender, "to": [user["email"]], "subject": subject,
                         "text": f"{subject}\n\n{url}\n\nЕсли вы не отправляли запрос, проигнорируйте это письмо."},
                   timeout=8).raise_for_status()
    except httpx.HTTPError:
        db.execute("DELETE FROM account_tokens WHERE digest=%s", (digest(token),))
        return False
    return True


def auth(db, request, response, action, data, privacy, set_cookie):
    throttle("auth", request.client.host, 30, 600_000)
    email = email_for(data.get("email"))
    password = data.get("password")
    if not bounded_password(password):
        fail(400, "Укажите корректный пароль.")
    if action == "register":
        name = data.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
            fail(400, "Введите имя длиной до 80 символов.")
        domain("requireNewPassword", password, email)
        consent = domain("registrationConsent", privacy, data.get("consentVersion"), now(), data.get("noticeVersion"))
        row = one(db, """INSERT INTO users(id,name,email,password,created,registration_consent,email_required)
                    VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(email) DO NOTHING RETURNING *""",
                  uid(), name.strip(), email, password_hash(password), now(), consent, bool(mail_config()))
        if not row:
            fail(409, "Аккаунт с таким email уже существует.")
        if row["email_required"]:
            return {"pendingVerification": True, "mailSent": send_mail_token(db, row, "verify")}
    else:
        row = one(db, "SELECT * FROM users WHERE email=%s FOR UPDATE", email)
        if not password_matches(password, row["password"] if row else None) or not row:
            fail(401, "Проверьте email и пароль.")
        if row["email_required"] and row["email_verified"] is None:
            fail(403, "Подтвердите email перед входом.")
    previous = session_digest(request)
    if previous:
        db.execute("DELETE FROM sessions WHERE digest=%s", (previous,))
    token = secrets.token_urlsafe(32)
    db.execute("INSERT INTO sessions(digest,owner,expires) VALUES (%s,%s,%s)",
               (digest(token), row["id"], now() + SESSION_SECONDS * 1000))
    set_cookie(response, "proba_session", token, SESSION_SECONDS)
    return {"user": public_user(row)}


def account_action(db, request, user, action, data):
    if action in {"recovery-code", "password"}:
        if not user:
            fail(401, "Войдите в кабинет автора.")
        throttle(action, user["id"], 5, 600_000)
        account = one(db, "SELECT * FROM users WHERE id=%s FOR UPDATE", user["id"])
        authenticated = one(db, "SELECT 1 FROM sessions WHERE owner=%s AND digest=%s AND expires>%s",
                            user["id"], session_digest(request), now())
        current = data.get("currentPassword")
        if not authenticated or not bounded_password(current) or not password_matches(current, account["password"]):
            fail(401, "Текущий пароль неверен.")
        if action == "recovery-code":
            code, expires = issue_token(db, user["id"], "reset", 365 * 86400_000)
            return {"code": code, "expires": expires}
        password = data.get("password")
        domain("requireNewPassword", password, account["email"])
        if current == password:
            fail(400, "Новый пароль должен отличаться от текущего.")
        db.execute("UPDATE users SET password=%s WHERE id=%s", (password_hash(password), user["id"]))
        db.execute("DELETE FROM account_tokens WHERE owner=%s AND purpose='reset'", (user["id"],))
        db.execute("DELETE FROM sessions WHERE owner=%s", (user["id"],))
        return {"ok": True}
    purpose, step = action.split("/")
    if step == "request":
        if not mail_config():
            fail(503, "Отправка писем ещё не настроена.")
        email = email_for(data.get("email"))
        throttle("account-mail-ip", request.client.host, 12, 900_000)
        throttle("account-mail-email", email, 4, 900_000)
        account = one(db, "SELECT * FROM users WHERE email=%s FOR UPDATE", email)
        if account:
            verified = account["email_verified"] is not None
            permitted = verified if purpose == "reset" else (not verified and (account["email_required"] or
                         (user and user["id"] == account["id"])))
            if permitted:
                send_mail_token(db, account, purpose)
        return {"ok": True}
    throttle("account-mail-confirm", request.client.host, 30, 600_000)
    token = data.get("token")
    if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{64}", token):
        fail(400, "Ссылка недействительна или устарела.")
    token_hash = digest(token)
    record = one(db, "SELECT owner FROM account_tokens WHERE digest=%s AND purpose=%s AND expires>%s", token_hash, purpose, now())
    if not record:
        fail(400, "Ссылка недействительна или устарела.")
    owner = record["owner"]
    account = one(db, "SELECT email FROM users WHERE id=%s FOR UPDATE", owner)
    valid = one(db, "DELETE FROM account_tokens WHERE digest=%s AND purpose=%s AND expires>%s RETURNING owner",
                token_hash, purpose, now())
    if not account or not valid:
        fail(400, "Ссылка недействительна или устарела.")
    if purpose == "reset":
        domain("requireNewPassword", data.get("password"), account["email"])
        db.execute("UPDATE users SET password=%s WHERE id=%s", (password_hash(data["password"]), owner))
        db.execute("DELETE FROM sessions WHERE owner=%s", (owner,))
    else:
        db.execute("UPDATE users SET email_verified=%s WHERE id=%s", (now(), owner))
    return {"ok": True}
