from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional

import bcrypt
from fastapi import Header, HTTPException
from jose import JWTError, jwt


@dataclass
class CurrentUser:
    user_id: str
    email: str
    full_name: str
    token_version: int = 1
    permissions: Dict[str, bool] = field(default_factory=dict)
    role_ids: List[str] = field(default_factory=list)
    department_ids: List[str] = field(default_factory=list)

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


def merge_permissions(role_permissions_list: Iterable[Dict[str, Any]]) -> Dict[str, bool]:
    """Сложение разрешений нескольких ролей пользователя по логическому ИЛИ (OR)."""
    merged: Dict[str, bool] = {}
    for perms in role_permissions_list:
        if not isinstance(perms, dict):
            continue
        for key, value in perms.items():
            if value is True:
                merged[key] = True
            elif key not in merged:
                merged[key] = False
    return merged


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
):
    """Создаёт FastAPI-зависимость проверки JWT-токена для микросервисов."""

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
