# SDK issue reports: SIT run 2026-12-10

These issue reports come from the SIT/ST run `automation/reports/trace/run_2026-12-10T13-53-12-559Z.html`.

- **SDK under test:** `aziz1975/tron-mpp-sdk@7de840ab2d46fd9a12db48450ac4c31db53627c1`
- **Networks:** Nile, plus Shasta and mainnet for challenge issuance only (no funds spent on mainnet)
- **Results:** of 23 test cases, 14 failed, 7 passed and 2 were skipped (skips are environment gaps, not SDK issues)

Each report covers one root cause. A test case appears in several reports when more than one cause makes it fail.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 01 | [Server configuration is checked on the first request, not at creation](01-config-not-validated-at-creation.md) | SYS-006, SYS-008, SYS-202 | TC-SIT-004 A/B, TC-SIT-009 |
| 02 | [Receipt `reference` carries a `0x` prefix](02-receipt-reference-0x-prefix.md) | SYS-601 | TC-SIT-007, 013, 019, 021, 022 A, TC-ST-002 |
| 03 | [Client hash credential carries a `0x` prefix](03-hash-credential-0x-prefix.md) | SYS-312 | TC-SIT-019 |
| 04 | [Client transfer simulation rejects TRON USDT, whose `transfer` returns false](04-transfer-simulation-false-return.md) | SYS-505, SYS-310, SYS-501 | TC-SIT-014, 010, 016 A; TC-ST-004 C |
| 05 | [Splits with a hash credential return `verification-failed`, not `invalid-payload`](05-splits-hash-wrong-problem-type.md) | SYS-212, SYS-701 | TC-SIT-012 |
| 06 | [Resource sponsorship and account activation are not implemented](06-sponsorship-activation-missing.md) | SYS-006, SYS-215, SYS-510, SYS-515, SYS-516, SYS-517 | TC-SIT-015, 016 B, 017, 018 A/B |

**Not reported (skipped by the environment):**
- TC-SIT-008: mainnet spending is off.
- TC-SIT-011: no EIP-3009 token is configured on Nile.
