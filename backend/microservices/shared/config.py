import os
from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class ServiceConfig:
    app_env: str
    database_url: str
    jwt_secret_key: str
    jwt_algorithm: str
    jwt_expire_minutes: int
    password_pepper: str
    kafka_bootstrap_servers: str
    allowed_origins: List[str]
    expose_docs: bool


def _is_placeholder(value: str) -> bool:
    return not value or value.startswith("CHANGE_ME")


def load_config(*, require_pepper: bool = False) -> ServiceConfig:
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    database_url = os.getenv("DATABASE_URL", "").strip()
    jwt_secret = os.getenv("JWT_SECRET_KEY", "").strip()
    jwt_algorithm = os.getenv("JWT_ALGORITHM", "HS256").strip()
    jwt_expire = int(os.getenv("JWT_ACCESS_TOKEN_EXPIRE_MINUTES", "60"))
    pepper = os.getenv("PASSWORD_PEPPER", "").strip()
    kafka_servers = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "").strip()
    origins_raw = os.getenv("ALLOWED_ORIGINS", "http://localhost,http://127.0.0.1")
    allowed_origins = [o.strip() for o in origins_raw.split(",") if o.strip()]

    if app_env == "production":
        if _is_placeholder(database_url):
            raise RuntimeError("DATABASE_URL must be configured in production")
        if _is_placeholder(jwt_secret) or len(jwt_secret) < 16:
            raise RuntimeError("JWT_SECRET_KEY must be set (>= 16 chars) in production")
        if require_pepper and _is_placeholder(pepper):
            raise RuntimeError("PASSWORD_PEPPER must be configured in production")
    else:
        if not database_url:
            database_url = "postgresql+asyncpg://crm_user:dev_password@localhost:5432/crm_db"
        if not jwt_secret:
            jwt_secret = "dev-only-jwt-secret-key-not-for-prod"

    if jwt_algorithm.lower() == "none":
        raise RuntimeError("JWT algorithm 'none' is forbidden")

    return ServiceConfig(
        app_env=app_env,
        database_url=database_url,
        jwt_secret_key=jwt_secret,
        jwt_algorithm=jwt_algorithm,
        jwt_expire_minutes=jwt_expire,
        password_pepper=pepper,
        kafka_bootstrap_servers=kafka_servers,
        allowed_origins=allowed_origins,
        expose_docs=(app_env != "production"),
    )
