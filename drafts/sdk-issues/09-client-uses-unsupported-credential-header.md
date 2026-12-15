# Client sends the credential in whatever header the challenge names

**Requirements not met:** SYS-116
**Test case:** TC-ST-008 variant C
**Severity:** Major: a server (or anything that can change the challenge) can make the client put the
Payment credential into an arbitrary request header.

## Summary
When a challenge carries `header="X-Payment"` (neither `Authorization` nor `Payment-Authorization`), the
client sends the credential in `X-Payment`. SYS-116 requires it to send no Payment credential for that
challenge.

## Requirements
- **SYS-116:** the client uses only the challenge-selected credential field: Authorization by default, or
  Payment-Authorization when explicitly selected. A client unable to use the selected field, or receiving
  any other header value, sends no Payment credential for that challenge.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-008 variant C"
```
1. Server with `requiresAuth: true`; a recorder in front of it rewrites the challenge's
   `header="Payment-Authorization"` to `header="X-Payment"`.
2. The SDK client (mppx fetch wrapper) requests the resource and pays.
3. Read the headers of the client's retries.

## Expected
No retry carries a Payment credential in any header; nothing is broadcast.

## Actual
Every retry carries `X-Payment: Payment …` (three retries).

## Cause
mppx 0.15.0, a dependency of the SDK: the client's `setCredential` uses `Challenge.credentialHeader(challenge)`
(`dist/Challenge.js:529`), which returns `challenge.header` whatever its value; the challenge schema accepts
any token as `header`.

## Suggested fix
In the client, accept only `Authorization` (absent `header`) and `Payment-Authorization`; for any other value,
do not create or send a credential for that challenge. This is upstream (mppx); the SDK can also filter
such challenges before paying.
