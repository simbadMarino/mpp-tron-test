# Splits with a hash credential return `verification-failed`, not `invalid-payload`

**Requirements not met:** SYS-212, SYS-701
**Test case:** TC-SIT-012
**Severity:** Minor: the credential is correctly rejected and nothing settles, but with the wrong problem type.

## Summary
For a challenge with splits, a hash credential is rejected with problem type `verification-failed`.
SYS-212 requires `invalid-payload`.

## Requirements
- **SYS-212:** the server rejects a challenge with splits that is fulfilled with a transaction, authorization or hash credential with 402 `invalid-payload` and a fresh challenge, and settles nothing.
- **SYS-701:** the problem type follows the charge mapping.

## Steps to reproduce
1. Server on Nile offering permit2 and hash, with a route whose `methodDetails.splits` has one split
   recipient (0.5 of 1.5 USDT).
2. The client broadcasts its own 1.5 USDT transfer to the primary recipient and sends its txID as a
   hash credential for the splits challenge.

## Expected
402 with problem type `https://paymentauth.org/problems/invalid-payload`, a fresh challenge that still
has splits, and no receipt.

## Actual
- 402 with problem type `https://paymentauth.org/problems/verification-failed`, detail "Payment
  verification failed: Splits require Permit2.".
- Everything else matches the expected result:
  - a fresh challenge with splits;
  - no receipt;
  - the server sends nothing;
  - only the client's own transfer moved funds.

## Notes
- The server also fetched the transaction info twice before rejecting. SYS-212 puts the splits check
  right after the binding, expiry and accepted-type checks, so the rejection needs no node query.
