import asyncio
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional


def build_event_envelope(
    *,
    event_type: str,
    entity_type: str,
    entity_id: str,
    actor_id: Optional[str],
    payload: Dict[str, Any],
    event_version: int = 1,
) -> Dict[str, Any]:
    return {
        "event_id": str(uuid.uuid4()),
        "event_type": event_type,
        "event_version": event_version,
        "occurred_at": datetime.now(timezone.utc).isoformat(),
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "actor_id": str(actor_id) if actor_id else None,
        "payload": payload,
    }


class KafkaProducerClient:
    """Асинхронный продюсер событий Apache Kafka с безопасным стартом и остановкой."""

    def __init__(self, bootstrap_servers: str) -> None:
        self.bootstrap_servers = bootstrap_servers
        self._producer = None

    async def start(self) -> None:
        if not self.bootstrap_servers:
            return
        try:
            from aiokafka import AIOKafkaProducer

            self._producer = AIOKafkaProducer(
                bootstrap_servers=self.bootstrap_servers,
                value_serializer=lambda v: json.dumps(v, default=str).encode("utf-8"),
                request_timeout_ms=3000,
                retry_backoff_ms=200,
            )
            await self._producer.start()
        except Exception as exc:
            print(f"[Kafka] Producer startup skipped/failed: {exc}")
            self._producer = None

    async def stop(self) -> None:
        if self._producer is not None:
            await self._producer.stop()
            self._producer = None

    async def publish(self, topic: str, event: Dict[str, Any], key: Optional[str] = None) -> bool:
        if self._producer is None:
            return False
        try:
            key_bytes = key.encode("utf-8") if key else None
            await asyncio.wait_for(
                self._producer.send_and_wait(topic, value=event, key=key_bytes),
                timeout=2.5,
            )
            return True
        except Exception as exc:
            print(f"[Kafka] Failed to publish to {topic}: {exc}")
            return False
