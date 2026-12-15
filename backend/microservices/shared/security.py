import os
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional, Set

import bcrypt
import httpx
from fastapi import Header, HTTPException
from jose import JWTError, jwt


from microservices.shared.domain_logic import expand_permissions, merge_permissions  # noqa: F401


@dataclass
class CurrentUser:
    user_id: str
    email: str
    full_name: str
    token_version: int = 1
    permissions: Dict[str, bool] = field(default_factory=dict)
    role_ids: List[str] = field(default_factory=list)
    department_ids: List[str] = field(default_factory=list)
    own_department_ids: Set[str] = field(default_factory=set)
    subdepartment_ids: Set[str] = field(default_factory=set)
    own_department_user_ids: Set[str] = field(default_factory=set)
    subdepartment_user_ids: Set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.permissions = expand_permissions(self.permissions)
        if not self.own_department_ids and self.department_ids:
            self.own_department_ids = set(self.department_ids)
        if not self.own_department_user_ids and self.user_id:
            self.own_department_user_ids = {self.user_id}

    def can(self, permission: str) -> bool:
        if self.permissions.get("*"):
            return True
        return bool(self.permissions.get(permission, False))


def hash_password(plain_password: str, pepper: str = "") -> str:
    peppered = (plain_password + pepper).encode("utf-8")
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(peppered, salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str, pepper: str = "") -> bool:
    if not hashed_password:
        return False
    peppered = (plain_password + pepper).encode("utf-8")
    try:
        return bcrypt.checkpw(peppered, hashed_password.encode("utf-8"))
    except Exception:
        return False


from microservices.shared.domain_logic import merge_permissions  # noqa: F401


def create_access_token(
    *,
    user_id: str,
    email: str,
    full_name: str,
    token_version: int,
    permissions: Dict[str, bool],
    role_ids: List[str],
    department_ids: List[str],
    secret_key: str,
    algorithm: str = "HS256",
    expires_minutes: int = 60,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "email": email,
        "name": full_name,
        "tv": int(token_version),
        "perms": permissions,
        "roles": role_ids,
        "depts": department_ids,
        "iat": now,
        "exp": now + timedelta(minutes=expires_minutes),
    }
    return jwt.encode(payload, secret_key, algorithm=algorithm)


def decode_access_token(token: str, secret_key: str, algorithm: str = "HS256") -> Optional[Dict[str, Any]]:
    try:
        return jwt.decode(token, secret_key, algorithms=[algorithm])
    except JWTError:
        return None


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1]


def make_auth_dependency(
    secret_key: str,
    algorithm: str = "HS256",
    verify_user_hook: Optional[Callable[[Dict[str, Any]], Any]] = None,
    auth_service_url: Optional[str] = None,
):
    """Создаёт FastAPI-зависимость проверки JWT-токена для микросервисов."""
    resolved_auth_url = (
        auth_service_url if auth_service_url is not None else os.getenv("AUTH_SERVICE_URL", "")
    ).strip().rstrip("/")

    async def get_current_user(authorization: Optional[str] = Header(None)) -> CurrentUser:
        token = extract_bearer_token(authorization)
        if not token:
            raise HTTPException(status_code=401, detail="Требуется авторизация")

        payload = decode_access_token(token, secret_key, algorithm)
        if not payload or not payload.get("sub"):
            raise HTTPException(status_code=401, detail="Недействительный или просроченный токен")

        if verify_user_hook is not None:
            verified = await verify_user_hook(payload)
            if verified is None:
                raise HTTPException(status_code=401, detail="Сессия недействительна")
            return verified

        if resolved_auth_url:
            try:
                async with httpx.AsyncClient(timeout=3.0) as client:
                    resp = await client.get(
                        f"{resolved_auth_url}/api/org/scope",
                        headers={"Authorization": f"Bearer {token}"},
                    )
            except httpx.HTTPError:
                raise HTTPException(status_code=503, detail="Сервис авторизации временно недоступен")
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Сессия недействительна")
            if resp.status_code >= 400:
                raise HTTPException(status_code=502, detail="Ошибка проверки прав пользователя")
            scope_data = resp.json()
            live = scope_data.get("user") or {}
            return CurrentUser(
                user_id=str(live.get("user_id") or payload["sub"]),
                email=str(live.get("email") or payload.get("email", "")),
                full_name=str(live.get("full_name") or payload.get("name", "")),
                token_version=int(live.get("token_version", payload.get("tv", 1))),
                permissions=dict(live.get("permissions") or payload.get("perms") or {}),
                role_ids=list(live.get("role_ids") or payload.get("roles") or []),
                department_ids=list(live.get("department_ids") or payload.get("depts") or []),
                own_department_ids=set(scope_data.get("own_department_ids") or []),
                subdepartment_ids=set(scope_data.get("subdepartment_ids") or []),
                own_department_user_ids=set(scope_data.get("own_department_user_ids") or []),
                subdepartment_user_ids=set(scope_data.get("subdepartment_user_ids") or []),
            )

        return CurrentUser(
            user_id=str(payload["sub"]),
            email=str(payload.get("email", "")),
            full_name=str(payload.get("name", "")),
            token_version=int(payload.get("tv", 1)),
            permissions=dict(payload.get("perms") or {}),
            role_ids=list(payload.get("roles") or []),
            department_ids=list(payload.get("depts") or []),
        )

    return get_current_user


def require_permission(user: CurrentUser, permission: str) -> None:
    if not user.can(permission):
        raise HTTPException(status_code=403, detail=f"Недостаточно прав ({permission})")


def require_any_permission(user: CurrentUser, *permissions: str) -> None:
    if not any(user.can(permission) for permission in permissions):
        raise HTTPException(status_code=403, detail=f"Недостаточно прав ({', '.join(permissions)})")
