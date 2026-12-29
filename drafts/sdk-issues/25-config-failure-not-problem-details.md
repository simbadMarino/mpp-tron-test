# A failed configuration check is answered with plain JSON instead of Problem Details

**SDK under test:** git aziz1975/tron-mpp-sdk@5c08a03874e513ee54db692d71d1282a0ac7a9eb (version 0.1.0, synced 2026-12-18T21:12:30.022Z)
**Requirements not met:** SYS-602, SYS-701 (SHOULD)
**Test case:** TC-ST-026 variant M
**Severity:** Minor: the status is right and no challenge or receipt is sent; only the error body is wrong, and
only when the application serves requests without awaiting `chargeMethod.ready`.

## Summary
When the startup check behind `chargeMethod.ready` fails and the application is already serving requests, the
paid route answers 500 with `{"error":"Charge configuration failed."}` as `application/json`. Payment errors
should be Problem Details. This is a regression: 7de840ab2d46fd9a12db48450ac4c31db53627c1 answered the same case with
`application/problem+json`.

## Requirements
- **SYS-602:** Payment-Receipt never appears on a non-2xx response; failures are expressed only through
  status codes and Problem Details.
- **SYS-701:** payment errors SHOULD include an RFC 9457 `application/problem+json` body; an unexpected
  internal payment-processing failure is 500 `internal-payment-error`.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-026 variant M"
```
1. Create `tron.charge(...)` with a transport whose `checkNetwork()` rejects (simulated node outage).
2. Start serving without awaiting `chargeMethod.ready`.
3. Request the paid resource without a credential.

## Expected
500 with no challenge and no Payment-Receipt, and an `application/problem+json` body with `type`
(`https://paymentauth.org/problems/internal-payment-error`), `title` and `status`.

## Actual
- 500, no challenge, no Payment-Receipt (correct).
- Content type `application/json`, body `{"error":"Charge configuration failed."}`.

## Cause
`respondChallenge` in `src/server/Challenges.ts:103`, added in a43c8c5ce6dbc211c69a09bbb680e71e2e2921a5, returns its own JSON response before
the payment error reaches mppx, which would render it as Problem Details.

## Suggested fix
Keep the early return, so that no challenge is issued, but build the body as Problem Details, as line 99 of
the same file already does for a credential-header error:
`Response.json(new Errors.InternalPaymentError().toProblemDetails(), { status: 500, headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' } })`.

## Notes
- An application that awaits `ready` before listening, as the README shows, never reaches this response.
- Removing the early return is not a good fix: 7de840ab2d46fd9a12db48450ac4c31db53627c1 sent Problem Details, but its 500 also carried a
  `WWW-Authenticate` challenge from a server whose configuration had not been verified (SYS-008).
- From reading the code, not tested: three other responses in the same function also use plain
  `{ error }` JSON: no payment resources (503, line 104), a challenge expiry that is not in the future (500,
  line 106) and challenge capacity reached (503, line 107).
