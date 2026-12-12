FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY frontend/package.json ./frontend/
RUN npm --prefix frontend install
COPY frontend ./frontend
COPY public ./public
RUN npm --prefix frontend run build

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY backend/requirements.txt ./backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend ./backend
COPY public ./public
COPY --from=build /app/frontend/dist ./frontend/dist
RUN useradd --create-home --uid 10001 web
USER web
EXPOSE 8000
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
