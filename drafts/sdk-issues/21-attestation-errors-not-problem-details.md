# Failed request attestation is answered with plain text instead of Problem Details

**Requirements not met:** SYS-602
**Test case:** TC-ST-026 variants B and C
**Severity:** Minor: the status code is right and no receipt is sent; a client that reads the error body
as Problem Details cannot parse it.

## Summary
When the server uses mppx's request attestation (for example an API-key check) and the check fails, the
401 or 403 response has a `text/plain` body. SYS-602 says failures are expressed only through status codes
and Problem Details. Every other error the server returns is `application/problem+json`.

## Requirements
- **SYS-602:** Payment-Receipt never appears on a non-2xx response; failures are expressed only through
  status codes and Problem Details.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-026 variant (B|C)"
```
Server with the transaction credential (simulated node) and an `apiKey` attestation verifier:
- **B:** a valid Payment credential with a malformed API key (the verifier answers `invalid`);
- **C:** an API key the verifier recognizes but denies (the verifier answers `unverified`).

## Expected
401 (B) or 403 (C), no Payment-Receipt, a body of type `application/problem+json` with `type`, `title` and
`status`.

## Actual
- 401 (B) and 403 (C), no Payment-Receipt, nothing broadcast (correct).
- Content type `text/plain;charset=UTF-8`. The bodies are `Request attestation "apiKey" is invalid:
  malformed API key` (B) and `Request attestation "apiKey" could not be verified: denied by access policy` (C).

## Cause
mppx 0.15.0, a dependency of the SDK: the attestation gate builds plain-text responses
(`dist/server/Mppx.js:956` for 401, `dist/server/Mppx.js:961-965` for 403).

## Suggested fix
Build these responses as Problem Details (`application/problem+json`, with `type`, `title`, `status` and the
reason as `detail`), as mppx already does for its payment errors.

## Notes
- TC-ST-010 checks the status of these responses but not the body; it fails on a separate point (variant A:
  403 instead of 401 for a missing key, SYS-103 SHOULD), which is not reported.
- The same code produces the 403 for a missing key ("Request attestation ... is required."), so that case
  has a plain-text body too.
