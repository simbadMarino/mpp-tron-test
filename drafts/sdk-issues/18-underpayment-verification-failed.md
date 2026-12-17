# Payment below the required amount is reported as `verification-failed` instead of `payment-insufficient`

**Requirements not met:** SYS-701 (charge problem-type table); affects SYS-402 and SYS-404
**Test cases:** TC-ST-023 variant J, TC-ST-024 variant L
**Severity:** Minor: the credential is rejected and nothing is broadcast; only the problem type is wrong,
so a client cannot tell an underpayment from an invalid proof.

## Summary
A credential that is valid except that it pays one base unit less than the challenge requires is
rejected with problem type `verification-failed`. The SYS-701 table maps an otherwise valid proof of a
payment below the required amount to `payment-insufficient`.

## Requirements
- **SYS-701 table:** "Otherwise valid proof of a payment below the required amount": 402, `payment-insufficient`.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-023 variant J|TC-ST-024 variant L"
```
- **TC-ST-023 J:** a transaction credential whose TRC-20 transfer is for amount - 1, correctly signed by
  the payer.
- **TC-ST-024 L:** a permit2 credential whose primary `requestedAmount` is one base unit below the
  requirement, signed again by the payer.

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/payment-insufficient`,
no Payment-Receipt, nothing broadcast.

## Actual
- 402, fresh challenge, no receipt, nothing broadcast (correct).
- Problem type is `verification-failed`. The details are "Signed transaction token, recipient or amount
  mismatch." (J) and "Permit transfer mismatch." (L).

## Cause
- **Transaction:** the adapter compares the whole calldata with the expected `transfer(recipient, amount)`
  and throws one `VerificationFailedError` for any difference (`src/tronweb/Charge.ts:34`).
- **Permit2:** `validatePayload` throws one plain `Error` for any transfer-detail difference
  (`src/protocol/Charge.ts:122`); `preflight` maps it to `verification-failed` (`src/server/Charge.ts:323`).

## Suggested fix
When token, recipient and selector match and only the amount is lower, throw mppx's
`PaymentInsufficientError`. Keep `verification-failed` for other mismatches, including an amount that is
too high (TC-ST-023 I, which passes).
