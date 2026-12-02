## TC-ST-001 Transaction credential settles against a simulated node
Covers: SYS-310, SYS-501
Level: system (ST)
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
