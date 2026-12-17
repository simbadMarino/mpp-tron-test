# Receipt `reference` carries a `0x` prefix

**Requirements not met:** SYS-601 (format of `reference`, together with SYS-710 normalization)
**Test cases:** TC-SIT-007, TC-SIT-013, TC-SIT-019, TC-SIT-021, TC-SIT-022 A, TC-SIT-024 B, TC-ST-002
**Severity:** Minor: the payment settles, but the receipt cannot be compared directly with TRON transaction IDs.

## Summary
The `reference` field of every Payment-Receipt is `0x` + 64 hex characters. TRON transaction IDs
are 64 lowercase hex characters without a prefix. Every credential type the tests reached has this
problem: permit2, permit2 with splits, hash, and transaction (simulated node).

## Requirements
- **SYS-601:** `reference` is the settling transaction ID and resolves on that chain to the transaction that paid.
- **SYS-710:** the normalized transaction ID is lowercase hex without a prefix.
- **SYS-312 note:** TRON tooling shows transaction IDs without `0x`; the server accepts both forms and normalizes them.

## Steps to reproduce
1. Complete any successful charge, for example TC-SIT-007 (permit2 on Nile).
2. Decode the Payment-Receipt header.

## Expected
`reference` is the settling txID: 64 lowercase hex characters, no `0x`. This is the same normalized
form the server uses for the consumed set.

## Actual
- `reference` is `0x` + txID, for example `0x3caaccaa2680…` in TC-SIT-007.
- TC-SIT-021 sends the hash as `0x` + uppercase. The server normalizes the case (lowercase) but still
  returns `reference` with `0x`.
- TC-SIT-024 B (permit2 from an account whose original key sits in an active permission, run 16 Dec
  2026): the payment settles on Nile, and `reference` is `0xfda116a0f86f…`.

## Notes
- Decision D1 in the requirements still lists the `0x` prefix on hashes as open, so SYS-601 does not
  state the form explicitly. The test cases follow the normalized form in SYS-710 and TRON
  convention. If the SDK team prefers `0x`, the decision has to be closed and the requirement
  updated first.
