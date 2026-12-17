# Resource sponsorship and account activation are not implemented

**Requirements not met:** SYS-215, SYS-510, SYS-515, SYS-516, SYS-517, the sponsorship and activation settings of SYS-006, and the sponsored-attempt clause of SYS-712
**Test cases:** TC-SIT-015, TC-SIT-016 variant B, TC-SIT-017, TC-SIT-018 variants A and B, TC-ST-029 variant E
**Severity:** Feature missing (R1 in the requirements; release pending decision D19).

## Summary
The server factory has no settings for resource sponsorship or account activation. Challenges never
carry `methodDetails.resourceSponsor`. The server never delegates resources or activates a payer,
and a configuration that enables activation without sponsorship is not rejected.

## Requirements
- **SYS-215:** `methodDetails.resourceSponsor = true` when sponsorship is configured and has resources.
- **SYS-515:** sponsored transaction charge flow: simulate, activate if allowed, delegate, broadcast, then reclaim.
- **SYS-516:** delegation is bounded by the estimate plus a margin and the per-payment cap, and is always reclaimed.
- **SYS-517:** activation is off by default; when enabled, it applies only to sponsored payments, within a minimum amount and a budget per period.
- **SYS-510:** the server stops offering `resourceSponsor` when the pool cannot cover a settlement.
- **SYS-006:** sponsorship and activation settings at creation; activation enabled without sponsorship fails at creation.

## Steps to reproduce
1. Create the server with sponsorship settings (a delegating account, an Energy cap and margin) and,
   for TC-SIT-017, activation enabled. The test harness passes them as `resourceSponsor` and
   `accountActivation` options; the SDK defines no names for them yet.
2. Request the resource.

## Expected
- The challenge carries `methodDetails.resourceSponsor = true` (TC-SIT-015, 016 B, 017).
- Creating a server with activation enabled and no sponsorship fails (TC-SIT-018 A).

## Actual
- `resourceSponsor` is absent from every challenge.
- Creating the server with activation enabled and no sponsorship succeeds.
- The rest of the flows can't be tested:
  - delegation and reclaim (TC-SIT-015);
  - the account check before sponsored steps (TC-SIT-016 B);
  - activation (TC-SIT-017);
  - the pool limit (TC-SIT-018 B).

## Notes
- TC-ST-029 E (offline) stops at the same point as TC-SIT-015: with sponsorship configured, the challenge has no `resourceSponsor`, so serialization of sponsored attempts per payer (SYS-712, SYS-515) cannot be tested.
- The option names the test harness uses (`resourceSponsor`, `accountActivation`) are placeholders.
  Section 20.1 of the system requirements lists every setting the SDK needs to expose. Once the SDK
  names them, the tests will be aligned and steps 3 onward automated.
- The `0x` receipt issue (02) and the simulation issue (04) will also affect the sponsored flow, which
  uses the same simulation and receipt code.
