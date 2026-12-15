# Docs: the handler examples settle before the app can answer 404/410 for a removed resource

**Requirements at risk:** SYS-128 (base §4.2, 8 Dec 2026 text)
**Test case:** TC-ST-012 (passes; see Notes)
**Severity:** Minor (documentation). The SDK behaves correctly; the documented integration pattern leads
applications to break the requirement.

## Summary
The base draft (§4.2, added in the 8 Dec 2026 text) requires that when a credential passes validation but
the resource no longer exists, the server responds 404 or 410 without a challenge, and does not consume the
credential or settle the payment.

Every server example in the SDK docs calls the payment handler first and builds the content afterwards:
```ts
export async function handler(request: Request) {
  const result = await paid(request)          // validates AND settles
  if (result.status === 402) return result.challenge
  return result.withReceipt(Response.json({ article: 'Paid content' }))  // app looks up the resource here
}
```
An application that follows this pattern looks the resource up after `paid(request)` has already settled.
If the resource is gone, the payer has been charged and the challenge consumed, so the server can no longer
meet §4.2. Nothing in the docs says where to put an existence check.

## Requirements
- **SYS-128:** when a credential passes validation but the requested resource no longer exists, the server
  does not consume the challenge or the credential, does not settle the payment, and responds 404 or 410
  without a Payment challenge or Payment-Receipt.

## Where in the docs
- `README.md`, charge server example (`handler`, around line 164) and session server example (around line 411)
- `docs/PROTOCOL.md`, server example (around line 73)

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-012"
```
The test passes because the test application checks the resource **before** calling the payment handler.
Moving that check after the payment handler, as the documented examples imply, would make step 5 of
Variant A show one broadcast (settled). This variant was not run; TC-ST-011 already shows that the code after
the payment handler runs only once the payment has been broadcast.

## Expected
The docs tell application authors to:
- check that the resource exists before calling the payment handler, and answer 404/410 directly; and
- when the check needs the validated credential (for example, to read `externalId` or the payer), call
  `mppx.validateCredential()` first. It is non-mutating (no replay state, no broadcast) and the TRON charge
  method implements it; then call the payment handler, which validates again and settles.

## Actual
The examples show only "settle, then build the response"; 404/410 and `validateCredential()` are not
mentioned in `README.md` or `docs/`.

## Suggested fix
Add a short "Resources that may no longer exist" note next to the server examples, with the two patterns
above. For hash credentials, also say that the payer's transaction has already settled on-chain; the server
leaves the transaction ID unconsumed, so the client can present it again for matching terms (SYS-512), and
any other recovery is up to the method and application (base §4.2).

## Notes
- No SDK code change is needed: mppx `validateCredential()` (`mppx/dist/server/Mppx.d.ts:228-236`) and the
  TRON charge `validate` (`@trondao/tron-mpp-sdk/dist/server/index.js:468`) already support the pattern.
- A check done before the payment handler is not atomic with settlement: a resource removed while
  settlement is in progress is still settled. That window is inherent to any pre-check and is out of scope
  here.
