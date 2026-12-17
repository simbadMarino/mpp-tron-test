# TRON method: system integration test cases (SIT)

**Preconditions for every TC-SIT case**
- The recipient address and the server fee payer (relayer / Permit2 spender) account are different accounts, so a payment to the recipient can be told apart from one to the fee payer. A case run with both set to the same address is not valid; automation skips it.

## TC-SIT-001 Server issues challenge for Supported networks (Nile)
Covers: SYS-008, SYS-124
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile network, local compliance server

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188) with a Nile node endpoint
- Server fee payer (spender) and recipient addresses configured, as different accounts

**Steps**
1. Client requests for resource

**Expected result**
- Server responds with 402 and Cache-Control: no-store
- Decoded request has methodDetails.chainId = 3448148188

**Notes**
- None


## TC-SIT-002 Server issues challenge for Supported networks (Shasta)
Covers: SYS-008, SYS-014, SYS-124
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Shasta network, local compliance server

**Preconditions**
- Configure the SDK for Shasta testnet network (chainId = 2494104990) with a Shasta node endpoint
- Server fee payer (spender) and recipient addresses configured, as different accounts

**Steps**
1. (Variant A) Client requests for resource
2. (Variant B) Configure the SDK for Shasta with credential type "permit2" and a spender, and create the server

**Expected result**
1. Server responds with 402 and Cache-Control: no-store; decoded request has methodDetails.chainId = 2494104990; credentialTypes does not include "permit2", methodDetails has no permit2Address and the request has no splits
2. Server creation fails with a configuration error (no Permit2 deployment on Shasta); no challenge is ever served

**Notes**
- None


## TC-SIT-003 Server issues challenges for Supported networks (Mainnet)
Covers: SYS-008, SYS-124
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Mainnet network, local compliance server

**Preconditions**
- Configure the SDK for Mainnet network (chainId = 728126428) with a mainnet node endpoint
- Server fee payer (spender) and recipient addresses configured, as different accounts

**Steps**
1. Client requests for resource

**Expected result**
- Server responds with 402 and Cache-Control: no-store
- Decoded request has methodDetails.chainId = 728126428

**Notes**
- No funds are spent; the unpaid request does not touch the chain.


## TC-SIT-004 Server refuses to start for unsupported or mismatched network
Covers: SYS-008
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Unsupported network / chainId; Nile and Shasta node endpoints

**Preconditions**
- A Shasta node endpoint (reports chainId 2494104990), for variant B

**Steps**
1. (Variant A) Configure the SDK with an unsupported chainId (3448148189) and start the server
2. (Variant B) Configure the SDK for Nile (chainId = 3448148188) but point the node endpoint to Shasta, and start the server

**Expected result**
1. Server initialization fails with a configuration error; no challenge is ever served
2. Server initialization fails with a chainId mismatch error; no challenge is ever served

**Notes**
- The refusal happens at startup, not as an HTTP status per request. The server must never respond 402 in either variant.


## TC-SIT-005 Server response on unpaid request
Covers: SYS-101, SYS-102, SYS-104
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet

**Preconditions**
- Configure the SDK for Nile testnet network
- SDK server started with the TRON charge method
- A resource path configured as paid (/resource)

**Steps**
1. Send a plain GET /resource from client with NO Authorization AND NO Payment-Authorization header.
2. Send another plain GET /resource from client with NO Authorization AND NO Payment-Authorization header.
3. Send a GET to a path that does not exist (/nonexistent-resource)

**Expected result**
1. Server responds with 402 status, WWW-Authenticate holds at least one Payment challenge with method="tron" and intent="charge", and non-empty id, realm, request and expires
2. Server responds with 402 status, the challenge id is fresh (different than step 1 challenge id)
3. Server responds with 404 and no Payment challenge

**Notes**
- An unpaid request does not touch the chain, so this case can also run at ST level with a stub node.


## TC-SIT-006 Unpaid request has no side effects
Covers: SYS-120
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network
- Server fee payer (spender) address known
- App-side resource handler call counter at 0
- Record the server fee payer account's transaction list (TronGrid or tronscan)

**Steps**
1. Client requests for resource
2. Wait at least 2 blocks, then read the server fee payer account's transaction list again

**Expected result**
- Server responds with 402
- No new transaction from the server fee payer account on Nile
- Resource handler call counter is still 0
- The 402 body contains no resource content

**Notes**
- None


## TC-SIT-007 Request flow completes (Nile permit2 approved)
Covers: SYS-014, SYS-126, SYS-204, SYS-320, SYS-321, SYS-503, SYS-505, SYS-508, SYS-514, SYS-601
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Payer account activated, holding at least 1.5 USDT, with Permit2 allowance of at least 1.5 USDT; no extra TRX for fees
- Server fee payer (spender) account funded with TRX/Energy for one Permit2 transfer
- App-side resource handler call counter at 0
- Record USDT and TRX balances of payer, recipient and spender

**Steps**
1. Client requests for resource
2. Server responds with 402 (intent "charge" and credentialTypes: "permit2", token and amount are the pre-configured ones)
3. Client signs TIP-712 Permit2 authorization
4. Harness reads DOMAIN_SEPARATOR() from the Permit2 contract and computes the domain separator from the SDK's Permit2 typed data for this challenge
5. Harness copies the signed permit, raises permit.permitted[0].amount by 1, and runs permitWitnessTransferFrom with it as a constant (read-only) call from the spender
6. Client sends proof of payment to server (credential with the signed TIP-712 Permit2 authorization)
7. Server executes permitWitnessTransferFrom on-chain txn
8. Server confirms on-chain txn result is SUCCESS
9. Server responds client with 200 OK + Payment-Receipt

**Expected result**
- Decoded request: amount = "1500000", currency = TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf; chainId, permit2Address (= Nile canonical CA) and spender are under methodDetails; no TRON fields at the top level
- The settling transaction's result is SUCCESS and it carries exactly one Transfer event: emitted by the currency contract, from payer, to recipient, value 1500000
- Payer USDT -1.5, recipient USDT +1.5
- No Energy, TRX or Bandwidth is deducted from the payer account
- The permitWitnessTransferFrom txn's owner_address equals methodDetails.spender; its Energy and Bandwidth are charged to the spender account
- Decoded credential payload (type "permit2") has permit, transferDetails, witness and signature; permit.nonce is a decimal integer string, permit.deadline a decimal integer string in Unix seconds; permit.permitted has exactly one entry (token = currency, amount = "1500000" or more, decimal string); transferDetails has exactly one entry (to = recipient, requestedAmount = "1500000"); signature is 0x-prefixed hex of 65 bytes
- Credential witness: challengeHash = keccak256(packed(challenge id, challenge realm)) as 0x-prefixed 32-byte hex; externalId = "" (the request has no externalId)
- The settling permitWitnessTransferFrom call passes witnessTypeString exactly `PaymentWitness witness)PaymentWitness(bytes32 challengeHash,string externalId)TokenPermissions(address token,uint256 amount)` (no space after any comma), witness = the TIP-712 hash of the credential witness, and owner = payer
- chainId = 3448148188 in methodDetails.chainId, in the credential source (did:pkh:tron:3448148188:T...), in the TIP-712 domain and in the receipt
- Decoded receipt: method = "tron", challengeId = the challenge id, reference = the settling txID, status = "success", numeric chainId
- Resource handler call counter is exactly 1
- Domain separator: the value computed from the domain of the SDK's Permit2 typed data (name "Permit2", chainId, verifyingContract as 20-byte address, hashed per TIP-712) equals DOMAIN_SEPARATOR() read from the Permit2 contract (step 4)
- The constant call over altered data reverts (signature does not match the permit); nothing is sent on-chain (step 5)
- The settling transaction calls the single overload of permitWitnessTransferFrom (selector 0x137c29fe) on the Permit2 contract, and the payer's signature is accepted (result SUCCESS)

**Notes**
- SYS-514 on Nile: steps 4 and 5 and the settled transfer cover the domain separator, the altered-data rejection and the single overload; the batch overload is TC-SIT-013.


## TC-SIT-008 Request flow completes (Mainnet permit2 approved)
Covers: SYS-014, SYS-126, SYS-204, SYS-320, SYS-321, SYS-503, SYS-505, SYS-508, SYS-514, SYS-601
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Mainnet + real USDT (SIT, spends real funds)

**Preconditions**
- Configure the SDK for Mainnet network (chainId = 728126428, permit2 CA=TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9)
- TRC20 token configured to USDT (mainnet, TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t)
- Content fee configured to 0.01 USDT
- Payer account activated, holding at least 0.01 USDT, with Permit2 allowance of at least 0.01 USDT; no extra TRX for fees
- Server fee payer (spender) account with a TRX/Energy budget for one Permit2 transfer
- App-side resource handler call counter at 0
- Record USDT and TRX balances of payer, recipient and spender

**Steps**
1. Client requests for resource
2. Server responds with 402 (intent "charge" and credentialTypes: "permit2", token and amount are the pre-configured ones)
3. Client signs TIP-712 Permit2 authorization
4. Harness reads DOMAIN_SEPARATOR() from the Permit2 contract and computes the domain separator from the SDK's Permit2 typed data for this challenge
5. Client sends proof of payment to server (credential with the signed TIP-712 Permit2 authorization)
6. Server executes permitWitnessTransferFrom on-chain txn
7. Server confirms on-chain txn result is SUCCESS
8. Server responds client with 200 OK + Payment-Receipt

**Expected result**
- Decoded request: amount = "10000", currency = TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t; chainId, permit2Address (= Mainnet canonical CA) and spender are under methodDetails; no TRON fields at the top level
- The settling transaction's result is SUCCESS and it carries exactly one Transfer event: emitted by the currency contract, from payer, to recipient, value 10000
- Payer USDT -0.01, recipient USDT +0.01
- No Energy, TRX or Bandwidth is deducted from the payer account
- The permitWitnessTransferFrom txn's owner_address equals methodDetails.spender; its Energy and Bandwidth are charged to the spender account
- Decoded credential payload (type "permit2") has permit, transferDetails, witness and signature; permit.nonce is a decimal integer string, permit.deadline a decimal integer string in Unix seconds; permit.permitted has exactly one entry (token = currency, amount = "10000" or more, decimal string); transferDetails has exactly one entry (to = recipient, requestedAmount = "10000"); signature is 0x-prefixed hex of 65 bytes
- Credential witness: challengeHash = keccak256(packed(challenge id, challenge realm)) as 0x-prefixed 32-byte hex; externalId = "" (the request has no externalId)
- The settling permitWitnessTransferFrom call passes witnessTypeString exactly `PaymentWitness witness)PaymentWitness(bytes32 challengeHash,string externalId)TokenPermissions(address token,uint256 amount)` (no space after any comma), witness = the TIP-712 hash of the credential witness, and owner = payer
- chainId = 728126428 in methodDetails.chainId, in the credential source (did:pkh:tron:728126428:T...), in the TIP-712 domain and in the receipt
- Decoded receipt: method = "tron", challengeId = the challenge id, reference = the settling txID, status = "success", numeric chainId
- Resource handler call counter is exactly 1
- Domain separator: the value computed from the domain of the SDK's Permit2 typed data (name "Permit2", chainId, verifyingContract as 20-byte address, hashed per TIP-712) equals DOMAIN_SEPARATOR() read from the Permit2 contract (step 4)
- The settling transaction calls the single overload of permitWitnessTransferFrom (selector 0x137c29fe) on the Permit2 contract, and the payer's signature is accepted (result SUCCESS)

**Notes**
- Spends real USDT and the spender's TRX (a Permit2 transfer needs roughly 100k Energy unless staked).
- SYS-514 on mainnet: domain separator and single overload only. The batch overload and the altered-data rejection are checked on Nile (TC-SIT-013, TC-SIT-007); mainnet runs the same Permit2 bytecode, so they are not repeated with real funds.


## TC-SIT-009 Only TRC-20 tokens as supported currency
Covers: SYS-202, SYS-203
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network with a reachable Nile node endpoint
- A valid Base58Check Nile address with no contract deployed (ordinary account)

**Steps**
1. Configure currency as TRC-20 token USDT (TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
2. Initialize Server service (Server checks contract validity on-chain), request the resource, then deinit Server
3. Configure currency as TRX (Id:0)
4. Initialize Server service
5. Configure currency as a TRC-10 (Id:1005416)
6. Initialize Server service
7. Configure currency as the address with no contract
8. Initialize Server service (Server checks contract validity on-chain)

**Expected result**
2. Server initializes and the challenge's currency = TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf
4. Initialization throws or returns a configuration error (not a Base58Check address)
6. Initialization throws or returns a configuration error (not a Base58Check address)
8. Initialization throws or returns a configuration error (no contract at the address)

**Notes**
- Steps 3–6 are format checks (SYS-203); only step 8 exercises the on-chain check of SYS-202


## TC-SIT-010 Splits challenge rejects transaction credential
Covers: SYS-212, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (test token)
- Content fee (amount) configured to 1.5 USDT
- Splits configured: one split recipient (account B) with 0.5 USDT; primary recipient receives the remaining 1.0 USDT
- Payer account activated and funded with at least 1.5 USDT plus TRX/Energy for one transfer
- Test client able to send a transaction credential regardless of credentialTypes
- Record USDT balances of payer, primary recipient and account B

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", methodDetails.splits contains account B / 0.5 USDT); record credentialTypes
3. Client signs a TRC-20 transfer of 1.5 USDT to the primary recipient, does not broadcast it, and sends it as a transaction credential echoing the challenge from step 2 unchanged

**Expected result**
- Server responds 402 with problem type invalid-payload
- Response carries a fresh Payment challenge in WWW-Authenticate (new id, still with splits) and no Payment-Receipt
- The signed transaction is not broadcast (its txID is not found on Nile)
- Payer, primary recipient and account B USDT balances are unchanged

**Notes**
- Splits are set by the server in the challenge and bound by its HMAC; the client cannot add them. A credential that alters splits fails earlier with invalid-challenge (SYS-104) and does not test SYS-212.


## TC-SIT-011 Splits challenge rejects authorization credential
Covers: SYS-212, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-3009 test token (USDC clone) (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to the USDC clone (implements transferWithAuthorization); confirm its address and that the challenge still offers permit2 with permit2Address for it
- Content fee (amount) configured to 1.5 USDC
- Splits configured: one split recipient (account B) with 0.5 USDC; primary recipient receives the remaining 1.0 USDC
- Payer account activated and funded with at least 1.5 USDC
- Test client able to send an authorization credential regardless of credentialTypes
- Record USDC balances of payer, primary recipient and account B

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", methodDetails.splits contains account B / 0.5 USDC); record credentialTypes
3. Client signs transferWithAuthorization for 1.5 USDC to the primary recipient (validAfter in the past, validBefore in the future, fresh nonce) and sends it as an authorization credential echoing the challenge from step 2 unchanged

**Expected result**
- Server responds 402 with problem type invalid-payload
- Response carries a fresh Payment challenge in WWW-Authenticate (new id, still with splits) and no Payment-Receipt
- No transferWithAuthorization call is submitted; authorizationState for the nonce stays unused
- Payer, primary recipient and account B USDC balances are unchanged

**Notes**
- Uses the USDC clone so that the only reason for rejection is the splits rule, not a token without EIP-3009 support.


## TC-SIT-012 Splits challenge rejects hash credential
Covers: SYS-212, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (test token)
- Content fee (amount) configured to 1.5 USDT
- Splits configured: one split recipient (account B) with 0.5 USDT; primary recipient receives the remaining 1.0 USDT
- Test client able to send a hash credential regardless of credentialTypes
- Payer account activated and funded with at least 1.5 USDT plus TRX/Energy for one transfer
- Record USDT balances of payer, primary recipient and account B

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", methodDetails.splits contains account B / 0.5 USDT); record credentialTypes
3. Client broadcasts a 1.5 USDT transfer to the primary recipient and waits for SUCCESS
4. Client sends the txID as a hash credential echoing the challenge from step 2 unchanged

**Expected result**
- Server responds 402 with problem type invalid-payload
- Response carries a fresh Payment challenge in WWW-Authenticate (new id, still with splits) and no Payment-Receipt
- The only on-chain transfer is the client's own from step 3: payer -1.5 USDT, primary recipient +1.5 USDT
- Account B balance is unchanged; the server sends no transfer of its own

**Notes**
- The step 3 transfer is lost to the payer; it is not credited as payment.


## TC-SIT-013 Splits challenge settles with permit2 credential
Covers: SYS-212, SYS-213, SYS-320, SYS-321, SYS-503, SYS-505, SYS-508, SYS-514, SYS-601
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (test token)
- Content fee (amount) configured to 1.5 USDT
- Splits configured: one split recipient (account B) with 0.5 USDT; primary recipient receives the remaining 1.0 USDT
- Route configured with externalId "order-tc-sit-013"
- Payer account activated, with Permit2 allowance of at least 1.5 USDT
- Server fee payer (spender) account funded with TRX/Energy for one Permit2 batch transfer
- Record USDT balances of payer, primary recipient and account B

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "permit2", methodDetails.splits contains account B / 0.5 USDT)
3. Client signs a TIP-712 Permit2 batch authorization (primary + split) and sends it as a permit2 credential
4. Server executes permitWitnessTransferFrom on-chain
5. Server responds 200 OK + Payment-Receipt

**Expected result**
- Decoded credential payload (type "permit2") has permit, transferDetails, witness and signature; permit.nonce and permit.deadline (Unix seconds) are decimal integer strings; permit.permitted and transferDetails have exactly two entries each, primary first: permitted entries have token = currency and an amount (decimal string) at least the requested amount; transferDetails[0] = primary recipient / "1000000", transferDetails[1] = account B / "500000"; signature is 0x-prefixed hex of 65 bytes
- Credential witness: challengeHash = keccak256(packed(challenge id, challenge realm)) as 0x-prefixed 32-byte hex; externalId = "order-tc-sit-013", exactly the request's externalId
- The settling permitWitnessTransferFrom call passes witnessTypeString exactly `PaymentWitness witness)PaymentWitness(bytes32 challengeHash,string externalId)TokenPermissions(address token,uint256 amount)` (no space after any comma), witness = the TIP-712 hash of the credential witness, and owner = payer
- A single on-chain transaction with result SUCCESS carries both transfers; it calls the batch overload of permitWitnessTransferFrom (selector 0xfe8ec1a7) on the Permit2 contract, so the payer's batch signature is accepted
- The server sends no other transaction for this payment (no second transfer, no single-overload call)
- Transfer events in order, both emitted by the currency contract from the payer: first to the primary recipient (1.0 USDT), then to account B (0.5 USDT); no other Transfer event
- Payer -1.5 USDT, primary recipient +1.0 USDT, account B +0.5 USDT
- No TRX, Energy or Bandwidth is deducted from the payer account
- Decoded receipt: method = "tron", challengeId = the challenge id, reference = the settling txID, status = "success", numeric chainId

**Notes**
- Control case: shows that rejections in TC-SIT-010..012 are specific to the credential type, not to the splits configuration.
- SYS-508: a batch settles all transfers in one transaction or none; here both transfers are in the one settling transaction. SYS-514: batch overload accepted on Nile.



## TC-SIT-014 Transaction credential settles without resource sponsorship
Covers: SYS-310, SYS-311, SYS-501, SYS-503, SYS-505, SYS-506
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "transaction"; resource sponsorship not configured
- Payer account activated, holding at least 1.5 USDT and enough staked Energy or TRX to pay for one TRC-20 transfer
- Client node traffic observable (proxy or node log), to confirm the client does not broadcast
- Record payer USDT, TRX, Energy and Bandwidth; recipient USDT; server fee payer transaction list

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "transaction", resourceSponsor absent or false)
3. Client reads a reference block from Nile, builds and signs the TRC-20 transfer, and does not broadcast it
4. Client sends the signed transaction as a transaction credential
5. Server broadcasts the transaction and waits for its result
6. Server responds 200 OK + Payment-Receipt

**Expected result**
- Decoded payload is {type: "transaction", signature}; signature is the hex of the signed protobuf transaction
- The transaction has exactly one TriggerSmartContract: contract_address = currency, call_value = 0, no TRC-10 value, data = a9059cbb + recipient + 1500000; owner_address = payer
- ref_block_num/ref_block_hash match a Nile block; expiration is later than the signing time and not later than the challenge expires; fee_limit > 0
- Client made no broadcast call before step 4
- Receipt reference = the txID of the transaction in the credential (broadcast unchanged); the result is SUCCESS, not OUT_OF_ENERGY
- When the 200 arrives, Nile already reports the transaction in a block (gettransactioninfobyid returns a blockNumber and receipt result SUCCESS); the receipt is not returned before inclusion
- The transaction carries exactly one Transfer event: emitted by the currency contract, from payer, to recipient, value 1500000
- Payer USDT -1.5, recipient USDT +1.5
- The payer's own Energy/Bandwidth or TRX pays the transaction fees, as shown in the transaction info (energy_usage, net_usage, fee)
- The server fee payer sends no transaction (no delegation, no top-up, no activation)

**Notes**
- Without sponsorship the payer pays its own fees; the server never tops it up (SYS-311).
- SYS-506 on Nile uses the default policy (first block with a successful result); the delayed-inclusion and solidified variants are in TC-ST-001.


## TC-SIT-015 Transaction credential settles with resource sponsorship
Covers: SYS-310, SYS-311, SYS-215, SYS-515, SYS-516
Level: system integration / end-to-end (SIT)
Priority: P2
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "transaction"; resource sponsorship configured (delegating account with staked Energy, per-payment Energy cap); account activation left disabled (default)
- Payer account activated, holding at least 1.5 USDT, no staked or delegated Energy and no TRX for fees
- Payer free Bandwidth recorded (either it covers the transaction or the server must also delegate Bandwidth)
- Client node traffic observable (proxy or node log), to confirm the client does not broadcast
- Record payer USDT, TRX, Energy and Bandwidth; recipient USDT; delegating account's delegated resources

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "transaction", methodDetails.resourceSponsor = true)
3. Client reads a reference block from Nile, builds and signs the TRC-20 transfer without holding Energy, and does not broadcast it
4. Client sends the signed transaction as a transaction credential
5. Server delegates Energy (and Bandwidth if needed) to the payer, broadcasts the transaction, and waits for its result
6. Server responds 200 OK + Payment-Receipt
7. Server reclaims the delegation

**Expected result**
- Decoded payload is {type: "transaction", signature}; signature is the hex of the signed protobuf transaction
- The transaction has exactly one TriggerSmartContract: contract_address = currency, call_value = 0, no TRC-10 value, data = a9059cbb + recipient + 1500000; owner_address = payer
- ref_block_num/ref_block_hash match a Nile block; expiration is later than the signing time and not later than the challenge expires; fee_limit > 0
- Client made no broadcast call before step 4
- On-chain order for the payer address: DelegateResourceContract (Energy, from the delegating account, no lock) included before the transfer; transfer SUCCESS; UnDelegateResourceContract after it
- Receipt reference = the txID of the transaction in the credential (broadcast unchanged)
- Payer USDT -1.5, recipient USDT +1.5
- Payer TRX balance unchanged; after step 7 the payer has no delegated Energy left from the server
- No AccountCreateContract is sent (payer already activated, activation disabled)

**Notes**
- Sponsorship changes only who provides the resources, not the transaction: the checks on the signed transfer are the same as in TC-SIT-014.


## TC-SIT-016 Unactivated payer is rejected when activation is disabled
Covers: SYS-402, SYS-517, SYS-515, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P2
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "transaction"; account activation disabled (default)
- Variant A: resource sponsorship not configured
- Variant B: resource sponsorship configured (delegating account with staked Energy)
- Payer address never activated (no TRX ever received), holding 1.5 USDT (TRC-20 can be sent to an unactivated address)
- Record server fee payer and delegating account transaction lists; payer USDT

**Steps** (run once per variant)
1. Client requests resource
2. Server responds with 402 (credentialTypes includes "transaction"; Variant A: resourceSponsor absent or false, Variant B: resourceSponsor = true)
3. Client signs the TRC-20 transfer and sends it as a transaction credential

**Expected result**
- Server responds 402 with problem type verification-failed and a detail saying the payer account is not activated
- Response carries a fresh Payment challenge and no Payment-Receipt
- Nothing is broadcast: no AccountCreateContract, no DelegateResourceContract, no transfer
- Payer address is still not activated; payer USDT unchanged

**Notes**
- Variant B shows the account check runs before any sponsored step (SYS-515 order), so no resources are spent.


## TC-SIT-017 Server activates and sponsors an unactivated payer
Covers: SYS-402, SYS-510, SYS-511, SYS-515, SYS-516, SYS-517
Level: system integration / end-to-end (SIT)
Priority: P2
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "transaction"; resource sponsorship configured (delegating account with staked Energy covering one transfer, Energy cap per payment, margin)
- Account activation enabled; activation minimum amount ≤ 1.5 USDT; activation budget for the period not spent
- Server fee payer holds at least the account-creation fee (read from chain parameters, 1 TRX at the time of writing) plus TRX/Bandwidth for activation, delegate and reclaim transactions
- Payer address never activated, holding 1.5 USDT, 0 TRX
- Record payer USDT and TRX; recipient USDT; server fee payer TRX; delegating account's delegated resources

**Steps**
1. Client requests resource
2. Server responds with 402 (credentialTypes includes "transaction", resourceSponsor = true)
3. Client signs the TRC-20 transfer (expiration long enough for activation and delegation) and sends it as a transaction credential
4. Server simulates the transfer, activates the payer, delegates Energy only, broadcasts the transfer, waits for its result
5. Server responds 200 OK + Payment-Receipt
6. Server reclaims the delegation

**Expected result**
- On-chain order: AccountCreateContract (owner = server fee payer, account_address = payer, type Normal) → DelegateResourceContract (no lock) → transfer SUCCESS → UnDelegateResourceContract; each included before the next starts
- Server fee payer TRX decreases by the account-creation fee from chain parameters plus its own transaction fees
- Delegated Energy ≤ simulated estimate + configured margin and ≤ Energy cap per payment
- No Bandwidth is delegated; the transfer's Bandwidth is paid from the payer's free daily allowance received on activation (net_usage in the transaction info, no TRX burned)
- Receipt reference = the txID of the transaction in the credential (broadcast unchanged)
- Payer USDT -1.5, recipient USDT +1.5; payer TRX stays 0; after step 6 no delegated Energy remains on the payer
- Activation budget for the period is reduced by one activation

**Notes**
- Decision D25 (resolved 25 Nov 2026): triggerConstantContract works for an unactivated owner_address; a newly activated account's free daily Bandwidth (600) covers the transfer, so the server delegates no Bandwidth.


## TC-SIT-018 Activation never happens without sponsorship
Covers: SYS-006, SYS-215, SYS-510, SYS-517
Level: system integration / end-to-end (SIT)
Priority: P2
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Server accepts credential type "transaction"
- Variant B: resource sponsorship configured with a delegating account whose available Energy is below one transfer's estimate; activation enabled
- Payer address never activated, holding 1.5 USDT (Variant B)
- Record server fee payer and delegating account transaction lists (Variant B)

**Steps**
1. (Variant A) Create the server with account activation enabled and resource sponsorship not configured
2. (Variant B) Start the server; client requests resource
3. (Variant B) Client signs the TRC-20 transfer and sends it as a transaction credential for the challenge of step 2

**Expected result**
1. Server creation fails with a configuration error (activation enabled without sponsorship); no challenge is ever served
2. Server responds with 402; the challenge does not offer resourceSponsor (pool cannot cover a settlement)
3. Server responds 402 verification-failed with a detail saying the payer account is not activated; no AccountCreateContract, no delegation, nothing broadcast

**Notes**
- Variant A is the configuration tie between the two flags; Variant B is the same tie at runtime. The case where resourceSponsor was offered but the pool drains before the credential arrives is not yet covered by a requirement (decision D21).


## TC-SIT-019 Hash credential settles with a valid txID
Covers: SYS-312, SYS-403, SYS-502, SYS-503, SYS-505, SYS-601
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "hash"; no splits configured; confirmation policy left at default (first block with SUCCESS)
- Payer account activated, holding at least 1.5 USDT and enough staked Energy or TRX to pay for one TRC-20 transfer
- App-side resource handler call counter at 0
- Record payer USDT and TRX; recipient USDT; server fee payer transaction list

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "hash", no splits)
3. Client builds and signs a TRC-20 transfer of exactly 1.5 USDT to the challenge recipient, broadcasts it, and waits until it is included with result SUCCESS
4. Client sends a hash credential: {type: "hash", hash: <txID, 64 lowercase hex characters, no 0x prefix>}
5. Server fetches the transaction info from Nile and verifies it
6. Server responds 200 OK + Payment-Receipt

**Expected result**
- Decoded payload is {type: "hash", hash} with a 32-byte transaction ID
- Server broadcasts nothing: no new transaction from the server fee payer account
- The transaction info shows result SUCCESS and a Transfer event emitted by the currency contract, to = recipient, value = 1500000
- The receipt is returned only after the transaction is included with SUCCESS
- Decoded receipt: method = "tron", challengeId = the challenge id, reference = the txID, status = "success", chainId = 3448148188
- Payer USDT -1.5, recipient USDT +1.5, from the client's transaction only
- The payer paid the transaction's Energy/Bandwidth or TRX (energy_usage, net_usage, fee in the transaction info)
- Resource handler call counter is exactly 1

**Notes**
- The txID from this case is reused by TC-SIT-020.


## TC-SIT-020 Hash credential rejected when txID already consumed
Covers: SYS-403, SYS-710, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Same server configuration as TC-SIT-019
- TC-SIT-019 passed; its txID (lowercase, no 0x prefix) is recorded and was accepted
- App-side resource handler call counter recorded (1 after TC-SIT-019)
- Record payer USDT; recipient USDT; server fee payer transaction list

**Steps**
1. Client requests resource
2. Server responds with 402 with a new challenge (id differs from the TC-SIT-019 challenge)
3. Client sends a hash credential for the new challenge with the TC-SIT-019 txID, in the same form (lowercase, no 0x prefix)

**Expected result**
- Server responds 402 with problem type verification-failed and a detail saying the transaction was already used
- Response carries a fresh Payment challenge in WWW-Authenticate and no Payment-Receipt
- Server broadcasts nothing; payer and recipient USDT balances unchanged
- Resource handler call counter unchanged (still 1)

**Notes**
- Each proof is accepted once across all challenges (SYS-710). Problem type per charge §9 (Table 17): proof token already used → verification-failed.
- The consumed set must survive a server restart and be shared across instances (SYS-710); restarting the server between TC-SIT-019 and this case checks it.


## TC-SIT-021 Hash credential with 0x-prefixed uppercase txID is normalized
Covers: SYS-312, SYS-403, SYS-502, SYS-601
Level: system integration / end-to-end (SIT)
Priority: P2
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "hash"; no splits configured; confirmation policy left at default (first block with SUCCESS)
- Payer account activated, holding at least 1.5 USDT and enough staked Energy or TRX to pay for one TRC-20 transfer
- Test client able to send the hash in a chosen form
- Record payer USDT; recipient USDT

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "hash", no splits)
3. Client builds and signs a new TRC-20 transfer of exactly 1.5 USDT to the challenge recipient, broadcasts it, and waits until it is included with result SUCCESS
4. Client sends a hash credential: {type: "hash", hash: "0x" + <txID in uppercase hex>}

**Expected result**
- Server responds 200 OK + Payment-Receipt
- Decoded receipt reference = the txID normalized (lowercase, no 0x prefix)
- Payer USDT -1.5, recipient USDT +1.5

**Notes**
- Checks that the server accepts the 0x prefix and either letter case and normalizes the ID before comparison and replay checks (charge §5.5).
- Needs its own transfer; the txID of TC-SIT-019 is already consumed.


## TC-SIT-022 Client does not sign permit2 without allowance and balance
Covers: SYS-322
Level: system integration / end-to-end (SIT)
Priority: P1
Status: draft
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server fee payer (spender) account funded with TRX/Energy for one Permit2 transfer
- A fresh payer account (new key), activated with TRX, with no Permit2 allowance unless the variant says otherwise:
  - Variant A: holds 1.5 USDT and TRX for one TRC-20 transfer; no Permit2 allowance. Server offers credentialTypes ["permit2", "hash"]; client configured with the same types in that order
  - Variant B: holds 1.5 USDT; no Permit2 allowance. Server offers a splits challenge (account B, 0.5 USDT), so permit2 is the only type; client configured with ["permit2"] and the primary and split recipients
  - Variant C: holds 0 USDT; Permit2 allowance of 1.5 USDT (approved by the fresh account). Server offers credentialTypes ["permit2", "hash"]; client configured with the same types in that order
- The client's typed-data signing calls are observable (counter or log)
- Record fresh payer USDT and Permit2 allowance; recipient (and account B) USDT

**Steps**
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes as configured for the variant)
3. Client creates a credential for the challenge
4. If the client produced a credential, it retries the request with it

**Expected result**
- Every variant: the client makes no TIP-712 (typed-data) signature, so no permit2 credential exists; it sends no TRC-20 approve (the SDK client has no configuration for approving)
- Variant A: the client pays with the next listed type: a hash credential for its own TRC-20 transfer of 1.5 USDT; step 4 returns 200 + Payment-Receipt; fresh payer USDT -1.5, recipient USDT +1.5; Permit2 allowance still 0
- Variant B: no other type is allowed for splits, so the client creates no credential and sends nothing; no USDT moves; Permit2 allowance still 0
- Variant C: the client does not sign permit2; the payment is not accepted (no 200, no Payment-Receipt), whether the client stops or tries the next type; no USDT moves

**Notes**
- The allowance and balance checks happen before signing; a fresh account is used because the main payer already holds a Permit2 allowance.
- Each run leaves the fresh accounts' leftover TRX (and the variant A/B USDT minus what was paid) on Nile.
- Variant C: falling back to hash with 0 USDT cannot pay either; SYS-322's wording ("if either does not cover the total amount ... uses the next listed credential type") may need clarifying for the balance case.


## TC-SIT-023 Transaction signatures must satisfy the account permission read from the network
Covers: SYS-402, SYS-515, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: automated
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "transaction"; account activation disabled (default); resource sponsorship only in variant J
- Test accounts on Nile (set up once with AccountPermissionUpdate, reused by TC-SIT-024), each activated and holding USDT and TRX for one TRC-20 transfer per control variant:
  - Account M (multi-signature): owner permission keys K1, K2, K3, weight 1 each, threshold 2
  - Account Z (rotated): owner permission changed to a new key Kn only; its original key Ko removed
  - Account Y (active permissions): owner permission its own key; active permission id 2 with key Ka2 (threshold 1) whose operations do not allow TriggerSmartContract; active permission id 3 with key Ka3 (threshold 1) whose operations allow it
- Credentials are built by the test harness (the SDK client signs with a single key): a TRC-20 transfer to the recipient for 1.5 USDT with owner_address = the account, Permission_id as stated, signed by the stated keys
- Record each account's USDT and TRX, the recipient's USDT, and the server fee payer and delegating account transaction lists
- Variants:
  - Variant A: account M, signed by K1 only (weight 1 below threshold 2)
  - Variant B: account M, signed twice by K1 (duplicate signer)
  - Variant C (control): account M, signed by K1 and K2
  - Variant D: account Z, signed by the removed key Ko
  - Variant E (control): account Z, signed by Kn
  - Variant F: account Y, Permission_id 2, signed by Ka2 (permission does not allow TriggerSmartContract)
  - Variant G (control): account Y, Permission_id 3, signed by Ka3
  - Variant H: account Y, Permission_id 2, signed by Y's owner key (not a key of permission 2)
  - Variant I: account Y, Permission_id 0, signed by a key in no permission of Y
  - Variant J: an unmodified payer account, resourceSponsor true (delegating account as in TC-SIT-015); transaction expiration 3 seconds after signing, too short for the sponsored steps of SYS-515

**Steps** (run once per variant)
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "transaction"; J: resourceSponsor = true)
3. Harness builds and signs the variant transaction and sends it as a transaction credential

**Expected result**
- A, B, D, F, H, I: 402 with problem type verification-failed; a fresh Payment challenge; no Payment-Receipt; nothing broadcast; account and recipient USDT unchanged
- J: 402 with problem type verification-failed; a fresh Payment challenge; no Payment-Receipt; no DelegateResourceContract and no transfer
- C, E, G: 200 with a Payment-Receipt; the transfer is SUCCESS on Nile; account USDT -1.5, recipient USDT +1.5; receipt reference = the txID in the credential

**Notes**
- The owner-account-exists clause of SYS-402 is TC-SIT-016 and TC-SIT-017; the structural clauses are TC-ST-023.
- Without the server's check, the node rejects A, B, D, F, H and I at broadcast, but only after a sponsored server would have delegated resources; the server must reject them before any network write.
- J: SYS-402 does not name the problem type for a too-short expiration; verification-failed follows the SYS-701 table ("other transfer mismatch"), since the transaction has not yet expired.
- Setup cost: each AccountPermissionUpdate costs about 100 test TRX on Nile (one per account). Each control run spends 1.5 test USDT plus the account's TRX for Energy.
- The accounts are created and topped up by automation/scripts/nile_setup.py; run `apply` before each run.
- J is not automated yet: the SDK has no resource sponsorship (as TC-SIT-016 B); the test checks step 2 and fails.
- Automated: automation/tests/sit/transaction-permissions.test.ts

## TC-SIT-024 Permit2 is refused when the account no longer authorizes the key, or balance or allowance is short
Covers: SYS-404, SYS-701
Level: system integration / end-to-end (SIT)
Priority: P1
Status: automated
Env: Nile testnet + TRC-20 test token (SIT)

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188, permit2 CA=TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential type "permit2"; server fee payer (spender) funded with TRX/Energy for one Permit2 transfer
- Credentials are built by the test harness: a TIP-712 permit for the challenge signed by the stated key, with source = the stated account (the SDK client refuses to sign without balance and allowance, SYS-322, so it cannot build C and D)
- Test accounts on Nile (from TC-SIT-023 where named), each holding a Permit2 allowance for USDT approved before any permission change:
  - Account Z (rotated): owner key Kn only; original key Ko removed; holds 1.5 USDT; Permit2 allowance 1.5 USDT approved with Ko before the rotation
  - Account W: owner permission given to another key; active permission id 2 holds W's original key Kw (weight 1, threshold 1) and allows TriggerSmartContract; holds 1.5 USDT; allowance 1.5 USDT
  - Account V: owner permission given to another key; active permission id 2 holds V's original key Kv (weight 1, threshold 1) but does not allow TriggerSmartContract; holds 1.5 USDT; allowance 1.5 USDT
  - Account M (multi-signature, from TC-SIT-023): K1 is M's original key; holds 1.5 USDT; allowance 1.5 USDT approved before the change
  - Fresh account F1: unmodified; holds 1.0 USDT; allowance 1.5 USDT
  - Fresh account F2: unmodified; holds 1.5 USDT; allowance 1.0 USDT
- Record each account's USDT and Permit2 allowance, the recipient's USDT, and the spender's transaction list
- Variants:
  - Variant A: account Z, permit signed by the removed key Ko
  - Variant B (control): account W, permit signed by Kw (an active permission that allows TriggerSmartContract)
  - Variant C: account F1, balance 1.0 below the total 1.5
  - Variant D: account F2, allowance 1.0 below the total 1.5
  - Variant E: account V, permit signed by Kv (the active permission does not allow TriggerSmartContract)
  - Variant F: account M, permit signed by K1 (weight 1 below threshold 2)

**Steps** (run once per variant)
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "permit2")
3. Harness signs the variant permit and sends it as a permit2 credential

**Expected result**
- A, E, F: 402 with problem type verification-failed and a detail saying the account's permissions no longer authorize the signing key; a fresh Payment challenge; no Payment-Receipt; nothing submitted; account USDT and allowance unchanged
- C, D: 402 with problem type verification-failed; a fresh Payment challenge; no Payment-Receipt; nothing submitted
- B: 200 with a Payment-Receipt; Permit2 transfer SUCCESS on Nile; account W USDT -1.5, recipient USDT +1.5

**Notes**
- The Permit2 contract checks the signature with ecrecover and ignores TRON permissions, so it would execute A, E and F; the SDK's check is the only guard (SYS-404 note). Revoking the approval is the only protection against direct calls to Permit2.
- F follows D7: multi-signature accounts cannot use permit2.
- The signature, spender, deadline, witness and transfer-detail clauses are TC-ST-024. The spender-equals-submitter rule is enforced by the SDK at configuration, so it is checked in TC-ST-024 N, not here.
- Setup cost: each AccountPermissionUpdate costs about 100 test TRX on Nile (W and V are new; Z and M come from TC-SIT-023). B spends 1.5 test USDT plus the spender's TRX/Energy.
- The accounts are created and topped up by automation/scripts/nile_setup.py; run `apply` before each run (B uses up W's allowance).
- Automated: automation/tests/sit/permit2-permissions.test.ts

## TC-SIT-025 Server rejects a broadcast the node refuses and consumes nothing
Covers: SYS-504, SYS-705, SYS-710
Level: system integration / end-to-end (SIT)
Priority: P1
Status: automated
Env: Nile testnet + TRC-20 test token (SIT); fault proxy between the server and the Nile node

**Preconditions**
- Configure the SDK for Nile testnet network (chainId = 3448148188)
- TRC20 token configured to USDT (Nile, TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf)
- Content fee configured to 1.5 USDT
- Server accepts credential types "transaction" and "hash"; resource sponsorship not configured; the hash payer callback names the payer of variant F
- Server node endpoint is a local fault proxy that forwards every call to the Nile node unchanged, except the one fault of the variant: it can replace the answer to one read (wallet/getaccount and walletsolidity/getaccount, wallet/getblockbynum), or hold a broadcast for a set time before forwarding it. The proxy logs every wallet/broadcasttransaction call with the node's answer (result, code, message)
- The test harness builds and signs the variant transactions and talks to the Nile node directly, not through the proxy
- Test accounts on Nile, set up by automation/scripts/nile_setup.py (`apply` before each run):
  - Account Z (rotated, from TC-SIT-023): owner key Kn only, original key Ko removed; holds USDT and TRX for one TRC-20 transfer
  - Account P0 (no resources): activated, holds 1.5 USDT and 0 TRX, no staked or delegated Energy or Bandwidth, and its free daily Bandwidth is below the size of one TRC-20 transfer at run time
  - Payer account (default SIT payer): activated, holds at least 3.0 USDT plus TRX for fees (variant F, and the step 5 follow-up of every variant)
- App-side resource handler call counter at 0
- Record USDT of each account used and of the recipient, and the resource handler call count
- Variants (each fault is invisible to the SDK's own pre-broadcast checks, so that the refusal comes from the node):
  - Variant A (bad signature): account Z, transaction signed by the removed key Ko; the proxy answers wallet/getaccount for Z with an owner permission holding Ko, so the server's permission check passes. Expected node answer: SIGERROR
  - Variant B (reference block not on this chain): payer transaction whose ref_block_bytes and ref_block_hash come from a recent TRON mainnet block; the proxy answers wallet/getblockbynum for that height with a block whose blockID carries the foreign hash. Expected node answer: TAPOS_ERROR
  - Variant C (expired transaction): payer transaction whose expiration is 15 seconds after signing (still valid when the server checks it); the proxy holds wallet/broadcasttransaction until 5 seconds after the transaction's expiration, then forwards it. Expected node answer: TRANSACTION_EXPIRATION_ERROR
  - Variant D (insufficient bandwidth or balance): account P0, transaction signed by P0; no proxy fault (the SDK does not check the payer's TRX or Bandwidth). Expected node answer: BANDWITH_ERROR, or another bandwidth or balance code
  - Variant E (contract validation error): payer transaction with fee_limit one sun above the chain's maximum fee limit (chain parameter getMaxFeeLimit, read at run time); no proxy fault. Expected node answer: CONTRACT_VALIDATE_ERROR
  - Variant F (duplicate transaction, D8): payer transaction that the harness broadcasts itself and waits for SUCCESS before step 3; no proxy fault. Expected node answer: DUP_TRANSACTION_ERROR

**Steps** (run once per variant)
1. Client requests resource
2. Server responds with 402 (intent "charge", credentialTypes includes "transaction"); keep the challenge
3. Harness sends the variant transaction (a 1.5 USDT transfer to the recipient) as a transaction credential for the challenge
4. Read the proxy log for the broadcast of step 3
5. Before the challenge expires, harness sends a corrected credential for the same challenge, with every proxy fault turned off:
   - A to E: a new transaction credential signed by the payer (1.5 USDT to the recipient)
   - F: a hash credential with the txID of the transaction from step 3

**Expected result**
- Step 3: 402 with problem type verification-failed; a fresh Payment challenge in WWW-Authenticate; no Payment-Receipt; resource handler not run
- Step 3: recipient USDT unchanged; the account that signed the variant transaction keeps its USDT (F: only the harness's own transfer before step 3 moved funds)
- Step 4: the proxy log shows that the server broadcast the transaction and that Nile refused it with the variant's code. If the log shows no broadcast, the SDK rejected the credential before the node saw it: the run is invalid and the setup must be fixed
- Step 5: 200 with a Payment-Receipt whose challengeId is the challenge from step 2 (the challenge was not consumed); resource handler call counter is exactly 1
- Step 5 (F): receipt reference = the txID from step 3 (the transaction ID was not consumed); no further transfer is made, recipient USDT +1.5 in total for the variant
- Step 5 (A to E): the new transfer is SUCCESS on Nile; payer USDT -1.5, recipient USDT +1.5

**Notes**
- D8 (resolved 17 Dec 2026): a duplicate-transaction answer is rejected like any other refused broadcast. F's step 5 is the client's way out, so it also checks that the transaction ID stays unconsumed.
- The SDK under test (7de840ab) treats DUP_TRANSACTION_ERROR as an unknown outcome (src/tronweb/Transport.ts lines 152 and 201) and keeps the reservation, so F is expected to fail.
- Faults that only the proxy can produce (A, B, C) change no on-chain state: the proxy only changes what the server reads or when the broadcast leaves. The refusal itself always comes from Nile.
- C's hold is about 20 seconds after signing, inside TronWeb's 30-second HTTP timeout, so the server sees the node's answer and not a timeout.
- SYS-701 and SYS-705 map a refused broadcast to verification-failed; SYS-710 requires the reservation to be released after a definitive failure before payment, which step 5 checks.
- Setup cost: step 5 spends 1.5 test USDT per variant (9 USDT for a full run) plus the payer's TRX for fees; A to E spend nothing in step 3 because Nile refuses the broadcast. F's setup broadcast spends another 1.5 test USDT, which step 5 then accepts as the payment.
- Blocked by SDK issue 04 with Nile USDT: the server's transfer simulation rejects USDT, whose transfer returns false, before any broadcast ("Token transfer simulation failed."), so no variant reaches the node and step 5 cannot settle either. The test reports this at step 4 with the SDK's detail. Seen on 17 Dec 2026 (B, C, E, F; A stopped at the permission check, since fixed in the proxy).
- Automated: automation/tests/sit/broadcast-rejection.test.ts (proxy: automation/src/fault-proxy.ts; accounts Z and P0: automation/scripts/nile_setup.py)
