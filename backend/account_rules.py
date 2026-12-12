import json
import re
import unicodedata
from datetime import datetime, timezone

from .core import fail, jsonify
from .form_rules import MAILBOX, text

NOTICE_VERSION = "2026-12-10.3"
WEAK_PASSWORDS = {
    "123456789012345", "1234567890123456", "12345678901234567890", "passwordpassword", "password123456789",
    "qwertyuiopasdfgh", "qwertyuiopasdfghjkl", "qwerty123456789", "letmeinletmeinletmein",
    "adminadminadmin", "iloveyouiloveyou", "парольпарольпароль",
}


def new_password(password, email):
    if not isinstance(password, str) or not 15 <= len(password) <= 128 or "\x00" in password:
        fail(400, "Новый пароль должен содержать от 15 до 128 символов.")
    normalized = unicodedata.normalize("NFKC", password).strip().lower()
    if (not normalized or len(set(normalized)) == 1 or normalized in (email.lower(), email.split("@", 1)[0].lower())
            or normalized.removesuffix("!") in WEAK_PASSWORDS):
        fail(400, "Этот пароль слишком предсказуем. Выберите другой.")


def privacy_settings(raw):
    if not raw:
        return None
    settings = json.loads(raw)
    fields = ("version", "operator", "contact", "storage", "accountRetention", "responseRetention")
    if not isinstance(settings, dict) or any(not text(settings.get(field), 10000) for field in fields):
        raise ValueError("QVORIKA_PRIVACY must contain complete operator details")
    if not MAILBOX.fullmatch(settings["contact"]) or not re.fullmatch(r"[a-zA-Z0-9._-]{1,60}", settings["version"]):
        raise ValueError("QVORIKA_PRIVACY contains an invalid contact or version")
    result = {field: settings[field].strip() for field in fields}
    if address := text(settings.get("address"), 10000):
        result["address"] = address
    return result


def registration_consent(settings, version, now, notice_version):
    if notice_version != NOTICE_VERSION:
        fail(400, "Подтвердите ознакомление с информацией об обработке данных.")
    if settings and version != settings["version"]:
        fail(400, "Подтвердите актуальное согласие на обработку персональных данных.")
    record = {**(settings or {}), "noticeVersion": notice_version, "acknowledgedAt": now}
    if settings:
        record["acceptedAt"] = now
    return jsonify(record)


def account_data_export(account):
    def iso(timestamp):
        return datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    record = json.loads(account["registration_consent"]) if account["registration_consent"] else None
    registration = None if record is None else {}
    if record:
        for field, key in (("noticeVersion", "noticeVersion"), ("version", "consentVersion"),
                           ("acknowledgedAt", "acknowledgedAt"), ("acceptedAt", "consentAcceptedAt")):
            if record.get(field):
                registration[key] = iso(record[field]) if field.endswith("At") else record[field]
    return {"name": account["name"], "email": account["email"], "createdAt": iso(account["created"]),
            "emailVerifiedAt": iso(account["email_verified"]) if account["email_verified"] is not None else None,
            "registration": registration}
