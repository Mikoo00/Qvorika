import os

from .core import domain, fail, many, now, one, throttle, uid

CATEGORIES = {"spam", "personal_data", "inappropriate", "other", "appeal"}


def is_staff(user):
    allowed = {item.strip().lower() for item in os.getenv("QVORIKA_STAFF_IDS", "").split(",")}
    return bool(user and user["id"] in allowed)


def feedback(db, request, user, action, data):
    appeal = action == "appeal"
    if appeal and not user:
        fail(401, "Войдите в кабинет автора.")
    throttle("appeal" if appeal else "feedback", user["id"] if appeal else request.client.host, 5, 600_000)
    fields = domain("feedbackMessage", data)
    linked, category = None, None
    if appeal:
        linked = one(db, "SELECT id FROM forms WHERE id=%s AND owner=%s AND moderated_at IS NOT NULL",
                     data.get("formId"), user["id"])
        if not linked:
            fail(409, "Нет скрытой формы для пересмотра.")
        category = "appeal"
    elif "formSlug" in data:
        linked = one(db, """SELECT id FROM forms WHERE slug=%s AND owner IS NOT NULL AND visibility='public'
                     AND state<>'draft' AND moderated_at IS NULL""", data["formSlug"])
        if not linked:
            fail(404, "Публичная форма не найдена.")
        category = data.get("category", "other")
        if not isinstance(category, str) or category not in CATEGORIES - {"appeal"}:
            fail(400, "Выберите категорию жалобы.")
    inserted = db.execute("""INSERT INTO feedback_messages(id,message,contact,created,reported_form,category)
        VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (uid(), fields["message"], fields["contact"], now(), linked["id"] if linked else None, category))
    if not inserted.rowcount:
        fail(409, "Обращение уже отправлено.")
    return {"ok": True}


def staff(db, user, method, action, query, data):
    if not is_staff(user):
        fail(403, "Служебная панель недоступна.")
    if method == "GET" and not action:
        page = query.get("page", "1")
        page = min(10_000, max(1, int(page))) if page.isdecimal() and len(page) < 10 else 1
        reviewed = query.get("reviewed") == "1"
        search = query.get("q", "").strip()[:140]
        category = query.get("category", "")
        category = category if category in CATEGORIES else ""
        tickets = many(db, """SELECT m.id,m.message,m.contact,m.created,m.reviewed_at,m.category,
            (m.reported_form IS NOT NULL) AS report,
            CASE WHEN f.visibility='public' AND f.state<>'draft' THEN f.slug END AS slug,
            CASE WHEN f.visibility='public' AND f.state<>'draft' THEN f.content::jsonb->>'title' END AS title,
            (f.moderated_at IS NOT NULL) AS hidden
            FROM feedback_messages m LEFT JOIN forms f ON f.id=m.reported_form
            WHERE (m.reviewed_at IS NOT NULL)=%s
            AND (%s='' OR coalesce(m.category,CASE WHEN m.reported_form IS NOT NULL THEN 'other' END)=%s)
            AND (%s='' OR strpos(lower(coalesce(f.slug,'')),lower(%s))>0
                        OR strpos(lower(coalesce(f.content::jsonb->>'title','')),lower(%s))>0 OR m.id=%s)
            ORDER BY m.created DESC,m.id DESC LIMIT 26 OFFSET %s""",
            reviewed, category, category, search, search, search, search, (page - 1) * 25)
        return {"tickets": tickets[:25], "page": page, "reviewed": reviewed, "search": search,
                "filter": category, "hasNext": len(tickets) > 25}
    if method == "GET" and action == "history":
        return {"events": many(db, """SELECT a.*,u.name AS actor_name,(m.reviewed_at IS NOT NULL) AS reviewed
                FROM staff_actions a LEFT JOIN users u ON u.id=a.actor LEFT JOIN feedback_messages m ON m.id=a.ticket
                ORDER BY a.created DESC,a.id DESC LIMIT 40""")}
    if method == "GET" and action == "ai":
        since = now() // 3_600_000 - 23
        return {
            "outcomes": many(db, "SELECT outcome,sum(hits) AS hits FROM ai_events WHERE hour>=%s GROUP BY outcome", since),
            "activity": many(db, """SELECT route,model,outcome,sum(hits) AS hits,max(last_seen) AS last_seen
                            FROM ai_events WHERE hour>=%s GROUP BY route,model,outcome ORDER BY last_seen DESC LIMIT 20""", since),
            "models": domain("aiAvailability")["models"], "limits": {"author": 5, "site": 15},
        }
    if method == "POST" and "/" in action:
        ticket_id, operation = action.split("/", 1)
        if operation not in {"review", "hide", "restore"}:
            fail(404, "Страница не найдена.")
        ticket = one(db, "SELECT reported_form FROM feedback_messages WHERE id=%s FOR UPDATE", ticket_id)
        if not ticket:
            fail(404, "Обращение не найдено.")
        stamp = now()
        reason = None
        if operation == "review":
            changed = db.execute("UPDATE feedback_messages SET reviewed_at=%s WHERE id=%s AND reviewed_at IS NULL",
                                 (stamp, ticket_id))
        else:
            if not ticket["reported_form"]:
                fail(409, "У обращения нет связанной формы.")
            value = data.get("reason")
            reason = value.strip() if isinstance(value, str) else ""
            if not 5 <= len(reason) <= 500:
                fail(400, "Укажите причину длиной от 5 до 500 символов.")
            if operation == "hide":
                changed = db.execute("""UPDATE forms SET moderated_at=%s,moderation_reason=%s WHERE id=%s
                                     AND visibility='public' AND state<>'draft' AND moderated_at IS NULL""",
                                     (stamp, reason, ticket["reported_form"]))
            else:
                changed = db.execute("UPDATE forms SET moderated_at=NULL,moderation_reason=NULL WHERE id=%s AND moderated_at IS NOT NULL",
                                     (ticket["reported_form"],))
        if changed.rowcount:
            db.execute("INSERT INTO staff_actions(id,actor,ticket,action,created,reason) VALUES (%s,%s,%s,%s,%s,%s)",
                       (uid(), user["id"], ticket_id, operation, stamp, reason))
        return {"ok": True}
    fail(404, "Страница не найдена.")
