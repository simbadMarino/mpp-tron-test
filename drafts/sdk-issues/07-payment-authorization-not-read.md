# Server announces `Payment-Authorization` but reads the credential only from `Authorization`

**Requirements not met:** SYS-117 (also blocks the SYS-103 SHOULD to use Payment-Authorization when another mechanism uses Authorization)
**Test cases:** TC-ST-009 step 2; masks TC-ST-008 B (the client retries in the right field and is never accepted)
**Severity:** Major: with `requiresAuth`, a correct client can never pay, and a credential in the wrong field is settled.

## Summary
With `Mppx.create({ requiresAuth: true })` the server issues challenges with
`header="Payment-Authorization"`, but the TRON charge method's own transport reads the credential from
`Authorization` only. A credential sent in `Payment-Authorization`, as the challenge selects, is ignored
(402 `payment-required`); the same credential sent in `Authorization` is accepted and settled.

## Requirements
- **SYS-117:** the server emits no header value other than Payment-Authorization, and a credential arriving
  in a field other than the one the challenge selected does not satisfy the challenge.
- **SYS-103 (SHOULD):** when the other authentication mechanism uses Authorization, the server selects
  Payment-Authorization for Payment. With this bug that configuration cannot work.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-009"
```
1. Server with `requiresAuth: true` (transaction credential, simulated node).
2. Request the resource: the challenge has `header="Payment-Authorization"`.
3. Send a valid credential in `Payment-Authorization` → 402 `payment-required`.
4. Send the same kind of credential (fresh challenge) in `Authorization` → 200, receipt, broadcast once.

## Expected
- Step 3: accepted (200 with a receipt).
- Step 4: 402 with a fresh challenge and no receipt; nothing broadcast.

## Actual
- Step 3: 402 `payment-required`: the server did not see a credential. The mppx client retries
  (three times in TC-ST-008 B), each time correctly in `Payment-Authorization`, and is never accepted.
- Step 4: 200 with a Payment-Receipt; the transfer is broadcast and the handler runs.

## Cause
`src/server/Challenges.ts:37`: `challengeTransport` builds `Transport.http()` without passing
`requiresAuth`, and the charge method sets `transport: challengeTransport(...)`
(`src/server/Charge.ts:338`), which replaces the server transport that `Mppx.create` built with
`Transport.http({ requiresAuth })`. The plain HTTP transport's `getCredential` reads `Authorization`.

## Suggested fix
Pass the server's credential header (or `requiresAuth`) through to `challengeTransport` so its
`Transport.http` reads the selected field.
