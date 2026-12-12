import hashlib
import json
import math
import os
import re
import secrets
import time
from pathlib import Path
from uuid import uuid4

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

ROOT = Path(__file__).resolve().parents[1]
DATABASE_CONFIGURED = bool(os.getenv("DATABASE_URL", "").strip())
DATABASE_URL = os.getenv("DATABASE_URL", "").strip() or "postgresql://qvorika:qvorika@127.0.0.1:5432/qvorika"
POOL = ConnectionPool(
    DATABASE_URL,
    kwargs={"row_factory": dict_row, "prepare_threshold": None}, min_size=1, max_size=12, open=False,
)
LIMITS_POOL = ConnectionPool(DATABASE_URL, kwargs={"row_factory": dict_row, "prepare_threshold": None}, min_size=0, max_size=4, open=False)


class APIError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


def fail(status, message):
    raise APIError(status, message)


def now():
    return time.time_ns() // 1_000_000


def uid():
    return str(uuid4())


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def jsonify(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def domain(operation, *args):
    from .domain import OPERATIONS

    return OPERATIONS[operation](*args)


def password_hash(password):
    salt = secrets.token_hex(24)
    iterations = 600_000
    hashed = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), iterations)
    return f"pbkdf2:{iterations}:{salt}:{hashed.hex()}"


def password_matches(password, stored):
    try:
        if stored and stored.startswith("pbkdf2:"):
            _, factor, salt, hashed = stored.split(":")
            value = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), int(factor))
        elif stored:
            salt, hashed = stored.split(":")
            if len(hashed) == 128:
                value = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
            else:
                value = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100_000)
        else:
            value = hashlib.pbkdf2_hmac("sha256", password.encode(), b"invalid-password", 600_000)
            hashed = "00" * 32
        return secrets.compare_digest(value.hex(), hashed)
    except (TypeError, ValueError):
        return False


def text_vector(text):
    """Local search vector from character trigrams; no user text leaves the site."""
    normalized = " ".join(re.findall(r"[^\W_]+", text.casefold(), flags=re.UNICODE))
    if not normalized:
        return None
    values = [0] * 384
    padded = "  " + normalized + "  "
    for index in range(len(padded) - 2):
        hashed = hashlib.blake2b(padded[index:index + 3].encode(), digest_size=4).digest()
        values[int.from_bytes(hashed, "big") % len(values)] += 1
    norm = math.sqrt(sum(value * value for value in values))
    return jsonify([round(value / norm, 7) for value in values])


def one(db, sql, *params):
    return db.execute(sql, params).fetchone()


def many(db, sql, *params):
    return db.execute(sql, params).fetchall()


def throttle(scope, key, ceiling, window):
    stamp = now()
    with LIMITS_POOL.connection() as db:
        row = one(db, """
            INSERT INTO rate_limits(id,hits,expires) VALUES (%s,1,%s)
            ON CONFLICT(id) DO UPDATE SET
                hits=CASE WHEN rate_limits.expires<=%s THEN 1 ELSE rate_limits.hits+1 END,
                expires=CASE WHEN rate_limits.expires<=%s THEN EXCLUDED.expires ELSE rate_limits.expires END
            RETURNING hits
        """, f"{scope}:{digest(key)}", stamp + window, stamp, stamp)
    if row["hits"] > ceiling:
        fail(429, "Слишком много попыток. Попробуйте чуть позже.")
