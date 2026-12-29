## TC-ST-001 Transaction credential settles against a simulated node
Covers: SYS-310, SYS-501, SYS-506
Level: system (ST)
Priority: P1
Status: draft
Env: simulated TRON node (no network, no funds), local compliance server

**Preconditions**
- Simulated TRON node: accepts broadcasts, returns a successful transaction info with one TRC-20 Transfer event from the payer to the recipient for the exact amount, and counts broadcasts. It answers transaction info on the full-node endpoint (included in a block) and on the solidity endpoint (solidified) separately, and logs when each first reports the transaction
- Server configured for Nile (chainId = 3448148188), test token as currency, recipient, amount 1000000, credentialTypes ["transaction"]
- Client configured for the same chainId, currency and recipient, maxAtomicAmount 1000000, credentialTypes ["transaction"]
- Paid resource path configured on the server (/resource); the protected handler counts its calls
- Variants:
  - Variant A (default policy): both endpoints report the transaction as soon as it is broadcast
  - Variant B (default policy, delayed inclusion): the full-node endpoint reports the transaction only 5 seconds after the broadcast (no transaction info before that); the solidity endpoint never reports it
  - Variant C (solidified policy): server configured to require a solidified block; the full-node endpoint reports the transaction at once, the solidity endpoint only 5 seconds after the broadcast

**Steps**
1. Client requests the resource without credentials and receives the 402 challenge
2. Client creates a transaction credential for the challenge
3. Check the simulated node broadcast count
4. Client retries the request with the credential in the Authorization header
5. Check the simulated node broadcast count and the handler call count
6. B and C: compare the time of the 200 with the node log

**Expected result**
- Step 3: broadcast count is 0 (the client signs but does not broadcast)
- Step 4: server responds with 200 and a Payment-Receipt header
- Step 5: broadcast count is 1 (the server broadcasts the signed transaction exactly once); the handler ran exactly once
- Receipt has status "success", method "tron" and chainId 3448148188
- Step 6 (B): the 200 comes after the full-node endpoint first reported the transaction, not before; the server neither fails nor times out during the 5-second wait; the missing solidity answer does not hold the receipt back (the default is the first block with a successful result)
- Step 6 (C): the 200 comes after the solidity endpoint first reported the transaction, not at the full-node answer

**Notes**
- Offline counterpart of TC-SIT-014; on-chain balance changes are checked there, not here.
- SYS-506: B checks the default (first successful block) and the SHOULD that the server assumes no fixed confirmation latency; C checks the configurable solidified option (D9). The SDK under test (7de840a) reads the full-node endpoint by default and the solidity endpoint when solidified is set (src/tronweb/Transport.ts line 207), with a 60-second default timeout, so a 5-second delay stays inside it.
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
Covers: SYS-109, SYS-110, SYS-112, SYS-703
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
- Variants A to H: step 3 returns 402 with a fresh challenge with a new id and no Payment-Receipt; Problem Details type invalid-challenge (the binding check fails, SYS-703); broadcast count 0; the handler did not run
- Variants I and J: step 3 returns 200 with a Payment-Receipt with status "success"; broadcast count 1; the handler ran exactly once

**Notes**
- Variant I checks that description is not bound (SYS-109) on the server's verification side; TC-ST-005 checks it on issuance.
- Variant J checks that unknown parameters and fields are ignored (SYS-110) while known ones stay bound.
- Every variant uses a new challenge, so a rejection cannot come from replay protection.
- SYS-703: A to H cover its binding-failure half (tightened 17 Dec 2026 from "invalid-challenge or verification-failed"). Its consumed-challenge half is TC-ST-027.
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
Covers: SYS-304, SYS-106, SYS-713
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
  - Variant K (permit2): credentialTypes ["permit2"] only, and methodDetails.permit2Address is a contract other than the Permit2 deployment for the challenge chainId (SYS-014)

**Steps**
1. Give the challenge to the SDK client and ask it to create a credential
2. Check the client signature count and the simulated node broadcast count
3. Variants I and J: decode the credential

**Expected result**
- Step 1 (A to H, K): the client refuses the challenge with an error
- Step 2 (A to H, K): signature count 0 and broadcast count 0
- Step 3 (I): permit.deadline is at most the earlier of the challenge expires and 5 minutes after signing (here: 5 minutes after signing)
- Step 3 (J): the signed transaction's expiration is at most the earlier of the challenge expires and 5 minutes after signing (here: the challenge expires)

**Notes**
- E and F repeat checks also made under SYS-205 (TC-ST-014) and SYS-210 (TC-ST-016), so that SYS-304 is verified on its own.
- The validity-window rule is D26 (resolved 15 Dec 2026): refuse expired challenges; every signed authorization ends at the earlier of the challenge expiry and 5 minutes after signing. G and H also check SYS-106 (never submit for an expired challenge).
- A far-future expires is not refused under D26; I shows that the signature is still bounded.
- Transaction variants use the SDK's own TronWeb transaction builder against the simulated node, so the expiry handling checked in G and J is the SDK's.
- K covers the client half of SYS-713 (SHOULD): sign a permit only for the SYS-014 deployment. The SDK drops permit2 from the usable types when the address differs (`src/client/Charge.ts:62`); with no other type offered it signs nothing. The server half is TC-ST-024 Q.
- Automated: automation/tests/st/client-validation.test.ts


## TC-ST-022 Common verification steps run in order before type-specific checks
Covers: SYS-401, SYS-701, SYS-710
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; server accepts credential type "transaction" (no authorizeHash)
- The transport records calls to transaction inspection, simulation, node queries and broadcast (type-specific verification starts at the first of these)
- Challenge S: issued by server S, whose route offers one split (account B, 1 base unit) with credentialTypes ["permit2", "transaction"] (the SDK accepts this route configuration), so the type step passes and only the splits step can reject a transaction credential
- Each variant uses a new challenge, except J, which reuses the challenge it has just paid
- Single-fault variants (one step fails, all earlier steps pass):
  - Variant A (decode): base64url of text that is not JSON
  - Variant B (type accepted): a hash credential (for a confirmed transfer) against a transaction-only challenge
  - Variant C (binding): a valid transaction credential whose echoed request amount was changed
  - Variant D (splits): a valid transaction credential for challenge S
- Two-fault variants (the earlier step must decide the outcome):
  - Variant E: C and B together (hash credential, echoed amount changed)
  - Variant F: C and D together (transaction credential for challenge S, echoed amount changed)
  - Variant G: D plus a transaction-specific fault (transaction credential for challenge S whose transfer goes to an address that is not the recipient)
  - Variant I: C plus an unknown payload.type (payload {type: "bogus"}, echoed amount changed)
  - Variant K: B and D together (hash credential for challenge S, whose credentialTypes do not include hash)
  - Variant J: B plus replay (pay a challenge with a valid transaction credential, then send a hash credential for the same, now consumed challenge)
- Variant H (control): a valid transaction credential

**Steps**
1. Request the resource and obtain a challenge (challenge S for D, F, G and K; for J, pay it first with a valid transaction credential and check 200)
2. Build the credential for the variant and send it
3. Check the response and the transport's call records

**Expected result**
- A: 402, malformed-credential
- B: 402, invalid-payload (type not accepted for the challenge)
- C: 402, invalid-challenge
- D: 402, invalid-payload (splits require permit2, SYS-212)
- E: 402, invalid-challenge (the binding step comes before the type step)
- F: 402, invalid-challenge (the binding step comes before the splits step)
- G: 402, invalid-payload (the splits step comes before transaction verification), not verification-failed
- I: 402, invalid-challenge (the binding step comes before the payload.type check, even for a type the server does not know)
- K: 402, invalid-payload, with a detail naming the type failure, not the splits failure (the type step comes before the splits step)
- J: 402, invalid-payload, with a detail naming the type failure (the type step comes before replay), not a replay rejection
- A to G and I to K: a fresh Payment challenge and no Payment-Receipt; no transaction inspection, simulation, node query or broadcast
- H: 200 with a Payment-Receipt; the transaction was inspected (one or more times) and broadcast once

**Notes**
- Each step on its own is also covered elsewhere: decoding by TC-ST-018, accepted types by TC-ST-015, binding by TC-ST-006, splits by TC-SIT-010 to 012. This case checks the order and that no type-specific work happens after an earlier failure.
- Problem types follow the SYS-701 charge table.
- E, F and I check the order in the SYS-401 text ("In order: ..."), with the binding second (decision D27, 16 Dec 2026; before D27, E expected invalid-payload). mppx verifies the HMAC binding before the SDK runs, so the binding decides E, F and I.
- K checks the type step against the splits step. Both give invalid-payload, so the order shows only in the detail; K checks the detail. The SDK checks the advertised type before splits (`assertType`, `src/protocol/Charge.ts:72-73`), as SYS-401 orders them.
- J checks that replay (charge §8, SYS-710) comes after the type and splits steps (charge §6, D27): the proof token depends on payload.type. In the SDK the challenge record is read after `assertType` (`src/server/Charge.ts:208` then 233-237). The problem type alone cannot show the order while issue 16 stands (both rejections come out as verification-failed), so J also checks the detail.
- Expiry (SYS-401 step 3) is not combined with other faults here; the server side is covered by TC-ST-028 (TC-ST-013 checks only the client). Replay on its own is covered by TC-SIT-020.
- Challenge S has to come from the server: mppx compares the echoed methodDetails with the route before the SDK runs, so a hand-built splits challenge is rejected as invalid-challenge there.
- Automated: automation/tests/st/verification-order.test.ts

## TC-ST-023 Transaction is checked for structure before broadcast
Covers: SYS-402, SYS-701
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; server accepts credential type "transaction"
- The server uses the SDK's own TronWeb transport for transaction inspection and the account-permission check; the simulated node answers the account query with an unmodified account (own key, weight 1, threshold 1)
- Each variant starts from a valid signed TRC-20 transfer for the challenge (to the recipient, the exact amount), changes one thing, and is signed again by the payer over the resulting transaction ID, so only the clause under test can fail
- Variants:
  - Variant A: the payer signed a hash other than SHA-256(raw_data) (a credential carries no txID field; the server computes the txID from raw_data)
  - Variant B: two TriggerSmartContract contracts (the transfer twice)
  - Variant C: one contract of another type (TransferContract, TRX)
  - Variant D: contract_address is another TRC-20 token
  - Variant E: call_value = 1
  - Variant F: call_token_value = 1 with a token_id (TRC-10 value)
  - Variant G: selector is not a9059cbb (approve, 095ea7b3, same arguments)
  - Variant H: transfer to an address that is not the challenge recipient
  - Variant I: transfer amount one base unit above the challenge amount
  - Variant J: transfer amount one base unit below the challenge amount
  - Variant K: 32 zero bytes appended to the calldata
  - Variant L: expiration one second in the past
  - Variant M (control): the valid transaction

**Steps**
1. Request the resource and obtain a challenge
2. Build the variant transaction and send it as a transaction credential
3. Check the response and the simulated node's broadcast count

**Expected result**
- A to I and K: 402, verification-failed
- J: 402, payment-insufficient
- L: 402, payment-expired
- A to L: a fresh Payment challenge, no Payment-Receipt, broadcast count 0
- M: 200 with a Payment-Receipt; broadcast count 1

**Notes**
- The clauses that need data from the TRON network (account permissions and multi-signature, owner account activated, the sponsored time window) are tested on Nile: TC-SIT-023, TC-SIT-016 and TC-SIT-017. The requirement's Verification is ST/SIT.
- Problem types follow the SYS-701 charge table: a valid proof below the amount is payment-insufficient, and an expired signed payment authorization is payment-expired.
- B and C are rejected by the SDK's protobuf decoder, which accepts only raw_data with one TriggerSmartContract.
- If the SDK missed a structural check and broadcast, a real node would accept K (USDT ignores trailing calldata) and funds would move; testing these clauses offline avoids that.
- Automated: automation/tests/st/transaction-structure.test.ts (offline; the transactions are built and signed by automation/src/tx.ts)

## TC-ST-024 Permit2 credential is checked before submission
Covers: SYS-404, SYS-320, SYS-321, SYS-213, SYS-701, SYS-704, SYS-713
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key; offline Permit2

**Preconditions**
- Same setup as TC-ST-001 with offline Permit2 (simulated node answers balance, allowance and Permit2 transfers); server accepts credential type "permit2"; relayer = Permit2 spender S
- Balance, allowance and account permissions are not under test here (TC-SIT-024); the simulated node reports enough balance and allowance and an unmodified account
- Each variant starts from a valid permit2 credential for the challenge, changes one thing, and the permit is signed again by the payer P with TIP-712, so only the clause under test can fail
- Variants:
  - Variant A: source omitted
  - Variant B: permit signed by another key Q, source P
  - Variant C: signed spender is Q (not methodDetails.spender, not the relayer)
  - Variant D: challenge built by hand and signed with the server secret, whose methodDetails.spender is Q; the permit is signed for spender Q
  - Variant E: deadline one minute in the past
  - Variant F: witness.challengeHash of another challenge
  - Variant G: request externalId "order-1", witness.externalId "order-2"
  - Variant H: request without externalId, witness.externalId "x" (must be the empty string)
  - Variant I: no splits, but two transferDetails entries
  - Variant J: permitted token is another TRC-20 token
  - Variant K: splits challenge (account B, 0.5 USDT); transferDetails in the wrong order (split first, primary second)
  - Variant L: primary requestedAmount one base unit below what the challenge requires
  - Variant M: primary transferDetails.to is an address that is not the recipient
  - Variant N: server configured with a Permit2 spender that is not its relayer
  - Variant O (control): valid credential, no splits, no externalId
  - Variant P (control): valid credential for the splits challenge of K
  - Variant Q: valid credential whose permit nonce Permit2 reports as already used (the simulated node answers nonceBitmap with the nonce's bit set)

**Steps**
1. Start the server (N: check whether it starts)
2. Request the resource and obtain a challenge
3. Build the variant credential and send it
4. Check the response and the simulated node's broadcast count

**Expected result**
- A to C, F to K, M and Q: 402, verification-failed
- D: 402, invalid-challenge
- E: 402, payment-expired
- L: 402, payment-insufficient
- A to M and Q: a fresh Payment challenge, no Payment-Receipt, broadcast count 0
- N: the server refuses the configuration (does not start, or answers 500 without a challenge); nothing is broadcast
- O and P: 200 with a Payment-Receipt; broadcast count 1 each

**Notes**
- B is the reverse of TC-ST-020 H (source Q, signer P).
- The SDK stops N at configuration (`src/server/Charge.ts:73`); the submitting account cannot differ from the spender at run time.
- D: mppx compares the echoed methodDetails with the route before the SDK runs, so a challenge naming another spender is an altered challenge (invalid-challenge in the SYS-701 table) and never reaches the SDK's spender check.
- I's array length is checked against the challenge's splits, so it is a transfer mismatch (verification-failed), not a wire-schema error.
- TC-SIT-007, 008 and 013 settle valid permit2 credentials on Nile and mainnet.
- E also covers SYS-704 for a Permit2 deadline that has passed (payment-expired, nothing submitted); the expired-challenge clause is TC-ST-028.
- Q covers the server half of SYS-713: an already used nonce is an ordinary verification failure (the SDK reads it at `src/server/Charge.ts:259`). The client half is TC-ST-021 K.
- Automated: automation/tests/st/permit2-checks.test.ts (permits re-signed by automation/src/permit2-sign.ts)


## TC-ST-025 Client never pays twice for the same operation
Covers: SYS-512, SYS-127, SYS-304
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key; client through the mppx fetch wrapper

**Preconditions**
- Same setup as TC-ST-001; server credentialTypes ["transaction", "hash"]; client credentialTypes ["transaction"], or ["hash"] where the variant says so; maxAtomicAmount 1000000
- The client counts signatures; the simulated node counts broadcasts from the server and from the client separately; the protected handler counts its calls
- The network between client and server can drop a paid request before the server reads it or after the server has answered (no response reaches the client), and can replace the challenge in a 402 with one built by hand and signed with the server secret (done in the fetch function given to the mppx client)
- Variants:
  - Variant A (outcome unknown, transaction): route with externalId "order-tc-st-025-a"; the server processes the credential (the simulated node receives the broadcast) and the connection is dropped before the response; the application then requests the same resource again
  - Variant B (outcome known unpaid, control for A): as A, but the connection is dropped before the server processes the credential (nothing broadcast), and the client's unpaid check (confirmUnpaid in the SDK under test) reports, after asking the simulated node, that the first transaction was never broadcast
  - Variant C (fresh challenge after a rejection, same terms): route without externalId; the simulated node refuses the first broadcast, so the server answers 402 verification-failed with a fresh challenge
  - Variant D (fresh challenge after a rejection, changed terms): as C, but the fresh challenge in the rejection is replaced by one with amount 1000001 (above maxAtomicAmount)
  - Variant E (retry after other authentication fails): route behind the API-key check of TC-ST-010 and with externalId "order-tc-st-025-e"; the first paid request uses the malformed key and gets 401; the application refreshes the key to VALID and retries before the challenge expires
  - Variant F (hash, outcome unknown): client credentialTypes ["hash"]; route with externalId "order-tc-st-025-f"; the client's transfer is confirmed on the simulated node, the connection is dropped after the server reads the hash credential and before it processes it; the application then requests the same resource again

**Steps** (run once per variant)
1. Application requests the resource through the client; the client answers the 402 with a credential
2. The variant's event happens (dropped connection, rejection with a fresh challenge, or 401)
3. A, B, E, F: the application requests the same resource again (E: with the VALID key)
4. Check the signature count, the broadcast counts, the handler call count, and the credentials the server received

**Expected result**
- A: the client signs no second credential: step 3 fails with an outcome-unknown error, or resends the original credential; signature count 1, server broadcast count 1, client broadcast count 0
- B: the client signs a new credential for the fresh challenge; step 3 returns 200 with a Payment-Receipt; signature count 2, server broadcast count 1
- C: the client builds a new credential that echoes the fresh challenge (new challenge id, new signed transaction), not the first credential; the request returns 200; signature count 2, server broadcast count 2 (the first one refused)
- D: the client refuses the fresh challenge (SYS-304): no second credential, signature count 1, the request ends with the 402
- E: the retry carries the original credential: same challenge id and same signed transaction as the request that got 401; it returns 200 with a Payment-Receipt for the original challenge id; signature count 1, server broadcast count 1, handler ran once
- F: client broadcast count 1 (no second transfer); if the client sends a hash credential in step 3, it carries the txID of the first transfer and the server answers 200 for the fresh challenge; otherwise step 3 fails with an outcome-unknown error

**Notes**
- One test case for all of SYS-512: every variant checks that a retry never starts a second payment, and the controls (B, C) show that the client still pays when it should.
- A and E use an externalId because the SDK under test (7de840a) links retries of one operation by externalId or an application order ID (client paymentStore); without one, every new challenge is a new operation. C runs without one so that the fresh challenge is a new operation.
- E checks the client side of SYS-127 (resubmit the same Payment credential under its original unexpired challenge after a 401). TC-ST-010 checks the server side.
- F checks the MAY of SYS-512 (reuse a confirmed, unconsumed txID with matching terms) together with its MUST (no second transfer while the outcome is unknown).
- From the SDK code (src/client/Charge.ts lines 71–74), E is expected to fail: the SDK client keeps the first credential for its challenge only and, for a new challenge of the same order, raises an outcome-unknown error instead of resending it.
- D10 (response status and retry of a pending attempt) is still open; none of these variants depends on the status the server returns for a pending attempt.
- Automated: automation/tests/st/no-double-pay.test.ts


## TC-ST-026 No Payment-Receipt on any non-2xx response
Covers: SYS-602
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; server accepts "transaction" and "hash"; a second route behind the API-key check of TC-ST-010; a route that the application can mark removed (TC-ST-012); a route whose handler denies delivery after payment with 403 (TC-ST-011)
- Variants (each produces one kind of non-2xx answer; the way to produce it is the one of the named test case):
  - Variant A: 400: one request carrying two Payment credentials (TC-ST-009 step 4)
  - Variant B: 401: valid credential with a malformed API key (TC-ST-010)
  - Variant C: 403 before payment: the API key is recognized but denied by policy (TC-ST-010)
  - Variant D: 403 after settlement: the handler denies delivery (TC-ST-011)
  - Variant E: 404/410: valid credential for a removed resource (TC-ST-012)
  - Variant F: 402 invalid-challenge: echoed realm changed (TC-ST-006 A)
  - Variant G: 402 malformed-credential: credential that is not base64url JSON (TC-ST-018)
  - Variant H: 402 verification-failed: transfer to another recipient (TC-ST-023 H)
  - Variant I: 402 payment-insufficient: amount one base unit below (TC-ST-023 J)
  - Variant J: 402 payment-expired: credential for a challenge that has expired (built as in TC-ST-028 A)
  - Variant K: 5xx after the broadcast: the simulated node fails every transaction-info query (RPC outage)
  - Variant L: 5xx or other non-2xx after the broadcast: the transaction is never included and the confirmation timeout passes
  - Variant M: 5xx before the broadcast: the node fails while the server checks its configuration, and the application started serving without awaiting the SDK's `ready` promise
  - Variant N (control): a valid credential gets 200 with a Payment-Receipt

**Steps** (run once per variant)
1. Request the resource and obtain a challenge (C: without a key)
2. Produce the variant's response
3. Read the status, the headers and the body

**Expected result**
- A to M: the status is not 2xx; there is no Payment-Receipt header
- A to M: every error body is Problem Details (content type application/problem+json, with type, title and status); the failure is expressed only by the status and the Problem Details
- K and L: no Payment-Receipt even though the transaction was broadcast; broadcast count 1; the handler did not run
- N: 200 with a Payment-Receipt

**Notes**
- Most test cases already check "no Payment-Receipt" for their own rejection; this case gathers every kind of non-2xx answer in one place, and adds the answers after a broadcast (K, L) and before one (M), where a receipt could leak.
- The status of K and L depends on D10 (open); the test does not check which non-2xx status it is.
- A, B, C and E are answered before payment processing; the receipt is checked anyway, since SYS-602 has no exception.
- Last run (17 Dec 2026): A fails because the request is settled with 200 (issue 10); D fails because the 403 carries a Payment-Receipt (issue 11); B and C have no receipt but fail the Problem Details check: mppx's attestation answers 401/403 with a text/plain body (issue 21). K, L and M pass.
- Automated: automation/tests/st/no-receipt-on-error.test.ts


## TC-ST-027 Unknown or consumed challenge id is rejected as invalid-challenge
Covers: SYS-703, SYS-701
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key

**Preconditions**
- Same setup as TC-ST-001; server accepts credential type "transaction"; no idempotent-retry support in the test application (SYS-121 does not apply)
- Variants:
  - Variant A: a challenge with an id the server never issued (the id is changed in the echoed challenge, so the binding check fails), with a valid signed transaction
  - Variant B: a challenge already paid in an accepted payment, presented again with a different valid proof (a new signed transaction for the same terms)
  - Variant C: the accepted credential of B's first payment, sent again unchanged
  - Variant D (control): a fresh challenge with a valid credential

**Steps** (run once per variant)
1. Request the resource and obtain a challenge
2. B and C: pay it with a valid credential and keep it (200)
3. Send the variant credential
4. Check the response, the broadcast count and the handler call count

**Expected result**
- A, B, C: 402 with Problem Details type invalid-challenge, a fresh Payment challenge and no Payment-Receipt
- A, B, C: no broadcast in step 3; the handler does not run again (B, C: it ran once, in step 2)
- D: 200 with a Payment-Receipt; broadcast count 1

**Notes**
- The binding-failure half of SYS-703 is also checked for each bound field in TC-ST-006 A to H.
- B and C present a consumed challenge with an accepted payload.type, so by charge §6 (D27) every step up to the splits step passes and the rejection is the replay one; SYS-703 requires invalid-challenge for it, while a reused proof under a new challenge is verification-failed (TC-SIT-020).
- Last run (17 Dec 2026): A and D pass. B and C fail: the SDK answers verification-failed, with "Payment credential does not match the reserved charge." (B) and "Challenge already used." (C, `src/server/Charge.ts:236`); mppx does not track used challenges (issue 20).
- Automated: automation/tests/st/challenge-reuse.test.ts


## TC-ST-028 Expired challenge is rejected as payment-expired, even with a valid payment
Covers: SYS-704, SYS-701
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key; offline Permit2

**Preconditions**
- Same setup as TC-ST-001, with routes for "transaction", "permit2" (offline Permit2 as TC-ST-024) and "hash"; challenges are issued by the route with its default lifetime
- The challenge is one the server really issued: the SDK keeps a registry of issued challenges, so a challenge signed by the test with another expires is unknown (invalid-challenge)
- Credentials are built by the test harness after the challenge has expired, so that the payment itself is still valid (the SDK client bounds its authorizations by the challenge expiry, D26):
  - Variant A: transaction credential whose transaction expiration is 60 seconds after signing
  - Variant B: permit2 credential whose permit deadline is 5 minutes after signing
  - Variant C: hash credential for a transfer the client broadcast and the simulated node reports as successful
  - Variant D (control): A, sent before the challenge expires

**Steps** (run once per variant)
1. Request the resource and obtain a challenge
2. Let the challenge expire: move the clock one second past its expires (D: skip this step)
3. Build the variant credential
4. Send the credential
5. Check the response, the broadcast and submission counts and the handler call count

**Expected result**
- A, B, C: 402 with Problem Details type payment-expired, a fresh Payment challenge and no Payment-Receipt
- A, B: nothing broadcast or submitted; C: the server makes no transfer of its own
- A, B, C: the handler does not run
- D: 200 with a Payment-Receipt; broadcast count 1

**Notes**
- The second clause of SYS-704 (a Permit2 deadline that has passed) is TC-ST-024 E; the token-authorization clause belongs to authorization credentials (R3).
- mppx checks the challenge expiry before the SDK runs (`Expires.assert`), and the SDK checks it again for hash credentials and before broadcast.
- Automation moves only the clock (Date) instead of waiting for the default lifetime; the server, the simulated node and the harness all read the same clock.
- Automated: automation/tests/st/challenge-expiry.test.ts


## TC-ST-029 Concurrent submissions settle at most one payment
Covers: SYS-712, SYS-710
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server(s) with a known secret key

**Preconditions**
- Same setup as TC-ST-001; server accepts "transaction" and "hash"; the simulated node reports a broadcast transaction in a block only 1 second after the broadcast, so concurrent requests overlap while the first one is still settling
- The handler counts its calls; the simulated node counts broadcasts and records which transactions it saw
- Variants (all requests of a variant are sent at the same moment):
  - Variant A: the same transaction credential sent 5 times
  - Variant B: two different valid transaction credentials (two different signed transfers) for the same challenge
  - Variant C: one transfer the client broadcast, sent as a hash credential under two different challenges
  - Variant D: as B, but against two server instances that share one store (two servers built on the same store, secret and realm)
  - Variant E: two sponsored transaction credentials from the same payer for two challenges (resource sponsorship, SYS-515): the attempts are handled one after the other

**Steps** (run once per variant)
1. Request the challenge(s)
2. Build the variant credentials
3. Send all requests at once and wait for every response
4. Check the responses, the broadcast count and the handler call count

**Expected result**
- A to D: exactly one 200 with a Payment-Receipt; every other response is non-2xx without a Payment-Receipt
- A, B, D: broadcast count 1 (one server-initiated payment); C: no broadcast by the server; one accepted charge
- A to D: the handler ran exactly once
- E: the second sponsored attempt starts only after the first has finished (no overlapping delegation for one payer)
- D: the losing request is refused by the shared reservation, not as an unknown challenge (not invalid-challenge)

**Notes**
- A shares a challenge and a proof, B and D share a challenge with different proofs, C shares a proof across challenges: the three cases SYS-712 names.
- D checks the "across server instances" clause: the reservation lives in the shared store (SYS-710, SYS-711), not in one server's memory.
- E: the SDK has no resource sponsorship (TC-SIT-015), so E is expected to fail until it does.
- The status of the losing requests is not fixed here (D10 is open for pending attempts); only "not 2xx and no receipt" is checked.
- Verification is ST only for now (decided 17 Dec 2026); a Nile run would need permit2 credentials while issue 04 blocks transaction credentials.
- Last run (17 Dec 2026): A to D pass (the losers get verification-failed: "does not match the reserved charge" or "already been consumed"); E fails because the SDK offers no resourceSponsor (issue 06).
- Automated: automation/tests/st/concurrency.test.ts


## TC-ST-030 Sensitive data never appears in logs or error responses
Covers: SYS-802
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with a known secret key; a local fake node endpoint that answers HTTP 500

**Preconditions**
- Known marker values, unique enough to search for:
  - payer signer key (client) and relayer signer key (server, Permit2 spender)
  - node API key, set as the TRON-PRO-API-KEY header of the server's TronWeb transport
  - every credential the client sends and every Payment-Receipt the server returns during the case
- Everything the server and client processes write is captured: console (log, info, warn, error, debug), process stdout and stderr
- Every response body and header the client receives is captured
- Variants (each runs one flow and keeps all captured output):
  - Variant A: a successful transaction charge (receipt issued)
  - Variant B: a successful permit2 charge (the relayer signs and submits)
  - Variant C: a rejected credential (transfer to another recipient: verification-failed)
  - Variant D: a malformed credential (malformed-credential)
  - Variant E: the server's TronWeb transport, carrying the API key, gets HTTP 500 from the node while it checks a transaction (an internal error on the server)
  - Variant F: the node fails after the broadcast (outcome unknown)
  - Variant G: the client's own node calls fail while it builds a credential (client-side error)

**Steps** (run once per variant)
1. Start capturing output
2. Run the variant flow
3. Stop capturing and search all captured output, response bodies and thrown error messages for each marker value (also in lowercase and hex/base64 forms where they apply)
4. Search each thrown error object, rendered in full (as an application logging it would print it), for the signer keys and the node API key
5. E and G: check that the failing node received the API key (so the key path was exercised)

**Expected result**
- No signer key and no node API key appears anywhere (output, responses or error messages)
- No credential appears in any log output or error message; a credential appears only in the request that carried it
- No receipt appears in any log output; a receipt appears only in the Payment-Receipt header of the 2xx response that carried it
- No signer key or node API key inside a thrown error object
- A to D, F, G: the flow ends as it would without capturing (the capture does not change the outcome)

**Notes**
- The "held in memory only and cleared after use" clause cannot be observed from outside the process; it is left to code review.
- E is the riskiest path: TronWeb's HTTP errors keep the request configuration, including headers, and mppx prints internal errors to the console (`dist/server/Mppx.js:684` and `863`).
- The test harness' own trace (automation/src/trace.ts) is not captured; it is test tooling, not part of the SDK.
- Captured objects are rendered with no depth limit, as a structured logger would serialize them.
- Last run (17 Dec 2026): A to F pass; the server logged nothing in any variant, and E answered 500 with no key in the body. G fails on step 4: the error the SDK client throws when its node answers 500 is TronWeb's AxiosError, which keeps the request configuration, including the TRON-PRO-API-KEY header; its message is clean. An application that logs the error object leaks the node API key (issue 22).
- Automated: automation/tests/st/sensitive-data.test.ts (capture helpers in automation/src/capture.ts)


## TC-ST-031 Challenge-binding secret stays server-side and survives rotation
Covers: SYS-803
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server(s) with known secret keys S1 and S2

**Preconditions**
- Same setup as TC-ST-001; the server's binding secret is S1, a marker value
- Output and response capture as TC-ST-030
- Variants:
  - Variant A: disclosure: a paid request, a rejected credential (altered echoed challenge, invalid-challenge) and a malformed credential, all against S1
  - Variant B: rotation: challenge C1 issued under S1; the server is restarted with S2 as its secret (the previous secret S1 kept as allowed for verification, if the server can take one), on the same store; a valid credential for C1 is sent before C1 expires
  - Variant C (control for B): a challenge issued under S2, paid on the same restarted server

**Steps**
1. A: run the three requests and search all captured output, response bodies and headers for S1 (also its hex and base64 forms)
2. B: request C1, restart with S2, create a credential for C1 and send it
3. C: request a challenge from the restarted server and pay it

**Expected result**
- A: S1 appears nowhere: not in any response, header, error message or log output
- B: 200 with a Payment-Receipt; the C1 challenge verifies after rotation because it has not expired
- C: 200 with a Payment-Receipt

**Notes**
- mppx takes a single `secretKey` and has no setting for a previous secret, so the restarted server knows S2 only.
- Last run (17 Dec 2026): A and C pass. B fails: 402 invalid-challenge, "challenge was not issued by this server." Rotation without breaking issued challenges is left to the application (for example, draining old challenges before switching) (issue 23).
- Automated: automation/tests/st/binding-secret.test.ts
- The secret is generated or held by the application (Implementer mppx/app); this case checks what mppx and the SDK do with it.


## TC-ST-032 Other authentication is kept apart from the payment
Covers: SYS-807, SYS-103
Level: system (ST)
Priority: P1
Status: automated
Env: simulated TRON node (no network, no funds), local compliance server with the API-key attestation of TC-ST-010; a second local server on another origin

**Preconditions**
- Same server as TC-ST-010: the route needs a valid API key (attestation) and a payment
- Origin O1 (the paid server) answers the resource request with a 307 redirect to origin O2; O2 records every request header it receives
- Variants:
  - Variant A (server): a valid Payment credential, no API key, and the Payment-Receipt of an earlier paid request in the request headers
  - Variant B (server): a valid Payment credential, no API key; the credential's echoed opaque carries the valid API key value
  - Variant C (server, control): valid API key and valid Payment credential
  - Variant D (client): the SDK client (mppx fetch) requests O1 with an Authorization: Bearer token and is redirected to O2
  - Variant E (client): as D, with a Cookie header
  - Variant F (client): as D, with the API key in a custom header (x-api-key)
  - Variant G (client, control): as D, but the redirect stays on O1 (same origin): the headers are kept

**Steps**
1. A to C: send the request and check the response, the broadcast count and the handler call count
2. D to G: run the client request through the redirect and read the headers O2 (or O1 for G) received

**Expected result**
- A: 401 or 403; the receipt is not accepted as proof of the API key; nothing is settled and the handler does not run
- B: not 2xx (401, 403, or 402 invalid-challenge, see Notes); the opaque value is not accepted as proof of the API key; nothing is settled and the handler does not run
- C: 200 with a Payment-Receipt
- D, E, F: O2 receives no Authorization, Cookie or x-api-key header and no Payment credential
- G: the same-origin request keeps its headers

**Notes**
- The intermediary clause (a proxy forwarding a paid request to another origin) is deployment behaviour and is not tested here.
- The mppx client strips a fixed list of headers on a cross-origin redirect (authorization, cookie, proxy-authorization and Payment headers, `dist/client/Mppx.js:257-322`). A custom header such as x-api-key is not on that list, so F is expected to fail unless the client lets the application name its credential headers. The requirement is a SHOULD for sending only to the issuing origin and a MUST for stripping on a cross-origin redirect.
- D to G use the mppx client's fetch (`ClientMppx.fetch`): the unpaid request follows redirects through the runtime's fetch, which drops Authorization and Cookie on a cross-origin redirect; mppx refuses to send a Payment credential to another origin.
- Last run (17 Dec 2026): A to E and G pass. F fails: O2 received x-api-key (issue 24).
- Automated: automation/tests/st/auth-boundaries.test.ts
- B: if mppx rejects the altered echoed challenge before the attestation runs, the answer may be 402 invalid-challenge; that also meets the requirement (the opaque value is not accepted), so the expected result is "not 200 and nothing settled" with the status recorded.
