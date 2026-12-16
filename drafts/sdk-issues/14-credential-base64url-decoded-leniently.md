# Server accepts and settles credentials that are not unpadded base64url

**Requirements not met:** SYS-702 (also SYS-301)
**Test case:** TC-ST-018 variants D and E
**Severity:** Minor: no funds are at risk (the HMAC, signature and replay checks still apply), but the server
accepts credential encodings the spec forbids, so one credential has several accepted string forms.

## Summary
The credential value must be base64url without padding. The server also accepts the same credential with
`=` padding, and in the standard base64 alphabet (`+` and `/` in place of `-` and `_`), and settles the
payment for both.

## Requirements
- **SYS-301:** the credential field value is `Payment`, one or more spaces, then base64url (no padding) of a
  JSON object.
- **SYS-702:** invalid base64url yields `malformed-credential`.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-018 variant [DE]"
```
1. Server (simulated node) issues a transaction challenge; the SDK client creates a valid credential.
2. Variant D: the same credential JSON, base64url-encoded with `=` padding.
3. Variant E: the same credential JSON in standard base64 (the route description contains `???` so the
   encoding has `/` characters).

## Expected
402 with a fresh Payment challenge, Problem Details type `https://paymentauth.org/problems/malformed-credential`,
no Payment-Receipt; nothing broadcast.

## Actual
200 with a Payment-Receipt; the transaction is broadcast (both variants).

## Cause
mppx 0.15.0, a dependency of the SDK: `Credential.deserialize` (`dist/Credential.js:48`) decodes the token with
`Base64.toString` from `ox` (`dist/Credential.js:1`), which accepts padding and both alphabets.

## Suggested fix
Check the token against the base64url-nopad grammar before decoding, for example
`/^[A-Za-z0-9_-]+$/`, and throw `InvalidCredentialEncodingError` (mapped to `malformed-credential`) otherwise.

## Notes
- Anything keyed on the raw header string (logs, caches, rate limits, idempotency stores outside the SDK)
  sees the padded and standard-alphabet forms as different credentials.
- Text that is not JSON, a JSON array, and missing or non-object `challenge`/`payload` are rejected
  correctly with `malformed-credential` (TC-ST-018 F to K).
- Two spaces after `Payment` are accepted, as SYS-301 allows (TC-ST-018 M).
