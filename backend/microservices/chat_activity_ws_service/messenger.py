from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field

RoomKind = Literal["direct", "group"]


class RoomCreate(BaseModel):
    kind: RoomKind
    member_ids: list[UUID] = Field(min_length=1, max_length=100)
    name: str = Field(default="", max_length=120)


class RoomRead(BaseModel):
    message_id: UUID


async def list_rooms(database, user_id: str, kind: RoomKind | None) -> list[dict]:
    rows = await database.fetch_all(
        """
        SELECT c.chat_id::text AS chat_id, c.room_kind AS kind, c.name,
               ARRAY(SELECT m.user_id::text FROM activity_schema.chat_members m
                     WHERE m.chat_id = c.chat_id ORDER BY m.user_id) AS member_ids,
               last.body AS last_message, last.created_at AS last_message_at,
               (SELECT count(*) FROM activity_schema.notifications n
                WHERE n.user_id = mine.user_id AND n.kind = 'room_message' AND n.is_read = FALSE
                  AND n.payload ->> 'entity_id' = c.chat_id::text) AS unread_count
        FROM activity_schema.chat_members mine
        JOIN activity_schema.chats c USING (chat_id)
        LEFT JOIN LATERAL (
            SELECT left(body, 180) AS body, created_at
            FROM activity_schema.chat_messages
            WHERE chat_id = c.chat_id
            ORDER BY created_at DESC, message_id DESC LIMIT 1
        ) last ON TRUE
        WHERE mine.user_id = :uid AND c.room_kind IS NOT NULL
          AND (CAST(:kind AS text) IS NULL OR c.room_kind = :kind)
        ORDER BY COALESCE(last.created_at, c.created_at) DESC, c.chat_id
        """,
        {"uid": user_id, "kind": kind},
    )
    return [dict(row) for row in rows]


async def create_room(database, kind: RoomKind, name: str, member_ids: list[str]) -> str:
    # Уникальный ключ пары обеспечивает один диалог даже при одновременном создании с двух сторон.
    direct_key = ":".join(sorted(member_ids)) if kind == "direct" else None
    async with database.transaction():
        room = await database.fetch_one(
            """
            INSERT INTO activity_schema.chats (room_kind, name, direct_key)
            VALUES (:kind, :name, :direct_key)
            ON CONFLICT (direct_key) DO UPDATE SET direct_key = EXCLUDED.direct_key
            RETURNING chat_id
            """,
            {"kind": kind, "name": name if kind == "group" else None, "direct_key": direct_key},
        )
        chat_id = str(room["chat_id"])
        await database.execute_many(
            """
            INSERT INTO activity_schema.chat_members (chat_id, user_id)
            VALUES (:cid, :uid) ON CONFLICT DO NOTHING
            """,
            [{"cid": chat_id, "uid": user_id} for user_id in member_ids],
        )
    return chat_id


async def require_room(database, chat_id: str, user_id: str) -> dict:
    try:
        normalized_id = UUID(chat_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Диалог недоступен") from None
    row = await database.fetch_one(
        """
        SELECT c.room_kind, c.name, ARRAY(
            SELECT user_id::text FROM activity_schema.chat_members WHERE chat_id = c.chat_id
        ) AS member_ids
        FROM activity_schema.chats c
        JOIN activity_schema.chat_members m USING (chat_id)
        WHERE c.chat_id = :cid AND m.user_id = :uid AND c.room_kind IS NOT NULL
        """,
        {"cid": normalized_id, "uid": user_id},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Диалог недоступен")
    return dict(row)


async def mark_room_read(database, chat_id: UUID, user_id: str, message_id: UUID) -> bool:
    changed = await database.fetch_one(
        """
        WITH updated AS (
            UPDATE activity_schema.notifications
            SET is_read = TRUE
            WHERE user_id = :uid AND kind = 'room_message' AND is_read = FALSE
              AND payload ->> 'entity_id' = :room_key
              AND created_at <= (
                  SELECT created_at FROM activity_schema.chat_messages WHERE chat_id = :cid AND message_id = :mid
              )
            RETURNING notification_id
        )
        SELECT count(*) AS total FROM updated
        """,
        {"uid": user_id, "room_key": str(chat_id), "cid": chat_id, "mid": message_id},
    )
    return changed["total"] > 0
