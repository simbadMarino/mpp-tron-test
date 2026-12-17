# Client and server transfer simulation reject TRON USDT, whose `transfer` returns false

**Requirements not met:** SYS-505 (definition of a successful transfer), SYS-511 (server simulation), SYS-310, SYS-501
**Test cases:** TC-SIT-014, TC-SIT-023 variants C, E and G, TC-ST-004 variant C; blocks TC-SIT-010, TC-SIT-016 variant A and TC-SIT-025
**Severity:** Critical: no transaction credential can be created for USDT on TRON, so the transaction charge flow cannot be used with it.

## Summary
Creating a transaction credential fails in the client transport with "Token transfer simulation
failed.". Before signing, the client simulates `transfer(recipient, amount)` with
`triggerconstantcontract` and requires the return data to be empty (`0x`) or `1` (true). USDT on
TRON returns `false` from `transfer` even when the transfer succeeds, so the client refuses to sign
a payment that would settle correctly.

The server has the same check. A transaction credential built without the SDK client (so the
client check is not involved) is refused before broadcast with 402 `verification-failed`,
"Token transfer simulation failed.", so a valid USDT transaction credential cannot settle even when
another client creates it.

## Requirements
- **SYS-505:** "A TRC-20 transfer is successful when its transaction is included with receipt
  result SUCCESS and this event matches; the value returned by the token's transfer or transferFrom
  function is not a success criterion. Accordingly, any simulation of a transfer by the client or
  the server (SYS-511) fails only when the call reverts, runs out of Energy or finds the payer's
  token balance below amount; its return data (true, false or empty) is not evaluated."
- **SYS-310:** the client builds and signs the TRC-20 `transfer` transaction (payload
  `{type: "transaction", signature}`) and does not broadcast it.
- **SYS-501:** transaction charge flow; the server broadcasts the client-signed transaction and
  settles it.
- **SYS-511:** the server simulates the transfer before broadcasting; it refers to SYS-505 for what a
  failing simulation is, so the server must not evaluate the return data either.

## Steps to reproduce
**Offline (no network, no funds):** in the test repository's `automation/`, run
`npm run tc -- "TC-ST-004"`. It runs the SDK's TronWeb transport against a simulated node whose
`transfer` simulation returns true (A), nothing (B), false (C) or reverts (D). A, B and D pass; C fails
with the same error as on Nile.

**On Nile, client side:**
1. Server on Nile with currency `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf` (USDT) and credential type `transaction`.
2. Client with `credentialTypes: ['transaction']`, a payer holding at least 1.5 USDT and the fees: request the resource and create a credential.

**On Nile, server side:** `npm run tc -- "TC-SIT-023 variant [CEG]"` (accounts from
`scripts/nile_setup.py`). The test signs a valid USDT transfer itself (for a multi-signature account,
a rotated-key account and an active permission) and sends it as a transaction credential.

## Expected
The client signs the transfer and sends the credential. The server broadcasts it and returns 200 with
a receipt. The same holds for a valid transaction credential that another client created.

## Actual
- `transport.signTransaction()` throws `VerificationFailedError: Token transfer simulation failed.`
  (`src/tronweb/Transport.ts:90` `checkTransfer`, called from `signTransaction` at line 167).
- No credential is sent.
- **Server (TC-SIT-023 C, E, G, run 16 Dec 2026):** each valid credential gets 402
  `verification-failed` with detail "Payment verification failed: Token transfer simulation failed.";
  nothing is broadcast and the payer keeps its USDT. The server reaches the same `checkTransfer` through
  `adapter.simulate` (`src/server/Charge.ts:262`, `src/tronweb/Charge.ts:71`). The permission checks
  run earlier and pass for these credentials (the rejection variants of TC-SIT-023 fail on them).
- The same exception also stops:
  - **TC-SIT-010:** the splits check (SYS-212) is never reached.
  - **TC-SIT-016 A:** the unactivated-payer check (SYS-402) is never reached.
  - **TC-SIT-025 (run 17 Dec 2026):** the server rejects every variant credential at this simulation, so
    no broadcast reaches the node and the broadcast-rejection handling (SYS-504, D8) is never tested.
    The corrected credential of step 5 is stopped the same way.

## Evidence
A read-only simulation of the same call on Nile, from the payer to the recipient for 1500000:
```json
{"result":{"result":true},"constant_result":["0000000000000000000000000000000000000000000000000000000000000000"],"energy_used":14650}
```
The call does not revert and uses Energy, but returns `false`. The same read-only call from each
TC-SIT-023 control account (M, Z and Y, each holding 3 USDT) returns the same result. A transfer with the same parameters
sent on chain succeeds (it is the client transfer used by TC-SIT-012, 019 and 021) and emits the
expected Transfer event.

## Notes
- **Return values differ between tokens:** a standard TRC-20 returns `true`, USDT on Ethereum
  returns nothing (the SDK already accepts this), and USDT on TRON returns `false` on success.
- Mainnet USDT (`TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`) behaves the same as Nile USDT.
- **Suggested fix:** in `checkTransfer` (used by both client and server), treat only a revert, an out-of-Energy result or an
  insufficient balance as a failed simulation, and ignore the return data. The actual transfer is
  confirmed from the Transfer event after inclusion (SYS-505), as the permit2 and hash flows
  already do.
