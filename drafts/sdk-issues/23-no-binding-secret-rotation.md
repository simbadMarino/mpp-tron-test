# The challenge-binding secret cannot be rotated without rejecting challenges already issued

**Requirements not met:** SYS-803 (rotation clause)
**Test case:** TC-ST-031 variant B
**Severity:** Minor: a rotation makes every client holding a live challenge fail once and ask again; no funds
move. It does push operators to rotate rarely.

## Summary
mppx's server takes a single `secretKey`. After the server is restarted with a new secret, a credential for
a challenge issued under the previous secret is rejected as `invalid-challenge`, even though the challenge has
not expired. SYS-803 requires such challenges to keep verifying until they expire.

## Requirements
- **SYS-803:** the binding secret stays server-side and is never disclosed or logged; after rotation,
  challenges issued under the previous secret keep verifying until they expire.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-031"
```
1. Server with secret S1 and a store; the client requests challenge C1.
2. The server is restarted with secret S2 on the same store and realm.
3. The client sends a valid credential for C1 before C1 expires.

## Expected
200 with a Payment-Receipt.

## Actual
402, problem type `invalid-challenge`, detail "Challenge ... is invalid: challenge was not issued by this
server." Variant C (a challenge issued under S2 on the same server) is paid (correct), and S1 appeared in no
response or log (variant A, correct).

## Cause
mppx 0.15.0, a dependency of the SDK: `Mppx.create` reads one `secretKey`
(`dist/server/Mppx.js:62`) and checks the challenge HMAC with it only. There is no setting for previous
secrets.

## Suggested fix
Accept a list of secrets, for example `secretKey: [current, ...previous]`: issue challenges with the first
one and accept an HMAC made with any of them. The application drops a previous secret once the longest
challenge lifetime has passed.

## Notes
- Until then, an application can rotate without failures only by running the old and new servers side by
  side until the old challenges expire, or by rotating when no challenges are live.
