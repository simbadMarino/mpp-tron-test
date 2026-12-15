# Client signs a challenge whose request carries a duplicate `expires`

**Requirements not met:** SYS-201 (also SYS-106)
**Test case:** TC-ST-013 variant H
**Severity:** Minor: the client always uses the `expires` auth-param for its deadlines, so the duplicate has no
effect on what is signed; but the client accepts a request a conforming server must never issue.

## Summary
The charge request object must not carry its own expiry: expiry travels only in the `expires` auth-param of
the challenge. When a challenge's decoded `request` contains an `expires` field as well, the SDK client
accepts it and signs a credential instead of refusing the challenge.

## Requirements
- **SYS-201:** amount, currency and recipient are present in the required format; the client rejects
  requests that violate this. The charge request object MUST omit any duplicate expiry value; challenge
  expiry travels only in the `expires` auth-param (SYS-106).

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-013 variant H"
```
1. Server (simulated node) issues a valid transaction challenge.
2. The test builds the same challenge with `expires` added inside the request JSON (same value as the
   auth-param), signs it with the server secret so the HMAC is valid, and gives it to the SDK client.

## Expected
The client refuses the challenge with an error; nothing is signed or broadcast.

## Actual
The client creates a transaction credential (one signature).

## Cause
`src/client/Charge.ts:36` parses the request with `C.RequestSchema.parse(challenge.request)`. `RequestSchema`
(`src/protocol/Charge.ts:28`) is a `z.object`, which strips keys it does not define, so `expires` is removed
before any check runs and is never seen.

## Suggested fix
Before parsing, reject a request that has an own `expires` property, for example:
```ts
if (Object.hasOwn(challenge.request, 'expires')) throw new Error('Charge request must not carry expires.')
```
Keep ignoring other unknown fields: the client must still accept unknown request fields in general
(SYS-110, checked by TC-ST-007), so making the whole schema strict would be wrong.

## Notes
- The server side is correct: the requests it issues never contain `expires` (TC-ST-013 variant A passes).
- The other malformed requests in TC-ST-013 (decimal, signed, exponent and plus-signed amounts; missing
  currency or recipient) are refused without signing.
