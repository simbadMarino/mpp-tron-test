# SDK issue reports

## SIT run 2026-12-10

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

## ST run 2026-12-14 (offline)

Issues 07 to 11 come from the system tests TC-ST-005 to TC-ST-011, run offline against the simulated node
(`npm run tc -- "TC-ST-0(0[5-9]|1[01])"`, no network, no funds). Same SDK commit as above, with mppx 0.15.0.
Issues 09 to 11 are in mppx, a dependency of the SDK. Issue 12 is a documentation issue from TC-ST-012
(SYS-128, added with the 8 Dec 2026 base text); that test passes, and no SDK code change is needed.
Issue 13 comes from TC-ST-013 to TC-ST-017 (`npm run tc -- "TC-ST-01[3-7]"`); it is the only failure among them.
Issues 14 and 15 come from TC-ST-018 to TC-ST-021 (`npm run tc -- "TC-ST-0(1[89]|2[01])"`). Issue 14 is in mppx;
issue 15 is in the SDK. TC-ST-020 variant I (authorization) is skipped: authorization is R3.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 07 | [Server announces `Payment-Authorization` but reads the credential only from `Authorization`](07-payment-authorization-not-read.md) | SYS-117 | TC-ST-009 step 2 (masks TC-ST-008 B) |
| 08 | [Server rejects a credential whose echoed `description` differs](08-description-bound-on-verification.md) | SYS-109 | TC-ST-006 I |
| 09 | [Client sends the credential in whatever header the challenge names](09-client-uses-unsupported-credential-header.md) | SYS-116 | TC-ST-008 C |
| 10 | [Request with two Payment credentials is settled instead of rejected with 400](10-multiple-credentials-accepted.md) | SYS-118 (SHOULD) | TC-ST-009 step 4 |
| 11 | [Payment-Receipt is sent with a 403 when the handler denies delivery after settlement](11-receipt-on-post-settlement-403.md) | SYS-122 | TC-ST-011 |
| 12 | [Docs: the handler examples settle before the app can answer 404/410 for a removed resource](12-docs-removed-resource-before-settlement.md) | SYS-128 (at risk; documentation) | TC-ST-012 (passes) |
| 13 | [Client signs a challenge whose request carries a duplicate `expires`](13-client-accepts-expiry-inside-request.md) | SYS-201, SYS-106 | TC-ST-013 H |
| 14 | [Server accepts and settles credentials that are not unpadded base64url](14-credential-base64url-decoded-leniently.md) | SYS-702, SYS-301 | TC-ST-018 D, E |
| 15 | [Unknown `payload.type` is reported as `malformed-credential` instead of `invalid-payload`](15-unknown-payload-type-malformed-credential.md) | SYS-702 | TC-ST-018 L |

**Not reported:** TC-ST-010 variant A gets 403 instead of 401 when the API key is missing (SYS-103 SHOULD).
mppx maps an "absent" attestation to 403; this may be a reasonable reading for an attestation that is
required rather than failed, and is left for discussion.
