# Unknown `payload.type` is reported as `malformed-credential` instead of `invalid-payload`

**Requirements not met:** SYS-702
**Test case:** TC-ST-018 variant L
**Severity:** Minor: the credential is still rejected and nothing settles; only the problem type is wrong.

## Summary
A credential that decodes correctly but whose payload has an unknown `type` gets Problem Details type
`malformed-credential`. For charge, SYS-702 makes a decoded payload with a missing or unknown `type` an
`invalid-payload` error; `malformed-credential` is for encoding and structure errors (bad base64url or JSON,
missing or non-object `challenge` or `payload`).

## Requirements
- **SYS-702:** invalid base64url, invalid JSON, a non-object credential, or an absent or non-object
  challenge or payload yields `malformed-credential`. For charge, a decoded payload object with missing,
  mistyped or malformed method fields yields `invalid-payload`, including a missing or unknown
  `payload.type`.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-018 variant L"
```
1. Server (simulated node) issues a transaction challenge; the SDK client creates a valid credential.
2. The credential's `payload.type` is changed to `"cheque"` and the credential is re-encoded (valid base64url
   and JSON; `challenge` unchanged).

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/invalid-payload`,
no Payment-Receipt.

## Actual
402 with a fresh Payment challenge and no Payment-Receipt (correct), but Problem Details type
`https://paymentauth.org/problems/malformed-credential`.

## Cause
In the TRON SDK, `src/server/Charge.ts:202-203` checks the payload with `C.PayloadSchema.safeParse` and throws
`Errors.MalformedCredentialError({ reason: 'Malformed payment payload' })` when it fails. mppx itself maps a
payload schema failure to `InvalidPayloadError` (`mppx/dist/server/Mppx.js:815-819`), so the SDK's own check
changes the type.

## Suggested fix
Throw `Errors.InvalidPayloadError` at `src/server/Charge.ts:203`, keeping the reason text.

## Notes
- Payload field errors inside a known type (for example, a malformed hash) likely take the same path;
  only the unknown-type case is tested here.
