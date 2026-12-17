# Payment-Receipt is sent with a 403 when the handler denies delivery after settlement

**Requirements not met:** SYS-122, SYS-602
**Test cases:** TC-ST-011, TC-ST-026 variant D
**Severity:** Major: the client receives a receipt for a request that was denied.

## Summary
With the Node listener (`Mppx.toNodeListener`), the SDK sets the `Payment-Receipt` header on the response as
soon as the payment is accepted, before the application's handler runs. When the handler then denies
delivery with 403 (access policy), the 403 still carries the receipt.

## Requirements
- **SYS-122:** if payment settled but access policy denies delivery, the server returns 403 without a
  Payment challenge or receipt.
- **SYS-602:** Payment-Receipt never appears on a non-2xx response.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-011"
```
1. Server with the transaction credential (simulated node), using `toNodeListener`; the route handler
   returns 403 after the SDK accepted the payment.
2. Client pays the challenge.

## Expected
403 with no WWW-Authenticate Payment challenge and no Payment-Receipt; broadcast once.

## Actual
403 with a `Payment-Receipt` header; no Payment challenge (correct); broadcast once (correct).

## Cause
mppx 0.15.0, a dependency of the SDK: `toNodeListener` (`dist/server/Mppx.js:2031-2037`) calls
`result.withReceipt(...)` and copies its headers onto the Node response before returning to the
application, so every later response on that request carries the receipt.

## Suggested fix
Attach the receipt only to the response the application actually sends with success (for example, let the
application call `withReceipt` on its response, as the fetch-style API does), or document that a Node
handler must remove `Payment-Receipt` before denying.

## Notes
- With the fetch-style API the application wraps its own response with `withReceipt`, so a 403 built
  without it carries no receipt; the problem is specific to the Node listener.
