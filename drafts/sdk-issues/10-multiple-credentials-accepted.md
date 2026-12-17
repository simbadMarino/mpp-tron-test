# Request with two Payment credentials is settled instead of rejected with 400

**Requirements not met:** SYS-118 (server SHOULD)
**Test cases:** TC-ST-009 step 4, TC-ST-026 variant A
**Severity:** Minor: SHOULD-level; one of the two payments settles and the request succeeds.

## Summary
A request whose `Authorization` header carries two valid Payment credentials (for two fresh challenges) is
answered with 200 and the first credential is settled. SYS-118 says the server should reject it with 400.

## Requirements
- **SYS-118:** the client sends exactly one Payment credential per request (MUST); the server rejects
  requests carrying several Payment credentials with 400 (SHOULD).

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-009"
```
1. Server with the transaction credential (simulated node), default credential field.
2. Get two challenges and create a valid credential for each.
3. Send one request with `Authorization: Payment <first>, Payment <second>`.

## Expected
400; nothing settled.

## Actual
200 with a Payment-Receipt; one transfer broadcast.

## Cause
mppx 0.15.0, a dependency of the SDK: `Credential.extractPaymentScheme` (`dist/Credential.js:175`) splits the
header on commas and returns the first `Payment` value; the others are ignored.

## Suggested fix
Count the Payment credentials in the selected field and answer 400 when there is more than one.
