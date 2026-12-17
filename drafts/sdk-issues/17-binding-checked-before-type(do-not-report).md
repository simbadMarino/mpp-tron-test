# Common verification steps run in a different order from SYS-401: binding before the type check

> **Withdrawn 16 Dec 2026, not to be reported.** Resolved by decision D27: SYS-401 and tron-charge §6 now
> put the binding before the type check, which is what mppx and the SDK do. TC-ST-022 variant E now expects
> `invalid-challenge` and passes. Kept for the record only.

**Requirements not met:** SYS-401 (order of the common verification steps)
**Test cases:** TC-ST-022 variant E
**Severity:** Minor: every faulty credential is still rejected before any type-specific work; only
which error is reported for a credential with two faults differs. Possibly a requirement clarification
rather than a code change (see Notes).

## Summary
SYS-401 lists the common verification steps "in order": decode; payload.type accepted for the challenge;
challenge binding; splits only with permit2; then type-specific verification. When a credential both
uses a type the challenge does not accept and carries an altered echoed challenge, the server reports
the binding failure (`invalid-challenge`). The listed order requires the type failure (`invalid-payload`).

## Requirements
- **SYS-401:** "In order: decode the base64url credential and parse the JSON; payload.type is one of the
  types accepted for the challenge; the challenge is authenticated by its binding (SYS-112) ...; a
  splits challenge is rejected unless payload.type is permit2; then type-specific verification runs."
- **SYS-701 table:** a type not accepted for the challenge is `invalid-payload`; an altered challenge is
  `invalid-challenge`.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-022 variant E"
```
A hash credential against a challenge whose credentialTypes are ["transaction"], with the echoed
request amount changed.

## Expected
402, Problem Details type `invalid-payload` (the type step comes before the binding step).

## Actual
402, Problem Details type `invalid-challenge`, detail: challenge "…" is invalid, "challenge was not issued
by this server". No type-specific work runs (correct).

## Cause
mppx 0.15.0 verifies the HMAC binding (`dist/server/Mppx.js:203`) before it hands the credential to the
method. The TRON SDK checks the type only afterwards, in `preflight` (`src/server/Charge.ts:208`).

## Notes
- Within the SDK the other two steps keep their order relative to the binding: binding before splits
  (TC-ST-022 F passes), splits before transaction verification (G).
- Checking the binding first is arguably the safer design, since it authenticates the challenge whose
  credentialTypes the type check reads. If the SDK team prefers that order, SYS-401 should be changed to
  list the binding first. TC-ST-022 E would then expect `invalid-challenge`.
- Not reported in the SDK repository until the order is settled; raise it with the requirements owner first.
