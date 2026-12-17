# A challenge that already paid is reported as `verification-failed` instead of `invalid-challenge`

**Requirements not met:** SYS-703 (with the SYS-701 problem-type table)
**Test case:** TC-ST-027 variants B and C
**Severity:** Minor: the credential is rejected, nothing is broadcast and the handler does not run; only the
problem type is wrong, so a client cannot tell that it must request a new challenge.

## Summary
When a credential arrives for a challenge that was already used for an accepted payment, the server rejects
it with problem type `verification-failed`. SYS-703 requires `invalid-challenge` for a consumed challenge,
even when the new credential carries a different proof.

## Requirements
- **SYS-703:** a challenge id that fails the binding check, or a charge challenge already consumed by an
  accepted payment, gives `invalid-challenge`, even with a different proof. A recognized idempotent retry
  (SYS-121) returns the saved result instead.
- **SYS-701 table:** unknown, consumed or altered challenge: 402, `invalid-challenge`. A reused proof under
  another challenge stays `verification-failed` (SYS-710, TC-SIT-020).

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-027"
```
1. Server with the transaction credential (simulated node); the test application does not support idempotent
   retries (SYS-121).
2. Client pays a challenge with a valid credential: 200.
3. Send, for that same challenge:
   - **B:** a different valid proof (another signed transfer with the same terms);
   - **C:** the accepted credential again, unchanged.

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/invalid-challenge`,
no Payment-Receipt, nothing broadcast, the handler does not run again.

## Actual
- 402, fresh challenge, no receipt, nothing broadcast, the handler does not run again (correct).
- Problem type is `verification-failed`. The details are "Payment credential does not match the reserved
  charge." (B) and "Challenge already used." (C).
- Variant A (a challenge id the server never issued) gets `invalid-challenge` (correct). So does every
  altered bound field in TC-ST-006 A to H.

## Cause
`preflight` looks up the charge record by challenge and throws through `rejected(...)`, which builds a
`VerificationFailedError` (`src/server/Charge.ts:54`):
- `src/server/Charge.ts:235`: the record exists and its binding differs (B);
- `src/server/Charge.ts:236`: the record is settled (C).

mppx does not keep a list of consumed challenges, so the SDK's record is the only place this is decided.

## Suggested fix
When the record is `settled`, throw mppx's `InvalidChallengeError` (reason "Challenge already used"),
whatever the binding. Do the same for a different binding on a settled record. Keep the current answers for
`pending` and `releasing` records (outcome unknown) and for `failed` ones.

## Notes
- Decision D27 places the replay check after the type and splits steps (tron-charge §6), so a consumed
  challenge with a credential type it does not accept stays `invalid-payload` (TC-ST-022 J, issue 16). This
  issue is about credentials that pass those steps.
- The same paths answer the losing request of a concurrent submission (TC-ST-029 B and D). SYS-712 does not
  fix the losers' status (D10 is open), so those variants pass.
