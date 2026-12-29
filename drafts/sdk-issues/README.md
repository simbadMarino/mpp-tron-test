# SDK issue reports

New reports start from [_template.md](_template.md). Each one names the exact SDK version and commit it was
seen on (**SDK under test**). Reports 01 to 24 predate this rule; they were written against `7de840a`.

## SIT run 2026-12-10

These issue reports come from the SIT/ST run `automation/reports/trace/run_2026-12-10T13-53-12-559Z.html`.

- **SDK under test:** `aziz1975/tron-mpp-sdk@7de840ab2d46fd9a12db48450ac4c31db53627c1`
- **Networks:** Nile, plus Shasta and mainnet for challenge issuance only (no funds spent on mainnet)
- **Results:** of 23 test cases, 14 failed, 7 passed and 2 were skipped (skips are environment gaps, not SDK issues)

Each report covers one root cause. A test case appears in several reports when more than one cause makes it fail.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 01 | [Server configuration is checked on the first request, not at creation](01-config-not-validated-at-creation.md) Fixed, verified on 5c08a03 | SYS-006, SYS-008, SYS-202 | TC-SIT-004 A/B, TC-SIT-009 (now pass) |
| 02 | [Receipt `reference` carries a `0x` prefix](02-receipt-reference-0x-prefix.md) | SYS-601 | TC-SIT-007, 013, 019, 021, 022 A, 024 B, TC-ST-002 |
| 03 | [Client hash credential carries a `0x` prefix](03-hash-credential-0x-prefix.md) | SYS-312 | TC-SIT-019 |
| 04 | [Client and server transfer simulation reject TRON USDT, whose `transfer` returns false](04-transfer-simulation-false-return.md) | SYS-505, SYS-511, SYS-310, SYS-501 | TC-SIT-014, 010, 016 A, 023 C/E/G, 025; TC-ST-004 C |
| 05 | [Splits with a hash credential return `verification-failed`, not `invalid-payload`](05-splits-hash-wrong-problem-type.md) | SYS-212, SYS-701 | TC-SIT-012 |
| 06 | [Resource sponsorship and account activation are not implemented](06-sponsorship-activation-missing.md) | SYS-006, SYS-215, SYS-510, SYS-515, SYS-516, SYS-517, SYS-712 | TC-SIT-015, 016 B, 017, 018 A/B; TC-ST-029 E |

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
Issues 16 to 19 come from TC-ST-022 to TC-ST-024 (`npm run tc -- "TC-ST-02[2-4]"`). Issues 16, 18 and 19 are in
the SDK. Issue 17 is withdrawn: decision D27 (16 Dec 2026) changed SYS-401 and tron-charge §6 to check the
binding first, as mppx and the SDK do; do not report it.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 07 | [Server announces `Payment-Authorization` but reads the credential only from `Authorization`](07-payment-authorization-not-read.md) | SYS-117 | TC-ST-009 step 2 (masks TC-ST-008 B) |
| 08 | [Server rejects a credential whose echoed `description` differs](08-description-bound-on-verification.md) | SYS-109 | TC-ST-006 I |
| 09 | [Client sends the credential in whatever header the challenge names](09-client-uses-unsupported-credential-header.md) | SYS-116 | TC-ST-008 C |
| 10 | [Request with two Payment credentials is settled instead of rejected with 400](10-multiple-credentials-accepted.md) | SYS-118 (SHOULD) | TC-ST-009 step 4, TC-ST-026 A |
| 11 | [Payment-Receipt is sent with a 403 when the handler denies delivery after settlement](11-receipt-on-post-settlement-403.md) | SYS-122, SYS-602 | TC-ST-011, TC-ST-026 D |
| 12 | [Docs: the handler examples settle before the app can answer 404/410 for a removed resource](12-docs-removed-resource-before-settlement.md) | SYS-128 (at risk; documentation) | TC-ST-012 (passes) |
| 13 | [Client signs a challenge whose request carries a duplicate `expires`](13-client-accepts-expiry-inside-request.md) | SYS-201, SYS-106 | TC-ST-013 H |
| 14 | [Server accepts and settles credentials that are not unpadded base64url](14-credential-base64url-decoded-leniently.md) | SYS-702, SYS-301 | TC-ST-018 D, E |
| 15 | [Unknown `payload.type` is reported as `malformed-credential` instead of `invalid-payload`](15-unknown-payload-type-malformed-credential.md) | SYS-702 | TC-ST-018 L |
| 16 | [A credential type the challenge does not accept is reported as `verification-failed` instead of `invalid-payload`](16-type-not-accepted-verification-failed.md) | SYS-701, SYS-401 | TC-ST-022 B, D, G, J, K |
| 17 | ~~[Common verification steps run in a different order from SYS-401: binding before the type check](17-binding-checked-before-type.md)~~ Withdrawn (D27) | SYS-401 (order) | TC-ST-022 E (now passes) |
| 18 | [Payment below the required amount is reported as `verification-failed` instead of `payment-insufficient`](18-underpayment-verification-failed.md) | SYS-701 (SYS-402, SYS-404) | TC-ST-023 J, TC-ST-024 L |
| 19 | [Expired transaction or permit is reported as `verification-failed` instead of `payment-expired`](19-expired-authorization-verification-failed.md) | SYS-701 (SYS-402, SYS-404) | TC-ST-023 L, TC-ST-024 E |

## ST run 2026-12-17 (offline)

Issues 20 and 21 come from TC-ST-026 to TC-ST-029 (`npm run tc -- "TC-ST-02[6-9]"`, no network, no funds).
Issue 20 is in the SDK; issue 21 is in mppx. The other failures of that run are existing issues: TC-ST-026 A
(issue 10), TC-ST-026 D (issue 11) and TC-ST-029 E (issue 06), added to those rows above.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 20 | [A challenge that already paid is reported as `verification-failed` instead of `invalid-challenge`](20-consumed-challenge-verification-failed.md) | SYS-703 (SYS-701) | TC-ST-027 B, C |
| 21 | [Failed request attestation is answered with plain text instead of Problem Details](21-attestation-errors-not-problem-details.md) | SYS-602 | TC-ST-026 B, C |

Issues 22 to 24 come from TC-ST-030 to TC-ST-032 (`npm run tc -- "TC-ST-03[0-2]"`, no network, no funds).
Issue 22 is in the SDK; issues 23 and 24 are in mppx.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 22 | [Node API key is carried inside the errors the SDK throws when a node call fails](22-node-api-key-in-thrown-errors.md) | SYS-802 | TC-ST-030 G |
| 23 | [The challenge-binding secret cannot be rotated without rejecting challenges already issued](23-no-binding-secret-rotation.md) | SYS-803 | TC-ST-031 B |
| 24 | [Client forwards a custom authentication header on a cross-origin redirect](24-custom-auth-header-forwarded-cross-origin.md) | SYS-807 | TC-ST-032 F |

**Not reported:** TC-ST-010 variant A gets 403 instead of 401 when the API key is missing (SYS-103 SHOULD).
mppx maps an "absent" attestation to 403; this may be a reasonable reading for an attestation that is
required rather than failed, and is left for discussion.

## ST run 2026-12-21 (offline)

SDK under test: `aziz1975/tron-mpp-sdk@5c08a03874e513ee54db692d71d1282a0ac7a9eb`. Issue 25 is in the SDK.

| # | Issue | Requirements not met | Test cases |
|---|---|---|---|
| 25 | [A failed configuration check is answered with plain JSON instead of Problem Details](25-config-failure-not-problem-details.md) | SYS-602, SYS-701 (SHOULD) | TC-ST-026 M |
