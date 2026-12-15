import asyncio
import sys
from pathlib import Path
from unittest.mock import MagicMock
from urllib.parse import parse_qs

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from microservices.auth_service import invite_delivery


def test_email_sends_the_activation_link_via_smtp(monkeypatch):
    monkeypatch.setenv("INVITE_SMTP_HOST", "smtp.test")
    monkeypatch.setenv("INVITE_SMTP_PORT", "587")
    monkeypatch.setenv("INVITE_SMTP_FROM", "crm@example.test")
    monkeypatch.setenv("INVITE_SMTP_USER", "crm")
    monkeypatch.setenv("INVITE_SMTP_PASSWORD", "test-password")
    monkeypatch.setenv("INVITE_SMTP_SECURITY", "starttls")
    smtp = MagicMock()
    client = smtp.return_value
    client.send_message.return_value = {}
    monkeypatch.setattr(invite_delivery.smtplib, "SMTP", smtp)

    url = "https://crm.example.test/invite/test-token"
    status = asyncio.run(invite_delivery.deliver_invite("email", "employee@example.test", url, 72))
    assert status == "sent"
    smtp.assert_called_once_with("smtp.test", 587, timeout=8)
    client.starttls.assert_called_once()
    client.login.assert_called_once_with("crm", "test-password")
    message = client.send_message.call_args.args[0]
    assert message["To"] == "employee@example.test"
    assert url in message.get_content()


@pytest.mark.parametrize("recipient_code, expected", [(100, "sent"), (202, "failed")])
def test_sms_uses_the_status_for_the_recipient(monkeypatch, recipient_code, expected):
    monkeypatch.setenv("INVITE_SMS_RU_API_ID", "test-key")
    monkeypatch.delenv("INVITE_SMS_RU_FROM", raising=False)
    url = "https://crm.example.test/invite/test-token"

    def respond(request):
        assert request.method == "POST"
        assert str(request.url) == invite_delivery.SMS_RU_URL
        fields = parse_qs(request.content.decode())
        assert fields == {
            "api_id": ["test-key"], "to": ["15550101010"], "msg": [f"CRM-System {url}"], "json": ["1"],
        }
        return httpx.Response(200, json={"status_code": 100, "sms": {"15550101010": {"status_code": recipient_code}}})

    client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
    monkeypatch.setattr(invite_delivery.httpx, "AsyncClient", lambda **_kwargs: client)
    assert asyncio.run(invite_delivery.deliver_invite("sms", "+15550101010", url, 72)) == expected


def test_manual_link_and_unconfigured_delivery(monkeypatch):
    monkeypatch.setenv("CRM_PUBLIC_URL", "https://crm.example.test/")
    monkeypatch.delenv("INVITE_SMS_RU_API_ID", raising=False)
    invite_url = invite_delivery.public_invite_url("/invite/test-token")
    assert invite_url == "https://crm.example.test/invite/test-token"
    assert asyncio.run(invite_delivery.deliver_invite("link", "", None, 72)) == "link"
    assert asyncio.run(invite_delivery.deliver_invite("sms", "+15550101010", invite_url, 72)) == "unavailable"
