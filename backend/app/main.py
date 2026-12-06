from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.dependencies import lifespan
from app.private_api import PrivateAPIAuth
from app.routers import (
    individuals, places, migration, graph, evidence, assistant,
    timeline, pedigree, stats, research_priority, quality, research, webtrees,
)

app = FastAPI(
    title="Roots Graph API",
    description="Evidence-first genealogy research platform",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(PrivateAPIAuth, token=settings.api_auth_token, required=settings.require_api_auth)

app.include_router(individuals.router)
app.include_router(places.router)
app.include_router(migration.router)
app.include_router(graph.router)
app.include_router(evidence.router)
app.include_router(assistant.router)
app.include_router(timeline.router)
app.include_router(pedigree.router)
app.include_router(stats.router)
app.include_router(research_priority.router)
app.include_router(quality.router)
app.include_router(research.router)
app.include_router(webtrees.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "version": "0.1.0"}


@app.get("/healthz", include_in_schema=False)
def liveness_check():
    return {"status": "ok"}
