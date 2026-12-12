# Qvorika — аудит и план стабилизации

Дата аудита: 2026-12-13
Исходная ветка: main
Рабочая ветка: rewrite/audit-and-stabilization

## Принцип работ

Сохранять текущий пользовательский интерфейс, URL, форматы данных и поведение функций. Не удалять таблицы, аккаунты, формы, попытки, результаты, коды доступа или историю модерации. Не применять destructive SQL к рабочей базе. Все изменения проверять в отдельной ветке и сначала на Preview.

## Подтверждённая архитектура

- Frontend: React 19, TypeScript, Vite 7, Tailwind 4.
- Backend: FastAPI, Python 3.12, Psycopg 3 + psycopg_pool.
- Database: PostgreSQL 17 + pgvector.
- Основные модули: backend/accounts.py, forms_api.py, take_api.py, staff_api.py, domain.py.
- Клиентские страницы: Landing, Catalog, TakePage, AccountPages, AuthorPages, StaffPage.
- Существующие проверки: backend/test_http.py, backend/test_migration.py. Интеграционные тесты требуют отдельной изолированной PostgreSQL с pgvector и QVORIKA_TEST_DATABASE=1.

## Найденные зоны риска (требуют проверки)

1. Vercel bootstrap: корневой index.py содержит fallback-приложение при ошибке импорта backend.main. Это маскирует первопричину 500 для посетителя; диагностировать нужно по безопасным логам/типу исключения, не выводя секреты.
2. Жизненный цикл БД: backend.main lifespan открывает и закрывает глобальные ConnectionPool, а также выполняет backend/schema.sql при старте. Нужно проверить совместимость с моделью исполнения FastAPI на Vercel, повторные cold start и concurrent requests.
3. Схема: schema.sql содержит CREATE/ALTER и изменения ограничений/индексов. Проверить идемпотентность и влияние на рабочие данные; не запускать destructive части в production до ревью.
4. Supabase security: RLS включён ранее на десяти таблицах. Проверить политики и роли; API использует прямое подключение к PostgreSQL, не отключать RLS вслепую.
5. Python packaging и Vercel build: проверить корневые requirements.txt, api/requirements.txt, .python-version, vercel.json и фактическую конфигурацию проекта Vercel в связке с root index.py.
6. Frontend API helper: api() всегда ожидает JSON; проверить обработку non-JSON ответов, network failures, abort timeout и доступность сессии.
7. Test runner: документированная команда — python -m unittest backend.test_http. Отдельно проверить shared unit tests и не запускать интеграционные тесты против production.

## Приоритетный план

P0 — получить диагностируемый и повторяемый запуск:
- проверить deployment build/runtime logs и HTTP ответы;
- установить первопричину 500;
- закрепить один корректный ASGI entrypoint и Python dependency install;
- добавить health/readiness endpoints без раскрытия конфигурации;
- проверить DATABASE_URL на наличие/формат, не читать и не выводить секрет.

P1 — сохранить поведение:
- unit tests для доменных правил, валидации, доступа, оценивания, сессий;
- integration tests на отдельной БД: регистрация/вход, создание/публикация формы, приватный код, прохождение, черновик, сдача, результаты, staff authorization;
- regression tests для старых ссылок и данных.

P2 — стабилизировать интерфейс:
- единый API error boundary и понятные состояния загрузки/повторного запроса;
- проверка маршрутов, форм, таймеров, автосохранения, мобильного layout;
- не менять визуальный стиль без необходимости.

P3 — релиз:
- Preview deployment;
- smoke tests для /, /api/health, /api/session, /api/catalog;
- production promotion только после зелёных проверок и сохранения текущего production deployment как rollback.

## Критерии готовности

- Главная страница возвращает HTTP 200.
- /api/health сообщает database=ready только после реальной проверки подключения.
- API session и catalog возвращают ожидаемый JSON.
- Регистрация, вход, создание формы, публикация, доступ по ссылке/коду, прохождение и результаты проходят интеграционные тесты.
- Существующие данные и ссылки сохранены.
- Preview и production deployments проверены; ошибки runtime отсутствуют.
