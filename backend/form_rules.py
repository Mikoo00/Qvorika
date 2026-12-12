import base64
import binascii
import json
import math
import re
import secrets
import unicodedata
from uuid import uuid4

from .core import fail, jsonify

TEST_TYPES = {"single", "multi", "order", "match", "number", "short", "blanks"}
POLL_TYPES = {"single", "multi", "scale", "text"}
CHOICES = {"single", "multi"}
WRITTEN = {"number", "short", "blanks"}
MEDIA = re.compile(r"https://(?:upload|thumb)\.wikimedia\.org/wikipedia/commons/[A-Za-z0-9._%()/,'~!&+=@;-]+", re.ASCII)
SOURCE = re.compile(r'https://commons\.wikimedia\.org/wiki/File:[^\s<>"?#]+')
LICENSE = re.compile(r"cc-by(?:-sa)?-(?:1\.0|2\.[05]|3\.0|4\.0)|cc-zero|pd")
IDENTIFIER = re.compile(r"[A-Za-z0-9-]{1,70}")
MAILBOX = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
CONTROLS = re.compile(r"[\x00-\x1f\x7f]")
RANDOM = secrets.SystemRandom()


def invalid(message):
    fail(400, message)


def text(value, maximum):
    return value.strip()[:maximum] if isinstance(value, str) else ""


def integer(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def flag(value, message):
    if type(value) is not bool:
        invalid(message)
    return value


def access_mode(value):
    if value not in ("private", "public"):
        invalid("Выберите режим доступа к форме.")
    return value


def result_visibility(value):
    return flag(value, "Укажите, показывать ли участникам результаты.")


def anonymity(value):
    return flag(value, "Укажите, является ли прохождение анонимным.")


def photo(value, maximum):
    if value == "":
        return ""
    if isinstance(value, str) and len(value) <= 1600 and MEDIA.fullmatch(value):
        return value
    prefix = "data:image/webp;base64,"
    if not isinstance(value, str) or len(value) > maximum or not value.startswith(prefix):
        invalid("Фото имеет недопустимый формат или размер.")
    try:
        raw = base64.b64decode(value[len(prefix):], validate=True)
    except binascii.Error:
        raw = b""
    if (len(raw) >= 16 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
            and raw[12:16] in (b"VP8 ", b"VP8L", b"VP8X")
            and int.from_bytes(raw[4:8], "little") == len(raw) - 8):
        return value
    invalid("Фото должно быть в формате WebP.")


def photo_credit(image, credit):
    if not MEDIA.fullmatch(image):
        return {}
    credit = credit if isinstance(credit, dict) else {}
    author, source, license_name = text(credit.get("author"), 200), text(credit.get("source"), 1200), credit.get("license")
    if not SOURCE.fullmatch(source) or not isinstance(license_name, str) or not LICENSE.fullmatch(license_name) or (
            license_name.startswith("cc-by") and not author):
        invalid("Для изображения с Wikimedia укажите источник и открытую лицензию.")
    return {"author": author, "source": source, "license": license_name}


def options(entries, images=False):
    if not isinstance(entries, list) or len(entries) > 12:
        invalid("Добавьте до 12 вариантов в каждом списке.")
    result = []
    seen = set()
    for item in entries:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not IDENTIFIER.fullmatch(item["id"]):
            invalid("Некорректный вариант ответа.")
        if item["id"] in seen:
            invalid("Варианты повторяются.")
        seen.add(item["id"])
        image = photo(item.get("image", ""), 100000) if images else ""
        option = {"id": item["id"], "text": text(item.get("text"), 500)}
        if image:
            option["image"] = image
            credit = photo_credit(image, item.get("imageCredit"))
            if credit:
                option["imageCredit"] = credit
        result.append(option)
    return result


def poll_options(question, index, length):
    result = {}
    kind = question["kind"]
    if kind == "scale":
        low = question.get("scaleMin", 1)
        high = question.get("scaleMax", 5)
        if not integer(low, 0, 1) or not integer(high, 2, 10):
            invalid("Проверьте границы шкалы.")
        result.update(scaleMin=low, scaleMax=high)
    if kind in CHOICES and question.get("allowOther") is True:
        result["allowOther"] = True
    maximum = question.get("maxChoices")
    if kind == "multi" and maximum not in (None, 0):
        if not integer(maximum, 1, length + int(result.get("allowOther", False))):
            invalid("Лимит выбора превышает число вариантов.")
        result["maxChoices"] = maximum
    if index and question.get("pageBreak") is True:
        result["pageBreak"] = True
    return result


def poll_schedule(data):
    opens = data.get("opensAt")
    closes = data.get("closesAt")
    limit = data.get("responseLimit", 0)
    for stamp in (opens, closes):
        if stamp is not None and not integer(stamp, 1, 253402300799999):
            invalid("Проверьте дату и время.")
    if opens and closes and opens >= closes:
        invalid("Закрытие должно быть позже открытия.")
    if not integer(limit, 0, 1_000_000):
        invalid("Укажите лимит ответов от 0 до 1 000 000.")
    return {"opensAt": opens, "closesAt": closes, "responseLimit": limit}


def reception(row, stamp):
    state = row["state"]
    form = json.loads(row["content"])
    if state == "published":
        if (form.get("closesAt") and stamp >= form["closesAt"]) or (
            form.get("responseLimit") and row["responses"] >= form["responseLimit"]
        ):
            return {"state": "closed", "autoClosed": True}
        if form.get("opensAt") and stamp < form["opensAt"]:
            return {"state": "scheduled", "opensAt": form["opensAt"]}
    return {"state": state}


def question_from(data, index, test):
    if not isinstance(data, dict) or not isinstance(data.get("id"), str) or not IDENTIFIER.fullmatch(data["id"]):
        invalid("Некорректный вопрос.")
    kind = data.get("kind")
    if not isinstance(kind, str) or kind not in (TEST_TYPES if test else POLL_TYPES):
        invalid("Некорректный тип вопроса.")
    if test and not integer(data.get("points"), 1, 100):
        invalid("Укажите от 1 до 100 баллов за вопрос.")
    items = [] if kind in WRITTEN | {"scale", "text"} else options(data.get("items"), kind in CHOICES)
    pairs = options(data.get("pairs")) if kind == "match" else []
    image = photo(data.get("image", ""), 150000)
    credit = photo_credit(image, data.get("imageCredit"))
    valid_ids = [item["id"] for item in items]
    question = {
        "id": data["id"], "kind": kind, "text": text(data.get("text"), 600), "items": items, "pairs": pairs, "image": image,
        "points": data["points"] if test else 0, "required": not test and data.get("required") is not False,
        "partial": test and kind in ("order", "match") and data.get("partial") is True,
        "correct": data.get("correct") if test and kind == "single" and data.get("correct") in valid_ids else "",
        "explanation": text(data.get("explanation"), 1000) if test else "",
    }
    if credit:
        question["imageCredit"] = credit
    if not test:
        question.update(poll_options(data, index, len(items)))
    if data.get("condition"):
        question["condition"] = str(data["condition"])
    if kind in WRITTEN:
        question["answerKey"] = text(data.get("answerKey"), 2000)
    if test and kind == "multi":
        selection = data.get("correctIds")
        question["correctIds"] = [option for option in valid_ids if option in selection] if isinstance(selection, list) else []
    return question


def normalize(data):
    if not isinstance(data, dict) or data.get("type") not in ("test", "poll"):
        invalid("Выберите тип формы.")
    if not isinstance(data.get("questions"), list) or len(data["questions"]) > 50:
        invalid("В форме может быть до 50 вопросов.")
    title = text(data.get("title"), 140)
    if not title:
        invalid("Введите название формы.")
    test = data["type"] == "test"
    duration = data.get("duration") if test else None
    if test and not integer(duration, 1, 10800):
        invalid("Укажите длительность от 1 секунды до 3 часов.")
    questions = [question_from(value, index, test) for index, value in enumerate(data["questions"])]
    previous_conditions = set()
    seen = set()
    for question in questions:
        if question["id"] in seen:
            invalid("Идентификаторы вопросов повторяются.")
        seen.add(question["id"])
        if question.get("pageBreak") and data.get("shuffleQuestions"):
            invalid("Отключите перемешивание вопросов для разделения на страницы.")
        if question.get("condition"):
            if question["condition"] not in previous_conditions:
                invalid("Проверьте условие показа вопроса.")
            if data.get("shuffleQuestions"):
                invalid("Отключите перемешивание вопросов для ветвления.")
        if question["kind"] == "single":
            previous_conditions.update(question["id"] + ":" + item["id"] for item in question["items"])
    limit = data.get("attemptLimit", 0)
    if not integer(limit, 0, 100):
        invalid("Укажите лимит от 0 до 100.")
    cover = photo(data.get("cover", ""), 26000)
    credit = photo_credit(cover, data.get("coverCredit"))
    image_size = len(cover) + sum(len(q["image"]) + sum(len(item.get("image", "")) for item in q["items"]) for q in questions)
    if image_size > 700000:
        invalid("В форме слишком много фото. Удалите несколько изображений и сохраните снова.")
    schedule = {"opensAt": poll_schedule({"opensAt": data.get("opensAt")})["opensAt"]} if test else poll_schedule(data)
    result = {**schedule, "attemptLimit": limit, "shuffleQuestions": data.get("shuffleQuestions") is True,
              "shuffleOptions": data.get("shuffleOptions") is True, "title": title, "type": data["type"], "duration": duration,
              "isAnonymous": anonymity(data.get("isAnonymous", True)), "training": test and data.get("training") is True,
              "cover": cover, "questions": questions}
    if credit:
        result["coverCredit"] = credit
    if limit and not result["isAnonymous"] and data.get("accountLimit") is True:
        result["accountLimit"] = True
    return result


def lines(question):
    return question.get("answerKey", "").splitlines() or [""]


def decimal(value):
    if not re.fullmatch(r"[+-]?(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)", value):
        return None
    whole, _, fraction = value.lstrip("+-").replace(",", ".").partition(".")
    number = (whole.lstrip("0") or "0") + "." + fraction.rstrip("0")
    return "-" + number if value.startswith("-") and number != "0." else number


def validate_publication(form):
    if not form["questions"]:
        invalid("Добавьте хотя бы один вопрос.")
    for index, question in enumerate(form["questions"], 1):
        kind = question["kind"]
        if kind in WRITTEN:
            if kind == "number":
                valid = len(question.get("answerKey", "")) <= 200 and decimal(question.get("answerKey", "")) is not None
            else:
                count = 1 if kind == "short" else len(question["text"].split("___")) - 1
                valid = 1 <= count <= 10 and len(lines(question)) == count and all(
                    1 <= len(part.strip()) <= 200 for line in lines(question) for part in line.split("|")
                )
            if not valid:
                invalid(f"Проверьте ключ ответа и число пропусков в вопросе {index}.")
        items = question["items"]
        enough = kind in WRITTEN | {"text", "scale"} or len(items) >= 2 and all(item["text"] or item.get("image") for item in items)
        matches = kind != "match" or len(question["pairs"]) == len(items) and all(item["text"] for item in question["pairs"])
        valid_key = form["type"] != "test" or kind != "single" or question["correct"]
        if not question["text"] or not enough or not matches or not valid_key:
            invalid(f"Заполните вопрос {index}, варианты и ключ ответа.")
        if form["type"] == "test" and kind == "multi" and len(question.get("correctIds", [])) < 2:
            invalid(f"В вопросе {index} отметьте как минимум два правильных варианта.")


def views_for(form):
    def public_options(items):
        return [{**item, "source": item["id"], "id": str(uuid4())} for item in items]

    views = {}
    for index, question in enumerate(form["questions"]):
        kind = question["kind"]
        items, pairs = list(question["items"]), list(question["pairs"])
        if kind == "order" or form.get("shuffleOptions") and kind in CHOICES:
            RANDOM.shuffle(items)
        if kind == "match":
            RANDOM.shuffle(pairs)
        visible = {key: question[key] for key in ("id", "kind", "text", "points")}
        visible.update(items=public_options(items), pairs=public_options(pairs))
        if question.get("required") is False:
            visible["required"] = False
        if question.get("image"):
            visible["image"] = question["image"]
            if "imageCredit" in question:
                visible["imageCredit"] = question["imageCredit"]
        if form["type"] == "poll":
            visible.update(poll_options(question, index, len(items)))
        if question.get("condition"):
            parent, option = question["condition"].split(":", 1)
            visible["when"] = {"parent": parent, "value": next(item["id"] for item in views[parent]["items"] if item["source"] == option)}
        views[question["id"]] = visible
    result = list(views.values())
    if form.get("shuffleQuestions"):
        RANDOM.shuffle(result)
    return result


def public_view(questions):
    return [{**question, **{field: [{key: value for key, value in option.items() if key != "source"}
                                    for option in question[field]] for field in ("items", "pairs")}} for question in questions]


def scales(question):
    return [str(value) for value in range(question.get("scaleMin", 1), question.get("scaleMax", 5) + 1)]


def score_round(value):
    return math.floor(value * 100 + 0.5) / 100


def source_id(items, opaque_id):
    for item in items:
        if item["id"] == opaque_id:
            return item["source"]
    invalid("Ответ содержит неизвестный вариант.")


def choice_id(form, question, view, value, final):
    if form["type"] == "poll" and question.get("allowOther") and isinstance(value, str) and value.startswith("other:"):
        own = value[6:]
        if len(own) > 500 or final and not own.strip():
            invalid("Заполните поле «Другое».")
        return "other:" + own.strip()
    return source_id(view["items"], value)


def written_answer(question, value):
    kind = question["kind"]
    values = value if kind == "blanks" else [value]
    if not isinstance(values, list) or len(values) != len(lines(question)) or any(not isinstance(item, str) or len(item) > 200 for item in values):
        invalid("Проверьте формат ответа.")
    if not any(item.strip() for item in values):
        return None, False
    if kind == "number":
        return value.strip(), decimal(value.strip()) == decimal(question["answerKey"])
    def clean(item):
        return " ".join(unicodedata.normalize("NFC", item).split()).lower()
    correct = all(item.strip() and clean(item) in [clean(option) for option in key.split("|")]
                  for key, item in zip(lines(question), values))
    return [item.strip() for item in values] if kind == "blanks" else value.strip(), correct


def grade_answer(form, question, view, value, final):
    kind = question["kind"]
    if kind == "single":
        selection = choice_id(form, question, view, value, final)
        return selection, selection == question["correct"], 0
    if kind == "multi":
        if (not isinstance(value, list) or any(not isinstance(item, str) for item in value) or len(set(value)) != len(value)
                or len(value) > len(question["items"]) + int(bool(question.get("allowOther")))
                or sum(item.startswith("other:") for item in value) > 1):
            invalid("Проверьте выбранные варианты.")
        if question.get("maxChoices") and len(value) > question["maxChoices"]:
            invalid("Превышено допустимое число вариантов.")
        selection = [choice_id(form, question, view, item, final) for item in value] or None
        correct = form["type"] == "test" and bool(selection) and set(selection) == set(question.get("correctIds", []))
        return selection, correct, 0
    if kind in WRITTEN:
        selection, correct = written_answer(question, value)
        return selection, correct, 0
    if kind == "scale":
        if value not in scales(question):
            invalid("Выберите оценку в пределах шкалы.")
        return value, False, 0
    if kind == "text":
        if not isinstance(value, str) or len(value) > 2000:
            invalid("Комментарий может содержать до 2000 символов.")
        return value.strip() or None, False, 0
    count = len(question["items"])
    if kind == "order":
        if (not isinstance(value, list) or any(not isinstance(item, str) for item in value)
                or len(set(value)) != len(value) or len(value) > count):
            invalid("Проверьте последовательность.")
        selection = [source_id(view["items"], item) for item in value]
        matched = sum(item["id"] == selected for item, selected in zip(question["items"], selection))
    else:
        if not isinstance(value, dict) or len(value) > count:
            invalid("Проверьте сопоставление.")
        selection = {source_id(view["items"], left): source_id(view["pairs"], right) for left, right in value.items()}
        matched = sum(selection.get(item["id"]) == pair["id"] for item, pair in zip(question["items"], question["pairs"]))
    return selection, matched == count, matched / count if count else 0


def grade(form, views, submitted, final):
    if not isinstance(submitted, dict) or set(submitted) - {q["id"] for q in form["questions"]}:
        invalid("Ответ содержит неизвестные вопросы.")
    by_id = {view["id"]: view for view in views}
    answers, details = {}, []
    maximum = 0
    for question in form["questions"]:
        key = question["id"]
        view = by_id[key]
        when = view.get("when")
        if when and answers.get(when["parent"]) != when["value"]:
            details.append({"id": key, "skipped": True, "correct": False, "points": 0})
            continue
        maximum += question["points"]
        selection, correct, proportion = None, False, 0
        if key in submitted:
            selection, correct, proportion = grade_answer(form, question, view, submitted[key], final)
            answers[key] = submitted[key]
        if final and form["type"] == "poll" and question.get("required") is not False and selection is None:
            invalid("Ответьте на все обязательные вопросы.")
        points = question["points"] if correct else score_round(question["points"] * proportion) if question.get("partial") else 0
        detail = {"id": key, "correct": correct, "points": points}
        if selection is not None:
            detail["selection"] = selection
        details.append(detail)
    return {"answers": answers, "details": details, "score": score_round(sum(item["points"] for item in details)), "max": maximum}


def describe(question, selection):
    kind = question["kind"]

    def option_label(value):
        if question.get("allowOther") and isinstance(value, str) and value.startswith("other:"):
            return value[6:]
        for index, item in enumerate(question["items"], 1):
            if item["id"] == value:
                return item["text"] or f"Фото {index}"
        return ""

    if kind == "match":
        pairs = {item["id"]: item["text"] for item in question["pairs"]}
        return ", ".join(f"{option_label(left)} → {pairs.get(right, '')}" for left, right in (selection or {}).items())
    if kind == "blanks":
        return " · ".join(item or "—" for item in (selection or []))
    if kind in WRITTEN | {"scale", "text"}:
        return selection or ""
    return ", ".join(filter(None, (option_label(value) for value in (selection if isinstance(selection, list) else [selection]))))


def result_feedback(question, detail, explanation=False, correct_answer=False):
    output = {"text": question["text"], "correct": detail["correct"], "answered": bool(detail.get("selection")),
              "points": detail["points"], "max": question["points"], "answer": describe(question, detail.get("selection"))}
    if detail.get("skipped"):
        output["skipped"] = True
    if explanation and question.get("explanation"):
        output["explanation"] = question["explanation"]
    if correct_answer:
        kind = question["kind"]
        if kind in WRITTEN:
            answer = " · ".join(lines(question))
        else:
            if kind == "single":
                key = question["correct"]
            elif kind == "multi":
                key = question["correctIds"]
            elif kind == "order":
                key = [item["id"] for item in question["items"]]
            else:
                key = {item["id"]: pair["id"] for item, pair in zip(question["items"], question["pairs"])}
            answer = describe(question, key)
        output["correctAnswer"] = answer
    return output


def format_stats(form, rows):
    attempts = []
    for row in rows:
        result = json.loads(row["result"])
        participant = "Анонимный участник" if form.get("isAnonymous", True) or row.get("was_anonymous") else (
            " ".join(filter(None, (row.get("first_name"), row.get("last_name")))) or "Без имени"
        )
        attempts.append({**result, "id": row.get("id"), "submitted": row.get("submitted"), "participant": participant})
    poll = form["type"] == "poll"
    questions = []
    for index, question in enumerate(form["questions"]):
        details = [entry["details"][index] for entry in attempts]
        if question["kind"] == "scale":
            items = [{"id": item, "text": item} for item in scales(question)]
        else:
            items = list(question["items"]) if question["kind"] in CHOICES else []
        if question.get("allowOther"):
            items.append({"id": "other:", "text": "Другое"})
        counts = dict.fromkeys((item["id"] for item in items), 0)
        for detail in details:
            value = detail.get("selection")
            for selection in value if isinstance(value, list) else [value]:
                if isinstance(selection, str):
                    key = "other:" if question.get("allowOther") and selection.startswith("other:") else selection
                    if key in counts:
                        counts[key] += 1
        questions.append({
            "text": question["text"], "answered": sum(bool(item.get("selection")) for item in details),
            "correct": sum(bool(item.get("selection") and item["correct"]) for item in details),
            "items": [{"text": item["text"] or f"Фото {index}", "count": counts[item["id"]]} for index, item in enumerate(items, 1)],
        })
    output = {"total": len(attempts), "results": [], "questions": questions}
    if poll:
        output["responses"] = [
            {"submitted": item["submitted"], "participant": item["participant"],
             "answers": [describe(q, detail.get("selection")) for q, detail in zip(form["questions"], item["details"])]}
            for item in attempts
        ]
    else:
        output["results"] = [
            {"id": item["id"], "submitted": item["submitted"], "participant": item["participant"], "score": item["score"],
             "max": item["max"], "feedback": [result_feedback(q, detail) for q, detail in zip(form["questions"], item["details"])]}
            for item in attempts
        ]
    return output


def submitted_result(form, result, show_results, rows=None):
    if not show_results:
        return {"hidden": True}
    if form["type"] == "poll":
        stats = format_stats(form, rows or [])
        return {"total": stats["total"],
                "answers": [describe(q, d.get("selection")) for q, d in zip(form["questions"], result["details"]) if not d.get("skipped")],
                "questions": [q for q, d in zip(stats["questions"], result["details"]) if not d.get("skipped")]}
    return {"score": result["score"], "max": result["max"],
            "feedback": [result_feedback(q, d, form.get("training"), True)
                         for q, d in zip(form["questions"], result["details"]) if not d.get("skipped")]}


def manual_grade(form, stored, data):
    question = next((q for q in form["questions"] if q["id"] == data.get("question")), None)
    points = data.get("points")
    if (form["type"] != "test" or not question or type(points) not in (int, float)
            or not math.isfinite(points) or not 0 <= points <= question["points"]):
        invalid("Укажите балл от нуля до максимума за вопрос.")
    result = json.loads(stored)
    detail = next(item for item in result["details"] if item["id"] == question["id"])
    if detail.get("skipped"):
        invalid("Вопрос не показывался участнику.")
    detail["points"] = score_round(points)
    detail["correct"] = detail["points"] == question["points"]
    result["score"] = score_round(sum(item["points"] for item in result["details"]))
    return jsonify(result)


def timer_submission(form, attempt):
    result = grade(form, json.loads(attempt["view"]), json.loads(attempt["answers"]), True)
    return jsonify({key: value for key, value in result.items() if key != "answers"} | {"finishedByTimer": True})


def read_draft_version(value):
    if not integer(value, 1, (1 << 53) - 1):
        invalid("Некорректная версия черновика.")
    return value


def verify_draft_version(attempt, version, answers, base=0):
    if not integer(base, 0, (1 << 53) - 1):
        invalid("Некорректная версия черновика.")
    current = attempt["draft_version"]
    duplicate = json.loads(answers) == json.loads(attempt["answers"])
    if (not duplicate and base != current) or (version is not None and
                                                 (version < current or version == current and not duplicate)):
        fail(409, "Ответы изменились в другой вкладке. Обновите страницу, чтобы их восстановить.")


def require_invite_code(value):
    code = value.strip().lower() if isinstance(value, str) else ""
    if not 1 <= len(code) <= 64 or CONTROLS.search(code):
        invalid("Введите код доступа длиной от 1 до 64 символов.")
    return code


def gated(row):
    return row["visibility"] == "private" and row["owner"] is not None


def participant_names(row, form, data):
    if not gated(row) or form.get("isAnonymous", True):
        return [None, None]
    names = []
    for key in ("firstName", "lastName"):
        value = data.get(key)
        if value is not None and (not isinstance(value, str) or len(value.strip()) > 80 or CONTROLS.search(value.strip())):
            invalid("Имя и фамилия могут содержать до 80 символов каждое.")
        names.append(value.strip() or None if value else None)
    return names


def take_metadata(row, form, stamp):
    result = {key: form[key] for key in ("type", "title", "duration", "training", "cover", "coverCredit") if key in form}
    result.update(state=row["state"], count=len(form["questions"]), isAnonymous=form.get("isAnonymous", True),
                  needsCode=gated(row), reportable=bool(row["owner"] and row["visibility"] == "public"), now=stamp)
    if row["state"] == "scheduled":
        result["opensAt"] = row["opensAt"]
    for key in ("accountLimit", "attemptLimit"):
        if form.get(key):
            result[key] = form[key]
    return result


def locked_metadata(row, stamp):
    result = {"state": row["state"], "locked": True, "needsCode": True,
              "isAnonymous": json.loads(row["content"]).get("isAnonymous", True), "now": stamp, "attempt": None}
    if row["state"] == "scheduled":
        result["opensAt"] = row["opensAt"]
    return result


def feedback_message(data):
    message = text(data.get("message"), 2001)
    contact = text(data.get("contact"), 255)
    if not 10 <= len(message) <= 2000:
        invalid("Сообщение должно содержать от 10 до 2000 символов.")
    if len(contact) > 254 or not MAILBOX.fullmatch(contact):
        invalid("Укажите корректный email для ответа.")
    return {"message": message, "contact": contact}


def catalog_item(row):
    form = json.loads(row["content"])
    return {"slug": row["slug"], "title": form["title"], "type": form["type"], "duration": form["duration"],
            "questionCount": len(form["questions"]), **{key: form[key] for key in ("cover", "coverCredit") if form.get(key)}}


def may_delete_form(row, completed):
    return (row["state"] == "closed" and json.loads(row["content"])["type"] == "test") if completed else row["state"] == "draft"


def demo_form():
    def item(label):
        return {"id": str(uuid4()), "text": label}

    def question(kind, label, points, items, pairs, explanation):
        return {"id": str(uuid4()), "kind": kind, "text": label, "points": points, "items": list(map(item, items)),
                "pairs": list(map(item, pairs)), "explanation": explanation}

    first = question("single", "Какая планета ближе всего к Солнцу?", 1, ["Венера", "Меркурий", "Марс"], [],
                     "Меркурий — первая планета от Солнца.")
    first["correct"] = first["items"][1]["id"]
    questions = [
        first,
        question("order", "Расположите планеты по удалению от Солнца", 2, ["Меркурий", "Венера", "Земля", "Марс"], [],
                 "Первые четыре планеты идут в порядке: Меркурий, Венера, Земля, Марс."),
        question("match", "Сопоставьте объекты и их описания", 3, ["Солнце", "Земля", "Луна"], ["Звезда", "Планета", "Спутник"],
                 "Солнце — звезда, Земля — планета, Луна — естественный спутник Земли."),
    ]
    return normalize({"title": "Космос за 3 вопроса", "type": "test", "duration": 180, "training": True, "questions": questions})
