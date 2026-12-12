import os
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from .core import domain
from .main import app


@unittest.skipUnless(os.environ.get("QVORIKA_TEST_DATABASE") == "1", "Requires an isolated PostgreSQL database")
class HttpAcceptance(unittest.TestCase):
    def test_create_publish_and_take(self):
        notice = "2026-12-10.3"
        with TestClient(app) as author:
            guest = TestClient(app)
            account = {"name": "Проверка", "email": f"{uuid4()}@example.test",
                       "password": "A test-only secret phrase 473!", "noticeVersion": notice}
            response = author.post("/api/register", json=account)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(author.get("/api/session").json()["user"]["email"], account["email"])
            form = domain("demoForm")
            form.update(title="Контрольный тест", visibility="private", showResults=False, invitationCode="Север")
            response = author.post("/api/forms", json=form)
            self.assertEqual(response.status_code, 200, response.text)
            path = "/api/forms/" + response.json()["id"]
            published = author.post(path + "/publish")
            self.assertEqual(published.status_code, 200, published.text)
            take = "/api/take/" + published.json()["slug"]
            self.assertTrue(guest.get(take).json()["locked"])
            self.assertEqual(guest.post(take + "/start", json={"code": "wrong"}).status_code, 400)
            started = guest.post(take + "/start", json={"code": " СЕВЕР "})
            self.assertEqual(started.status_code, 200, started.text)
            attempt = started.json()["attempt"]
            self.assertEqual(attempt["status"], "active")
            self.assertNotIn("correct", attempt["questions"][0])
            submitted = guest.post(take + "/submit", json={"id": attempt["id"], "answers": {}, "baseVersion": 0})
            self.assertEqual(submitted.status_code, 200, submitted.text)
            self.assertNotIn("score", submitted.json()["attempt"]["result"])
            self.assertEqual(guest.get(path + "/stats").status_code, 401)
            stats = author.get(path + "/stats")
            self.assertEqual(stats.status_code, 200, stats.text)
            self.assertEqual(author.get(path + "/activity").json()["total"], 1)

            poll = {"title": "Планеты и наблюдения", "type": "poll", "visibility": "public",
                    "responseLimit": 1, "questions": [{"id": "p1", "kind": "single", "text": "Куда смотреть?",
                    "items": [{"id": "a", "text": "В небо"}, {"id": "b", "text": "На землю"}]}]}
            created = author.post("/api/forms", json=poll)
            self.assertEqual(created.status_code, 200, created.text)
            poll_path = "/api/forms/" + created.json()["id"]
            published = author.post(poll_path + "/publish")
            self.assertEqual(published.status_code, 200, published.text)
            poll_take = "/api/take/" + published.json()["slug"]
            found = guest.get("/api/catalog", params={"q": "планета", "search": "similar"})
            self.assertEqual(found.json()["forms"][0]["title"], poll["title"])
            attempt = guest.post(poll_take + "/start", json={"code": "ignored"}).json()["attempt"]
            self.assertTrue(guest.get(poll_take + "/status").json()["active"])
            choice = attempt["questions"][0]["items"][0]["id"]
            data = {"id": attempt["id"], "answers": {"p1": choice}, "baseVersion": 0, "version": 1}
            update = guest.post(poll_take + "/draft", json=data)
            self.assertEqual(update.status_code, 200, update.text)
            answer = guest.post(poll_take + "/submit", json={**data, "baseVersion": 1})
            self.assertEqual(answer.status_code, 200, answer.text)
            self.assertEqual(TestClient(app).post(poll_take + "/start", json={}).status_code, 409)
            self.assertFalse(guest.get(poll_take + "/status").json()["active"])

            poll.pop("responseLimit")
            created = author.post("/api/forms", json=poll)
            self.assertEqual(created.status_code, 200, created.text)
            manual_path = "/api/forms/" + created.json()["id"]
            published = author.post(manual_path + "/publish")
            self.assertEqual(published.status_code, 200, published.text)
            manual_take = "/api/take/" + published.json()["slug"]
            self.assertEqual(guest.post(manual_take + "/start", json={}).status_code, 200)
            self.assertTrue(guest.get(manual_take + "/status").json()["active"])
            self.assertEqual(author.post(manual_path + "/close").status_code, 200)
            self.assertFalse(guest.get(manual_take + "/status").json()["active"])
            self.assertEqual(guest.get(manual_take).json()["state"], "closed")

            def simulated_ai(operation, *arguments):
                if operation == "aiAvailability":
                    return {"available": True, "models": ["gemini"]}
                if operation == "generate":
                    return {"draft": domain("demoForm"), "photos": {"photosAdded": 0, "photosRequested": 0},
                            "diagnostic": {"model": "gemini-test"}}
                return domain(operation, *arguments)

            with patch("backend.main.domain", side_effect=simulated_ai):
                ai = author.post("/api/forms/generate", json={"topic": "Планеты Солнечной системы", "type": "test",
                                 "model": "gemini", "count": 3, "questionStyle": "single", "photos": "none"})
            self.assertEqual(ai.status_code, 200, ai.text)
            draft = author.get("/api/forms/" + ai.json()["id"]).json()
            self.assertEqual((draft["state"], draft["visibility"]), ("draft", "private"))
            recovery = author.post("/api/account/recovery-code", json={"currentPassword": account["password"]})
            self.assertEqual(recovery.status_code, 200, recovery.text)
            reset = guest.post("/api/account/reset/confirm", json={"token": recovery.json()["code"],
                               "password": "Another test-only phrase 331!"})
            self.assertEqual(reset.status_code, 200, reset.text)
            self.assertIsNone(author.get("/api/session").json()["user"])


class SharedRules(unittest.TestCase):
    def test_rules_and_vector(self):
        from .core import text_vector

        self.assertEqual(domain("requireInviteCode", " СЕВЕР "), "север")
        form = domain("demoForm")
        self.assertEqual(form["type"], "test")
        self.assertTrue(domain("publicQuestions", form))
        self.assertEqual(len(__import__("json").loads(text_vector("Планеты Солнечной системы"))), 384)

    def test_native_provider_requests_and_drafts(self):
        from .ai_rules import PROVIDERS, brief, generate

        model_form = {"title": "Солнечная система", "questions": [
            {"kind": "single", "text": "Какая планета ближе к Солнцу?", "options": ["Меркурий", "Венера"],
             "correct": 0, "correctOptions": [], "pairs": [], "sequence": [], "explanation": "Меркурий идёт первым."}
            for _ in range(3)
        ]}
        import json
        raw = json.dumps(model_form, ensure_ascii=False)
        for route, provider in PROVIDERS.items():
            calls = []

            def upstream(request):
                calls.append(request)
                self.assertEqual(str(request.url), provider.url)
                if route == "gemini":
                    self.assertEqual(request.headers["x-goog-api-key"], "fixture")
                    return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": raw}]}}]})
                self.assertEqual(request.headers["authorization"], "Bearer fixture")
                if route == "auto":
                    self.assertEqual(json.loads(request.content)["provider"]["max_price"], {"prompt": 0, "completion": 0})
                return httpx.Response(200, json={"choices": [{"message": {"content": raw}}]})

            config = brief({"topic": "Солнечная система", "type": "test", "count": 3, "model": route})
            with self.subTest(model=route), patch.dict(os.environ, {provider.secret: "fixture"}):
                result = generate(config, lambda **kwargs: httpx.Client(transport=httpx.MockTransport(upstream), **kwargs))
                self.assertEqual(len(calls), 1)
                self.assertEqual(result["photos"]["photosAdded"], 0)
                self.assertEqual(len(result["draft"]["questions"]), 3)
                question = result["draft"]["questions"][0]
                self.assertEqual(question["correct"], question["items"][0]["id"])
