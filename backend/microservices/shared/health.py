from fastapi import APIRouter, HTTPException


def create_health_router(database, service_name: str) -> APIRouter:
    router = APIRouter(tags=["health"])

    @router.get("/health/live")
    async def health_live():
        return {"status": "ok", "service": service_name}

    @router.get("/health/ready")
    async def health_ready():
        try:
            await database.fetch_one("SELECT 1")
            return {"status": "ready", "service": service_name}
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Database unavailable: {exc}")

    return router
