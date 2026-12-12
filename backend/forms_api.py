import json
import secrets

from .core import domain, fail, jsonify, many, now, one, text_vector, uid

FORM_ROWS = """SELECT forms.*,
    (SELECT count(*) FROM attempts WHERE form=forms.id AND submitted IS NOT NULL) AS responses,
    EXISTS(SELECT 1 FROM attempts WHERE form=forms.id AND (invitation_code IS NOT NULL OR entry_code IS NOT NULL)) AS coded_attempts
    FROM forms"""


def content(row):
    return json.loads(row["content"])


def owner_form(db, form_id, owner, lock=False):
    row = one(db, FORM_ROWS + " WHERE id=%s AND owner=%s" + (" FOR UPDATE OF forms" if lock else ""), form_id, owner)
    if not row:
        fail(404, "Форма не найдена.")
    return row


def visible_form(db, slug, lock=False):
    row = one(db, FORM_ROWS + " WHERE slug=%s AND state<>'draft' AND moderated_at IS NULL"
              + (" FOR UPDATE OF forms" if lock else ""), slug)
    if not row:
        fail(404, "Форма не найдена или ещё не опубликована.")
    # Read response counts again after acquiring the form lock under READ COMMITTED.
    if lock:
        row = one(db, FORM_ROWS + " WHERE id=%s", row["id"])
    return {**row, **domain("reception", row, now())}


def gated(row):
    return row["visibility"] == "private" and row["owner"] is not None


def code_for(value):
    return domain("requireInviteCode", value)


def create_form(db, owner, form, visibility="private", show=True, invitation=None, slug=None, state="draft"):
    form_id = uid()
    stamp = now()
    code = code_for(invitation if invitation is not None else secrets.token_hex(8)) if visibility == "private" and owner else None
    db.execute("""INSERT INTO forms(id,owner,slug,state,content,created,updated,published,visibility,show_results,invitation_code,search_vector)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::vector) ON CONFLICT(slug) DO NOTHING""",
        (form_id, owner, slug or uid(), state, jsonify(form), stamp, stamp, stamp if state == "published" else None,
         visibility, show, code, text_vector(form["title"])))
    return form_id


def summary(row):
    form = content(row)
    return {
        "id": row["id"], "slug": row["slug"], **domain("reception", row, now()),
        "title": form["title"], "type": form["type"], "questionCount": len(form["questions"]),
        "responses": row["responses"], "updated": row["updated"], "visibility": row["visibility"],
        "showResults": row["show_results"], "isAnonymous": form.get("isAnonymous", True),
        "invitationCode": row["invitation_code"], "moderated": row["moderated_at"] is not None,
        "moderationReason": row["moderation_reason"], "editLocked": bool(row["responses"] or row["coded_attempts"]),
    }


def catalog(db, q, page, similar=False):
    size = 24
    q = q.strip()[:140]
    stamp = now()
    condition = """owner IS NOT NULL AND visibility='public' AND state='published' AND moderated_at IS NULL
        AND coalesce((content::jsonb->>'opensAt')::bigint,0)<=%s
        AND coalesce((content::jsonb->>'closesAt')::bigint,9223372036854775807)>%s
        AND (coalesce((content::jsonb->>'responseLimit')::integer,0)=0 OR
          (SELECT count(*) FROM attempts WHERE form=forms.id AND submitted IS NOT NULL) < (content::jsonb->>'responseLimit')::integer)"""
    vector = text_vector(q) if similar and q else None
    if vector:
        rows = many(db, "SELECT slug,content FROM forms WHERE " + condition +
                    " AND search_vector IS NOT NULL ORDER BY search_vector <=> %s::vector,id LIMIT %s OFFSET %s",
                    stamp, stamp, vector, size + 1, (page - 1) * size)
    else:
        rows = many(db, "SELECT slug,content FROM forms WHERE " + condition +
                    " AND (%s='' OR strpos(lower(content::jsonb->>'title'),lower(%s))>0) ORDER BY published DESC,id LIMIT %s OFFSET %s",
                    stamp, stamp, q, q, size + 1, (page - 1) * size)
    return {"forms": [domain("catalogItem", row) for row in rows[:size]], "hasNext": len(rows) > size, "q": q, "page": page}


def settle(db, row, attempt):
    if (not attempt or not attempt["auto_submit"] or attempt["result"] or
            attempt["deadline"] > now() or row["state"] != "published" or
            row["revision"] != attempt["revision"] or row["moderated_at"] is not None):
        return attempt
    result = domain("timerSubmission", content(row), attempt)
    db.execute("UPDATE attempts SET result=%s,submitted=deadline WHERE id=%s AND result IS NULL", (result, attempt["id"]))
    return {**attempt, "result": result, "submitted": attempt["deadline"]}


def settle_due(db, row):
    if row["state"] != "published" or row["moderated_at"] is not None:
        return
    for attempt in many(db, """SELECT * FROM attempts WHERE form=%s AND revision=%s AND auto_submit
                        AND result IS NULL AND deadline<=%s FOR UPDATE""", row["id"], row["revision"], now()):
        settle(db, row, attempt)


def author_action(db, user, form_id, action, method, data):
    row = owner_form(db, form_id, user, lock=action in {"stats", "activity"} or method != "GET")
    form = content(row)
    if method == "GET":
        if not action:
            return {**summary(row), **form, "revision": row["revision"]}
        if action in {"stats", "activity"}:
            if action == "activity" and (row["state"] == "draft" or form["type"] != "test"):
                fail(404, "Форма не найдена.")
            settle_due(db, row)
            submitted = many(db, """SELECT id,submitted,result,first_name,last_name,was_anonymous FROM attempts
                             WHERE form=%s AND submitted IS NOT NULL ORDER BY submitted DESC,id""", form_id)
            if action == "activity":
                return {"total": len(submitted), "state": row["state"]}
            return domain("formatStats", form, submitted)
    if method == "PUT" and not action:
        settle_due(db, row)
        row = owner_form(db, form_id, user)
        if row["responses"] or row["coded_attempts"]:
            fail(409, "Форму уже начали проходить. Создайте копию для редактирования.")
        if data.get("revision") != row["revision"]:
            fail(409, "Форму уже изменили. Обновите страницу.")
        normalized = domain("normalize", {**data, "isAnonymous": form.get("isAnonymous", True)})
        if row["state"] == "published":
            domain("validatePublication", normalized)
        db.execute("""UPDATE forms SET content=%s,updated=%s,revision=revision+1,search_vector=%s::vector WHERE id=%s""",
                   (jsonify(normalized), now(), text_vector(normalized["title"]), form_id))
        return {"revision": row["revision"] + 1}
    if method == "DELETE" and action in {"", "closed"}:
        if not domain("mayDeleteForm", row, action == "closed"):
            fail(409, "Можно удалить только черновик или закрытый тест.")
        db.execute("DELETE FROM forms WHERE id=%s", (form_id,))
        return {"ok": True}
    if method != "POST":
        fail(404, "Форма не найдена.")
    stamp = now()
    if action == "copy":
        form["title"] = form["title"][:130] + " (копия)"
        return {"id": create_form(db, user, form, row["visibility"], row["show_results"])}
    if action in {"publish", "close", "reopen"}:
        required = {"publish": "draft", "close": "published", "reopen": "closed"}[action]
        if row["state"] != required:
            fail(409, "Действие недоступно для текущего состояния формы.")
        if action == "close":
            settle_due(db, row)
            db.execute("UPDATE forms SET state='closed',updated=%s WHERE id=%s", (stamp, form_id))
        else:
            domain("validatePublication", form)
            if gated(row):
                code_for(row["invitation_code"])
            db.execute("UPDATE forms SET state='published',updated=%s,published=coalesce(published,%s) WHERE id=%s",
                       (stamp, stamp, form_id))
    elif action == "result-visibility":
        visible = domain("resultVisibility", data.get("showResults"))
        db.execute("UPDATE forms SET show_results=%s,updated=%s WHERE id=%s", (visible, stamp, form_id))
    elif action == "anonymity":
        anonymous = domain("anonymity", data.get("isAnonymous"))
        form["isAnonymous"] = anonymous
        if anonymous:
            if form.pop("accountLimit", False):
                db.execute("UPDATE attempts SET guest=md5(id||random()::text) WHERE form=%s", (form_id,))
            db.execute("UPDATE attempts SET first_name=NULL,last_name=NULL,was_anonymous=true WHERE form=%s", (form_id,))
        db.execute("UPDATE forms SET content=%s,updated=%s WHERE id=%s", (jsonify(form), stamp, form_id))
    elif action in {"access", "rotate"}:
        if action == "rotate" and (row["state"] != "published" or row["visibility"] != "private"):
            fail(409, "Обновить можно ссылку опубликованной приватной формы.")
        visibility = row["visibility"] if action == "rotate" else domain("accessMode", data.get("visibility"))
        code = row["invitation_code"]
        if action == "rotate":
            code = secrets.token_hex(8)
        elif visibility == "private":
            code = code_for(data.get("invitationCode", code or secrets.token_hex(8)))
        slug = uid() if action == "rotate" or visibility != row["visibility"] else row["slug"]
        db.execute("UPDATE forms SET visibility=%s,slug=%s,invitation_code=%s,updated=%s WHERE id=%s",
                   (visibility, slug, code, stamp, form_id))
    elif action == "schedule":
        if form["type"] != "poll" or not row["responses"]:
            fail(409, "Измените расписание в редакторе опроса.")
        form.update(domain("pollSchedule", data))
        db.execute("UPDATE forms SET content=%s,updated=%s WHERE id=%s", (jsonify(form), stamp, form_id))
    elif action == "grade":
        attempt = one(db, "SELECT result FROM attempts WHERE id=%s AND form=%s AND submitted IS NOT NULL FOR UPDATE",
                      data.get("attempt"), form_id)
        if not attempt:
            fail(404, "Попытка не найдена.")
        grade = domain("manualGrade", form, attempt["result"], data)
        db.execute("UPDATE attempts SET result=%s WHERE id=%s", (grade, data["attempt"]))
        return {"ok": True}
    else:
        fail(404, "Форма не найдена.")
    return summary(owner_form(db, form_id, user))
