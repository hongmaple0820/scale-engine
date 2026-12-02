import hashlib
import hmac
import unittest
from decimal import Decimal

from app.billing import IdempotencyStore, round_currency_cents, verify_webhook_signature


class BillingServiceTests(unittest.TestCase):
    def test_decimal_rounding_precision(self) -> None:
        self.assertEqual(round_currency_cents("12.345"), Decimal("12.35"))
        self.assertEqual(round_currency_cents(Decimal("10.004")), Decimal("10.00"))
        with self.assertRaises(ValueError):
            round_currency_cents(Decimal("NaN"))

    def test_idempotency_expiry(self) -> None:
        store = IdempotencyStore()
        store.record("req-100", 201, "sha256:abc", now_ts=1000, ttl_seconds=60)
        self.assertIsNotNone(store.lookup("req-100", now_ts=1059))
        self.assertIsNone(store.lookup("req-100", now_ts=1060))

    def test_webhook_constant_time_verify(self) -> None:
        key = b"fixture-signing-material"
        body = b'{"event":"invoice.paid"}'
        sig = hmac.new(key, body, hashlib.sha256).hexdigest()
        self.assertTrue(verify_webhook_signature(key, body, sig))
        self.assertFalse(verify_webhook_signature(key, body, "0" * 64))


if __name__ == "__main__":
    unittest.main()
