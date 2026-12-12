"""Vercel FastAPI entry point for Qvorika."""

import logging

LOGGER = logging.getLogger("qvorika.bootstrap")

try:
    from backend.main import app
except Exception as error:
    LOGGER.exception("Qvorika FastAPI application could not be imported.")
    error_type = type(error).__name__

    from fastapi import FastAPI
    from fastapi.responses import JSONResponse

    app = FastAPI(title="Qvorika startup diagnostic")

    @app.get("/{path:path}")
    async def startup_diagnostic(path: str):
        return JSONResponse(
            {"error": "Qvorika application failed to load.", "error_type": error_type},
            status_code=500,
        )
