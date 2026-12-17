# Expired transaction or permit is reported as `verification-failed` instead of `payment-expired`

**Requirements not met:** SYS-701 (charge problem-type table); affects SYS-402 and SYS-404
**Test cases:** TC-ST-023 variant L, TC-ST-024 variant E
**Severity:** Minor: the credential is rejected and nothing is broadcast; only the problem type is wrong,
so a client cannot tell that signing again would succeed.

## Summary
A transaction credential whose expiration has passed, or a permit2 credential whose deadline has passed,
is rejected with problem type `verification-failed`. The SYS-701 table maps an expired signed payment
authorization to `payment-expired`.

## Requirements
- **SYS-701 table:** "Expired challenge or signed payment authorization": 402, `payment-expired`.
- **SYS-402 / SYS-404:** the transaction expiration and the permit deadline must still be valid.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-023 variant L|TC-ST-024 variant E"
```
- **TC-ST-023 L:** a transaction credential whose expiration is one second in the past, signed by the payer.
- **TC-ST-024 E:** a permit2 credential whose deadline is one minute in the past, signed again by the payer.

The challenge itself is still valid in both cases.

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/payment-expired`,
no Payment-Receipt, nothing broadcast.

## Actual
- 402, fresh challenge, no receipt, nothing broadcast (correct).
- Problem type is `verification-failed`. The details are "Invalid or expired token transfer transaction."
  (L) and "Permit expired." (E).

## Cause
- **Transaction:** `inspectTransaction` checks call_value, token value, expiration and fee_limit in one
  condition and throws one `VerificationFailedError` (`src/tronweb/Transport.ts:185-187`).
- **Permit2:** `validatePayload` throws a plain `Error` (`src/protocol/Charge.ts:114`); `preflight` maps it
  to `verification-failed` (`src/server/Charge.ts:323`).

## Suggested fix
Split the expiration test out of the combined condition and throw mppx's `PaymentExpiredError` for an
expired transaction or permit deadline. Keep `verification-failed` for call_value, token value and
fee_limit (TC-ST-023 E and F, which pass).
