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
- The vectors come from the published base draft read on 14 December 2026, whose SHA-256 (37d4b124…) differs from the pinned baseline (bd19104e…). The local reference BASE-027 puts header after opaque; the published text and SYS-111 put it before.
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
