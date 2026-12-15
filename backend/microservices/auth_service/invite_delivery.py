import asyncio
import os
import smtplib
import ssl
from email.message import EmailMessage
from typing import Literal
from urllib.parse import urlsplit

import httpx

DeliveryChannel = Literal["link", "email", "sms"]
DeliveryStatus = Literal["link", "sent", "unavailable", "failed"]
SMS_RU_URL = "https://sms.ru/sms/send"


def public_invite_url(path: str) -> str | None:
    origin = os.getenv("CRM_PUBLIC_URL", "").strip().rstrip("/")
    try:
        parsed = urlsplit(origin)
        if (
            parsed.scheme in ("http", "https") and parsed.hostname
            and parsed.username is None and parsed.port != 0
            and not (parsed.path or parsed.query or parsed.fragment)
        ):
            return origin + path
    except ValueError:
        pass
    return None


def send_email(recipient: str, url: str, expires_hours: int) -> bool | None:
    host = os.getenv("INVITE_SMTP_HOST", "").strip()
    sender = os.getenv("INVITE_SMTP_FROM", "").strip()
    security = os.getenv("INVITE_SMTP_SECURITY", "starttls").strip().lower()
    username = os.getenv("INVITE_SMTP_USER", "")
    password = os.getenv("INVITE_SMTP_PASSWORD", "")
    if not host or not sender:
        return None
    if security not in ("starttls", "tls", "plain"):
        return False

    port = int(os.getenv("INVITE_SMTP_PORT") or (465 if security == "tls" else 587))
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = "Приглашение в CRM"
    message.set_content(
        "Вас пригласили в CRM. Откройте ссылку, чтобы создать учётную запись.\n\n"
        f"{url}\n\n"
        f"Ссылка действует {expires_hours} ч. и доступна для однократной активации.\n"
    )
    context = ssl.create_default_context()
    if security == "tls":
        client = smtplib.SMTP_SSL(host, port, timeout=8, context=context)
    else:
        client = smtplib.SMTP(host, port, timeout=8)
    with client:
        if security == "starttls":
            client.starttls(context=context)
        if username:
            client.login(username, password)
        return not client.send_message(message)


async def send_sms(recipient: str, url: str) -> bool | None:
    api_id = os.getenv("INVITE_SMS_RU_API_ID", "").strip()
    if not api_id:
        return None
    phone = recipient.removeprefix("+")
    fields = {"api_id": api_id, "to": phone, "msg": f"CRM-System {url}", "json": "1"}
    sender = os.getenv("INVITE_SMS_RU_FROM", "").strip()
    if sender:
        fields["from"] = sender
    async with httpx.AsyncClient(timeout=8) as client:
        response = await client.post(SMS_RU_URL, data=fields)
        response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict):
        return False
    sms = result.get("sms")
    delivery = sms.get(phone) if isinstance(sms, dict) else None
    return result.get("status_code") == 100 and isinstance(delivery, dict) and delivery.get("status_code") == 100


async def deliver_invite(
    channel: DeliveryChannel, destination: str, url: str | None, expires_hours: int,
) -> DeliveryStatus:
    if channel == "link":
        return "link"
    if not url:
        return "unavailable"
    try:
        delivered = (
            await asyncio.to_thread(send_email, destination, url, expires_hours)
            if channel == "email"
            else await send_sms(destination, url)
        )
        if delivered is None:
            return "unavailable"
        return "sent" if delivered else "failed"
    except (OSError, smtplib.SMTPException, httpx.HTTPError, ValueError):
        return "failed"
