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
