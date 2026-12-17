# A credential type the challenge does not accept is reported as `verification-failed` instead of `invalid-payload`

**Requirements not met:** SYS-701 (charge problem-type table), SYS-401
**Test cases:** TC-ST-022 variants B, D, G, J and K
**Severity:** Minor: the credential is rejected and nothing is broadcast; only the problem type is wrong.

## Summary
When `payload.type` is not accepted for the challenge, the server answers 402 with problem type
`verification-failed`. This happens in two cases: the type is not in the challenge's credentialTypes,
or the challenge has splits and the type is not permit2. The SYS-701 table maps both to `invalid-payload`.
`verification-failed` is for an invalid proof or a transfer mismatch, which the server has not
examined at that point.

## Requirements
- **SYS-701 table:** "Well-formed envelope with a payload that fails its wire schema, or a payload.type
  not accepted for the challenge (e.g. not permit2 for splits, SYS-212)": 402, `invalid-payload`.
- **SYS-401:** checking that payload.type is accepted for the challenge, and rejecting a splits challenge
  unless payload.type is permit2, are common steps that come before type-specific verification.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-022 variant [BDGJK]"
```
- **B:** a hash credential sent against a challenge whose credentialTypes are ["transaction"].
- **D:** a valid transaction credential for a challenge with one split. The route offers
  credentialTypes ["permit2", "transaction"]; the SDK accepts this route configuration.
- **G:** as D, with the transfer going to another address. Shows that the splits rule decides before
  transaction verification.
- **J:** as B, but against a challenge that was just paid with a valid transaction credential. Shows
  that the type step decides before replay.
- **K:** a hash credential for the splits challenge of D, whose credentialTypes do not include hash.
  Shows that the type step decides before the splits step.

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/invalid-payload`,
no Payment-Receipt; no transaction inspection, simulation or broadcast.

## Actual
- 402 with a fresh challenge, no receipt, and no type-specific work (all correct).
- Problem type is `https://paymentauth.org/problems/verification-failed`. The details are
  "Payment verification failed: Credential type was not advertised." (B, J, K) and "Payment verification
  failed: Splits require Permit2." (D, G).

## Cause
`C.assertType` (`src/protocol/Charge.ts:72-73`, called at `src/server/Charge.ts:208`) throws a plain
`Error`. The catch-all in `preflight` turns every non-payment error into `VerificationFailedError`
(`src/server/Charge.ts:323`).

## Suggested fix
In the server path, throw `Errors.InvalidPayloadError` (mppx) for the two `assertType` failures,
keeping the reason text. The client uses the same function and can keep a plain error.

## Notes
- Related to issue 15: the SDK maps other payload errors to the wrong problem type as well.
- The SDK lets a route offer splits with credentialTypes that include non-permit2 types (D's server).
  The request schema requires only that permit2 be among them. Such a route advertises types the server
  will always reject. A startup check that a splits route offers only permit2 would avoid this.
