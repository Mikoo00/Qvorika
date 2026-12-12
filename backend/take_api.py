import hmac
import json
import secrets

from .core import digest, domain, fail, jsonify, many, now, one, throttle, uid
from .forms_api import content, gated, settle, visible_form


def matching_code(expected, supplied):
    return bool(expected and isinstance(supplied, str) and hmac.compare_digest(
        expected.strip().lower().encode(), supplied.strip().lower().encode(),
    ))


def usable(row, attempt):
    return not gated(row) or bool(attempt and matching_code(row["invitation_code"], attempt["invitation_code"]))


def remaining(db, row, guest, form):
    if not form.get("attemptLimit"):
        return None
    used = one(db, "SELECT count(*) AS used FROM attempts WHERE form=%s AND guest=%s AND revision=%s",
               row["id"], guest, row["revision"])["used"]
    return max(0, form["attemptLimit"] - used)


def view(db, row, attempt):
    if not attempt:
        return None
    form = content(row)
    if attempt["result"]:
        result = json.loads(attempt["result"])
        polls = many(db, "SELECT result FROM attempts WHERE form=%s AND submitted IS NOT NULL", row["id"]) \
            if row["show_results"] and form["type"] == "poll" else []
        public = domain("submittedResult", form, result, row["show_results"], polls)
        response = {"id": attempt["id"], "status": "submitted", "result": public}
        limit = remaining(db, row, attempt["guest"], form)
        if limit is not None:
            response["remaining"] = limit
        if row.get("autoClosed"):
            response["closed"] = True
        if result.get("finishedByTimer"):
            response["finishedByTimer"] = True
        return response
    if attempt["revision"] != row["revision"]:
        return {"status": "outdated"}
    if attempt["deadline"] is not None and attempt["deadline"] <= now():
        return {"id": attempt["id"], "status": "expired", "deadline": attempt["deadline"]}
    return {"id": attempt["id"], "status": "active", "deadline": attempt["deadline"],
            "questions": domain("publicView", json.loads(attempt["view"])),
            "answers": json.loads(attempt["answers"]), "draftVersion": attempt["draft_version"]}


def take_action(db, request, response, user, slug, action, method, data, set_cookie):
    row = visible_form(db, slug, lock=action != "status")
    form = content(row)
    requires_login = bool(form.get("accountLimit") and form.get("isAnonymous") is False and form.get("attemptLimit"))
    browser = request.cookies.get("proba_guest")
    if not browser and method == "POST" and action == "start" and not requires_login:
        browser = secrets.token_urlsafe(32)
    if requires_login:
        guest = digest(f"limit:{row['id']}:{user['id']}") if user else None
    else:
        guest = digest(browser) if browser and len(browser) in {43, 64} else None
    previous = one(db, "SELECT * FROM attempts WHERE form=%s AND guest=%s ORDER BY started DESC,id DESC LIMIT 1",
                   row["id"], guest) if guest else None
    if method == "GET" and action == "status":
        active = row["state"] == "published" and previous and usable(row, previous) and not previous["result"] \
            and previous["revision"] == row["revision"] and (previous["deadline"] is None or previous["deadline"] > now())
        return {"active": bool(active)}
    if method == "GET" and not action:
        if requires_login and not user and row["state"] == "published":
            return {"loginRequired": True, "state": row["state"], "now": now()}
        if not usable(row, previous):
            return domain("lockedMetadata", row, now())
        metadata = domain("takeMetadata", row, form, now())
        return {**metadata, "attempt": view(db, row, settle(db, row, previous))}
    if method != "POST":
        fail(404, "Страница не найдена.")
    if action == "start":
        if row["state"] != "published":
            fail(409, "Приём ответов на эту форму ещё не открыт или закрыт.")
        if not guest:
            fail(401, "Для участия войдите в аккаунт.")
        if not usable(row, previous):
            if not matching_code(row["invitation_code"], data.get("code")):
                throttle("access-code", request.client.host, 20, 600_000)
                fail(400, "Введите действующий код доступа.")
            if previous:
                db.execute("UPDATE attempts SET invitation_code=%s WHERE id=%s", (row["invitation_code"], previous["id"]))
                previous["invitation_code"] = row["invitation_code"]
        metadata = domain("takeMetadata", row, form, now())
        current = view(db, row, settle(db, row, previous))
        if current and (current["status"] == "active" or (current["status"] == "submitted" and data.get("restart") is not True)):
            return {"form": metadata, "attempt": current, "now": now()}
        if remaining(db, row, guest, form) == 0:
            fail(403, "Лимит попыток исчерпан.")
        throttle("start", request.client.host, 100, 60_000)
        first, last = domain("participantNames", row, form, data)
        stamp = now()
        deadline = stamp + form["duration"] * 1000 if form.get("duration") is not None else None
        attempt = one(db, """INSERT INTO attempts(id,form,guest,revision,started,deadline,view,auto_submit,
                      invitation_code,first_name,last_name,was_anonymous)
                      VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                      uid(), row["id"], guest, row["revision"], stamp, deadline,
                      jsonify(domain("publicQuestions", form)), deadline is not None,
                      row["invitation_code"] if gated(row) else None, first, last, form.get("isAnonymous", True))
        if browser and not request.cookies.get("proba_guest"):
            set_cookie(response, "proba_guest", browser, 365 * 86400)
        return {"form": metadata, "attempt": view(db, row, attempt), "now": now()}
    if action not in {"submit", "draft"}:
        fail(404, "Страница не найдена.")
    attempt = one(db, "SELECT * FROM attempts WHERE id=%s AND form=%s AND guest=%s FOR UPDATE",
                  data.get("id"), row["id"], guest) if guest and isinstance(data.get("id"), str) else None
    if not attempt or not usable(row, attempt):
        fail(404, "Попытка не найдена.")
    attempt = settle(db, row, attempt)
    if attempt["result"]:
        return {"attempt": view(db, row, attempt), "now": now()}
    if row["state"] != "published" or row["revision"] != attempt["revision"]:
        fail(409, "Форма закрыта или изменилась. Обновите страницу.")
    if attempt["deadline"] is not None and attempt["deadline"] <= now():
        fail(410, "Время закончилось. Ответ не принят.")
    graded = domain("grade", form, json.loads(attempt["view"]), data.get("answers"), action == "submit")
    answers = jsonify(graded["answers"])
    version = (domain("readDraftVersion", data["version"]) if "version" in data else 1) if action == "draft" else None
    domain("verifyDraftVersion", attempt, version, answers, data.get("baseVersion", 0))
    if action == "draft":
        db.execute("UPDATE attempts SET answers=%s,draft_version=%s WHERE id=%s", (answers, version, attempt["id"]))
        return {"ok": True}
    result = jsonify({key: graded[key] for key in ("score", "max", "details")})
    db.execute("UPDATE attempts SET answers=%s,result=%s,submitted=%s WHERE id=%s", (answers, result, now(), attempt["id"]))
    refreshed = visible_form(db, slug)
    return {"attempt": view(db, refreshed, {**attempt, "result": result}), "now": now()}
