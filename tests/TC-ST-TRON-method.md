## TC-ST-001 Transaction credential settles against a simulated node
Covers: SYS-310, SYS-501
Level: system (ST)
Priority: P1
Status: draft
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Simulated TRON node: accepts broadcasts, returns a successful transaction info with one TRC-20 Transfer event from the payer to the recipient for the exact amount, and counts broadcasts
- Server configured for Nile (chainId = 3448148188), test token as currency, recipient, amount 1000000, credentialTypes ["transaction"]
- Client configured for the same chainId, currency and recipient, maxAtomicAmount 1000000, credentialTypes ["transaction"]
- Paid resource path configured on the server (/resource); the protected handler counts its calls

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential for the challenge
3. Check the simulated node broadcast count
4. Client retries the request with the credential in the Authorization header
5. Check the simulated node broadcast count and the handler call count

**Expected result**
- Step 3: broadcast count is 0 (the client signs but does not broadcast)
- Step 4: server responds with 200 and a Payment-Receipt header
- Step 5: broadcast count is 1 (the server broadcasts the signed transaction exactly once); the handler ran exactly once
- Receipt has status "success", method "tron" and chainId 3448148188

**Notes**
- Offline counterpart of TC-SIT-014; on-chain balance changes are checked there, not here.
- Automated: automation/tests/st/charge-transaction.test.ts


## TC-ST-002 Receipt content on a successful transaction charge
Covers: SYS-601
Level: system (ST)
Priority: P1
Status: draft
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Same setup as TC-ST-001

**Steps**
1. Client requests the resource without credentials and keeps the challenge id from the 402
2. Client creates a transaction credential and retries the request with it
3. Decode the Payment-Receipt header (unpadded base64url JSON)

**Expected result**
- Step 2: server responds with 200 and a Payment-Receipt header
- Receipt method is "tron", status is "success", chainId is the number 3448148188
- Receipt challengeId equals the challenge id from step 1
- Receipt timestamp is an RFC 3339 date-time
- Receipt reference is the settling transaction ID: 64 lowercase hex characters without a 0x prefix

**Notes**
- Automated: automation/tests/st/charge-transaction.test.ts


## TC-ST-003 Settlement rejects a transaction that is not a successful transfer
Covers: SYS-501, SYS-503, SYS-505
Level: system (ST)
Priority: P1
Status: draft
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Same setup as TC-ST-001, except that the simulated node returns this transaction info after the broadcast:
  - Variant A: result REVERT, with the expected Transfer event
  - Variant B: result SUCCESS, no Transfer event
  - Variant C: result SUCCESS, Transfer event emitted by another contract than currency
  - Variant D: result SUCCESS, Transfer event to another address than recipient
  - Variant E: result SUCCESS, Transfer event with value 1 instead of 1000000

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential and retries the request with it
3. Check the simulated node broadcast count and the handler call count

**Expected result**
- Step 2 (every variant): server responds with 402, problem type verification-failed, a fresh challenge with a new id and no Payment-Receipt
- Step 3: broadcast count is 1 (the failure is found after settlement, not before); the handler did not run

**Notes**
- Under SYS-505 a transfer is successful only when the result is SUCCESS and a matching Transfer event exists; anything else is rejected even though the transaction is on chain.
- Variant B is also what a token that returns false without reverting and moves nothing looks like after inclusion.
- Automated: automation/tests/st/charge-transaction.test.ts


## TC-ST-004 Transfer simulation does not evaluate the return value
Covers: SYS-310, SYS-501, SYS-505
Level: system (ST)
Priority: P1
Status: draft
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Same setup as TC-ST-001, with client and server using the SDK's TronWeb transport against the simulated node, so both run the SDK's own transfer simulation
- The simulated node answers a constant call of transfer(recipient, 1000000) on the currency contract with:
  - Variant A: no revert, returns true (standard TRC-20)
  - Variant B: no revert, returns nothing (empty output, as USDT on Ethereum)
  - Variant C: no revert, returns false (as USDT on TRON)
  - Variant D: the call reverts
- After the broadcast the simulated node returns result SUCCESS with the matching Transfer event

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential for the challenge
3. Client retries the request with the credential
4. Check the simulated node broadcast count and the handler call count

**Expected result**
- Variants A, B and C: step 2 produces a credential; step 3 returns 200 with a Payment-Receipt with status "success"; broadcast count is 1; the handler ran exactly once
- Variant D: the payment is not accepted: either the client refuses to create the credential in step 2, or the server rejects it in step 3 with 402 verification-failed and no Payment-Receipt; nothing is broadcast and the handler did not run

**Notes**
- Offline counterpart of the TC-SIT-014 failure with Nile USDT (variant C).
- Automated: automation/tests/st/charge-transaction.test.ts


## TC-ST-005 Challenge encoding and binding
Covers: SYS-105, SYS-108, SYS-109, SYS-111
Level: system (ST)
Priority: P1
Status: automated
Env: local compliance server with a known secret key; simulated TRON node (no network, no funds)

**Preconditions**
- The three vectors of base §5.1.2.1.1.1: secret test-vector-secret, realm api.example.com, method tempo, intent charge, request {"amount":"1000000"}, opaque {"pi":"pi_123"}, and their expected IDs
- Server routes (mppx adds an opaque with a fresh nonce to every challenge, so a server-issued challenge always has opaque):
  - Variant A: no header
  - Variant B: header (Payment-Authorization)
  - Variant C: header and a route opaque {"order":"o-1","ref":"x y/z"}
  - Variant D: one issued challenge, reproduced with the SDK's challenge function and the server secret

**Steps**
1. Vectors: compute each vector's id with the SDK's challenge function, and independently with HMAC-SHA256
2. Variants A to C: request the resource without credentials and read the WWW-Authenticate Payment challenge
3. Decode the request and opaque auth-params
4. Independently compute the expected id: HMAC-SHA256 with the server secret over realm|method|intent|request|expires|digest, then header when present, then always opaque (empty slot when absent), encoded as unpadded base64url
5. Variant D: compute the id with the same bound fields and two different top-level descriptions, and with two different descriptions inside the request JSON

**Expected result**
- Step 1: both computations give the expected ID of each vector (neither header nor opaque, header alone, header with opaque)
- Step 3: request and opaque are unpadded base64url of JSON whose bytes equal its JCS (RFC 8785) serialization; opaque is a flat object whose values are all strings; variant C's opaque carries the route values
- Step 4: the challenge id equals the computed id (description is not part of the input)
- Step 5: the same bound fields reproduce the issued id; the two top-level descriptions give the same id; the two descriptions inside the request give different ids

**Notes**
- The SYS-111 layout is a SHOULD; a stateful server with another id scheme passes SYS-111 if it binds the same fields (SYS-112 checks that). mppx 0.15 uses the published layout, so step 4 applies.
- The vectors come from the pinned base draft (8 December 2026 text, SHA-256 37d4b124…, stored in requirements/reference/published/). The published text, SYS-111 and BASE-027 all put header before opaque.
- Variant D uses the SDK's challenge function because the SDK's route options cannot put a description inside the request JSON, and two issued challenges never share an id (fresh opaque nonce).
- Automated: automation/tests/st/challenge-binding.test.ts


## TC-ST-006 Server rejects a credential whose echoed challenge was changed
Covers: SYS-109, SYS-110, SYS-112
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Same setup as TC-ST-001, with a route that issues expires and opaque, and the default credential field (Authorization)
- A valid transaction credential is created for the challenge, then its echoed challenge is changed before sending:
  - Variant A: realm
  - Variant B: method
  - Variant C: intent
  - Variant D: request (amount in the JSON, re-encoded)
  - Variant E: expires
  - Variant F: digest added (the server issues none)
  - Variant G: opaque (one value)
  - Variant H: header added (Payment-Authorization)
  - Variant I: description changed (top-level, not bound)
  - Variant J: an unknown parameter added to the echoed challenge and an unknown field added to the credential payload

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential and the test changes it as the variant says
3. Send the changed credential in Authorization
4. Check the simulated node broadcast count and the handler call count

**Expected result**
- Variants A to H: step 3 returns 402 with a fresh challenge with a new id and no Payment-Receipt; Problem Details names the failure (invalid challenge or verification failed); broadcast count 0; the handler did not run
- Variants I and J: step 3 returns 200 with a Payment-Receipt with status "success"; broadcast count 1; the handler ran exactly once

**Notes**
- Variant I checks that description is not bound (SYS-109) on the server's verification side; TC-ST-005 checks it on issuance.
- Variant J checks that unknown parameters and fields are ignored (SYS-110) while known ones stay bound.
- Every variant uses a new challenge, so a rejection cannot come from replay protection.
- The default field is used because the SDK reads credentials only from Authorization (TC-ST-009); with Payment-Authorization that bug would hide every binding check.
- Automated: automation/tests/st/challenge-binding.test.ts


## TC-ST-007 Client echoes the challenge unchanged and ignores unknown fields
Covers: SYS-108, SYS-110
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a proxy in front of it

**Preconditions**
- Same setup as TC-ST-001. The proxy answers the client's first request with a challenge as a newer server would issue it, bound with the server's secret so the server can verify it:
  - opaque {"order":"o-1","ref":"x y/z"} (a value with characters base64url must carry)
  - an unknown auth-param ext="1"
  - an unknown field in the request JSON and an unknown field in methodDetails
  - no methodDetails version
- Later requests pass through the proxy unchanged

**Steps**
1. Client (the SDK's fetch wrapper) requests the resource and receives the 402 challenge from the proxy
2. Client creates a transaction credential and retries the request with it
3. Decode the credential's echoed challenge

**Expected result**
- Step 2: the client creates the credential (it does not reject the unknown parameter or fields, and treats the absent version as version 1); the response is 200 with a Payment-Receipt with status "success"; broadcast count 1
- Step 3: opaque is byte-identical to the opaque auth-param of the challenge; request is byte-identical to the request auth-param (unknown fields kept); id, realm, method, intent and expires equal the challenge's

**Notes**
- The SDK server drops unknown request fields when it issues a challenge, so the proxy stands in for a newer server.
- The server side of SYS-108 (opaque is bound) is TC-ST-005 variant C and TC-ST-006 variant G.
- Automated: automation/tests/st/challenge-binding.test.ts


## TC-ST-008 Client sends one credential, in the selected field only
Covers: SYS-116, SYS-118
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a request recorder in front of it

**Preconditions**
- Same setup as TC-ST-001; the client is the SDK's fetch wrapper; the recorder logs the headers of every request the client sends
- Route variants:
  - Variant A: no header auth-param (default Authorization)
  - Variant B: header=Payment-Authorization
  - Variant C: header=X-Payment (a value the client does not support), set by rewriting the challenge in the recorder

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client pays the challenge and retries
3. Read the headers of every retry from the recorder

**Expected result**
- Variant A: the retry carries exactly one Authorization: Payment credential and no Payment-Authorization header
- Variant B: each retry carries exactly one Payment-Authorization: Payment credential; Authorization carries no Payment credential
- Variant C: the client sends no Payment credential in any header (no retry, or a retry without a credential); nothing is broadcast

**Notes**
- Variant B may see several retries: the server does not accept the credential from Payment-Authorization (TC-ST-009), so the client retries; each retry is checked.
- Variant C rewrites the challenge, so the server would reject it anyway (TC-ST-006); the check here is only what the client sends.
- Automated: automation/tests/st/credential-field.test.ts


## TC-ST-009 Server accepts a credential only from the selected field, once
Covers: SYS-117, SYS-118
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Same setup as TC-ST-001, with two routes: one with the default field (Authorization), one with header=Payment-Authorization
- A valid transaction credential for each route's challenge

**Steps**
1. Request each route without credentials and read every challenge the server issues
2. Payment-Authorization route: send the valid credential in Authorization instead
3. Default route: send the valid credential in Payment-Authorization instead
4. Default route: send a request carrying two Payment credentials (one Authorization value with two Payment credentials, both valid for fresh challenges)
5. Check the simulated node broadcast count and the handler call count after each step

**Expected result**
- Step 1: no challenge has a header auth-param other than Payment-Authorization
- Steps 2 and 3: 402 with a fresh challenge and no Payment-Receipt; broadcast count unchanged; the handler did not run
- Step 4: 400 (SHOULD); nothing settled

**Notes**
- The 400 in step 4 is a SHOULD of SYS-118.
- Automated: automation/tests/st/credential-field.test.ts


## TC-ST-010 Other authentication never consumes a payment
Covers: SYS-102, SYS-103, SYS-127
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with an other-authentication check (mppx attestation) in front of the paid route

**Preconditions**
- Same setup as TC-ST-001; the route requires an API key in the X-Api-Key header, checked as an mppx attestation verifier; the Payment credential uses the default field (Authorization)
- Keys: VALID (authenticated, allowed), DENIED (authenticated, denied by policy), and a malformed key

**Steps**
- Variant A (no Payment credential):
  1. Request without a key
  2. Request with the malformed key
  3. Request with DENIED
- Variant B (with a Payment credential):
  1. Request with VALID and receive the 402 challenge
  2. Client creates a transaction credential
  3. Send it with the malformed key
  4. Check the broadcast count, the handler call count and that no receipt was issued
  5. Send the same credential again, with VALID, before the challenge expires
  6. Check the broadcast count and the handler call count

**Expected result**
- Variant A: steps 1 and 2 return 401, step 3 returns 403, not 402 (SYS-102); none carries a Payment challenge (SHOULD)
- Variant B:
  - Step 3: 401, no Payment-Receipt
  - Step 4: broadcast count 0, handler not run: the challenge and the proof were not consumed
  - Step 5: 200 with a Payment-Receipt with status "success", for the original challenge id (processed as a first presentation)
  - Step 6: broadcast count 1, handler ran exactly once

**Notes**
- Variant A checks SHOULD parts of SYS-102 and SYS-103; variant B checks the MUST parts.
- The key is in its own header, not Authorization with Payment-Authorization for Payment (the SYS-103 SHOULD), because the SDK reads credentials only from Authorization (TC-ST-009); that bug would hide these checks.
- mppx maps a verifier's outcomes to statuses: invalid → 401, absent or unverified → 403. A missing key is "absent".
- SYS-127's client-side rules (resend the other authentication, retry after 403 only when invited) depend on how the app wraps the client; they are not covered here.
- Automated: automation/tests/st/other-auth.test.ts


## TC-ST-011 Policy denial after settlement returns 403 without a receipt
Covers: SYS-122
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server (mppx Node listener)

**Preconditions**
- Same setup as TC-ST-001, except that the route handler denies delivery: it returns 403 with Problem Details saying payment settled, after the SDK accepted and settled the payment

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential and retries the request with it
3. Check the simulated node broadcast count and the handler call count

**Expected result**
- Step 2: 403 with no WWW-Authenticate Payment challenge and no Payment-Receipt header
- Step 3: broadcast count 1 (the payment settled); the handler ran exactly once

**Notes**
- If the SDK attaches a Payment-Receipt to the handler's 403, SYS-122 fails.
- The Problem Details wording (SHOULD) is written by the handler, not the SDK, so it is not checked.
- Whether the payer is refunded is outside SYS-122.
- Automated: automation/tests/st/other-auth.test.ts

## TC-ST-012 Valid credential for a removed resource returns 404/410 and stays unconsumed
Covers: SYS-128
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server (mppx Node listener)

**Preconditions**
- Same setup as TC-ST-001; challenges expire far enough ahead that one challenge is valid for every step
- The paid resource can be marked removed and restored by the test; while removed, the application answers 410 Gone with Problem Details before handing the request to the SDK payment handler
- Variants:
  - Variant A: credentialTypes ["transaction"] (the server broadcasts)
  - Variant B: credentialTypes ["hash"] (the client broadcasts before presenting; the simulated node returns the confirmed transfer for that transaction ID)

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a credential for the challenge (Variant B: the client broadcasts the transfer first)
3. Mark the resource removed
4. Client sends the request with the credential
5. Check the simulated node broadcast count and the handler call count
6. Restore the resource and send the same request with the same credential again

**Expected result**
- Step 4: 404 or 410, with no WWW-Authenticate Payment challenge and no Payment-Receipt header
- Step 5: Variant A: broadcast count 0 (nothing settled). Variant B: broadcast count 1 (the client's own broadcast only). Both: the paid handler did not deliver the resource
- Step 6: 200 with a Payment-Receipt (the credential and the challenge were not consumed in step 4). Variant A: broadcast count 1. Variant B: broadcast count still 1 and the receipt reference is the transaction ID from step 2

**Notes**
- Step 6 is how "not consumed" is observed: a consumed challenge or transaction ID would be rejected there (SYS-112, SYS-401).
- The exception for a retry answered with a stored successful response (SYS-121) is not exercised: the credential never succeeded before step 6.
- The mppx payment handler validates and settles in one call, so the application checks that the resource exists before calling it (if it needs the validated credential first, mppx `validateCredential()` is non-mutating and the TRON charge method implements it). An application that checks only in the paid handler (after settlement) shows broadcast count 1 in step 5 for Variant A and fails SYS-128.
- Variant B: the payment settled on-chain before the credential was presented; recovery of that payment is method-defined (base §4.2) and not checked here beyond step 6.
- Automated: automation/tests/st/removed-resource.test.ts

## TC-ST-013 Charge request carries the shared fields in the required format
Covers: SYS-201, SYS-106
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; the client counts signatures and the simulated node counts broadcasts
- Server route with amount 1000000, description "tc-st-013" and externalId "order-tc-st-013"
- Client-side challenges are built by hand and signed with the server secret (SDK challenge function), so the server's own checks do not stop them; each one differs from the valid request only in the field under test
- Variants:
  - Variant A (server): the challenge the server issues for the route
  - Variant B (client): amount "1.5"
  - Variant C (client): amount "-1"
  - Variant D (client): amount "1e6"
  - Variant E (client): amount "+1000000"
  - Variant F (client): currency missing
  - Variant G (client): recipient missing
  - Variant H (client): an expires field inside the request JSON, in addition to the expires auth-param
  - Variant I (client, control): the valid request, built the same way

**Steps**
1. Variant A: request the resource without credentials and decode the request auth-param
2. Variants B to I: give the challenge to the SDK client and ask it to create a credential
3. Check the client signature count and the simulated node broadcast count

**Expected result**
- Step 1 (A): amount is "1000000" (digits only, no sign, decimal point or exponent); currency and recipient are present; description and externalId are strings; the request JSON has no expires field, and the expires auth-param is present
- Step 2 (B to H): the client refuses the challenge with an error
- Step 2 (I): the client creates a credential
- Step 3 (B to H): signature count 0 and broadcast count 0

**Notes**
- Variant I shows that the hand-built challenges are otherwise acceptable, so each refusal in B to H comes from the field under test.
- Description and externalId as non-strings are not tested on the client: the SDK route options accept strings only, and the server side is covered by A.
- mppx sends description as a top-level auth-param, not inside the request; A checks it only when present in the request.
- Automated: automation/tests/st/request-fields.test.ts

## TC-ST-014 Client rejects a challenge for a chainId it is not configured for
Covers: SYS-205
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; the client is configured for Nile only (chainIds [3448148188]); the client counts signatures and the simulated node counts broadcasts
- Challenges are built by hand and signed with the server secret; they differ from a valid Nile request only in methodDetails.chainId
- Variants:
  - Variant A: chainId 728126428 (mainnet, supported by the SDK but not configured on this client)
  - Variant B: chainId 2494104990 (Shasta, supported by the SDK but not configured on this client)
  - Variant C: chainId 3448148189 (not a TRON network)
  - Variant D (control): chainId 3448148188 (Nile)

**Steps**
1. Give the challenge to the SDK client and ask it to create a credential
2. Check the client signature count and the simulated node broadcast count

**Expected result**
- Step 1 (A to C): the client refuses the challenge with an error
- Step 1 (D): the client creates a credential
- Step 2 (A to C): signature count 0 and broadcast count 0

**Notes**
- The server-side counterpart (a server configured with an unsupported chainId refuses to start) is SYS-008, covered by TC-SIT-004.
- A and B matter most: a client that checks only "is this a TRON network" would pass C and fail them.
- Automated: automation/tests/st/request-fields.test.ts

## TC-ST-015 Accepted credential types default and are enforced
Covers: SYS-206, SYS-701
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001, without splits
- Variants:
  - Variant A (server): charge method and route configured without credentialTypes, with authorizeHash configured (required by the SDK for any hash charge)
  - Variant B (server): credentialTypes ["transaction"]; a hash credential (for a confirmed transfer) and a permit2 credential (signed for a permit2 challenge with the same terms) are sent against the transaction-only challenge
  - Variant C (client): a hand-built challenge, signed with the server secret, whose methodDetails omits credentialTypes

**Steps**
1. Variant A: request the resource without credentials and decode the request; then send a transaction credential, and with a second challenge a hash credential for a confirmed transfer on the simulated node
2. Variant B: send each hand-built credential with the challenge it answers
3. Variant C: give the challenge to the SDK client and ask it to create a credential

**Expected result**
- Step 1 (A): credentialTypes in the challenge, if present, contains only values from permit2, authorization, transaction and hash, and includes transaction (MUST) and hash (SHOULD); the transaction credential gets 200 with a Payment-Receipt (MUST); the hash credential gets 200 with a Payment-Receipt (SHOULD)
- Step 2 (B): each credential gets 402 with a fresh Payment challenge, Problem Details of a payment problem type, and no Payment-Receipt; broadcast count 0
- Step 3 (C): the client creates a transaction credential (or a hash credential), never permit2 or authorization

**Notes**
- No splits, so the credential type is the only reason for the rejection in B (TC-SIT-010 to 012 test the same rule with splits, under SYS-212).
- The SDK server defaults to ["transaction"], plus "hash" when authorizeHash is configured (src/server/Charge.ts:58). A server without authorizeHash cannot accept hash at all, so A configures it.
- The permit2 payload in B was signed for another challenge, so a server could also reject it for its witness; the automation checks that the rejection reason is the credential type.
- Automated: automation/tests/st/credential-types.test.ts
- SYS-701 is checked only for the problem type shape in B; the exact type is not fixed by SYS-206.

## TC-ST-016 Splits total strictly below the amount
Covers: SYS-210
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001 with credentialTypes ["permit2"], a Permit2 address and spender; amount 1000000; one split to account B
- The client is configured with the primary recipient and account B as allowed recipients
- Client-side challenges are built by hand and signed with the server secret
- Variants:
  - Variant A (server): split amount 1000000 (equal to amount)
  - Variant B (server): split amount 1000001 (above amount)
  - Variant C (client): split amount 1000000
  - Variant D (client): split amount 1000001
  - Variant E (server and client, control): split amount 999999

**Steps**
1. Variants A, B and E: configure the route and request the resource without credentials
2. Variants C, D and E: give the challenge (E: the one issued in step 1) to the SDK client and ask it to create a credential
3. Check the client signature count and the simulated node broadcast count

**Expected result**
- Step 1 (A, B): no Payment challenge is ever issued for the route (configuration error, or a non-402 error response)
- Step 1 (E): 402 with a challenge whose methodDetails.splits is the configured split
- Step 2 (C, D): the client refuses the challenge with an error
- Step 2 (E): the client creates a permit2 credential with two transfers: 1 to the primary recipient and 999999 to account B
- Step 3 (C, D): signature count 0 and broadcast count 0

**Notes**
- Several splits whose sum crosses the amount behave like A and B; one split is enough to test the rule.
- Settling the control credential is not needed here (TC-SIT-013 settles splits on Nile).
- Offline Permit2: the server's relayer is the Permit2 spender with permission checks that pass; the client signs TIP-712 data locally and reads a large balance and allowance.
- Automated: automation/tests/st/splits.test.ts

## TC-ST-017 Splits array, entries and memo follow the schema
Covers: SYS-211, SYS-203
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-016 (permit2, amount 1000000); split amounts are small enough that the total stays below amount
- The client is configured with the primary recipient and every split recipient as allowed recipients
- Client-side challenges are built by hand and signed with the server secret
- Variants (each on the server route and, as a hand-built challenge, on the client unless stated):
  - Variant A: splits is an empty array
  - Variant B: a split whose recipient is a Base58Check address with its last character changed (checksum fails)
  - Variant C: a split whose amount is "1.5"
  - Variant D: a split whose memo has 257 characters
  - Variant E (server only, SHOULD): 11 splits
  - Variant F (control): 10 splits, one with a memo of exactly 256 characters

**Steps**
1. Server variants: configure the route and request the resource without credentials
2. Client variants A to D: give the hand-built challenge to the SDK client and ask it to create a credential
3. Variant F: give the issued challenge to the SDK client and ask it to create a credential
4. Check the client signature count and the simulated node broadcast count

**Expected result**
- Step 1 (A to D): no Payment challenge is ever issued for the route
- Step 1 (E): no Payment challenge is issued (SHOULD)
- Step 1 (F): 402 with a challenge carrying the 10 splits and the 256-character memo unchanged
- Step 2 (A to D): the client refuses the challenge with an error
- Step 3 (F): the client creates a permit2 credential with 11 transfers (primary plus 10 splits), and every permitted token equals the request currency
- Step 4 (A to D): signature count 0 and broadcast count 0

**Notes**
- B also exercises SYS-203 (checksum validation) for split recipients. A hex address is not used: SYS-203 allows the SDK to accept 41-prefixed hex in configuration and normalize it.
- "All transfers use currency" is observed in F through the permit2 permitted tokens; a split cannot name another token in the request schema.
- 11 splits is only a SHOULD for the server; the client side has no count limit in SYS-211, so E is not run on the client.
- Automated: automation/tests/st/splits.test.ts

## TC-ST-018 Credential encoding and fields
Covers: SYS-301, SYS-702
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server; offline Permit2 for the permit2 client

**Preconditions**
- Same setup as TC-ST-001; the server offers the credential type under test; the simulated node counts broadcasts
- Client variants (SDK client, one credential each):
  - Variant A: transaction
  - Variant B: hash
  - Variant C: permit2
- Server variants (sent as the Authorization value for a fresh challenge; each starts from a valid transaction credential whose echoed challenge carries the route description "tc-st-018 ???"):
  - Variant D: the base64url value with "=" padding added
  - Variant E: the value in standard base64 ("+" and "/" in place of "-" and "_")
  - Variant F: base64url of a text that is not JSON
  - Variant G: base64url of a JSON array instead of an object
  - Variant H: challenge field missing
  - Variant I: challenge is a string
  - Variant J: payload field missing
  - Variant K: payload is a string
  - Variant L: payload.type is "cheque" (unknown type)
  - Variant M (control): the valid credential with two spaces after "Payment"

**Steps**
1. Variants A to C: client creates the credential; take the Authorization value it produces
2. Split the value into scheme and token, decode the token as base64url without padding, and parse the JSON
3. Variants D to M: send the credential and read the response
4. Check the simulated node broadcast count

**Expected result**
- Step 2 (A to C): the scheme is "Payment" followed by one or more spaces; the token uses only A-Z, a-z, 0-9, "-" and "_" (no padding); the JSON is an object whose challenge and payload are objects and whose source, if present, is a string
- Step 3 (D to K): 402 with a fresh Payment challenge, Problem Details type https://paymentauth.org/problems/malformed-credential, and no Payment-Receipt
- Step 3 (L): 402 with a fresh Payment challenge, Problem Details type https://paymentauth.org/problems/invalid-payload, and no Payment-Receipt
- Step 3 (M): 200 with a Payment-Receipt
- Step 4: broadcast count 0 after D to L; 1 after M

**Notes**
- SYS-301 allows one or more spaces between the scheme and the token, so M must be accepted.
- L is SYS-702's charge clause (an unknown payload.type is invalid-payload, not malformed-credential).
- E needs characters that standard base64 encodes as "+" or "/"; plain JSON text has none, so the route description contains "???" (0x3F encodes to "/"). Without it, E would send the same bytes as a valid credential.
- Automated: automation/tests/st/credential-encoding.test.ts

## TC-ST-019 Client echoes the challenge object
Covers: SYS-302
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001
- Variants:
  - Variant A: challenge with a description (route description "tc-st-019") and no header
  - Variant B: challenge with header="Payment-Authorization" (server option requiresAuth)
  - Variant C: challenge without header and without description
  - Variant D: challenge with a digest, built by hand and signed with the server secret (the server never sends digest)

**Steps**
1. Obtain the challenge (A to C: request the resource; D: build it) and keep its auth-params exactly as sent
2. Client creates a transaction credential for it
3. Decode the credential's echoed challenge

**Expected result**
- Step 3 (all): id, realm, method, intent and request equal the challenge's auth-params byte for byte; expires and opaque equal them when present
- Step 3 (A): description equals the challenge's description
- Step 3 (B): header is "Payment-Authorization"
- Step 3 (C): there is no header field and no description field
- Step 3 (D): digest equals the challenge's digest

**Notes**
- TC-ST-007 checks the same core fields for a challenge with unknown parameters (SYS-108, SYS-110); this case covers the optional fields.
- Whether the server then accepts the credential is not checked here (TC-ST-006, TC-ST-009).
- Automated: automation/tests/st/challenge-echo.test.ts

## TC-ST-020 source identifies the payer
Covers: SYS-303
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server; offline Permit2

**Preconditions**
- Same setup as TC-ST-001 on Nile (chainId 3448148188; hex 0xcd8690dc); payer P; another test address Q
- Server-side variants send a valid credential whose source is replaced before sending (the echoed challenge is not changed)
- Variants:
  - Variant A (client, permit2, MUST): the source the client sends
  - Variant B (client, transaction, SHOULD): the source the client sends
  - Variant C (client, hash, SHOULD): the source the client sends
  - Variant D (server, permit2): source did:pkh:tron:0xcd8690dc:P (deprecated hex chain reference)
  - Variant E (server, transaction): source did:pkh:tron:0xcd8690dc:P
  - Variant F (server, permit2): source did:pkh:tron:728126428:P (another chain)
  - Variant G (server, transaction): source did:pkh:tron:728126428:P
  - Variant H (server, permit2): source did:pkh:tron:3448148188:Q (not the signer)
  - Variant I (server, authorization): source naming an address that is not the signer (skipped, see Notes)

**Steps**
1. Variants A to C: client creates the credential; decode it and read source
2. Variants D to I: send the changed credential and read the response
3. Check the simulated node broadcast count

**Expected result**
- Step 1 (A): source is did:pkh:tron:3448148188:P (decimal chain reference, Base58 address)
- Step 1 (B, C): source is present and is did:pkh:tron:3448148188:P
- Step 2 (D, E): 200 with a Payment-Receipt (the hex chain reference is accepted and normalized)
- Step 2 (F, G, H, I): 402 with a fresh Payment challenge and no Payment-Receipt
- Step 3: one broadcast for each of D and E; none for F to I

**Notes**
- Variant I is skipped: authorization is R3 and no EIP-3009 token is configured (see TC-SIT-011). Enable it when SYS-208 is in scope.
- For transaction credentials the signer comes from the transaction itself; G still expects a rejection, because the SYS-303 note says the server rejects a source whose normalized chain reference differs from the challenge chainId.
- TC-SIT-007, 008 and 013 check the permit2 source on Nile and mainnet; this case adds the server side and the other types offline.
- Offline Permit2 settlement: the simulated node answers a permitWitnessTransferFrom call with one Transfer log per transfer detail, as the Permit2 contract emits.
- Automated: automation/tests/st/source.test.ts (variant I as a skipped test)

## TC-ST-021 Client validates the challenge before paying
Covers: SYS-304, SYS-106
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key; offline Permit2

**Preconditions**
- Same setup as TC-ST-001; client configured for Nile, currency T (the test token), recipients R (primary) and B (split), maxAtomicAmount 1000000; the client counts signatures and the simulated node counts broadcasts
- Challenges are built by hand and signed with the server secret; each differs from a valid challenge only in the term under test
- Variants:
  - Variant A: amount 1000001 (above maxAtomicAmount)
  - Variant B: currency is another TRC-20 address (not in currencies)
  - Variant C: primary recipient is an address not in recipients
  - Variant D (permit2): splits to B and to an address not in recipients
  - Variant E: chainId 728126428 (mainnet, not configured)
  - Variant F (permit2): splits total equal to amount
  - Variant G: expires one minute in the past (transaction)
  - Variant H: expires one minute in the past (permit2)
  - Variant I (permit2, control): valid challenge whose expires is 10 minutes ahead
  - Variant J (transaction, control): valid challenge whose expires is 30 seconds ahead (shorter than the default transaction lifetime)

**Steps**
1. Give the challenge to the SDK client and ask it to create a credential
2. Check the client signature count and the simulated node broadcast count
3. Variants I and J: decode the credential

**Expected result**
- Step 1 (A to H): the client refuses the challenge with an error
- Step 2 (A to H): signature count 0 and broadcast count 0
- Step 3 (I): permit.deadline is at most the earlier of the challenge expires and 5 minutes after signing (here: 5 minutes after signing)
- Step 3 (J): the signed transaction's expiration is at most the earlier of the challenge expires and 5 minutes after signing (here: the challenge expires)

**Notes**
- E and F repeat checks also made under SYS-205 (TC-ST-014) and SYS-210 (TC-ST-016), so that SYS-304 is verified on its own.
- The validity-window rule is D26 (resolved 15 Dec 2026): refuse expired challenges; every signed authorization ends at the earlier of the challenge expiry and 5 minutes after signing. G and H also check SYS-106 (never submit for an expired challenge).
- A far-future expires is not refused under D26; I shows that the signature is still bounded.
- Transaction variants use the SDK's own TronWeb transaction builder against the simulated node, so the expiry handling checked in G and J is the SDK's.
- Automated: automation/tests/st/client-validation.test.ts
