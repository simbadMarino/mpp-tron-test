# Server rejects a credential whose echoed `description` differs

**Requirements not met:** SYS-109
**Test case:** TC-ST-006 variant I
**Severity:** Minor: clients normally echo the challenge unchanged, but a client or intermediary that drops or
normalizes the display-only `description` cannot pay.

## Summary
The challenge id (HMAC) correctly excludes `description` (TC-ST-005 passes). But the SDK's stateful check of
issued challenges compares the whole serialized echoed challenge, `description` included, so a credential
whose only change is the top-level `description` is rejected as an invalid challenge.

## Requirements
- **SYS-109:** the top-level description auth-param is display-only and excluded from challenge binding.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-006 variant I"
```
1. Server with the transaction credential (simulated node); request the resource and get the challenge.
2. Client creates a valid credential; change only `challenge.description` in it.
3. Send it in `Authorization`.

## Expected
200 with a Payment-Receipt with status "success"; broadcast once.

## Actual
402 `invalid-challenge`, detail "Challenge … is invalid: Challenge unknown, expired, or auth-params differ.";
nothing broadcast.

## Cause
`src/server/Challenges.ts:56` `checkIssuedChallenge` compares `Challenge.serialize(challenge)` with the stored
serialized challenge; the serialization includes `description`. Called from `src/server/Charge.ts:200`.

## Suggested fix
Compare only the bound fields (id, realm, method, intent, request, expires, digest, header, opaque), or
serialize without `description` for the comparison.

## Notes
- Unknown auth-params added to the echoed challenge are accepted (TC-ST-006 variant J): the parser drops
  them before the comparison.
