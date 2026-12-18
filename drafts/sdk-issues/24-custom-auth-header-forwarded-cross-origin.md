# Client forwards a custom authentication header on a cross-origin redirect

**Requirements not met:** SYS-807 (client clause)
**Test case:** TC-ST-032 variant F
**Severity:** Major: an API key sent in its own header reaches whatever origin the paid server redirects to.

## Summary
When the mppx client (used by the SDK) follows a redirect to another origin, Authorization and Cookie are
dropped, but an authentication header with another name (here `x-api-key`) is sent to the new origin. The
client gives the application no way to name its credential headers.

## Requirements
- **SYS-807:** clients SHOULD send other authentication credentials only to the origins for which they were
  issued and MUST strip them on a cross-origin redirect.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-032 variant (D|E|F|G)"
```
1. Origin O1 answers `/start` with 307 to O2; O2 records the headers it receives.
2. `ClientMppx.create({ methods: [tron charge client], polyfill: false, fetch }).fetch(O1/start, { headers })`,
   with one of: Authorization: Bearer (D), Cookie (E), x-api-key (F).
3. G: the same with a same-origin redirect, all three headers.

## Expected
D, E, F: O2 receives none of these headers. G: all three are kept.

## Actual
- D and E: O2 receives no Authorization and no Cookie (correct).
- F: O2 receives `x-api-key` with its value.
- G: all three kept (correct). No Payment credential crossed origins in any variant (correct).

## Cause
mppx 0.15.0, a dependency of the SDK:
- `ClientMppx.fetch` lets the runtime's fetch follow redirects on the unpaid request. The fetch standard
  drops Authorization, Cookie and Proxy-Authorization on a cross-origin redirect, and nothing else.
- `prepareRequest` follows redirects itself and strips a fixed list (`crossOriginHeaders`,
  `dist/client/Mppx.js:257-266`: authorization, cookie, cookie2, host, payment-authorization,
  payment-signature, proxy-authorization, x-payment). Other names are kept.

## Suggested fix
Handle redirects manually in `fetch` as `prepareRequest` does, and let the application add header names to
the cross-origin strip list (for example a `credentialHeaders` option), or strip every header the caller set
except a safe list (Accept, Content-Type, and so on) on a cross-origin hop.

## Notes
- The SDK could also document that other authentication should use Authorization or Cookie when the paid
  resource may redirect, until mppx offers the option.
