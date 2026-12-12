# Client hash credential carries a `0x` prefix

**Requirement not met:** SYS-312
**Test case:** TC-SIT-019
**Severity:** Minor: the server accepts the credential, but the client sends a non-conforming payload.

## Summary
When the SDK client pays with a hash credential, `payload.hash` is `0x` + 64 hex characters (66
characters in all) instead of the 64-character transaction ID.

## Requirement
- **SYS-312:** payload is `{type: "hash", hash}`; `hash` is the 32-byte transaction ID (64 hex characters) of the TRC-20 transfer the client broadcast.

## Steps to reproduce
1. Server on Nile accepting credential type `hash`, with no splits.
2. Client with `credentialTypes: ['hash']` requests the resource, then creates a credential for the 402 challenge.
3. Decode the credential's payload.

## Expected
`payload.hash` is the txID: 64 lowercase hex characters, no `0x`.

## Actual
`payload.hash` is `0x187a7fe65413…`: the txID with a `0x` prefix.

## Notes
- The server accepts the credential and settles it, because it normalizes the hash. The receipt then
  shows issue 02.
