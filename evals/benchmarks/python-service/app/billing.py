from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP


def round_currency_cents(amount: Decimal | str | int) -> Decimal:
    """Round a monetary amount to 2 decimal places using banker-safe half-up rules."""
    value = amount if isinstance(amount, Decimal) else Decimal(str(amount))
    if not value.is_finite():
        raise ValueError("Amount must be finite")
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


@dataclass
class IdempotencyEntry:
    status_code: int
    payload_digest: str
    expires_at: int


class IdempotencyStore:
    """In-memory bounded idempotency store with deterministic TTL expiration."""

    def __init__(self) -> None:
        self._entries: dict[str, IdempotencyEntry] = {}

    def record(self, key: str, status_code: int, payload_digest: str, now_ts: int, ttl_seconds: int) -> None:
        normalized = key.strip()
        if not normalized or len(normalized) > 128:
            raise ValueError("Invalid idempotency key")
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive")
        self._entries[normalized] = IdempotencyEntry(
            status_code=status_code,
            payload_digest=payload_digest,
            expires_at=now_ts + ttl_seconds,
        )

    def lookup(self, key: str, now_ts: int) -> IdempotencyEntry | None:
        entry = self._entries.get(key.strip())
        if entry is None:
            return None
        if now_ts >= entry.expires_at:
            self._entries.pop(key.strip(), None)
            return None
        return entry


def verify_webhook_signature(signing_key: bytes, body: bytes, provided_hex: str) -> bool:
    """Verify HMAC-SHA256 webhook signature using constant-time comparison."""
    if not signing_key or not provided_hex:
        return False
    expected = hmac.new(signing_key, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, provided_hex.strip().lower())
