# Server configuration is checked on the first request, not at creation

**Requirements not met:** SYS-006, SYS-008, SYS-202
**Test cases:** TC-SIT-004 variant A, TC-SIT-004 variant B, TC-SIT-009 step 8
**Severity:** Major: a misconfigured server starts and fails every paid request with 500.
**Status:** Fixed, verified on 5c08a03874e513ee54db692d71d1282a0ac7a9eb (Nile, 21 Dec 2026). GitHub: https://github.com/aziz1975/tron-mpp-sdk/issues/1

## Resolution
The text below describes 7de840ab2d46fd9a12db48450ac4c31db53627c1. In 5c08a03874e513ee54db692d71d1282a0ac7a9eb:
- An unsupported chainId (A) makes `tron.charge(...)` throw.
- The checks that need the node (B, C) are exposed as the promise `chargeMethod.ready`. The application
  awaits it before opening the HTTP listener, and it rejects with the cause.

The test harness now awaits `ready` in `startServer` (`automation/src/server.ts`). TC-SIT-004 A, TC-SIT-004 B
and TC-SIT-009 pass.

## Summary
`tron.charge(...)` accepts an invalid configuration without error. The network and token checks
(`transport.checkNetwork()`, `transport.checkToken()`) run lazily on the first paid request, which
then fails with HTTP 500.

## Requirements
- **SYS-006:** invalid or inconsistent configuration fails at creation, not on the first request.
- **SYS-008:** if the node endpoint does not report the configured chainId, the server refuses to start issuing challenges.
- **SYS-202:** the server verifies at startup that `currency` is a deployed contract on the configured network.

## Steps to reproduce
1. Create the server with one of these configurations:
   - **A:** chainId 3448148189, which is not a supported network.
   - **B:** chainId 3448148188 (Nile) with a Shasta node endpoint.
   - **C:** Nile, with `currency` set to an activated account that has no contract (TC-SIT-009 step 8).
2. Request the paid resource.

## Expected
Creating the server fails with a configuration error that names the cause (unsupported chainId,
chainId mismatch, no contract at `currency`). No challenge is ever served.

## Actual
- Creating the server succeeds in all three cases.
- On the first request:
  - A and B: `transport.checkNetwork()` fails and the response is HTTP 500.
  - C: `transport.checkToken()` fails and the response is HTTP 500.
- No 402 is served, but the configuration error is only visible as a 500 on live traffic.

## Notes
- If creation has to stay synchronous, an explicit async step before the server is used would also
  meet SYS-006 (for example, a `ready()` promise the application awaits), as long as no request is
  handled until it resolves.
