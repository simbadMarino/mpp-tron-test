# TRON MPP System Requirements Specification (SyRS)
version: 0.1

System requirements (SYS-xxx) for the "tron" payment method, charge and session intents.

## Scope 
The "charge" and "session" intents of the "tron" payment method, implemented as a TRON MPP first-party SDK
(https://mpp.dev/payment-methods/custom#first-party-sdk). TRC-20 only; native TRX and TRC-10 are out of scope.
Charge = one-time transfer per request. Session = escrow payment channel with off-chain cumulative vouchers.

## Intent applicability
- Both intents: SYS-0xx (SDK), SYS-1xx (request flow), SYS-203 (addresses), SYS-301..305 (credential framing and
  client validation), SYS-503..507, SYS-513 and SYS-514 (on-chain result, broadcast, confirmation, node trust, Permit2 signing), SYS-602,
  SYS-701..705 (common errors, with session-specific mappings in SYS-1701..1703), SYS-8xx (security)
- Charge only: the rest of SYS-2xx..SYS-5xx, SYS-601, SYS-710..713
- Session only: SYS-10xx..SYS-18xx

## System boundary
- The system: the TRON MPP first-party SDK and, for the session intent, the channel escrow contract. The contract is a deliverable next to the SDK package.
- External to the system: the TRON network and its nodes, the TRC-20 token contracts, Permit2, and the applications
  that embed the SDK client or the SDK server. The system interacts with them; it does not specify them.
- The requirements describe behavior observable at that boundary (HTTP messages, signed data, transactions and
  on-chain state), not the internal design of the software.

## Verification levels
- ST = System test: the SDK client and SDK server as a whole, with the TRON network simulated by a mock or stub node.
  Covers framing, schemas, verification logic and HTTP behavior.
- SIT = System integration test (end-to-end): the system together with a live TRON network (Nile testnet by default,
  chain ID 3448148188) and a TRC-20 test token (USDT clone for permit2,transfer,hash and USDC clone for TRC-3009). Covers everything that needs real blocks, resources
  (Energy/Bandwidth) and node responses. For session this includes the deployed channel escrow contract.
- CT = Component test: the channel escrow contract by itself, called directly on a TRON network or local TVM without
  the SDK. Session only.



## Sections

1. SDK packaging and configuration (SYS-0xx)
2. Request flow (SYS-1xx)
3. Charge request schema (SYS-2xx)
4. Credential schema and client behavior (SYS-3xx)
5. Server verification (SYS-4xx)
6. Charge flows: settlement on the TRON network (SYS-5xx)
7. Receipt (SYS-6xx)
8. Errors and replay protection (SYS-7xx)
9. Security and operations (SYS-8xx)
10. Session: SDK configuration and request schema (SYS-10xx)
11. Session: channel escrow contract (SYS-11xx)
12. Session: credential actions and client behavior (SYS-12xx, SYS-13xx)
13. Session: server verification (SYS-14xx)
14. Session flows: channel lifecycle on the TRON network (SYS-15xx)
15. Session: accounting, streaming and receipt (SYS-16xx)
16. Session: errors (SYS-17xx)
17. Session: security (SYS-18xx)
18. Open decisions
19. Source map
20. Configuration parameters
21. Appendix


# 1. SDK packaging and configuration

## SYS-001 Package entry points
- Spec: sdk (Exports map)
- Level: MUST (project)
- Role: SDK
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The package is an ES module with `sideEffects: false` and exposes three entry points: `.` (shared schemas), `./client` and `./server`, each with types.

## SYS-002 mppx peer dependency and re-exports
- Spec: sdk (Exports map, Re-exports)
- Level: MUST (project)
- Role: SDK
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: `mppx` is a peer dependency (single shared instance); `./server` re-exports `Mppx`, `Expires` and `Store`, `./client` re-exports `Mppx`, so one import gives the user both `Mppx` and the `charge` factory.

## SYS-003 Shared method definition
- Spec: sdk (Shared method definition)
- Level: MUST (project)
- Role: SDK
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: One `Method.from` definition (name, intent, request schema, credential payload schema) is the single source for both client and server; neither side redefines the schemas.

## SYS-004 Method identifier is "tron"
- Spec: base §5.1.1, 6.1; charge §12.1
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: BASE-014
- TRON: adapt
- Status: open
- Text: The method identifier is the lowercase ASCII string `tron` (1*LOWERALPHA, case-sensitive) in challenges, credentials and receipts; other casings are not accepted as this method.

## SYS-005 Intent is "charge" or "session"
- Spec: base §5.1.1, 7.1; charge §12.2
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: BASE-015
- TRON: same
- Status: open
- Text: The intent parameter is a registered value, `charge` or `session` (syntax 1*(ALPHA/DIGIT/-)); the SDK issues and accepts only intents it implements and has configured.

## SYS-006 Server factory configuration
- Spec: project
- Level: MUST (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The server `charge(...)` factory takes recipient, currency, chainId, TRON node endpoint, accepted credential types, confirmation policy, a `Store` for replay protection (SYS-710, SYS-711) and (for server-paid types) a fee payer signer; optionally it takes resource sponsorship settings (SYS-215: the delegating account, an Energy cap per payment) and account activation settings (SYS-517: disabled unless explicitly enabled, minimum payment amount, budget per period); invalid or inconsistent configuration, including a missing store or activation enabled without sponsorship, fails at creation, not on the first request.
- Note: For permit2 the fee payer address is published in every challenge as methodDetails.spender (SYS-204). Section 20.1 compiles every server setting, with defaults and gaps.

## SYS-007 Client factory configuration
- Spec: project
- Level: MUST (project)
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The client `charge(...)` factory takes a signer abstraction (raw key or wallet adapter), the chain IDs it supports, a TRON node endpoint where the credential type needs one, and a payment policy (see SYS-304). For a transaction credential it also takes an optional Permission_id, which the SDK sets in the contract before signing (default 0, the owner permission); the signer returns one or more signatures over the transaction ID, and the SDK does not change raw_data after signing.
- Note: Decision D7 (resolved 23 Nov 2026): the Permission_id option and signers returning several signatures are R2. A multi-signature payment is the application's own signer implementation (wallet, custody service, co-signer); the SDK provides no signature-collection helper and no separate path for transactions it did not build. Accepted limit: all signatures must be collected before the challenge expires, which in practice limits multi-signature payments to automated signers. A multi-signature account cannot use permit2 or authorization (SYS-404, SYS-405) and pays with transaction or hash. Absorbs the former SYS-313 (25 Nov 2026). Section 20.2 compiles every client setting, with defaults and gaps.

## SYS-008 Supported networks and endpoint consistency
- Spec: charge §4.2.1; project
- Level: MUST (project)
- Role: Both
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: doc
- Text: The SDK supports TRON mainnet (728126428), Nile (3448148188) and Shasta (2494104990); the configured node endpoint must report the configured chainId, otherwise the server refuses to start issuing challenges.

## SYS-009 Exact amount arithmetic
- Spec: sdk (Gotchas); charge §4.1
- Level: MUST (project)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Amounts are handled as arbitrary-precision integers in base units; any conversion from human-readable units uses the token decimals with exact arithmetic, never floating point.

## SYS-010 No secrets in challenge fields
- Spec: sdk (Gotchas)
- Level: MUST (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Private keys, node API keys and the challenge-binding secret never appear in request, opaque or any other challenge field.

## SYS-011 Request construction is deterministic
- Spec: sdk (Gotchas)
- Level: MUST (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Any request hook is idempotent: it runs on the initial 402 and again on credential submission and must not create duplicate orders or produce a different request for the same input.

## SYS-012 Verification and settlement fail closed
- Spec: sdk (Gotchas)
- Level: MUST (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The server method implements the `validate` hook (credential checks, no chain writes) and the `broadcast` hook (settlement) of `Method.toServer`, not the deprecated `verify` hook; a success receipt is returned only after every check and the settlement succeeded; any failed, skipped or errored check (including node errors) throws and no resource is delivered.
- Note: Hook names as documented on mpp.dev (read 12 Nov 2026); for the hash type there is nothing to broadcast and the on-chain lookup is part of validation.

## SYS-013 Client cleanup
- Spec: sdk (Advanced SDK patterns)
- Level: SHOULD (project)
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: If the client opens connections or listeners (for example node subscriptions), the method exposes `cleanup()` that releases them.

## SYS-014 Permit2 deployments per network
- Spec: project; charge §4.2.4, 10.5; session §8.2
- Level: MUST (project)
- Role: SDK
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The SDK ships the Permit2 contract address for each supported network: mainnet (728126428) TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9, Nile (3448148188) TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs; a network without an entry (Shasta at present) does not offer permit2, charge splits or Permit2-funded session actions; server and client use this table as the only source of the address, and an application override must be set explicitly on both sides.
- Note: Addresses supplied by the project owner on 12 Nov 2026 (decision D3); the Nile entry is provisional ("for now"). Checked on-chain 22 Nov 2026 (ABI and DOMAIN_SEPARATOR() read through a TRON node): both are named Permit2, have identical ABIs including both permitWitnessTransferFrom overloads, and their domain separators (0x14564e8c2e3290aa3b797863206f2ec2fc430355f335dfa38a1b500c9e14d789 mainnet, 0x281a5a8c4ee133bdb1e50c3d557460976368a768fcd025448ae2d619b72fd126 Nile) equal the standard Permit2 domain (name "Permit2", TRON chainId, 20-byte contract address). The bytecode of the two is not identical (same length, jump offsets shifted), which points to a different build of the same source; confirm verified source per address. SYS-514 still verifies an actual signed transfer.


# 2. Request flow

Applies to every credential type. The TRON network is an external entity, not part of the SDK server: the SDK
client and the SDK server each reach it through their own configured node endpoint. At system test level it is replaced
by a stub node; at system integration (end-to-end) level it is the live network. Which side talks to it in steps (3) and (5) depends on
the credential type and is expanded in section 6.

```
   SDK Client                    SDK Server                  TRON network
      |                              |                             |
      |  (1) GET /resource           |                             |
      |----------------------------->|                             |
      |                              |                             |
      |  (2) 402 Payment Required    |                             |
      |      WWW-Authenticate:       |                             |
      |        Payment id="..",      |                             |
      |        realm="..",           |                             |
      |        method="tron",        |                             |
      |        intent="charge",      |                             |
      |        request="..",         |                             |
      |        expires=".."          |                             |
      |      Cache-Control: no-store |                             |
      |<-----------------------------|                             |
      |                              |                             |
      |  (3) Validate challenge, then fulfil it:                   |
      |      transaction: read reference block, sign               |
      |      hash:        sign, broadcast, wait for inclusion      |
      |      permit2 / authorization: sign only, no chain access   |
      |<---------------------------------------------------------->|
      |                              |                             |
      |  (4) GET /resource           |                             |
      |      Authorization:          |                             |
      |        Payment <credential>  |                             |
      |----------------------------->|                             |
      |                              |  (5a) verify binding and    |
      |                              |       payload               |
      |                              |  (5b) settle: broadcast or  |
      |                              |       submit (not for hash) |
      |                              |---------------------------->|
      |                              |  (5c) transaction info:     |
      |                              |       result, Transfer      |
      |                              |       event, confirmation   |
      |                              |<----------------------------|
      |                              |                             |
      |  (6) 200 OK                  |                             |
      |      Payment-Receipt: <..>   |                             |
      |      Cache-Control: private  |                             |
      |<-----------------------------|                             |
```

| Step | Requirements |
|---|---|
| (1)-(2) challenge issuance | SYS-101..SYS-115, SYS-119..SYS-125, SYS-127, SYS-201..SYS-215 |
| (3) client fulfilment | SYS-304, SYS-305, SYS-310..SYS-330 |
| (4) credential transport | SYS-103, SYS-116..SYS-118, SYS-127, SYS-301..SYS-303, SYS-807 |
| (5) verification and settlement | SYS-128, SYS-401..SYS-405, SYS-501..SYS-518, SYS-710..SYS-713 |
| (6) success response | SYS-601, SYS-124 |
| any rejection | SYS-602, SYS-701..SYS-705 |

## SYS-101 Unpaid request -> 402 with fresh challenge
- Spec: base §4.2, 4.4.2
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: mppx
- Release: R1
- Source: BASE-001, BASE-008
- TRON: same
- Status: doc
- Text: A request for a paid resource without a credential gets 402 with a WWW-Authenticate header carrying at least one fresh Payment challenge (method=tron, intent=charge or session); 402 is never returned without one. Each independently issued charge challenge has a unique id even when the price and payment terms are identical.
- Note: Request flow steps (1)-(2). "Without a credential" means no Authorization: Payment header (or other selected field, SYS-116) at all; a request that carries a credential is step (4) and is handled by SYS-112, SYS-401 and SYS-701..SYS-705.

## SYS-102 When to return 402 (and when not)
- Spec: base §4.4.1, 4.4.2
- Level: SHOULD
- Role: Server
- Verification: ST
- Implementer: app
- Release: R1
- Source: BASE-009
- TRON: same
- Status: doc
- Text: The server returns 402 when payment is the primary barrier and it can issue a challenge. It returns 404 for a nonexistent resource and handles other authentication and access policy under SYS-103 and SYS-122.

## SYS-103 Authenticate before issuing a challenge or processing a payment
- Spec: base §4.4.3.1, 4.4.3.2
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: app
- Release: R1
- Source: BASE-010
- TRON: same
- Status: open
- Text: When a resource also requires other authentication, the server SHOULD check it before issuing a Payment challenge. Missing or failed authentication gets 401 with the applicable challenge, or the mechanism-defined error if it defines no challenge. Authenticated callers denied by policy get 403. These denials SHOULD omit the Payment challenge. On every request carrying a Payment credential, the server MUST verify other authentication before verifying, consuming or settling payment. Denial on that basis MUST leave both challenge and proof unconsumed and issue no receipt. When the other mechanism uses Authorization, the server SHOULD select Payment-Authorization for Payment (SYS-116).

## SYS-104 Challenge syntax and required parameters
- Spec: base §5.1, 5.1.1, App. A
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-011, BASE-012, BASE-013
- TRON: same
- Status: open
- Text: The challenge is the scheme Payment followed by auth-params per the Appendix A ABNF, with non-empty id, realm, method, intent and request; the server never emits and the client rejects a missing or empty id.

## SYS-105 request parameter encoding
- Spec: base §5.1.1; charge §4
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-016, EVM-001, SES-040
- TRON: same
- Status: open
- Text: The request parameter contains the intent’s request JSON (RFC 8259), serialized with JCS (RFC 8785) and encoded as base64url (RFC 4648) without padding.

## SYS-106 expires parameter
- Spec: base §5.1.2
- Level: SHOULD/MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-018
- TRON: same
- Status: open
- Text: The server SHOULD include expires as an RFC 3339 date-time. The client MUST never submit a credential for an expired challenge.

## SYS-107 digest parameter and verification
- Spec: base §5.1.2, 5.1.3
- Level: SHOULD/MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-017, BASE-028
- TRON: same
- Status: open
- Text: For requests with a body the server includes digest (RFC 9530 format) (SHOULD); the client then resubmits a body matching it, and the server recomputes the digest of the credentialed request body and rejects on mismatch (MUST).

## SYS-108 opaque parameter
- Spec: base §5.1.2
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-023
- TRON: same
- Status: open
- Text: opaque, when used, is base64url JCS JSON forming a flat string-to-string map; the client returns it unchanged and the server includes it in the challenge binding.

## SYS-109 description is display-only
- Spec: base §5.1.2, 11.6
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-019
- TRON: same
- Status: open
- Text: The top-level description auth-param is display-only and excluded from challenge binding. A description inside the request JSON is also display-only, but the whole encoded request remains bound by SYS-111.

## SYS-110 Unknown parameters and versioning
- Spec: base §5.1.2, 9.2, 9.3
- Level: MUST/MAY
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-024, BASE-044
- TRON: same
- Status: open
- Text: Clients and servers ignore unknown parameters and fields when processing extensible protocol objects. Known fields retain their validation rules, including the binding of the entire encoded request and opaque values. Custom challenge parameter names are lowercase. There is no core wire version. An absent methodDetails version means version 1.

## SYS-111 Challenge binding coverage
- Spec: base §5.1.2.1, 5.1.2.1.1 and its test vectors
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-025, BASE-027
- TRON: same
- Status: open
- Text: The server MUST bind id to realm, method, intent and request, and to expires, digest, header and opaque where present. For stateless HMAC-SHA256 it SHOULD use the layout in the pinned draft: join realm, method, intent, encoded request, expires and digest in that order with the pipe delimiter, append header as a slot only when present, then always append the encoded opaque slot. Absent expires, digest and opaque each contribute an empty slot. Encode the MAC as unpadded base64url.
- Note: Verify issuance and validation against all three expected IDs in base §5.1.2.1.1.1 (neither header nor opaque, header alone, and header with opaque).

## SYS-112 Challenge binding verification
- Spec: base §5.1.2.1; charge §6 step 2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-026
- TRON: same
- Status: open
- Text: On every credential the server verifies the binding and rejects credentials whose echoed challenge parameters differ in any field from the challenge it issued.

## SYS-113 Multiple challenges
- Spec: base §7.3, B.4; intent-charge §5.3
- Level: MAY/SHOULD/MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-035
- TRON: same
- Status: open
- Text: The server may offer multiple challenges. The client treats unrecognized methods and intents as unsupported and selects a supported challenge according to capabilities and preferences. For a charge challenge using an unrecognized method, the client SHOULD ignore methodDetails and MUST still be able to display the shared charge fields without authorizing a payment.

## SYS-114 Accept-Payment request header
- Spec: base §7.4, App. A
- Level: MAY
- Role: Client
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-036
- TRON: same
- Status: open
- Text: The client may send Accept-Payment listing method/intent ranges (for example `tron/charge`) with wildcards and optional q weights (default q=1, q=0 means do not use).

## SYS-115 Accept-Payment server behavior
- Spec: base §7.4
- Level: SHOULD/MUST/MAY
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-037, BASE-038
- TRON: same
- Status: open
- Text: With Accept-Payment the server filters to challenges matching a range with q>0, orders by descending q, keeps server order for ties and prefers the most specific range (SHOULD); absent header means anything is accepted (MUST); a malformed or unmatched header may be ignored (MAY).

## SYS-116 Client credential field selection
- Spec: base §5.1.2, 5.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-020
- TRON: same
- Status: open
- Text: The client uses only the challenge-selected credential field: Authorization by default, or Payment-Authorization when explicitly selected. A client unable to use the selected field, or receiving any other header value, sends no Payment credential for that challenge.

## SYS-117 Server accepts credential only from the selected field
- Spec: base §5.1.2, 5.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-021, BASE-022
- TRON: same
- Status: open
- Text: The server emits no header value other than Payment-Authorization, and a credential arriving in a field other than the one the challenge selected does not satisfy the challenge.

## SYS-118 Single credential per request
- Spec: base §B.4
- Level: MUST/SHOULD
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-060
- TRON: same
- Status: open
- Text: The client sends exactly one Payment credential per request (MUST); the server rejects requests carrying several Payment credentials with 400 (SHOULD).

## SYS-119 Size limits
- Spec: base §9.4
- Level: SHOULD/MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-045
- TRON: same
- Status: open
- Text: The server keeps challenges under 8KB (SHOULD); the client handles challenges of at least 4KB and the server handles credentials of at least 4KB (MUST), including a hex-encoded signed TRON transaction.

## SYS-120 No side effects for unpaid requests
- Spec: base §11.4; intent-charge §4.4; charge §11.4
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: mppx/sdk/app
- Release: R1
- Source: BASE-051
- TRON: same
- Status: open
- Text: On the initial unpaid request, issuing a challenge is the only permitted state change. The server does not broadcast a transaction. For a charge, the server withholds the entire protected resource and all application effects until payment verifies and settles. This includes buffered bytes, the first stream chunk, tool or external API calls on the caller’s behalf, and queued jobs. Delivering any of these effects before a charge subsequently fails is a defect. On a credentialed sponsored attempt, SYS-515..518 authorize only the specified settlement operations, which can incur costs even if the transfer later fails. They never authorize early execution of the resource handler.

## SYS-121 Idempotency-Key support
- Spec: base §11.4
- Level: SHOULD
- Role: Both
- Verification: ST/SIT
- Implementer: app
- Release: R1
- Source: BASE-052, SES-120
- TRON: same
- Status: open
- Text: Clients SHOULD include Idempotency-Key on paid session requests. For POST/PUT/DELETE the application SHOULD support an idempotent retry. After current authentication and access checks, a retry of the same operation with the same key and valid payment credential returns the saved successful response. It neither settles a new payment nor executes the handler again. A key alone does not authorize retrieving a saved response.

## SYS-122 Valid payment but policy denial -> 403
- Spec: base §4.2, 4.3
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: app
- Release: R1
- Source: BASE-006
- TRON: same
- Status: open
- Text: If payment settled but access policy denies delivery, the server returns 403 without a Payment challenge or receipt. On a 403 following a paid request, Problem Details SHOULD say whether payment settled or other authentication denied access before settlement (SYS-103).

## SYS-123 Character encoding and locale
- Spec: base §10
- Level: SHOULD
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-046
- TRON: same
- Status: open
- Text: Strings are UTF-8; realm is ASCII; description follows Accept-Language.

## SYS-124 Caching headers
- Spec: base §11.11
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-057
- TRON: same
- Status: open
- Text: 402 responses carry Cache-Control: no-store; responses with Payment-Receipt carry Cache-Control: private; when the credential travels in a non-Authorization field every response carries private or no-store.

## SYS-125 Retry-After
- Spec: base §8.3
- Level: SHOULD
- Role: Server
- Verification: ST
- Implementer: sdk/app
- Release: R1
- Source: BASE-042
- TRON: same
- Status: open
- Text: The server uses Retry-After to tell clients when a retry makes sense (for example while rate limited, while the fee payer is out of resources, or while the delegation pool or activation budget of SYS-510 is exhausted).

## SYS-126 Request flow completes through the SDK
- Spec: base §4.1; sdk
- Level: MUST (project)
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: With SDK client and SDK server wired into `mppx`, a single application-level request runs steps (1)-(6) without manual intervention: the client receives the 402, fulfils it, retries once, and gets 200 with a Payment-Receipt; the resource handler executes exactly once and exactly one TRC-20 payment is settled on the TRON network.


## SYS-127 Other authentication on paid retries
- Spec: base §4.3, 4.4.3.3
- Level: MUST/SHOULD/MAY
- Role: Both
- Verification: ST
- Implementer: mppx/app
- Release: R1
- Source: direct (see Spec)
- TRON: same
- Status: open
- Text: A client retrying with Payment MUST also send the other authentication used on the request that elicited 402 and refresh any required per-request proof. After a 401 it MAY refresh that authentication and resubmit the same Payment credential under its original unexpired challenge. The server MUST process it as a first presentation when other authentication now succeeds. After a 403 the client SHOULD retry this way only if the response explicitly says that other authentication denied access and no payment settled. The client MUST never resend a Payment credential with a different challenge. SYS-121 governs retries of a previously successful operation.

## SYS-128 Valid credential for a resource that no longer exists
- Spec: base §4.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: app/mppx
- Release: R1
- Source: BASE-061
- TRON: same
- Status: open
- Text: When a credential passes validation but the requested resource no longer exists, the server does not consume the challenge or the credential, does not settle the payment, and responds 404 or 410 without a Payment challenge or Payment-Receipt. This does not apply to a retry answered with the stored response of a request that already succeeded (SYS-121).
- Note: Added with the 8 Dec 2026 base text. For a hash credential the payment settled before the credential was presented (base §4.2 leaves recovery to the method); the transaction ID stays unconsumed, so the client can use it again for matching terms (SYS-512).

# 3. Charge request schema

Decoded `request` for the tron method (addresses per SYS-203):

```json
{
  "amount": "1000000",
  "currency": "T...(TRC-20 contract)",
  "recipient": "T...(payee)",
  "externalId": "order-123",
  "methodDetails": {
    "chainId": 3448148188,
    "credentialTypes": ["transaction", "hash"]
  }
}
```

## SYS-201 Shared request fields
- Spec: charge §4.1; intent-charge §5.1
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-002
- TRON: same
- Status: open
- Text: amount (non-negative integer string in base units, no sign, decimals or exponent), currency and recipient are present; description and externalId are optional strings; the client rejects requests that violate this. The charge request object MUST omit any duplicate expiry value. Challenge expiry travels only in the expires auth-param (SYS-106).

## SYS-202 TRC-20 only
- Spec: charge Abstract, §1
- Level: MUST/SHOULD
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: currency is the address of a TRC-20 contract; native TRX and TRC-10 assets cannot be configured or charged, and the server verifies at startup that currency is a deployed contract on the configured network (SHOULD).
- Note: Client side is covered by SYS-203 (format) and SYS-304 (allowlist)

## SYS-203 Address format and comparison
- Spec: charge §4.1
- Level: MUST/SHOULD
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-003, SES-006
- TRON: review
- Status: open
- Text: Addresses in currency, recipient and splits[].recipient are TRON Base58Check addresses (34 characters, 0x41 version byte); the checksum is validated and invalid addresses are rejected; comparison is always by the decoded 20-byte value, never by string form.
- Note: Decision D1 (resolved 23 Nov 2026): Base58Check is the wire form for every address in challenges, credentials and receipts. The SDK may accept 41-prefixed hex in configuration and normalize it. Inside TIP-712 typed data and ABI calldata the 20-byte form is used.

## SYS-204 methodDetails and chainId
- Spec: charge §4.2, 4.2.1; sdk (Gotchas)
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-004
- TRON: adapt
- Status: open
- Text: All TRON-specific fields are nested under methodDetails; methodDetails.chainId is a required number identifying the TRON network; when permit2 is an accepted credential type (which includes every challenge with splits), methodDetails.permit2Address is required and equals the Permit2 deployment of SYS-014 for that chainId, and methodDetails.spender is required and equals the address the server submits Permit2 transfers from (its fee payer account); without permit2 both may be omitted; methodDetails.resourceSponsor is optional (SYS-215).
- Note: Decision D2 (revised 23 Nov 2026): permit2Address has no default and is required only when permit2 is offered, so a network without a Permit2 deployment (Shasta at present) can still issue transaction and hash challenges. spender is not in the EVM draft: Permit2 signatures commit to the spender and the contract checks it against the caller, so the client cannot sign without it (charge Appendix C, open issue 10).

## SYS-205 Client rejects unsupported chainId
- Spec: charge §4.2.1
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-005
- TRON: same
- Status: open
- Text: The client rejects, without signing or broadcasting anything, a challenge whose chainId is not one it is configured for.

## SYS-206 Default accepted credential types
- Spec: charge §4.2.2
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-006
- TRON: same
- Status: open
- Text: credentialTypes values are limited to permit2, authorization, transaction and hash; if the field is omitted the server accepts transaction (MUST) and hash (SHOULD); a credential of a type not accepted for the challenge is rejected.

## SYS-207 Credential type preference order
- Spec: charge §4.2.2
- Level: SHOULD
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-008
- TRON: adapt
- Status: open
- Text: A server that supports permit2 lists it first; the client uses the first listed type it supports.
- Note: Decision D3 (resolved): permit2 is supported on the networks listed in SYS-014.

## SYS-208 authorization only for supporting tokens
- Spec: charge §4.2.2, 5.3.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R3
- Source: EVM-007
- TRON: review
- Status: open
- Text: The server lists authorization only when the currency token is known to implement transferWithAuthorization (EIP-3009 semantics).
- Note: Decision D4 -- to be confirmed per target token (USDT on TRON is not known to implement it); the type may end up n/a for the first release.

## SYS-209 decimals is a display aid
- Spec: charge §4.2
- Level: MAY/MUST (project)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: methodDetails.decimals is optional; when present it is used only for display and never changes the base-unit amount that is signed or verified.

## SYS-210 Splits sum strictly below amount
- Spec: charge §4.2.3
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-010
- TRON: same
- Status: open
- Text: The sum of splits[].amount is strictly less than amount; the server never issues and the client rejects a request that violates this.

## SYS-211 Splits count, memo and currency
- Spec: charge §4.2.3
- Level: MUST/SHOULD
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-011, EVM-012
- TRON: same
- Status: open
- Text: If present, splits MUST be a nonempty array. Each entry requires a recipient address under SYS-203 and an amount expressed as a non-negative base-unit integer string. An optional memo is a string of at most 256 characters. All transfers use currency. Servers SHOULD limit the array to ten entries.

## SYS-212 Splits require permit2
- Spec: charge §4.2.3, 5.3.2, 5.4, 5.5, 6 step 5
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-009
- TRON: adapt
- Status: open
- Text: The server rejects a challenge with splits that is fulfilled with a transaction, authorization or hash credential with 402 invalid-payload and a fresh challenge (SYS-701), and settles nothing on-chain for it. The check comes after the challenge binding, expiry and accepted-type checks and before the replay check (charge §6 step 5, SYS-401).
- Note: Decision D3 (resolved): splits are in scope on the networks listed in SYS-014; on a network without a Permit2 deployment the server does not issue splits.

## SYS-213 Transfer ordering and primary remainder
- Spec: charge §4.2.3
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-013
- TRON: same
- Status: open
- Text: The primary recipient receives amount minus the sum of splits; transferDetails[0] is the primary transfer and transferDetails[i+1] is splits[i]; the client emits this order and the server verifies it.

## SYS-214 Split transparency to the user
- Spec: charge §10.7
- Level: SHOULD
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-042
- TRON: same
- Status: open
- Text: The client exposes every split recipient and amount to the confirmation hook (SYS-305) and flags a primary remainder that is small relative to the total.

## SYS-215 Resource sponsorship field
- Spec: project; charge §11.2
- Level: MUST (project)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: methodDetails.resourceSponsor is an optional boolean; true means the server provides the Energy and Bandwidth for a transaction credential by delegating resources to the payer (SYS-515); the server sets it only when transaction is an accepted credential type and sponsorship is configured and has resources (SYS-510); it does not affect amount, the other credential types or splits; a client that does not know the field ignores it (SYS-110) and pays its own fees.
- Note: Decision D16 (name and shape). Needs a TRON extension section in the method spec, since it changes the wire format. Release pending decision D19.


# 4. Credential schema and client behavior

## SYS-301 Credential encoding and fields
- Spec: base §5.2; charge §5.1
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-029, BASE-030, SES-064
- TRON: same
- Status: open
- Text: The credential field value is the scheme Payment, one or more spaces, then base64url (no padding) of a JSON object with challenge (required object), payload (required object) and source (optional string).

## SYS-302 Echoed challenge object
- Spec: base §5.1.1, 5.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-031
- TRON: same
- Status: open
- Text: The echoed challenge carries id, realm, method, intent and request unchanged, plus description, opaque, digest, expires and header when they were present; header is not added when the challenge had none.

## SYS-303 source identifies the payer
- Spec: charge §5.1
- Level: MUST/SHOULD
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-014, SES-066
- TRON: review
- Status: open
- Text: source identifies the payer as a DID of the form `did:pkh:tron:<chain ref>:<Base58 address>`, where the chain reference is the challenge chainId in decimal, following the CAIP-2 form for TRON (for example `did:pkh:tron:728126428:T...` on mainnet, `did:pkh:tron:3448148188:T...` on Nile); the client emits only the decimal form, and the server accepts the deprecated 0x-hex chain reference (for example `did:pkh:tron:0x2b6653dc:T...`) and normalizes it to decimal before comparing; it is required for permit2 (MUST), where it gives the token owner passed to Permit2, and recommended for the other types (SHOULD); for server-submitted types the recovered signer must equal the address in source.
- Note: Decision D5 (resolved 23 Nov 2026, chain reference revised to decimal the same day): the tron namespace with a Base58Check address; the eip155 form is not used. The decimal chain reference follows the CAIP-2 tron namespace (ChainAgnostic/namespaces tron/caip2.md, merged through PR 170), which makes decimal canonical and treats the 0x hex form as a deprecated alias. The server compares the decoded 20-byte address, not the string (SYS-203), and rejects a source whose normalized chain reference differs from the challenge chainId. Accepting the hex alias on input follows the namespace spec's backwards-compatibility rule (decided 23 Nov 2026).

## SYS-304 Client validates the challenge before paying
- Spec: base §7.4, 11.6; charge §10.3; intent-charge §8.1, 8.2, 8.6
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: mppx/sdk
- Release: R1
- Source: BASE-039, BASE-054, EVM-038
- TRON: same
- Status: open
- Text: Before signing or broadcasting, the client verifies the amount for the requested resource against maxAmount, the token against currencies, the chain against SYS-007, and the validity window: it refuses a challenge whose expires has passed (SYS-106), and every authorization it signs (Permit2 deadline, authorization validBefore, transaction expiration) ends no later than the challenge's expires and no later than 5 minutes after signing (D26). It checks the primary recipient and every split recipient by decoded address against the recipients expected for this resource by the application or explicitly confirmed by the user. It verifies the split sum under SYS-210. An unexpected recipient, including a single unexpected split payee, prevents automatic payment. Any unresolved check fails before a signature or transaction, regardless of Accept-Payment.
- Note: Option names follow the `mppx` client options documented on mpp.dev (read 12 Nov 2026); confirm against the library when implementing.
- Note: D26 (resolved 15 Dec 2026) closes gap G7. A challenge whose expires lies far in the future is not refused; the 5-minute bound on what the client signs limits the exposure instead.

## SYS-305 Origin display and user confirmation
- Spec: base §11.12; intent-charge §8.2
- Level: SHOULD
- Role: Client
- Verification: ST
- Implementer: sdk/app
- Release: R1
- Source: BASE-058
- TRON: same
- Status: open
- Text: The confirmation hook receives the requesting origin and decoded request. Interactive clients SHOULD display the origin, warn about unknown recipients and obtain explicit confirmation before paying. Automatic payment requires an explicit policy covering the terms checked by SYS-304.

## SYS-310 Transaction payload
- Spec: charge §5.4
- Level: MUST
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-024
- TRON: adapt
- Status: open
- Text: payload is {type:"transaction", signature}; signature is the hex-encoded signed TRON transaction (protobuf raw_data plus signature) containing exactly one TriggerSmartContract with contract_address = currency, call_value 0, no TRC-10 value, and data = transfer(address,uint256) selector a9059cbb with the challenge recipient and amount; the client does not broadcast it.
- Note: Decision D6 (resolved 23 Nov 2026): hex of the protobuf-serialized Transaction, the form a node's broadcasthex interface accepts; the node JSON form is not accepted. The server broadcasts through the TRON node HTTP or gRPC API; TRON's JSON-RPC interface is read-only and is not used to submit.

## SYS-311 Transaction validity and fees
- Spec: charge §5.4, 5.6
- Level: MUST
- Role: Client
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The client signs a fully valid transaction: reference block taken from the network named by chainId, expiration in the future and not later than the challenge expires, and a fee_limit that covers the transfer. Without resource sponsorship the payer account pays Energy/Bandwidth or TRX and the server never tops it up; when the challenge offers resourceSponsor (SYS-215) the client may sign without holding the Energy, relying on the delegation of SYS-515.
- Note: Sponsorship changes only who provides the resources, not the transaction: the signed transfer is the same either way.

## SYS-313 Client sends an application-signed transaction
- Spec: project; charge §5.4
- Level: MUST (project)
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: n/a
- Text: Merged into SYS-007 on 25 Nov 2026. On the wire an application-signed transaction is an ordinary transaction credential (SYS-310, SYS-311), and the server verifies it against the named permission (SYS-402); the client-side parts (Permission_id set before signing, signers returning several signatures) are in SYS-007.
- Note: Kept so the ID is not reused. Former text: the client SDK accepted a transaction already signed by the application and checked its terms before sending it; dropped because the SDK always builds the transaction itself.

## SYS-312 Hash payload
- Spec: charge §5.5
- Level: MUST
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-025
- TRON: adapt
- Status: open
- Text: payload is {type:"hash", hash}; hash is the 32-byte transaction ID (64 hex characters) of a TRC-20 transfer the client broadcast and paid for itself; the server neither modifies nor rebroadcasts that transaction.
- Note: TRON tooling shows transaction IDs without 0x; the server accepts both forms and normalizes (see SYS-710).

## SYS-320 Permit2 payload fields and shape
- Spec: charge §5.2, 5.2.1, 5.2.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-015, EVM-016
- TRON: adapt
- Status: open
- Text: For type "permit2" all of permit, transferDetails, witness and signature are required. permit is an object with a decimal integer string nonce, a Unix-seconds decimal integer string deadline and a permitted array. Each permitted entry contains token (the currency address) and amount (the maximum in base units as a decimal integer string). Each transferDetails entry contains to (an address) and requestedAmount (the exact base-unit amount as a decimal integer string). Both arrays contain exactly one primary entry plus one per split, ordered per SYS-213. witness is the SYS-321 object. signature is a 65-byte TIP-712 signature (r, s, v) encoded as 0x-prefixed hex.
- Note: Decision D3 (resolved): Permit2 deployments per SYS-014; signing compatibility is verified by SYS-514. The signed message's spender field is methodDetails.spender (SYS-204); the TIP-712 domain is name "Permit2", the chainId and the 20-byte form of permit2Address.

## SYS-321 Permit2 witness and challengeHash
- Spec: charge §5.2.3
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: EVM-017, EVM-018
- TRON: adapt
- Status: open
- Text: challengeHash = keccak256(packed(challenge.id, challenge.realm)); the wire witness contains challengeHash as a 0x-prefixed 32-byte hex string and externalId as the exact request string (empty string when the request has none); the witness type string passed to Permit2 is exactly `PaymentWitness witness)PaymentWitness(bytes32 challengeHash,string externalId)TokenPermissions(address token,uint256 amount)` (no space after any comma); typed data is signed per TIP-712.

## SYS-322 Client checks its Permit2 allowance before signing
- Spec: project; charge §5.2, 10.3
- Level: MUST (project)
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Before choosing permit2 the client reads, from the TRON network named by chainId, its TRC-20 allowance for permit2Address on currency and its token balance; if either does not cover the total amount (primary plus splits), it does not sign a permit2 credential and instead either uses the next listed credential type it supports, or, when its configuration allows it, sends a TRC-20 approve for permit2Address itself (paying the Energy and Bandwidth) and signs only after that approve is included with a successful result (SYS-503).
- Note: Counterpart of the server check in SYS-404. Without an allowance a permit2 credential can only fail with verification-failed. For a splits challenge there is no fallback type (SYS-212), so the client approves or does not pay. The approval amount (exact total or a larger standing allowance) is client configuration. Session equivalent: precondition in SYS-1212.

## SYS-330 Authorization payload
- Spec: charge §5.3, 5.3.1, 5.3.2
- Level: MUST/SHOULD
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R3
- Source: EVM-021, EVM-022, EVM-023
- TRON: review
- Status: open
- Text: For type "authorization", from and to are required address strings under SYS-203. value is a required decimal base-unit integer string. validAfter and validBefore are required Unix-seconds decimal integer strings. nonce is the 0x-prefixed 32-byte hex challengeHash of SYS-321. signature is a required 65-byte TIP-712 signature encoded as 0x-prefixed hex. The signed to and value MUST match recipient and amount. validBefore SHOULD correspond to the challenge expiry.
- Note: Decision D4.


# 5. Server verification

SYS-103 applies before any payment verification. In all four charge flows, the server enforces SYS-710..712 before the first settlement side effect and before granting access. The diagrams show the type-specific steps.

Checks the server performs before anything is broadcast or accepted. All are verifiable at system test level with a stub node. The EVM
verification requirements (EVM-027..031) each mix pre-checks and on-chain steps; here the pre-checks are SYS-40x and
the on-chain half is the matching flow requirement in section 6, which is the one listed as carrier in the source map.

## SYS-401 Common verification steps
- Spec: charge §6 steps 1-6, 8
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx/sdk
- Release: R1
- Source: EVM-026
- TRON: same
- Status: open
- Text: In order: decode the base64url credential and parse the JSON; authenticate the challenge by its binding (SYS-112), which proves the server issued it and that no echoed field was changed (reject otherwise); the challenge has not expired (SYS-106); payload.type is present and is one of the types the authenticated challenge accepts; a splits challenge is rejected unless payload.type is permit2; then type-specific verification runs. A credential with several faults is rejected for the earliest failing step. Replay protection (SYS-710) depends on the proof token, which depends on payload.type, so it comes after the splits step: the atomic reservation of challenge id and proof token happens before any settlement side effect, and an already consumed challenge id MAY be rejected earlier, but only after the splits step.
- Note: Either design passes: a stateless server recomputes the HMAC binding from the echoed parameters (SYS-111, as `mppx` does per the mpp.dev docs), a stateful one looks the challenge up by id. For charge, SYS-710 tracks both the challenge ID and proof independently of how the binding is verified. Decision D27 (resolved 16 Dec 2026): the binding comes before every check that reads the challenge (accepted types, splits), so those checks never act on unauthenticated values; charge §6 was reordered to match, and its replay check moved after the splits step to follow charge §8.

## SYS-402 Transaction pre-broadcast verification
- Spec: charge §6.3 steps 1-7, 9
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: adapt
- Status: open
- Text: Before broadcasting the server deserializes the transaction and verifies: the transaction ID equals SHA-256 of raw_data; exactly one contract of type TriggerSmartContract; contract_address equals currency; call_value and TRC-10 value are zero; calldata starts with a9059cbb and decodes to the challenge recipient and amount with no trailing data; the signatures satisfy the permission of the owner_address account named by the contract's Permission_id (0 for owner, 2 or higher for an active permission), read from the TRON network: each signature recovers, over the transaction ID, to a different key of that permission, the weights of those keys reach the permission's threshold, and an active permission's operations allow TriggerSmartContract; expiration has not passed; the owner account exists on the TRON network (is activated), otherwise the credential is rejected with verification-failed and a detail naming the cause, unless account activation is enabled (SYS-517); for a sponsored payment, the remaining time to expiration covers the sponsored steps of SYS-515.
- Note: Pre-broadcast half of EVM-030 (carried by SYS-501). A TRON transaction has no chainId field: the network is bound by the reference block (TAPOS), which the node of the configured chain enforces on broadcast (SYS-504). Decision D7 (resolved 23 Nov 2026): the server checks signatures against the account's actual permission in R1, so single-signature and multi-signature transactions follow one procedure. Recovering to owner_address is not enough: a key removed from the account's permissions still recovers to the address, the node would reject the transaction at broadcast, and for a sponsored payment the server would already have delegated (SYS-515). An unmodified account has its own key with weight 1 and threshold 1, so one signature suffices. The account check reads only; activation is a chain write and belongs to settlement (SYS-012, SYS-517). An unactivated account cannot transfer a TRC-20 token and resource delegation to it does not work (decision D20, confirmed by the project owner 23 Nov 2026), so the check applies to every transaction credential, sponsored or not. Verification split (16 Dec 2026, project owner): the structural checks and the expiration are verified offline (ST); the account permission, account activation and sponsored-time clauses depend on data read from the TRON network and are verified on Nile (SIT).

## SYS-403 Hash pre-verification
- Spec: charge §6.4 steps 1-2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: adapt
- Status: open
- Text: payload.hash is exactly 32 bytes of hex; the normalized transaction ID is looked up in the consumed set and rejected if present, before any node query result is accepted.
- Note: First step of EVM-031 (carried by SYS-502). Accounts with changed or multi-signature permissions can already pay with hash: the node enforced their permissions on broadcast, and the server only reads the result (decision D7).

## SYS-404 Permit2 pre-submit verification
- Spec: charge §5.2.3, 6.1
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-027
- TRON: adapt
- Status: open
- Text: Before submission, the server requires source and verifies that the TIP-712 signature recovers to that address, the signed spender matches both methodDetails.spender and the submitting account, and the deadline is still valid. It reads the signer’s token balance and Permit2 allowance on the target network and checks that each covers the total. It compares witness.challengeHash with the hash of this challenge and witness.externalId with the exact request string, using the empty string when absent (SYS-321). It checks both array lengths under SYS-320, each token against currency, and every recipient and requestedAmount in SYS-213 order. The source key alone must meet the threshold of its owner permission or an active permission allowing TriggerSmartContract. If that permission check fails, the server returns verification-failed with the cause. Failure of any check prevents submission.
- Note: Decision D3 (resolved): Permit2 deployments per SYS-014; signing compatibility is verified by SYS-514. Permission check (added 23 Nov 2026): Permit2 verifies the signature with ecrecover, which knows nothing about TRON account permissions, so the address's original key can still sign permit2 transfers after the owner permission was changed to other keys (key rotation after a compromise, or multi-signature) for every token with an outstanding approval to Permit2. The check stops the SDK from being the path for such a transfer; it cannot protect the account against direct calls to Permit2, for which the only remedy is revoking the approval (charge §10.5). Decision D7 (confirmed 23 Nov 2026): multi-signature accounts cannot use permit2 and pay with transaction or hash. An unmodified account has its own key with weight 1 and threshold 1 in the owner permission, so it always passes. Multi-signature transactions themselves are decision D7.

## SYS-405 Authorization pre-submit verification
- Spec: charge §6.2 steps 1-8
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R3
- Source: -
- TRON: review
- Status: open
- Text: Before submitting: the token implements transferWithAuthorization; the signature recovers to from; to, value and nonce match recipient, amount and challengeHash; the signed validity window is open (validAfter < current Unix time < validBefore); the signer's token balance is sufficient; the account permissions of from still authorize its own key, as in SYS-404 (the key that derives to from alone meets the threshold of the owner permission, or of an active permission whose operations allow TriggerSmartContract); otherwise the credential is rejected with verification-failed and a detail saying the account's permissions no longer authorize the signing key.
- Note: Pre-submit half of EVM-029 (carried by SYS-509). Decision D4. Permission check (added 23 Nov 2026): the token contract verifies the authorization with ecrecover, which ignores account permissions, so the same gap as in SYS-404 applies; unlike Permit2, no approval is needed, so a removed key can sign authorizations for the whole balance of any token that implements transferWithAuthorization. Decision D7 (confirmed 23 Nov 2026): multi-signature accounts cannot use authorization.


# 6. Charge flows: settlement on the TRON network

Who pays network resources follows from the credential type:

| Type | Broadcasts | Pays Energy/Bandwidth | Splits | Challenge binding |
|---|---|---|---|---|
| transaction | Server | Client | no | weak (terms only) |
| transaction, resourceSponsor | Server | Server, by delegating to the payer | no | weak (terms only) |
| hash | Client | Client | no | weak (terms only) |
| permit2 | Server | Server | yes | challengeHash in witness |
| authorization | Server | Server | no | challengeHash as nonce |

Transaction flow (default type):

```
   SDK Client               SDK Server                 TRON network
      |                         |                           |
      | (1) GET /resource       |                           |
      |------------------------>|                           |
      | (2) 402, intent=charge  |                           |
      |<------------------------|                           |
      | (3a) get reference block                            |
      |---------------------------------------------------->|
      | (3b) build + sign TRC-20 transfer (not broadcast)   |
      |                         |                           |
      | (4) Authorization:      |                           |
      |     Payment <cred>      |                           |
      |------------------------>|                           |
      |                         | (5a) verify (SYS-401/402) |
      |                         | (5b) broadcast            |
      |                         |-------------------------->|
      |                         | (5c) poll transaction info|
      |                         |<------------------------->|
      |                         | (5d) result SUCCESS +     |
      |                         |      Transfer log + depth |
      | (6) 200 OK + Receipt    |                           |
      |<------------------------|                           |
```

Hash flow (client broadcasts):

```
   SDK Client               SDK Server                 TRON network
      | (1)-(2) as above        |                           |
      | (3a) build, sign and broadcast TRC-20 transfer      |
      |---------------------------------------------------->|
      | (3b) wait until included                            |
      |<----------------------------------------------------|
      | (4) Authorization:      |                           |
      |     Payment <cred>      |                           |
      |     (transaction ID)    |                           |
      |------------------------>|                           |
      |                         | (5a) consumed-set check   |
      |                         | (5b) get transaction info |
      |                         |<------------------------->|
      |                         | (5c) result SUCCESS +     |
      |                         |      Transfer log + depth |
      |                         | (5d) mark consumed        |
      | (6) 200 OK + Receipt    |                           |
      |<------------------------|                           |
```

Sponsored transaction flow (resourceSponsor true, SYS-515):

```
   SDK Client               SDK Server                 TRON network
      | (1)-(2) as above,       |                           |
      |     resourceSponsor     |                           |
      | (3) build + sign TRC-20 transfer (not broadcast)    |
      | (4) Authorization:      |                           |
      |     Payment <cred>      |                           |
      |------------------------>|                           |
      |                         | (5a) verify (SYS-401/402),|
      |                         |      replay check         |
      |                         | (5b) simulate, estimate   |
      |                         |      Energy               |
      |                         |<------------------------->|
      |                         | (5c) activate payer, only |
      |                         |      if enabled (SYS-517) |
      |                         |-------------------------->|
      |                         | (5d) delegate Energy to   |
      |                         |      payer, wait inclusion|
      |                         |-------------------------->|
      |                         | (5e) broadcast client tx  |
      |                         |-------------------------->|
      |                         | (5f) result SUCCESS +     |
      |                         |      Transfer log + depth |
      |                         |<--------------------------|
      | (6) 200 OK + Receipt    |                           |
      |<------------------------|                           |
      |                         | (7) reclaim delegation    |
      |                         |-------------------------->|
```

Permit2 and authorization flows (server submits and pays):

```
   SDK Client               SDK Server                 TRON network
      | (1)-(2) as above        |                           |
      | (3) sign TIP-712 typed data (no chain interaction)  |
      | (4) Authorization:      |                           |
      |     Payment <cred>      |                           |
      |------------------------>|                           |
      |                         | (5a) verify (SYS-404/405) |
      |                         | (5b) simulate (constant   |
      |                         |      call)                |
      |                         |<------------------------->|
      |                         | (5c) submit permit[Batch]-|
      |                         |      WitnessTransferFrom  |
      |                         |      or transferWith-     |
      |                         |      Authorization        |
      |                         |-------------------------->|
      |                         | (5d) result SUCCESS +     |
      |                         |      Transfer log(s)      |
      |                         |<--------------------------|
      | (6) 200 OK + Receipt    |                           |
      |<------------------------|                           |
```

## SYS-501 Transaction charge flow
- Spec: charge §7, 7.3
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: EVM-030
- TRON: adapt
- Status: open
- Text: After SYS-402 passes the server broadcasts the client-signed transaction unchanged to the TRON network, waits for its transaction info, and delivers the resource with a receipt only when SYS-503, SYS-505 and SYS-506 hold; the payer's token balance decreases and the recipient's increases by exactly amount, and the reference in the receipt is that transaction's ID.
- Note: When the challenge offers resourceSponsor the flow is SYS-515.

## SYS-502 Hash charge flow
- Spec: charge §6.4, 7.4
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: EVM-031
- TRON: adapt
- Status: open
- Text: The client broadcasts the transfer and presents its transaction ID; the server, without broadcasting anything, fetches the transaction info from the TRON network, requires SYS-503, SYS-505 and SYS-506, then records both challenge and proof as consumed under SYS-710 and delivers the resource with a receipt; an unknown or not yet included ID is rejected.

## SYS-503 On-chain success determination
- Spec: charge §6.4 step 4, 7, 10.9
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: SES-093, SES-094
- TRON: new
- Status: open
- Text: A transaction counts as successful only when it is included in a block and its execution result is SUCCESS; transactions that are included but failed (REVERT, OUT_OF_ENERGY, OUT_OF_TIME and any other non-SUCCESS result) are rejected with verification-failed (session: SYS-1703) even though they have a valid transaction ID and block; a failed result is definitive and the server does not keep polling for a change.
- Note: TRON counterpart of "status 0x1": failed TRON transactions are still recorded on-chain and still cost the fee payer, so the execution result in the transaction info must be checked explicitly.

## SYS-504 Broadcast rejection handling
- Spec: charge §7.3
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: When the node refuses a broadcast (bad signature, reference block not on this chain, expired transaction, insufficient bandwidth or balance, contract validation error) or answers that the transaction is a duplicate (the client already broadcast it), the server answers 402 with verification-failed, delivers nothing and records nothing as consumed.
- Note: Decision D8 (resolved 17 Dec 2026): a duplicate-transaction answer is a rejection like the others; the server does not continue as a hash-style verification of the same ID. A client that broadcast its own transaction credential can still present the txID as a hash credential where the challenge offers hash, since nothing was consumed.

## SYS-505 Transfer event matching
- Spec: charge §6.4 step 5, 7
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: adapt
- Status: open
- Text: The transaction info contains a Transfer event (topic ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef) whose emitting contract equals currency, whose to equals recipient and whose value equals the expected amount, compared as decoded 20-byte addresses and integers; for permit2 with splits every expected transfer has its own matching event. A TRC-20 transfer is successful when its transaction is included with receipt result SUCCESS and this event matches; the value returned by the token's transfer or transferFrom function is not a success criterion. Accordingly, any simulation of a transfer by the client or the server (SYS-511) fails only when the call reverts, runs out of Energy or finds the payer's token balance below amount; its return data (true, false or empty) is not evaluated.
- Note: Shared log check of EVM-028..031. TRON event logs give addresses as 20-byte hex without the 0x41 prefix. Success definition added 10 Dec 2026 after TC-SIT-014: return values differ between deployed tokens and cannot be relied on. A standard TRC-20 returns true; USDT on Ethereum returns nothing; USDT on TRON returns false although the transfer succeeds (checked on Nile 10 Dec 2026 with a constant call: no revert, 14650 Energy, 32 zero bytes returned). A token that returns false without reverting and moves nothing passes simulation, but no matching event is found, so the payment is rejected; the cost is the fee of that transaction, and the currency allowlist (SYS-006) keeps such tokens out. Same concern for session tokens: decision D13.

## SYS-506 Confirmation before receipt
- Spec: charge §7.5
- Level: MUST/SHOULD
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-032, SES-141
- TRON: review
- Status: open
- Text: The server returns Payment-Receipt only after the transaction is included in at least one block with a successful result (MUST); by default it returns the receipt at the first such block, and the server configuration can instead require the block to be solidified (MUST); the server assumes no fixed confirmation latency (SHOULD).
- Note: Decision D9 (resolved 23 Nov 2026): default is the first block with a successful result (seconds); solidified (about a minute) is the configurable stricter option. For session it applies to every open and top-up.

## SYS-507 Confirmation timeout
- Spec: charge §7.5; project
- Level: MUST (project)
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-095
- TRON: new
- Status: open
- Text: A transaction that is not yet included may be awaited up to a bounded timeout; if the required confirmation is not reached within the configured timeout the server returns an error without Payment-Receipt and without delivering the resource; a server-broadcast transaction is definitively failed on expiry only when the server confirms it was never included; any delegation made for it (SYS-516) is reclaimed.
- Note: For charge, a timeout alone does not release the SYS-710 reservation. D10 concerns the response code and whether the client may resubmit the same credential to learn the outcome of the pending attempt. Moved from R1 to R2 on 17 Dec 2026 (D28).

## SYS-508 Permit2 charge flow
- Spec: charge §5.2.4, 6.1, 7.1
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: EVM-019, EVM-028
- TRON: adapt
- Status: open
- Text: After SYS-404 passes the server submits permitWitnessTransferFrom (single overload) for a single transfer or the batch overload of permitWitnessTransferFrom for splits, then requires SYS-503, SYS-505 and SYS-506; a batch settles all transfers in one transaction or none.
- Note: Decision D3 (resolved): Permit2 deployments per SYS-014; signing compatibility is verified by SYS-514. The EVM draft names the batch call permitBatchWitnessTransferFrom; Permit2 has no function of that name: the batch call is an overload of permitWitnessTransferFrom taking arrays, and PermitBatchWitnessTransferFrom is only the name of its signed typed-data type.

## SYS-509 Authorization charge flow
- Spec: charge §7, 7.2
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R3
- Source: EVM-029
- TRON: review
- Status: open
- Text: After SYS-405 passes the server calls transferWithAuthorization on the currency contract with the client's signature, then requires SYS-503, SYS-505 and SYS-506.
- Note: Decision D4.

## SYS-510 Server fee payer resources
- Spec: charge §5.6, 10.6
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: EVM-020, EVM-040
- TRON: adapt
- Status: open
- Text: For permit2 and authorization the server account pays Energy and Bandwidth (staked, delegated or burned TRX) and sets a bounded fee_limit; for sponsored transactions (SYS-515) the delegating account provides the delegated Energy and Bandwidth and the server pays the delegate, reclaim and any activation transactions; the server monitors these resources, its TRX balance, the delegation pool and the activation budget, and stops offering server-paid credential types or resourceSponsor (no new challenges offering them) when it cannot cover a settlement.
- Note: Moved from R1 to R2 on 17 Dec 2026 (D28).

## SYS-511 Simulate before server-paid submission
- Spec: charge §6.1, 6.2, 10.6, 10.7, 11.4
- Level: SHOULD
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: EVM-041
- TRON: adapt
- Status: open
- Text: Before submitting a server-paid transaction, and before any activation or delegation for a sponsored one, the server simulates the transfer with a constant (read-only) contract call and checks the client's token balance; a failing simulation (as defined in SYS-505: revert, out of Energy or balance too low, return data not evaluated) is rejected with verification-failed and nothing is broadcast; for a sponsored payment the simulation is mandatory, its Energy estimate bounds the delegation (SYS-516), and the server also reads the payer's available Bandwidth (free daily allowance plus staked or delegated Bandwidth) and delegates Bandwidth when it does not cover the transaction size; for a payer it is about to activate (SYS-517), the server counts the free daily Bandwidth of a new account instead, delegates no Bandwidth and does not re-read it after activation; attempts are rate limited per client (SYS-806).
- Note: Level stays SHOULD for permit2 and authorization as in the EVM draft; for sponsored transactions it is a project MUST, because the server hands resources to the payer. Decision D20 (resolved 23 Nov 2026): the Energy of a TRC-20 transfer depends on whether the recipient already holds the token; a constant call (triggerConstantContract) returns the Energy for the actual recipient, so the estimate needs no separate rule. The free daily Bandwidth covers up to two TRC-20 transfers, but the payer may already have used it. Decision D25 (resolved 25 Nov 2026): an unactivated account has no Bandwidth when read, but gets the free daily allowance (600) on activation, which covers the transfer; the payer is assumed not to spend it in the short time between activation and broadcast.

## SYS-512 Client does not pay twice
- Spec: base §4.4.3.3, 11.3; project
- Level: MUST (project)
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: A retry after other-authentication denial follows SYS-127 using the original credential and unexpired challenge. For a fresh challenge the client must validate the new terms under SYS-304 and construct a new credential. For hash payments it may use an already confirmed, unconsumed transaction ID if its terms match. While the outcome of a prior submission is unknown, the client does not initiate a second payment for the same operation.
- Note: Decision D10.

## SYS-513 Node trust
- Spec: charge §10.8
- Level: SHOULD
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Settlement data comes only from configured, trusted TRON nodes. Errors, timeouts and inconsistent answers withhold the resource and receipt. An inconclusive lookup after submission follows SYS-507 and keeps the charge reservation pending. An unexpected internal processing error follows SYS-701.

## SYS-514 Permit2 typed-data compatibility on TRON
- Spec: project; charge §5.2.3, 6.1; session §10.2.2
- Level: MUST (project)
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: For each network in SYS-014 the domain separator the SDK computes for Permit2 (name, chainId, verifyingContract in 20-byte form) equals the value returned by DOMAIN_SEPARATOR() of the deployed contract; a witness transfer signed by the SDK client with a TRON wallet per TIP-712 is accepted by that contract (both overloads of permitWitnessTransferFrom) and a signature over altered data is rejected.
- Note: The one remaining technical risk for Permit2 on TRON. The domain-separator half was checked by hand on 22 Nov 2026 and matches on both networks (see SYS-014); the test keeps it as a regression check. A failure here reopens decision D3.

## SYS-515 Sponsored transaction charge flow
- Spec: project; charge §11.4
- Level: MUST (project)
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: For a transaction credential under a challenge with resourceSponsor true, the server in order: runs SYS-401 and SYS-402 and the replay check (SYS-710); simulates the transfer (SYS-511); activates the payer account if needed and allowed (SYS-517) and waits for inclusion; delegates Energy, and Bandwidth if needed, to the payer address (SYS-516) and waits for inclusion; broadcasts the client-signed transaction unchanged; then completes as SYS-501 (SYS-503, SYS-505, SYS-506 before the receipt); and finally reclaims the delegation (SYS-516). The payer's TRX balance is unchanged by the payment.
- Note: Decision D17 (delegation source). Facts behind the flow are decision D20 (resolved). Release pending decision D19.

## SYS-516 Delegation bounded and always reclaimed
- Spec: project; charge §11.5
- Level: MUST (project)
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The server delegates no more Energy than the simulated estimate plus a configured margin, never above the per-payment cap of SYS-006, and delegates without a lock period; it reclaims (undelegates) the delegation after the payment succeeds, fails or times out, without delaying the receipt; a delegation still outstanding after a server restart is reclaimed on startup.
- Note: The delegated resources belong to the payer's account until reclaimed and can be spent on any transaction (SYS-518). Decision D20 (resolved 23 Nov 2026): reclaiming returns the staked TRX at once, but the Energy the payer consumed comes back to the server's account as used Energy and recovers fully only over 24 hours, so the server's daily sponsorship capacity is bounded by its stake (see SYS-510 for when the server stops offering sponsorship). Release pending decision D19.

## SYS-517 Optional account activation
- Spec: project; charge §11.6
- Level: MUST (project)
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: Account activation is disabled unless the server configuration enables it explicitly. When enabled, and only for a sponsored payment that has passed every other check including replay (SYS-710) and simulation (SYS-511), the server activates an unactivated payer address with AccountCreateContract with type Normal, reading the account-creation fee from the chain parameters; it does not activate when the payment amount is below the configured minimum or when the activation budget for the period is spent, and then rejects as in SYS-402.
- Note: Activation cannot be reclaimed; the fee is a permanent cost to the server provider, which is why it is off by default. The account-creation fee is 1 TRX at 23 Nov 2026 (decision D20); it is still read from the chain parameters because the network can change it. Decision D18 (activation method). Release pending decision D19.

## SYS-518 Sponsorship abuse limits
- Spec: project; charge §10.6, 11.8
- Level: MUST/SHOULD (project)
- Role: Server
- Verification: ST/SIT
- Implementer: sdk/app
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The server bounds what a failed sponsored payment can cost it (MUST): at most one activation fee (SYS-517) plus the delegation of SYS-516 per attempt, attempts serialized per payer address (SYS-712) and rate limited (SYS-806); it should stop sponsoring an address or IP whose sponsored payments repeatedly fail after delegation (SHOULD).
- Note: Known risk: between delegation and broadcast the payer can spend the delegated Energy on another transaction, for example moving the tokens away so the payment fails. The guards bound the loss; they cannot remove it. Permit2 has no such exposure and stays the preferred server-paid type. Release pending decision D19.


# 7. Receipt

## SYS-601 Payment-Receipt on success
- Spec: base §5.3, 5.3.1; charge §7.6
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: mppx/sdk
- Release: R1
- Source: BASE-032, BASE-033, EVM-033
- TRON: adapt
- Status: open
- Text: On a successful 2xx charge response the server returns Payment-Receipt as unpadded base64url of a JSON object. It contains the strings method ("tron"), challengeId (original challenge id), reference (settling transaction ID), status ("success") and timestamp (RFC 3339 settlement time), and the numeric chainId. It echoes externalId as a string when present in the request. The reference resolves on that chain to the transaction that paid.

## SYS-602 No receipt on error responses
- Spec: base §5.3.1; charge §7.6
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-034, EVM-034
- TRON: same
- Status: open
- Text: Payment-Receipt never appears on a non-2xx response; failures are expressed only through status codes and Problem Details.
- Note: Verification changed from ST/SIT to ST on 17 Dec 2026: every SIT rejection already checks that no receipt is sent.


# 8. Errors and replay protection

## SYS-701 Problem Details on rejection
- Spec: base §4.2, 8.1, 8.2; charge §9
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-007, BASE-040, BASE-041, EVM-036
- TRON: same
- Status: open
- Text: Every 402 carries a fresh Payment challenge. Payment errors SHOULD include an RFC 9457 application/problem+json body with a type URI under https://paymentauth.org/problems/ and a human-readable detail. The HTTP status and problem type follow SYS-702..705 and the table below for charge, or SYS-1701..1703 for session-specific failures. Error details stay in the body. No error response includes a Payment-Receipt (SYS-602).

For charge, classify the cause using the following mapping. The specific base §8.2 types supplement the charge §9 proof-verification errors.

| Condition | HTTP | Problem type suffix |
|---|---|---|
| Paid resource requested without payment | 402 | payment-required |
| Invalid credential encoding, JSON or outer structure | 402 | malformed-credential |
| Well-formed envelope with a payload that fails its wire schema, or a payload.type not accepted for the challenge (e.g. not permit2 for splits, SYS-212) | 402 | invalid-payload |
| Unknown, altered or consumed challenge | 402 | invalid-challenge |
| Expired challenge or signed payment authorization | 402 | payment-expired |
| Otherwise valid proof of a payment below the required amount | 402 | payment-insufficient |
| Invalid proof, definitive broadcast rejection, failed execution or other transfer mismatch | 402 | verification-failed |
| A further client action is required to complete payment | 402 | payment-action-required |
| Unsupported payment method | 400 | method-unsupported |
| Malformed application request or invalid request parameters | 400 | bad-request |
| Unexpected internal payment-processing failure | 500 | internal-payment-error |

## SYS-702 Malformed credential -> malformed-credential
- Spec: base §4.2, 8.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-002
- TRON: same
- Status: open
- Text: Invalid base64url, invalid JSON, a non-object credential or an absent or non-object challenge or payload yields malformed-credential. For charge, a decoded payload object with missing, mistyped or malformed method fields yields invalid-payload. This includes a missing or unknown payload.type. Session-specific payload errors follow SYS-1701..1703.

## SYS-703 Unknown or used challenge id -> invalid-challenge
- Spec: base §4.2, 8.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-003
- TRON: same
- Status: open
- Text: A challenge id that fails the binding check or a charge challenge already consumed by an accepted payment yields invalid-challenge, even when presented with a different proof. A recognized idempotent retry under SYS-121 returns the saved result without accepting a new payment.
- Note: Either design passes: a stateless server recomputes the HMAC binding from the echoed parameters (SYS-111, as `mppx` does per the mpp.dev docs), a stateful one looks the challenge up by id. For charge, SYS-710 tracks both the challenge ID and proof independently of how the binding is verified.

## SYS-704 Expired challenge -> payment-expired
- Spec: base §4.2, 8.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: mppx
- Release: R1
- Source: BASE-004
- TRON: same
- Status: open
- Text: An expired challenge yields payment-expired even if the embedded transaction is still valid. For charge this problem also applies when the signed Permit2 deadline or token authorization validity period has ended. The server submits no transfer.

## SYS-705 Failed verification -> verification-failed
- Spec: base §4.2, 5.3.1, 8.2
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: mppx/sdk
- Release: R1
- Source: BASE-005
- TRON: same
- Status: open
- Text: For charge, a schema-valid proof that fails signature or payment verification, a definitive broadcast rejection, failed execution or an event mismatch yields verification-failed unless a more specific cause in SYS-701 applies. An otherwise valid payment below the required amount yields payment-insufficient. Unknown settlement outcomes follow SYS-507 and SYS-710. Session-specific verification failures follow SYS-1701..1703.

## SYS-710 Replay protection
- Spec: base §4.2, 11.3, 11.5; charge §8; intent-charge §6.2, 8.3
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: BASE-050, EVM-035
- TRON: adapt
- Status: open
- Text: Both the charge challenge ID and its proof are single-use. The proof key is the normalized transaction ID (lowercase hex without prefix) shared by transaction and hash, or the signer address and nonce for the applicable signed authorization scheme. Before any settlement side effect or acceptance of a client-broadcast transfer, the server atomically reserves both identifiers across instances. After verified settlement it atomically records both as consumed before resource delivery. An existing reservation blocks a competing settlement or acceptance using either identifier. Retries may learn the outcome of the original attempt only as allowed by SYS-121 and D10. A definitive failure before payment releases the reservation. An uncertain settlement keeps both identifiers reserved until the outcome is reconciled (SYS-507).
- Note: The invariant is one accepted charge per challenge and one use of a proof across challenges. Server-side admission cannot prevent a client from independently broadcasting multiple transfers. A saved-response retry under SYS-121 is not another proof acceptance.

## SYS-711 Consumed set durability
- Spec: charge §8, 10.4; project
- Level: SHOULD (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: -
- TRON: new
- Status: open
- Text: The configured Store shares pending and consumed challenge IDs and proof keys across server instances and preserves them across restarts. A pending server submission can be reconciled after restart using its transaction ID. Pending settlement survives a timeout or crash until reconciled. A consumed challenge ID is retained for as long as that challenge could be presented as valid. Consumed transaction IDs from either transaction or hash remain recorded without expiry because the same on-chain transfer can later be presented as a hash.

## SYS-712 Concurrent credential use
- Spec: base §11.5; charge §8; intent-charge §8.3
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R1
- Source: BASE-053
- TRON: same
- Status: open
- Text: Concurrent submissions can produce at most one successful server-initiated payment, one accepted charge and one execution of the resource handler when they share either a challenge ID or a proof. Verify this for identical credentials, different valid proofs for one challenge, and one proof presented under different challenges, including across server instances. A recognized SYS-121 retry can return the original response. Sponsored attempts also remain serialized per payer address (SYS-515).
- Note: Verification changed from ST/SIT to ST on 17 Dec 2026: the concurrency rules are checked against a simulated node, including two server instances sharing a store.

## SYS-713 Permit2 nonce conflicts and contract address
- Spec: charge §10.5
- Level: MUST/SHOULD
- Role: Both
- Verification: ST/SIT
- Implementer: sdk
- Release: R1
- Source: EVM-039
- TRON: adapt
- Status: open
- Text: The server handles an already-consumed Permit2 nonce as a normal verification failure (MUST); the client signs only when permit2Address equals the SYS-014 deployment for the challenge chainId (SHOULD).
- Note: Decision D3 (resolved): the allowlist is the SYS-014 table.


# 9. Security and operations

## SYS-801 TLS required
- Spec: base §11.2; charge §10.1
- Level: MUST/SHOULD
- Role: Both
- Verification: SIT
- Implementer: app
- Release: R1
- Source: BASE-047, EVM-037
- TRON: same
- Status: n/a (app: TLS is set up by the application or deployment, not by the SDK)
- Text: Both sides MUST use TLS 1.2 or later to send Payment messages and SHOULD use TLS 1.3. The server never issues a challenge and the client never sends a credential over plaintext HTTP. Both sides SHOULD reject inbound Payment protocol messages received over a non-TLS connection.
- Note: Marked n/a for SDK testing on 17 Dec 2026. Neither the SDK nor the mppx client refuses plain HTTP (the test harness runs over http://), so all of it rests on the application; the SDK documentation could say so.

## SYS-802 Sensitive data handling
- Spec: base §11.2.1, 11.7, 11.8
- Level: MUST/SHOULD
- Role: Both
- Verification: ST/SIT
- Implementer: sdk/app
- Release: R1
- Source: BASE-048
- TRON: same
- Status: open
- Text: Credentials, receipts, signer keys and node API keys are not written to logs, error messages, debug output or analytics; credentials are held in memory only and cleared after use.

## SYS-803 Challenge-binding secret management
- Spec: base §11.2.2
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: mppx/app
- Release: R1
- Source: BASE-049
- TRON: same
- Status: open
- Text: The binding secret stays server-side and is never disclosed or logged; after rotation, challenges issued under the previous secret keep verifying until they expire.

## SYS-804 No account requirement
- Spec: base §11.7
- Level: MUST/SHOULD
- Role: Server
- Verification: SIT
- Implementer: app
- Release: R1
- Source: BASE-055
- TRON: same
- Status: n/a (app: the SDK asks for no account; registration is an application choice)
- Text: The server requires no user account, registration or prior contact to make a payment. A protected resource may separately require authentication for access under SYS-103.
- Note: Marked n/a for SDK testing on 17 Dec 2026. Every charge test case pays without any account or registration.

## SYS-805 Intermediary handling of 402
- Spec: base §11.10
- Level: SHOULD/MUST
- Role: Both
- Verification: SIT
- Implementer: mppx
- Release: R1
- Source: BASE-056
- TRON: same
- Status: open
- Text: The server does not rely on intermediary-specific 402 handling; the client completes the flow through proxies and gateways.

## SYS-806 Rate limiting
- Spec: base §11.13; charge §10.6
- Level: SHOULD
- Role: Server
- Verification: SIT
- Implementer: app
- Release: R1
- Source: BASE-059
- TRON: same
- Status: open
- Text: Challenge issuance and credential verification attempts are rate limited, per client address and IP for server-paid credential types and for sponsored payments, with account activations (SYS-517) limited separately.


## SYS-807 Other authentication credentials and origin boundaries
- Spec: base §11.9
- Level: MUST/SHOULD
- Role: Both
- Verification: ST
- Implementer: mppx/app
- Release: R1
- Source: direct (see Spec)
- TRON: same
- Status: open
- Text: Clients SHOULD send other authentication credentials only to the origins for which they were issued and MUST strip them on a cross-origin redirect. An intermediary forwarding a paid request to another origin MUST withhold those credentials unless their authentication mechanism permits forwarding. A server MUST reject Payment-Receipt and the credential’s opaque value as sources of proof of other authentication. Method-defined proofs inside payload remain subject to method verification.

# 10. Session: SDK configuration and request schema

The session intent funds a channel in an escrow contract once and then pays per request with signed cumulative
vouchers. Requirements in sections 10-17 apply to the session intent only; the common blocks listed under "Intent
applicability" apply as well and are not repeated.

## SYS-1001 Session method definition and server factory
- Spec: sdk; project
- Level: MUST (project)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: A `session` factory is exported from `./server` next to `charge`, built on one shared `Method.from` definition with intent `session`; it takes price per unit, currency, recipient (payee), chainId, node endpoint, escrow contract, settlement policy, a payee signer able to pay for settle and close, and a durable `Store`; invalid configuration, including a missing store, fails at creation, not on the first request.

## SYS-1002 Session client factory
- Spec: sdk; project
- Level: MUST (project)
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: A `session` factory is exported from `./client`; it takes a signer, an optional delegated voucher signer, supported chain IDs, a node endpoint (the client transacts on-chain to open), an escrow allowlist and a deposit policy (see SYS-1311), and exposes close, forced close and `cleanup()`.

## SYS-1003 Escrow contract allowlist
- Spec: project
- Level: MUST (project)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: -
- TRON: review
- Status: open
- Text: The SDK ships the known escrow address per supported network; the client refuses to deposit into an escrowContract that is not on its allowlist unless the application opted in explicitly, and the server uses the shipped address unless configured otherwise.
- Note: Decision D14 (resolved 23 Nov 2026): the TRON method SDK team deploys the reference escrow on each supported network and publishes the addresses; the contract has no owner (SYS-1116).

## SYS-1004 Encoding conventions
- Spec: session §6.1, 6.2, 6.3
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-004, SES-007, SES-009
- TRON: review
- Status: open
- Text: channelId, signatures and hashes are lowercase hex without padding or truncation; integer values (amounts, deposits, signed-data timestamps) are decimal strings; HTTP and receipt timestamps are RFC 3339 while timestamps inside signed data are Unix seconds.
- Note: Decision D1 -- addresses are Base58Check in both intents (resolved, SYS-203), unlike the hex addresses of the session draft. Still open: the 0x prefix on channelId and hashes; TRON shows transaction IDs without 0x.

## SYS-1005 Signatures are 65 bytes
- Spec: session §6.1
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-005
- TRON: same
- Status: open
- Text: Every signature is 65 bytes, r then s then v, as one bytes value; the SDK never produces EIP-2098 compact 64-byte signatures, may accept them, and never requires them from a client.

## SYS-1006 Chain identifier consistency
- Spec: session §6.2
- Level: MUST
- Role: Both
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-008
- TRON: review
- Status: open
- Text: chainId is a JSON number and is converted to uint256 for the typed-data domain; the value the SDK signs with, the value the escrow reads on-chain and the value in challenge and receipt are the same for a given network.
- Note: Decision D11 -- what the TVM returns for block.chainid and what TIP-712 wallets put in the domain must be pinned down and matched on and off chain.

## SYS-1010 Required session request fields
- Spec: session §8.1, 8.2
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-041, SES-043
- TRON: adapt
- Status: open
- Text: The request carries amount (price per unit of service in base units, not a total), currency (TRC-20 contract), recipient (payee), methodDetails.chainId and methodDetails.escrowContract.

## SYS-1011 Optional session request fields
- Spec: session §8.1, 8.2
- Level: MAY
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-042, SES-044, SES-045
- TRON: adapt
- Status: open
- Text: unitType, suggestedDeposit, description and externalId are optional; methodDetails.minVoucherDelta defaults to "0" (any positive increment); methodDetails.feePayer defaults to false; methodDetails.channelId is present only when the server proposes resuming an existing channel.

## SYS-1012 Session credentialTypes
- Spec: session §8.2, 9.1
- Level: MAY/MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-046, SES-049
- TRON: adapt
- Status: open
- Text: credentialTypes is an ordered list drawn from permit2, authorization and hash (there is no signed-transaction type) and defaults to ["hash"]; with feePayer true the server lists at least one server-submitted type its escrow supports and may add hash as fallback.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1013 Client honors session credentialTypes
- Spec: session §8.2, 9.1, 9.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-047
- TRON: same
- Status: open
- Text: The client uses the first listed type it can produce unless its policy chooses another listed one, and never submits a type absent from the list (including hash when the list omits it).

## SYS-1014 No advertising of unimplemented capabilities
- Spec: session §7.3, 9.1, 9.4
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-016, SES-055
- TRON: adapt
- Status: open
- Text: The server advertises feePayer true, a server-submitted type or relayed settle/close only when the configured escrow implements the backing function and the currency token supports that path.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1015 permit2Contract advertisement
- Spec: session §8.2, 10.2.2
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-048
- TRON: adapt
- Status: open
- Text: When permit2 is offered the server advertises methodDetails.permit2Contract, the client uses it as verifyingContract, and it equals the Permit2 address configured in the escrow.
- Note: Decision D3 (resolved): the value is the SYS-014 deployment for the chainId; the field is always required when permit2 is offered.

## SYS-1016 Well-behaved tokens only
- Spec: session §7
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-010
- TRON: review
- Status: open
- Text: The server offers session only for tokens that transfer exactly the requested amount; fee-on-transfer and rebasing tokens are refused at configuration.
- Note: Decision D13 -- transfer behavior of each target TRC-20 (return values, fee parameters) must be verified against the deployed token before it is allowed.

## SYS-1017 Server checks the escrow grace period
- Spec: session §14.3
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-129
- TRON: same
- Status: open
- Text: Before accepting channels on an escrow the server reads its forced-close grace period from the TRON network and refuses the contract if it is shorter than 10 minutes.



# 11. Session: channel escrow contract

Requirements on the contract itself (verification level CT). They are tested by calling the deployed contract directly; the SDK
relies on them. Core functions are mandatory; the relayed profile (SYS-1120..1125) is optional as a whole or in part.

## SYS-1101 Mandatory core functions
- Spec: session §7.3
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-014
- TRON: same
- Status: open
- Text: The escrow implements open, settle, topUp, close, requestClose and withdraw.

## SYS-1102 Deterministic channelId
- Spec: session §7.1
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-011
- TRON: review
- Status: open
- Text: channelId = keccak256(abi.encode(payer, payee, token, salt, authorizedSigner, address(this), block.chainid)), exposed through computeChannelId() or equivalent; the SDK computes the identical value off-chain.
- Note: Decision D11. Addresses enter the encoding in their 20-byte form.

## SYS-1103 open
- Spec: session §7.3.1, 7.4
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-017
- TRON: adapt
- Status: open
- Text: open(payee, token, deposit, salt, authorizedSigner) can be called by anyone, makes the caller the payer, pulls the deposit with transferFrom after a prior approve, returns the channelId and reverts if that channelId already exists.
- Note: TRC-20 tokens with non-standard return values need tolerant transfer handling (decision D13).

## SYS-1104 Channels never expire and are never deleted
- Spec: session §7.2, 7.3.1, 15.2, 15.11
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-013, SES-018
- TRON: same
- Status: open
- Text: Channels and vouchers have no expiry; finalized is set once and never cleared and the record is never deleted, so a used channelId can never be opened again.

## SYS-1105 settle
- Spec: session §7.3.4, 7.4, 15.5
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-022, SES-023
- TRON: same
- Status: open
- Text: settle is payee-only; it reverts when cumulativeAmount is not greater than channel.settled or exceeds channel.deposit; otherwise it pays the difference to the payee, records the new settled amount and leaves the channel open.

## SYS-1106 topUp
- Spec: session §7.3.5, 7.4, 10.2.3
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-024, SES-025
- TRON: same
- Status: open
- Text: topUp is payer-only, pulls the additional deposit after a prior approve and cancels a pending close request by resetting closeRequestedAt to 0.

## SYS-1107 close
- Spec: session §7.3.8, 7.4, 9.4.2, 15.16
- Level: MUST/MAY
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-028, SES-029
- TRON: same
- Status: open
- Text: close is payee-only and in one transaction settles the outstanding voucher difference to the payee, refunds the remainder to the payer and finalizes the channel (MUST); when cumulativeAmount is not above channel.settled the voucher signature check may be skipped (MAY).

## SYS-1108 requestClose
- Spec: session §7.3.9, 7.4
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-030
- TRON: same
- Status: open
- Text: requestClose is payer-only, records the request time and reverts for an unknown or finalized channel.

## SYS-1109 withdraw
- Spec: session §7.3.10, 7.4
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-031, SES-032
- TRON: same
- Status: open
- Text: withdraw is payer-only and reverts if the channel is finalized, no close was requested or the grace period has not elapsed; on success it pays deposit minus settled to the payer and finalizes in the same step, so a second payout is impossible.

## SYS-1110 Reverts on invalid channel or deposit
- Spec: session §7.6
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-037, SES-038
- TRON: same
- Status: open
- Text: settle, topUp, close, requestClose and withdraw (and their relayed variants) revert for an unknown or finalized channel; open and topUp (and variants) revert for a zero deposit or a deposit beyond the uint128 bound.

## SYS-1111 Recommended revert names
- Spec: session §7.6
- Level: SHOULD
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-039
- TRON: same
- Status: open
- Text: The contract uses the recommended error names (ChannelAlreadyExists, ChannelNotFound, ChannelFinalized, NotPayee, NotPayer, AmountNotIncreasing, AmountExceedsDeposit, InvalidSignature, NonceMismatch, NonceAlreadyUsed, AuthorizationExpired, CloseNotReady, ZeroDeposit, DepositOverflow).

## SYS-1112 Voucher signature verification on-chain
- Spec: session §7.5, 15.1, 15.9
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-033, SES-034, SES-036
- TRON: adapt
- Status: open
- Text: For every function taking a voucher the contract rejects high-s signatures, recovers the typed-data signer and requires it to equal channel.authorizedSigner when set, otherwise channel.payer, under a domain whose verifyingContract is the escrow itself.
- Note: Typed data per TIP-712; the contract address is used in 20-byte form.

## SYS-1113 Contract-wallet signers
- Spec: session §3, 7.5
- Level: MUST (implied)
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-035
- TRON: adapt
- Status: open
- Text: The signer may be a key-controlled account (ECDSA) or a contract wallet verified through isValidSignature (ERC-1271 semantics).
- Note: TRON native multi-signature (account permissions) is not a contract wallet and cannot sign vouchers this way; such payers need a single-key authorizedSigner.

## SYS-1114 Grace period
- Spec: session §14.3, 15.16
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-128, SES-130
- TRON: same
- Status: open
- Text: The forced-close grace period is a contract constant of at least 10 minutes (reference 15); the payee can still settle or close during it, and only after it elapses can the payer withdraw.

## SYS-1115 State before transfer
- Spec: session §15.10
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-139
- TRON: same
- Status: open
- Text: settle, close, withdraw and their relayed variants commit all state changes before the external token transfer; relayed settle and close use a reentrancy guard or strict checks-effects-interactions.

## SYS-1116 No privileged role
- Spec: project
- Level: MUST (project)
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: -
- TRON: review
- Status: open
- Text: The reference escrow has no owner or admin function and is deployed without an upgrade proxy; a corrected version is a new deployment at a new address.
- Note: Decision D14 (resolved 23 Nov 2026): immutable without admin. Accepted trade-off: an immutable contract cannot be paused if a defect is found; the fix is a new deployment and an updated allowlist (SYS-1003).

## SYS-1120 Relayed profile is optional
- Spec: session §7.3, 9.3, 9.4
- Level: MAY
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-015
- TRON: adapt
- Status: open
- Text: openWithAuthorization, topUpWithAuthorization, openWithPermit2, topUpWithPermit2, settleWithAuthorization and closeWithAuthorization may be omitted or implemented in any subset.
- Note: Decision D12 (resolved): the reference escrow implements openWithPermit2 and topUpWithPermit2; the authorization variants are conditional on decision D4.

## SYS-1121 Relayed open with token authorization
- Spec: session §7.1, 7.3.2, 7.4, 15.13
- Level: MUST/SHOULD
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R3
- Source: SES-012, SES-019, SES-020
- TRON: review
- Status: open
- Text: openWithAuthorization pulls funds with receiveWithAuthorization (bytes-signature form, never transferWithAuthorization); the payer is the from argument, not the submitter; the contract recomputes the nonce keccak256(abi.encode(from, payee, token, salt, authorizedSigner)) and reverts on mismatch before calling the token.
- Note: Decision D4.

## SYS-1122 Relayed open with Permit2
- Spec: session §7.3.3, 15.13
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-021
- TRON: adapt
- Status: open
- Text: openWithPermit2 uses permitWitnessTransferFrom with a witness binding payee, salt and authorizedSigner, so a signature over other channel parameters reverts.
- Note: Decision D3 (resolved): the escrow is deployed with the SYS-014 Permit2 address of its network.

## SYS-1123 Relayed top-up
- Spec: session §7.3.6, 7.3.7, 9.4.1, 15.13
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2/R3
- Source: SES-026, SES-027, SES-057
- TRON: review
- Status: open
- Text: topUpWithAuthorization validates the nonce keccak256(abi.encode(channelId, additionalDeposit, from, topUpSalt)); topUpWithPermit2 binds channelId as witness and uses the channel's token; the funder need not be the payer, and refunds still go to channel.payer.
- Note: Permit2 half: decision D3 (resolved, SYS-014). Authorization half: decision D4, still open, which keeps this requirement at review.

## SYS-1124 Payee-authorized settle and close
- Spec: session §9.4.2
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-058, SES-059, SES-060
- TRON: adapt
- Status: open
- Text: settleWithAuthorization and closeWithAuthorization accept any submitter, verify the voucher exactly as settle and close do, and require a typed-data SettleAuthorization or CloseAuthorization (channelId, cumulativeAmount, nonce, deadline) signed by channel.payee under the voucher domain.
- Note: TIP-712 typed data.

## SYS-1125 Payee authorization replay and deadline
- Spec: session §9.4.2
- Level: MUST
- Role: Contract
- Verification: CT
- Implementer: contract
- Release: R2
- Source: SES-061, SES-062
- TRON: same
- Status: open
- Text: The contract keeps one used-set keyed by (payee, channelId, nonce) shared by settle and close authorizations and reverts on reuse; it reverts when the block time is past the deadline.



# 12. Session: credential actions and client behavior

Every session credential carries payload.action. Only open and topUp have a payload.type.

| action | When | Chain interaction | Carries |
|---|---|---|---|
| open | first paid request | client opens the channel (or server submits, if server-paid) | channelId, salt, proof of funding, initial voucher |
| voucher | every further payment | none | channelId, cumulativeAmount, signature |
| topUp | deposit nearly used | client tops up (or server submits) | channelId, additionalDeposit, proof of funding |
| close | end of session | server closes | channelId, final cumulativeAmount, signature |

## SYS-1201 payload.action
- Spec: session §10.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-067
- TRON: same
- Status: open
- Text: payload.action is required and is one of open, topUp, voucher, close.

## SYS-1202 source for hash credentials
- Spec: session §10.1, 10.2.1, 10.2.3, 10.2.4
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-065
- TRON: same
- Status: open
- Text: source is required when payload.type is hash (open and topUp), not required for server-submitted types (payer is authorization.from) and optional for voucher and close.
- Note: Form of the DID: SYS-303.

## SYS-1203 Open payload, client-broadcast
- Spec: session §10.2.1
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-068
- TRON: adapt
- Status: open
- Text: payload has action open, type hash, channelId, hash (transaction ID of the on-chain open), cumulativeAmount, signature (initial voucher) and salt; authorizedSigner is optional and defaults to the payer.
- Note: No ERC-4337 path on TRON.

## SYS-1204 Initial voucher at open
- Spec: session §10.2.1, 10.2.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-069
- TRON: same
- Status: open
- Text: Every open payload contains a signed initial voucher (typically cumulativeAmount "0"), so the server can settle or close at any time.

## SYS-1205 TopUp payload, client-broadcast
- Spec: session §10.2.3
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-078
- TRON: adapt
- Status: open
- Text: payload has action topUp, type hash, channelId, hash (transaction ID of the on-chain topUp) and additionalDeposit.

## SYS-1206 Voucher payload
- Spec: session §10.2.4
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-081
- TRON: same
- Status: open
- Text: payload has action voucher, channelId, cumulativeAmount and signature.

## SYS-1207 Close payload
- Spec: session §10.2.5
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-086
- TRON: same
- Status: open
- Text: payload has action close, channelId, the final cumulativeAmount and signature.

## SYS-1210 Open payload, server-submitted
- Spec: session §10.2.2
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-070
- TRON: adapt
- Status: open
- Text: payload has action open, type authorization or permit2, channelId, authorization, signature, cumulativeAmount, voucherSignature and salt; authorizedSigner is optional.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1211 Token authorization object and nonce
- Spec: session §7.3.6, 10.2.2, 15.13
- Level: MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R3
- Source: SES-071, SES-072
- TRON: review
- Status: open
- Text: For type authorization the object has from, to (the escrow contract), value, validAfter, validBefore and nonce; the nonce is derived from the channel parameters exactly as the contract recomputes it (SYS-1121, SYS-1123) and is sent in the credential.
- Note: Decision D4.

## SYS-1212 Permit2 authorization object
- Spec: session §9.1, 10.2.2, 15.14
- Level: MUST
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-054, SES-073, SES-074, SES-075, SES-077
- TRON: adapt
- Status: open
- Text: For type permit2 the object has from, permitted {token = currency, amount = deposit}, nonce, deadline and witness; the spender is the escrow contract; the witness carries payee, salt and authorizedSigner (zero address when omitted) for open or channelId for topUp; domain and type strings are those of the spec; the payer has approved the Permit2 contract beforehand.
- Note: Decision D3 (resolved): Permit2 deployments per SYS-014; signing compatibility is verified by SYS-514.

## SYS-1213 TopUp payload, server-submitted
- Spec: session §10.2.3
- Level: MUST
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-079, SES-080
- TRON: adapt
- Status: open
- Text: payload has action topUp, type, channelId, authorization, signature and additionalDeposit (plus salt for type authorization); additionalDeposit equals the authorized amount and the server rejects a mismatch.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1214 Voucher deposit extension
- Spec: session §10.2.4
- Level: MAY/MUST
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-082, SES-083, SES-085
- TRON: adapt
- Status: open
- Text: A voucher payload may carry a deposit object (action, type, authorization, signature, salt where required, optional authorizedSigner for open); an omitted authorizedSigner means the zero address; for an existing channel deposit.action is topUp.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1301 Voucher typed data
- Spec: session §11.1, 11.2, 11.3, 15.3
- Level: MUST (implied)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-087, SES-088, SES-089
- TRON: review
- Status: open
- Text: A voucher is typed data Voucher(bytes32 channelId,uint128 cumulativeAmount) under a domain with name, version "1", chainId and verifyingContract = escrow contract; the digest is signed with secp256k1 and v is 27 or 28.
- Note: Decision D15 -- domain name (the draft uses "EVM Payment Channel"); it must equal the constant in the deployed escrow. Signing per TIP-712; decision D11 for chainId.

## SYS-1303 Vouchers are cumulative totals
- Spec: session §11.4, 14.4
- Level: MUST (implied)
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-090
- TRON: same
- Status: open
- Text: cumulativeAmount is the running total for the channel, not an increment; consecutive sessions on one channel continue the same counter from the highest accepted amount.

## SYS-1304 New channel: salt and channelId
- Spec: session §8.2, 15.2
- Level: MUST
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-050, SES-136
- TRON: adapt
- Status: open
- Text: Without a channelId in the challenge the client generates a random salt, computes the channelId as in SYS-1102, opens the channel and returns the channelId; after a close it always uses a new salt.

## SYS-1305 Existing channel: balance check
- Spec: session §8.2
- Level: MUST
- Role: Client
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-051
- TRON: same
- Status: open
- Text: When the server proposes an existing channel the client reads it from the TRON network and resumes only if deposit minus settled is at least amount.

## SYS-1306 Client-paid open
- Spec: session §9.2, 10.2.1, 15.14
- Level: MUST (implied)/SHOULD
- Role: Client
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-056, SES-142
- TRON: adapt
- Status: open
- Text: With feePayer false or absent the client sends approve(escrow, deposit) and open() itself and pays Energy and Bandwidth for both; approve and open are batched when possible (SHOULD).
- Note: A TRON transaction holds one contract call and a helper contract would become the payer, so batching is probably not achievable; the approval is then limited to the deposit amount.

## SYS-1307 Vouchers and close use the resource URI
- Spec: session §4, 14.5
- Level: SHOULD/MAY
- Role: Both
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-001
- TRON: same
- Status: open
- Text: Voucher and close credentials go to the same resource URI that requires payment; the server accepts voucher updates on any HTTP method; the client may use HEAD when no body is needed.

## SYS-1308 Top up before exceeding the deposit
- Spec: session §13.3
- Level: MUST
- Role: Client
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-119
- TRON: same
- Status: open
- Text: When the required cumulative amount exceeds the deposit the client tops up the channel before sending the next voucher.

## SYS-1309 Voucher transport concurrency
- Spec: session §14.5
- Level: SHOULD
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-131
- TRON: same
- Status: open
- Text: The client sends voucher updates over HTTP/2 multiplexing or a separate connection from the content stream.

## SYS-1310 Contract wallets and session keys
- Spec: session §15.15
- Level: SHOULD
- Role: Both
- Verification: ST
- Implementer: sdk/app
- Release: R2
- Source: SES-143, SES-144
- TRON: same
- Status: open
- Text: A contract-wallet payer delegates voucher signing to a short-lived key through authorizedSigner and avoids key rotation during a session; the server settles more often when the signer is a contract.

## SYS-1311 Client deposit and voucher policy
- Spec: base §11.6; project
- Level: MUST (project)
- Role: Client
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: Before depositing the client checks price, currency, recipient, chainId and escrow contract against its policy (SYS-304, SYS-1003) and caps the deposit; it never signs a voucher above the deposit or above its configured spending limit for the session.

## SYS-1312 Client can always recover its funds
- Spec: session §14.3, 15.16, 15.17
- Level: MUST (project)
- Role: Client
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: The SDK client exposes forced close: requestClose on-chain, then withdraw after the grace period, returning the unsettled remainder to the payer without any cooperation from the server.



# 13. Session: server verification

## SYS-1401 Common session verification
- Spec: session §12.1
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-092
- TRON: same
- Status: open
- Text: Before action-specific checks the server decodes the credential, requires a recognized payload.action, authenticates the challenge by its binding (no echoed field changed) and requires the challenge not to be expired.
- Note: Binding rules: SYS-112. Stateless (HMAC) or stored challenges both pass, as for SYS-401.

## SYS-1402 Open by hash: transaction check
- Spec: session §12.3
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-096
- TRON: adapt
- Status: open
- Text: For open with type hash the server looks up the transaction by ID on the TRON network and verifies that it executed open() successfully on the expected escrow and created exactly payload.channelId.
- Note: Success determination and confirmation depth: SYS-503, SYS-506.

## SYS-1403 Open: channel state checks
- Spec: session §12.3
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-097
- TRON: same
- Status: open
- Text: On every open the server reads the channel from the escrow and requires: it exists under the given channelId, payee is the server's address, token equals currency, deposit minus settled is at least amount, it is not finalized and no close is requested.

## SYS-1404 Open: initial voucher and accounting
- Spec: session §12.3
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-098
- TRON: same
- Status: open
- Text: On every open the server verifies the initial voucher like any voucher and then creates the accounting state for the channel.

## SYS-1405 Open, server-submitted
- Spec: session §9.1, 10.2.2, 12.3
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-053, SES-076, SES-099
- TRON: adapt
- Status: open
- Text: With feePayer true the client sends a token-pull authorization instead of broadcasting; the server validates its fields and signature, rejects a Permit2 witness that disagrees with the channel parameters, submits the matching escrow function at its own cost and then runs SYS-1403.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1406 TopUp by hash
- Spec: session §12.4
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-100
- TRON: adapt
- Status: open
- Text: For topUp with type hash the server verifies that the transaction executed topUp() successfully on the expected escrow for payload.channelId, reads the channel, requires the deposit to have grown by exactly additionalDeposit and updates its balance.

## SYS-1407 TopUp, server-submitted
- Spec: session §12.4
- Level: MUST
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-101
- TRON: adapt
- Status: open
- Text: For topUp with a server-submitted type the server validates the authorization, submits the matching escrow function, verifies the updated channel and updates its balance.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1408 Deposit before voucher
- Spec: session §10.2.4, 12.5
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-084
- TRON: adapt
- Status: open
- Text: When a voucher carries a deposit object the server processes the deposit first, verifies the resulting channel state, then validates the voucher; a failed deposit rejects the whole credential.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1410 No vouchers while a close is pending
- Spec: session §12.5
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-102
- TRON: same
- Status: open
- Text: The server rejects a voucher for a channel whose closeRequestedAt is not zero.

## SYS-1411 Voucher signature and signer
- Spec: session §12.5, 12.6
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-103, SES-104
- TRON: adapt
- Status: open
- Text: The server recovers the typed-data signer, requires a low-s signature and requires the signer to be the channel's authorizedSigner when set, otherwise the payer (contract wallets through a constant isValidSignature call); this happens before any idempotency shortcut, and a bad signature is an error whatever the amount.
- Note: TIP-712 digest.

## SYS-1412 Replay of an old or equal voucher
- Spec: session §12.5, 12.6
- Level: MUST/MAY
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-105, SES-109
- TRON: same
- Status: open
- Text: After the signature check a voucher whose amount is equal to or below the highest accepted one gets 200 OK with no state change (MUST); verified signatures may be cached by (channelId, cumulativeAmount, signature) (MAY).

## SYS-1413 Voucher amount rules
- Spec: session §11.4, 12.5, 15.5, 15.6, 15.7
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-091, SES-106, SES-107
- TRON: same
- Status: open
- Text: State advances only for a strictly higher cumulativeAmount whose increase is at least minVoucherDelta, which does not exceed the channel deposit and which fits in uint128.

## SYS-1414 Voucher persisted before service
- Spec: session §12.5
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-108
- TRON: same
- Status: open
- Text: An accepted voucher is written to durable storage before any service is delivered against it; only then does the highest accepted amount change.

## SYS-1415 Per-channel serialization
- Spec: session §5
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-003
- TRON: same
- Status: open
- Text: Vouchers may arrive on separate connections; voucher acceptance and balance deduction are atomic and serialized per channel.

## SYS-1416 New stream replaces the active session
- Spec: session §5
- Level: SHOULD
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-002
- TRON: same
- Status: open
- Text: A channel has one active session; a new streaming request on a channel with an active session ends the previous one.



# 14. Session flows: channel lifecycle on the TRON network

Open (client pays and broadcasts, the mode certain to work on TRON):

```
   SDK Client                    SDK Server                  TRON network
      |  (1) GET /resource           |                             |
      |----------------------------->|                             |
      |  (2) 402, intent="session",  |                             |
      |      price, escrowContract   |                             |
      |<-----------------------------|                             |
      |  (3a) approve(escrow, deposit)                             |
      |----------------------------------------------------------->|
      |  (3b) open(payee, token, deposit, salt, signer)            |
      |----------------------------------------------------------->|
      |  (3c) wait for inclusion, sign initial voucher             |
      |<-----------------------------------------------------------|
      |  (4) GET /resource           |                             |
      |      Authorization: Payment  |                             |
      |      action=open, type=hash  |                             |
      |----------------------------->|                             |
      |                              |  (5a) transaction info:     |
      |                              |       open() succeeded      |
      |                              |  (5b) read channel state    |
      |                              |<--------------------------->|
      |                              |  (5c) verify voucher, init  |
      |                              |       accounting            |
      |  (6) 200 OK + Receipt        |                             |
      |<-----------------------------|                             |
```

Paying, running low and topping up (no chain interaction for vouchers):

```
   SDK Client                    SDK Server                  TRON network
      |  (7) request + action=voucher (cumulative total)           |
      |----------------------------->|                             |
      |                              |  verify, persist, charge    |
      |  (8) 200 OK + Receipt        |                             |
      |<-----------------------------|                             |
      |        ... repeated; streaming responses may emit          |
      |            payment-need-voucher when balance runs out ...  |
      |  (9) topUp(channelId, additionalDeposit)                   |
      |----------------------------------------------------------->|
      |  (10) action=topUp, type=hash                              |
      |----------------------------->|                             |
      |                              |  (11) verify deposit grew   |
      |                              |<--------------------------->|
      |  (12) 200 OK + Receipt       |                             |
      |<-----------------------------|                             |
      |                              |  (13) settle(voucher) at    |
      |                              |       the server's timing   |
      |                              |---------------------------->|
```

Ending the channel:

```
   Cooperative close
   SDK Client                    SDK Server                  TRON network
      |  (14) action=close, final voucher                          |
      |----------------------------->|                             |
      |                              |  (15) close(voucher)        |
      |                              |---------------------------->|
      |                              |  (16) result SUCCESS:       |
      |                              |       payee paid, payer     |
      |                              |       refunded, finalized   |
      |                              |<----------------------------|
      |  (17) 200 OK + Receipt       |                             |
      |       (transaction ID)       |                             |
      |<-----------------------------|                             |

   Forced close (server unresponsive)
      |  (14') requestClose(channelId)                             |
      |----------------------------------------------------------->|
      |                              |  (15') may still settle or  |
      |                              |        close during grace   |
      |                              |---------------------------->|
      |  (16') after grace period: withdraw(channelId)             |
      |----------------------------------------------------------->|
```

## SYS-1501 Open flow, client-broadcast
- Spec: session §4, 9.2, 12.3
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: Steps (1)-(6) complete through the SDK: after the client's approve and open are included, the escrow holds exactly the deposit for the new channelId, the server accepts the open credential only after SYS-1402..1404 pass, and the first response carries a receipt whose reference is the channelId.

## SYS-1502 Vouchers cause no transactions
- Spec: session §1, 4, 11.4
- Level: MUST (project)
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: Between open and settlement any number of accepted vouchers results in zero transactions on the TRON network from either side and no change of the on-chain channel state.

## SYS-1503 Top-up flow, client-broadcast
- Spec: session §12.4, 13.3
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: Steps (9)-(12) complete through the SDK: the on-chain deposit grows by additionalDeposit, the server's available balance grows by the same amount, and vouchers above the old deposit are accepted afterwards.

## SYS-1504 Settlement
- Spec: session §9.4.2, 14.1
- Level: MUST/SHOULD
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-063, SES-124
- TRON: adapt
- Status: open
- Text: The server may settle at any time with its highest accepted voucher; for every settle or close it submits it checks the execution result (SYS-503) and treats a failure as definitive, surfacing a typed error and retrying as appropriate; after success the payee balance has grown by the settled difference; payee authorizations for relayed settlement carry a short deadline (SHOULD).

## SYS-1505 Cooperative close
- Spec: session §10.2.5, 14.2
- Level: MUST/SHOULD
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-125, SES-126, SES-127
- TRON: adapt
- Status: open
- Text: On action close the server requires the final cumulativeAmount to cover what it has charged (using its highest accepted voucher if the client's is too low, SHOULD), submits close, and reports the channel closed only after a successful result: the payee has received the settled total, the payer the remainder, the channel is finalized, and the receipt carries the transaction ID; on a failed result it returns a typed error.

## SYS-1506 Forced close
- Spec: session §14.3, 15.16, 15.17
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: new
- Status: open
- Text: When the client calls requestClose the server stops accepting vouchers for the channel (SYS-1410) and settles its highest accepted voucher within the grace period; after the grace period the client's withdraw returns exactly deposit minus settled; withdraw before the grace period fails.

## SYS-1507 Server-paid open and top-up flows
- Spec: session §4, 9.1
- Level: MUST
- Role: Both
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: -
- TRON: adapt
- Status: open
- Text: With feePayer true the client makes no transaction: it signs a funding authorization and the initial voucher, the server submits the relayed escrow function and pays for it, and the resulting channel has the client as payer.
- Note: Decision D12 (resolved): server-paid funding uses type permit2; type authorization stays conditional on decision D4.

## SYS-1508 Idle channels are settled and closed
- Spec: session §15.11, 15.17
- Level: SHOULD
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-140
- TRON: same
- Status: open
- Text: The server settles and closes channels that have been inactive for a configured period (for example 30 days).

## SYS-1509 Server pays for settle and close
- Spec: session §9, 9.3
- Level: MUST (implied)
- Role: Server
- Verification: SIT
- Implementer: sdk
- Release: R2
- Source: SES-052
- TRON: adapt
- Status: open
- Text: feePayer only concerns open and topUp; settle and close are always paid by the server, so the payee account keeps Energy, Bandwidth or TRX for them under a bounded fee_limit and the server monitors these resources as in SYS-510.



# 15. Session: accounting, streaming and receipt

## SYS-1601 Per-channel accounting state
- Spec: session §13
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-114
- TRON: same
- Status: open
- Text: The server keeps acceptedCumulative (highest accepted voucher), spent (charged for delivered service) and settledOnChain per channel, all monotonically increasing; available = acceptedCumulative - spent.

## SYS-1602 Insufficient balance -> 402
- Spec: session §13.1
- Level: MUST (implied)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-115
- TRON: same
- Status: open
- Text: Per request the server first applies any new voucher, then answers 402 with a session challenge if available is below the cost of the request.

## SYS-1603 Crash-safe ordering
- Spec: session §13.1, 13.2
- Level: MUST (implied)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-116
- TRON: same
- Status: open
- Text: spent is increased and persisted before service is delivered, and acceptedCumulative is persisted before it is relied on, using transactional storage; after a crash and restart no delivered service is uncharged and no accepted voucher is lost.

## SYS-1604 Balance exhausted mid-stream
- Spec: session §13.3
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-117, SES-118
- TRON: same
- Status: open
- Text: When the balance runs out during a streaming response the server stops delivering metered content and emits a payment-need-voucher event whose data has channelId, requiredCumulative, acceptedCumulative and deposit as strings.

## SYS-1605 Cost models
- Spec: session §13.5
- Level: MUST/SHOULD
- Role: Server
- Verification: ST
- Implementer: sdk/app
- Release: R2
- Source: SES-122, SES-123
- TRON: same
- Status: open
- Text: The server supports a fixed cost per request or a usage-based cost (MUST at least one); for streaming it reserves an estimate before delivery, adjusts spent to measured consumption and pauses when available is exhausted (SHOULD).

## SYS-1606 No double charge for duplicates
- Spec: session §13.4
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-121
- TRON: same
- Status: open
- Text: A duplicate of an idempotent request (same challenge and Idempotency-Key, SYS-121) never increases spent.

## SYS-1610 Receipt on every paid request
- Spec: session §14.6
- Level: MUST/MAY
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-132, SES-133
- TRON: same
- Status: open
- Text: Every successful paid request returns Payment-Receipt; streaming responses carry it in the initial headers and again as a final payment-receipt event; chunked responses may deliver the final one as a trailer when the client sent TE: trailers.

## SYS-1611 Session receipt fields
- Spec: session §14.6
- Level: MUST
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-134, SES-135
- TRON: adapt
- Status: open
- Text: The receipt has method "tron", intent "session", status "success", timestamp, reference equal to channelId, challengeId, channelId, acceptedCumulative, spent and chainId; units, the settlement transaction ID (on settle or close) and confirmations are optional.
- Note: The draft names the optional field txHash; keep the name, value is the TRON transaction ID.



# 16. Session: errors

## SYS-1701 Session HTTP status mapping
- Spec: session §12.7, 16.3
- Level: MUST (implied)
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-110
- TRON: same
- Status: open
- Text: 400 for a malformed payload or missing fields; 402 for an invalid signature, signer mismatch, amount above deposit, delta too small, insufficient balance or unknown challenge; 409 when a submitted or referenced transaction failed on-chain; 410 when the channel is unknown or finalized.

## SYS-1702 Session problem types
- Spec: session §12.7, 16.3
- Level: MUST
- Role: Server
- Verification: ST
- Implementer: sdk
- Release: R2
- Source: SES-111
- TRON: same
- Status: open
- Text: Error bodies are Problem Details with type https://paymentauth.org/problems/session/ followed by invalid-signature, signer-mismatch, amount-exceeds-deposit, delta-too-small, channel-not-found, channel-finalized, challenge-not-found, insufficient-balance or transaction-reverted, the same on every deployment.
- Note: General error rules (fresh challenge, no receipt): SYS-602, SYS-701.

## SYS-1703 Most specific problem, never a raw revert
- Spec: session §7.6, 12.7
- Level: MUST/SHOULD
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-112, SES-113
- TRON: adapt
- Status: open
- Text: A failed validation or failed server-submitted transaction is reported with the most specific session problem type, falling back to transaction-reverted, and never with a raw revert selector or contract error string (MUST); contract errors map as recommended by the spec (SHOULD).
- Note: On TRON every non-SUCCESS execution result (including out of energy) maps to transaction-reverted unless a more specific type applies.



# 17. Session: security

## SYS-1801 Session denial-of-service limits
- Spec: session §15.8
- Level: SHOULD
- Role: Server
- Verification: ST/SIT
- Implementer: sdk
- Release: R2
- Source: SES-137, SES-138
- TRON: adapt
- Status: open
- Text: The server rate limits voucher submissions (10 per second per session suggested), enforces minVoucherDelta and a minimum deposit, validates format before recovering signatures, and requires a larger minimum deposit when it pays for open and topUp.


# 18. Open decisions

Requirements marked `TRON: review` depend on the decisions still open. Resolve, then update the requirement and set TRON to adapt or the Status to n/a. Resolved decisions stay listed for the record.

| ID | Decision | Affects |
|---|---|---|
| D1 | PARTLY RESOLVED 23 Nov 2026: addresses use TRON Base58Check on the wire in both intents (SYS-203). Still open: the 0x prefix on hashes and channelId (SYS-1004) | SYS-203, SYS-1004 |
| D2 | RESOLVED 12 Nov 2026, REVISED 23 Nov 2026: permit2Address is required when permit2 is offered (not always), with no default; value from SYS-014. methodDetails.spender added with the same condition | SYS-204, SYS-404 |
| D3 | RESOLVED 12 Nov 2026: Permit2 is in the first release; deployments in SYS-014 (mainnet TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9, Nile TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs, provisional). TIP-712 domain compatibility is verified by SYS-514, not assumed | SYS-014, SYS-207, SYS-212, SYS-320, SYS-321, SYS-404, SYS-508, SYS-514, SYS-713, SYS-1015, SYS-1122, SYS-1123, SYS-1212 |
| D4 | Token authorization (EIP-3009 semantics): any target TRC-20 implementing transferWithAuthorization (charge) and receiveWithAuthorization (session), or n/a | SYS-208, SYS-330, SYS-405, SYS-509, SYS-1121, SYS-1123, SYS-1211 |
| D5 | RESOLVED 23 Nov 2026: source is `did:pkh:tron:<chain ref>:<Base58 address>`, chain reference = chainId in decimal (CAIP-2), revised 23 Nov 2026 from 0x hex; servers accept the hex form as a deprecated alias and normalize it | SYS-303 |
| D6 | RESOLVED 23 Nov 2026: payload.signature is the hex of the protobuf-serialized Transaction (broadcasthex form). No RLP, no Ethereum JSON-RPC submission (TRON JSON-RPC is read-only) | SYS-310 |
| D7 | RESOLVED 23 Nov 2026: the server verifies transaction signatures against the account's actual permission (Permission_id, distinct keys, weights, threshold, operations) in R1 (SYS-402). Client side (R2): the client takes an optional Permission_id and a signer that returns one or more signatures, so the application's signer collects them (SYS-007; SYS-313 merged into it 25 Nov 2026); no SDK collection helper. Accepted limit: signing must finish before the challenge expires. permit2 and authorization stay unavailable to multi-signature accounts (SYS-404, SYS-405); hash already works (SYS-403) | SYS-402, SYS-403, SYS-404, SYS-405, SYS-007 |
| D8 | RESOLVED 17 Dec 2026 (project owner): a duplicate-transaction answer from the node on broadcast is rejected like any other refused broadcast: 402 verification-failed, nothing delivered, nothing consumed. The server does not continue as a hash-style verification of the same ID; the client can present the txID as a hash credential where hash is offered | SYS-504 |
| D9 | RESOLVED 23 Nov 2026: default is the first block with a successful result; the server can be configured to require a solidified block | SYS-506 |
| D10 | Open: response status and whether to accept a retry of the same pending attempt. A timeout preserves both replay reservations and the client does not initiate another payment. | SYS-507, SYS-512, SYS-710 |
| D11 | Chain identifier: value of block.chainid on the TVM versus the chainId in TIP-712 domains, challenge and receipt. PARTLY RESOLVED 22 Nov 2026: the Permit2 domain separators on mainnet and Nile are built with chainId 728126428 and 3448148188, so block.chainid on the TVM returns these values and TIP-712 domains use them (SYS-014). Still to confirm for the escrow and voucher domain by component test | SYS-514, SYS-1006, SYS-1102, SYS-1301 |
| D12 | RESOLVED 12 Nov 2026: server-paid session funding (feePayer true) uses Permit2; the authorization variants depend on D4 | SYS-1012, SYS-1014, SYS-1120, SYS-1210, SYS-1213, SYS-1214, SYS-1405, SYS-1407, SYS-1408, SYS-1507 |
| D13 | Target tokens for session: verify transfer behavior of each TRC-20 (return values, fee parameters) | SYS-1016, SYS-1103 |
| D14 | RESOLVED 23 Nov 2026: the TRON method SDK team deploys the reference escrow on each supported network; immutable, no admin, no upgrade proxy | SYS-1003, SYS-1116 |
| D15 | Voucher typed-data domain name and version for TRON | SYS-1301 |
| D16 | Resource sponsorship field: name and shape (boolean resourceSponsor as proposed, or an object with Energy/Bandwidth limits) | SYS-204, SYS-215 |
| D17 | Delegation source: the server's own staked TRX only, or a pluggable Energy rental provider | SYS-006, SYS-515, SYS-516 |
| D18 | Account activation method: AccountCreateContract only (proposed), or also a TRX transfer option | SYS-517 |
| D19 | Release of resource sponsorship and activation: part of R1 (as tagged) or a later phase | SYS-215, SYS-515..SYS-518 |
| D20 | RESOLVED 23 Nov 2026 (project owner): an unactivated account cannot transfer a TRC-20 token, so SYS-402's account check applies to every transaction credential; free daily Bandwidth covers up to two TRC-20 transfers but may already be used, so simulation checks the payer's Bandwidth; transfer Energy depends on whether the recipient holds the token and triggerConstantContract returns it; reclaim returns the stake at once, consumed Energy recovers over 24 hours; account-creation fee is 1 TRX | SYS-402, SYS-511, SYS-515, SYS-516, SYS-517 |
| D21 | Hardening, open (raised 25 Nov 2026): reserve the delegation before activating. A challenge offering resourceSponsor can be answered after the delegation pool has drained; the current order activates (permanent fee) and then fails to delegate. Proposal: before activation the server confirms and reserves the simulated Energy and Bandwidth; otherwise it rejects with nothing spent, verification-failed with a detail and Retry-After. TC-SIT-018 would gain a variant for it | SYS-515, SYS-518, SYS-125 |
| D22 | Hardening, open (raised 25 Nov 2026): tell the client before it signs whether the server activates accounts. Proposal: optional methodDetails.accountActivation boolean, set only with resourceSponsor true and activation enabled with budget; new client requirement (SHOULD) to check its own account is activated and, when it is not and activation is not offered, not pay and tell the user. Problem type stays verification-failed (payment-action-required considered, not chosen) | SYS-215, SYS-402, D16 |
| D23 | Hardening, open (raised 25 Nov 2026): recovering sponsorship and activation costs. The challenge is issued before the payer is known, so a per-payer surcharge needs a wire change (separate activationFee field). Proposal: no wire change; the application prices expected sponsorship cost into amount, and a new setting "minimum payment amount for sponsorship" keeps resourceSponsor out of challenges below it | SYS-006, SYS-215, SYS-515, SYS-517 |
| D24 | Hardening, open (raised 25 Nov 2026): missing sponsorship settings. SYS-516 refers to a configured Energy margin that SYS-006 does not list; there is no Bandwidth cap per payment. Proposal: add margin, Bandwidth cap and the D23 sponsorship minimum to SYS-006, and fail creation when the activation minimum is below the sponsorship minimum | SYS-006, SYS-511, SYS-516 |
| D25 | RESOLVED 25 Nov 2026 (project owner): node behavior for an unactivated payer. (a) Checked on Nile: triggerConstantContract works when owner_address is not activated, so SYS-515 can simulate before activating as written. (b) A newly activated account has the free daily Bandwidth (600), which covers one TRC-20 transfer; the payer is assumed not to spend it between activation and broadcast, so for a payer it activates the server counts that allowance, delegates no Bandwidth and does not re-read after activation (SYS-511). Original question for (b): SYS-511 reads the payer's Bandwidth before activation, when it is 0; a newly activated account gets the free daily allowance, so the server would delegate Bandwidth it does not need. Proposal: count the free allowance or re-read after activation | SYS-511, SYS-515, SYS-517 |
| D26 | RESOLVED 15 Dec 2026 (project owner): client validity window (gap G7). The client refuses a challenge whose expires has passed, and every authorization it signs (Permit2 deadline, authorization validBefore, transaction expiration) ends no later than the challenge's expires and no later than 5 minutes after signing. No separate limit on how far in the future expires may be; the window is not configurable. Matches the SDK under test (7de840a) | SYS-304 |
| D27 | RESOLVED 16 Dec 2026 (project owner): order of the common verification steps. charge §6 checked the accepted credential types (read from the challenge) before the challenge binding, so that check acted on values not yet authenticated. The binding now comes second, after decoding, followed by expiry, accepted type, splits, then type-specific checks. Replay (charge §8, SYS-710) needs the proof token, which depends on payload.type, so the consumed-challenge check that was in §6 step 4 moved after the splits step; the atomic reservation of both identifiers stays before any settlement side effect, and an earlier rejection of a consumed challenge id is allowed only after the splits step. This keeps the outcome for a credential with several faults the same on every server; a server that verifies the binding by looking up a stored challenge (charge §6 step 2) therefore keeps consumed challenges until they expire and does not reject them as consumed or unknown at that lookup. charge §6 and SYS-401 were changed. Matches mppx (binding, then expiry, before the payload is parsed) and the SDK under test (7de840a: advertised type, splits, then the challenge record and the reservation); withdraws SDK issue draft 17 | SYS-401, SYS-112 |
| D28 | RESOLVED 17 Dec 2026 (project owner): SYS-507 (confirmation timeout) and SYS-510 (server fee payer resources) move from R1 to R2. R1 requirements that refer to them (SYS-125, SYS-215, SYS-513, SYS-516, SYS-705, SYS-710) keep the reference; the referenced behavior is verified from R2. The R1 configuration rows for the confirmation timeout and the fee limit of server-submitted transactions (gaps G1, G2) are marked R2. D10 stays open | SYS-507, SYS-510 |


# 19. Source map

The first table maps clauses reviewed against the pinned texts (base 8 December, evm-charge and intent-charge 24 November), including clauses without extraction IDs. Its charge clauses were reviewed against draft-evm-charge-00; the sections cited there have the same numbers in draft-tron-charge-00. The following tables retain the historical BASE, EVM and SES carriers.

| Reviewed clause | SYS requirements |
|---|---|
| base §§4.3–4.4.3, 11.9 (other authentication, retries and origin handling) | SYS-103, SYS-116, SYS-121, SYS-122, SYS-127, SYS-512, SYS-807 |
| base §§5.1.2.1.1–5.1.2.1.1.1, 5.3 (HMAC layout, vectors and receipt encoding) | SYS-111, SYS-601 |
| base §§4.2, 8.1–8.2 (status and problem types), charge §9 | SYS-101, SYS-122, SYS-128, SYS-602, SYS-701..705 |
| base §§9.2.1, 9.3, 11.2 (unknown fields and inbound TLS) | SYS-110, SYS-801 |
| charge §§4.2.3, 5.2–5.3, 6.1 (split and signed payload schemas, full witness verification) | SYS-211, SYS-213, SYS-320, SYS-321, SYS-330, SYS-404 |
| charge §10.3, intent-charge §§8.1–8.2, 8.6 (expected payment terms and recipients) | SYS-203, SYS-205, SYS-210, SYS-214, SYS-304, SYS-305 |
| intent-charge §§4.4, 5.1–5.3 (atomic delivery, shared request fields and method extensions) | SYS-012, SYS-105, SYS-113, SYS-120, SYS-201..204 |
| base §§11.3–11.5, charge §8, intent-charge §§6.2, 7.1, 8.3 (single-use challenge and proof, concurrent settlement and retry) | SYS-121, SYS-401, SYS-507, SYS-703, SYS-704, SYS-710..712 |

Not carried: BASE-043 (a requirement on method-spec
authors, satisfied by the method drafts, not by the SDK).

| Source | Carried by | Source | Carried by |
|---|---|---|---|
| BASE-001 | SYS-101 | EVM-001 | SYS-105 |
| BASE-002 | SYS-702 | EVM-002 | SYS-201 |
| BASE-003 | SYS-703 | EVM-003 | SYS-203 |
| BASE-004 | SYS-704 | EVM-004 | SYS-204 |
| BASE-005 | SYS-705 | EVM-005 | SYS-205 |
| BASE-006 | SYS-122 | EVM-006 | SYS-206 |
| BASE-007 | SYS-701 | EVM-007 | SYS-208 |
| BASE-008 | SYS-101 | EVM-008 | SYS-207 |
| BASE-009 | SYS-102 | EVM-009 | SYS-212 |
| BASE-010 | SYS-103 | EVM-010 | SYS-210 |
| BASE-011 | SYS-104 | EVM-011 | SYS-211 |
| BASE-012 | SYS-104 | EVM-012 | SYS-211 |
| BASE-013 | SYS-104 | EVM-013 | SYS-213 |
| BASE-014 | SYS-004 | EVM-014 | SYS-303 |
| BASE-015 | SYS-005 | EVM-015 | SYS-320 |
| BASE-016 | SYS-105 | EVM-016 | SYS-320 |
| BASE-017 | SYS-107 | EVM-017 | SYS-321 |
| BASE-018 | SYS-106 | EVM-018 | SYS-321 |
| BASE-019 | SYS-109 | EVM-019 | SYS-508 |
| BASE-020 | SYS-116 | EVM-020 | SYS-510 |
| BASE-021 | SYS-117 | EVM-021 | SYS-330 |
| BASE-022 | SYS-117 | EVM-022 | SYS-330 |
| BASE-023 | SYS-108 | EVM-023 | SYS-330 |
| BASE-024 | SYS-110 | EVM-024 | SYS-310 |
| BASE-025 | SYS-111 | EVM-025 | SYS-312 |
| BASE-026 | SYS-112 | EVM-026 | SYS-401 |
| BASE-027 | SYS-111 | EVM-027 | SYS-404 |
| BASE-028 | SYS-107 | EVM-028 | SYS-508 |
| BASE-029 | SYS-301 | EVM-029 | SYS-509 |
| BASE-030 | SYS-301 | EVM-030 | SYS-501 |
| BASE-031 | SYS-302 | EVM-031 | SYS-502 |
| BASE-032 | SYS-601 | EVM-032 | SYS-506 |
| BASE-033 | SYS-601 | EVM-033 | SYS-601 |
| BASE-034 | SYS-602 | EVM-034 | SYS-602 |
| BASE-035 | SYS-113 | EVM-035 | SYS-710 |
| BASE-036 | SYS-114 | EVM-036 | SYS-701 |
| BASE-037 | SYS-115 | EVM-037 | SYS-801 |
| BASE-038 | SYS-115 | EVM-038 | SYS-304 |
| BASE-039 | SYS-304 | EVM-039 | SYS-713 |
| BASE-040 | SYS-701 | EVM-040 | SYS-510 |
| BASE-041 | SYS-701 | EVM-041 | SYS-511 |
| BASE-042 | SYS-125 | EVM-042 | SYS-214 |
| BASE-043 | not carried |  |  |
| BASE-044 | SYS-110 |  |  |
| BASE-045 | SYS-119 |  |  |
| BASE-046 | SYS-123 |  |  |
| BASE-047 | SYS-801 |  |  |
| BASE-048 | SYS-802 |  |  |
| BASE-049 | SYS-803 |  |  |
| BASE-050 | SYS-710 |  |  |
| BASE-051 | SYS-120 |  |  |
| BASE-052 | SYS-121 |  |  |
| BASE-053 | SYS-712 |  |  |
| BASE-054 | SYS-304 |  |  |
| BASE-055 | SYS-804 |  |  |
| BASE-056 | SYS-805 |  |  |
| BASE-057 | SYS-124 |  |  |
| BASE-058 | SYS-305 |  |  |
| BASE-059 | SYS-806 |  |  |
| BASE-060 | SYS-118 |  |  |
| BASE-061 | SYS-128 |  |  |

| Source | Carried by | Source | Carried by | Source | Carried by |
|---|---|---|---|---|---|
| SES-001 | SYS-1307 | SES-049 | SYS-1012 | SES-097 | SYS-1403 |
| SES-002 | SYS-1416 | SES-050 | SYS-1304 | SES-098 | SYS-1404 |
| SES-003 | SYS-1415 | SES-051 | SYS-1305 | SES-099 | SYS-1405 |
| SES-004 | SYS-1004 | SES-052 | SYS-1509 | SES-100 | SYS-1406 |
| SES-005 | SYS-1005 | SES-053 | SYS-1405 | SES-101 | SYS-1407 |
| SES-006 | SYS-203 | SES-054 | SYS-1212 | SES-102 | SYS-1410 |
| SES-007 | SYS-1004 | SES-055 | SYS-1014 | SES-103 | SYS-1411 |
| SES-008 | SYS-1006 | SES-056 | SYS-1306 | SES-104 | SYS-1411 |
| SES-009 | SYS-1004 | SES-057 | SYS-1123 | SES-105 | SYS-1412 |
| SES-010 | SYS-1016 | SES-058 | SYS-1124 | SES-106 | SYS-1413 |
| SES-011 | SYS-1102 | SES-059 | SYS-1124 | SES-107 | SYS-1413 |
| SES-012 | SYS-1121 | SES-060 | SYS-1124 | SES-108 | SYS-1414 |
| SES-013 | SYS-1104 | SES-061 | SYS-1125 | SES-109 | SYS-1412 |
| SES-014 | SYS-1101 | SES-062 | SYS-1125 | SES-110 | SYS-1701 |
| SES-015 | SYS-1120 | SES-063 | SYS-1504 | SES-111 | SYS-1702 |
| SES-016 | SYS-1014 | SES-064 | SYS-301 | SES-112 | SYS-1703 |
| SES-017 | SYS-1103 | SES-065 | SYS-1202 | SES-113 | SYS-1703 |
| SES-018 | SYS-1104 | SES-066 | SYS-303 | SES-114 | SYS-1601 |
| SES-019 | SYS-1121 | SES-067 | SYS-1201 | SES-115 | SYS-1602 |
| SES-020 | SYS-1121 | SES-068 | SYS-1203 | SES-116 | SYS-1603 |
| SES-021 | SYS-1122 | SES-069 | SYS-1204 | SES-117 | SYS-1604 |
| SES-022 | SYS-1105 | SES-070 | SYS-1210 | SES-118 | SYS-1604 |
| SES-023 | SYS-1105 | SES-071 | SYS-1211 | SES-119 | SYS-1308 |
| SES-024 | SYS-1106 | SES-072 | SYS-1211 | SES-120 | SYS-121 |
| SES-025 | SYS-1106 | SES-073 | SYS-1212 | SES-121 | SYS-1606 |
| SES-026 | SYS-1123 | SES-074 | SYS-1212 | SES-122 | SYS-1605 |
| SES-027 | SYS-1123 | SES-075 | SYS-1212 | SES-123 | SYS-1605 |
| SES-028 | SYS-1107 | SES-076 | SYS-1405 | SES-124 | SYS-1504 |
| SES-029 | SYS-1107 | SES-077 | SYS-1212 | SES-125 | SYS-1505 |
| SES-030 | SYS-1108 | SES-078 | SYS-1205 | SES-126 | SYS-1505 |
| SES-031 | SYS-1109 | SES-079 | SYS-1213 | SES-127 | SYS-1505 |
| SES-032 | SYS-1109 | SES-080 | SYS-1213 | SES-128 | SYS-1114 |
| SES-033 | SYS-1112 | SES-081 | SYS-1206 | SES-129 | SYS-1017 |
| SES-034 | SYS-1112 | SES-082 | SYS-1214 | SES-130 | SYS-1114 |
| SES-035 | SYS-1113 | SES-083 | SYS-1214 | SES-131 | SYS-1309 |
| SES-036 | SYS-1112 | SES-084 | SYS-1408 | SES-132 | SYS-1610 |
| SES-037 | SYS-1110 | SES-085 | SYS-1214 | SES-133 | SYS-1610 |
| SES-038 | SYS-1110 | SES-086 | SYS-1207 | SES-134 | SYS-1611 |
| SES-039 | SYS-1111 | SES-087 | SYS-1301 | SES-135 | SYS-1611 |
| SES-040 | SYS-105 | SES-088 | SYS-1301 | SES-136 | SYS-1304 |
| SES-041 | SYS-1010 | SES-089 | SYS-1301 | SES-137 | SYS-1801 |
| SES-042 | SYS-1011 | SES-090 | SYS-1303 | SES-138 | SYS-1801 |
| SES-043 | SYS-1010 | SES-091 | SYS-1413 | SES-139 | SYS-1115 |
| SES-044 | SYS-1011 | SES-092 | SYS-1401 | SES-140 | SYS-1508 |
| SES-045 | SYS-1011 | SES-093 | SYS-503 | SES-141 | SYS-506 |
| SES-046 | SYS-1012 | SES-094 | SYS-503 | SES-142 | SYS-1306 |
| SES-047 | SYS-1013 | SES-095 | SYS-507 | SES-143 | SYS-1310 |
| SES-048 | SYS-1015 | SES-096 | SYS-1402 | SES-144 | SYS-1310 |


# 20. Configuration parameters

Compilation of every setting the requirements give the SDK client and the SDK server. It adds no
requirement: each row points to the requirements that define it, and a conflict is resolved in favor of
those requirements. The SDK chooses the option names, types and where each option sits; the application
supplies the values. Checks marked "at creation" follow SYS-006: an invalid or inconsistent
configuration fails when the server is created, not on the first request. "Not specified" marks a
value the requirements do not fix yet; the gaps are listed after the tables.

## 20.1 Server, charge (R1)

| Parameter | Required | Default | Values and checks | Requirements |
|---|---|---|---|---|
| Recipient | yes | - | TRON address; Base58Check or 41-prefixed hex accepted and normalized | SYS-006, SYS-203 |
| Currency | yes | - | TRC-20 contract address; TRX and TRC-10 cannot be configured; a deployed contract on the configured network, checked at creation (SHOULD) | SYS-006, SYS-202 |
| Chain ID | yes | - | 728126428 (mainnet), 3448148188 (Nile), 2494104990 (Shasta); any other value fails at creation | SYS-006, SYS-008 |
| Node endpoint | yes | - | Trusted TRON node; it must report the configured chain ID, otherwise no challenges are issued | SYS-006, SYS-008, SYS-513 |
| Accepted credential types | no | transaction (MUST) and hash (SHOULD) | permit2, authorization, transaction, hash; permit2 only on a network with a Permit2 entry; authorization pending D4 (R3) | SYS-006, SYS-206, SYS-014 |
| Confirmation policy | no | First block with a successful result | First successful block, or solidified block | SYS-006, SYS-506 |
| Confirmation timeout (R2, D28) | yes | Not specified (G1) | Bounded duration | SYS-507 |
| Store | yes | - | Shared across server instances and durable across restarts; missing store fails at creation | SYS-006, SYS-710, SYS-711 |
| Fee payer signer | when permit2 or authorization is accepted, or sponsorship is configured | - | Server account that submits and pays; for permit2 its address is published as methodDetails.spender; it also pays delegate, reclaim and activation transactions | SYS-006, SYS-204, SYS-510 |
| Fee limit of server-submitted transactions (R2, D28) | yes, with a fee payer | Not specified (G2) | Bounded fee_limit in sun | SYS-510 |
| Permit2 address | no | Shipped table per network | An override is set explicitly, and the same on the client | SYS-014 |
| Authorization token domain | when authorization is accepted | - | EIP-712 name and version of the TRC-3009 token; not listed in SYS-006 (G9) | SYS-405, D4 |
| Challenge binding secret | yes | - | HMAC-SHA256 key for stateless challenge IDs; not listed in SYS-006 (G9) | SYS-111 |
| Challenge lifetime | no | Not specified (G3) | Duration used for expires (SHOULD be present) | SYS-106 |
| Resource sponsorship: delegating account | no | Not configured (no sponsorship) | Account that delegates Energy and Bandwidth; needs transaction among the accepted types | SYS-006, SYS-215, SYS-510, SYS-515 |
| Sponsorship: Energy cap per payment | when sponsorship is configured | - | Energy units | SYS-006, SYS-516 |
| Sponsorship: Energy margin over the simulated estimate | when sponsorship is configured | Not specified (G4) | Energy units; not listed in SYS-006 | SYS-516, D24 |
| Sponsorship: Bandwidth cap per payment | proposed | - | Bandwidth units | D24 |
| Sponsorship: minimum payment amount | proposed | - | Base units of currency; below it, challenges do not offer resourceSponsor | D23, D24 |
| Account activation: enabled | no | Disabled | Enabling it without sponsorship fails at creation | SYS-006, SYS-517, D19 |
| Account activation: minimum payment amount | when activation is enabled | - | Base units of currency; D24 proposes failing creation when it is below the sponsorship minimum | SYS-006, SYS-517, D24 |
| Account activation: budget per period | when activation is enabled | - | Unit and period not specified (G5) | SYS-006, SYS-510, SYS-517 |
| Rate limits | SHOULD | Not specified (G6) | Challenge issuance and credential verification per client address and IP, for server-paid types and sponsored payments; activations limited separately; sponsored attempts serialized per payer | SYS-518, SYS-712, SYS-806 |

Per route (each priced resource): amount in base units, optional description and externalId, optional
splits (recipient, amount, optional memo of at most 256 characters; at most ten entries, SHOULD; permit2
required). SYS-201, SYS-211, SYS-212.

## 20.2 Client, charge (R1)

| Parameter | Required | Default | Values and checks | Requirements |
|---|---|---|---|---|
| Signer | yes | - | Raw key or wallet adapter; returns one or more signatures over the transaction ID (several signatures: R2) | SYS-007, D7 |
| Supported chain IDs | yes | - | A challenge for another chain ID is rejected before signing or broadcasting | SYS-007, SYS-205 |
| Node endpoint | when a credential type needs one | - | Used to build transactions (transaction, hash) and to read the Permit2 allowance and balance (permit2) | SYS-007, SYS-311, SYS-322 |
| Permission_id | no | 0 (owner permission) | Set in the contract before signing; R2 | SYS-007, D7 |
| Maximum amount | yes | - | Base units, per requested resource | SYS-304 |
| Accepted currencies | yes | - | TRC-20 contract addresses | SYS-304 |
| Expected recipients | yes | - | Primary and split recipients, compared by decoded address; an unexpected one prevents automatic payment | SYS-304 |
| Validity-window policy | no (fixed) | Refuse expired challenges; signed authorizations end at the earlier of the challenge expiry and 5 minutes after signing (D26) | Not configurable | SYS-304, SYS-106 |
| Supported credential types | no | Not specified | The client never sends a type the challenge does not list; on a missing Permit2 allowance it uses the next listed type it supports | SYS-322 |
| Confirmation hook | for interactive clients (SHOULD) | - | Receives the requesting origin and the decoded request | SYS-305 |
| Automatic payment policy | for automatic payment | - | Explicit policy covering every term of SYS-304 | SYS-305 |
| Permit2 approval by the client | no | Not specified (G8) | Whether the client may send a TRC-20 approve for Permit2 itself, and the amount (exact total or standing allowance) | SYS-322 |
| Permit2 address | no | Shipped table per network | An override is set explicitly, and the same on the server | SYS-014 |
| Authorization token domain | when authorization is used | - | EIP-712 name and version of the TRC-3009 token | SYS-330, SYS-405, D4 |

## 20.3 Session (R2)

| Side | Parameter | Default | Requirements |
|---|---|---|---|
| Server | Price per unit, currency, payee, chain ID, node endpoint, settlement policy, payee signer (pays settle and close), durable store; missing store fails at creation | - | SYS-1001, SYS-1509 |
| Server | Escrow contract | Shipped address per network | SYS-1001, SYS-1003 |
| Server | Credential types | hash | SYS-1012 |
| Server | feePayer | false | SYS-1011, SYS-1014 |
| Server | minVoucherDelta | "0" | SYS-1011, SYS-1801 |
| Server | Minimum deposit (larger when the server pays for open and topUp) | Not specified | SYS-1801 |
| Server | Voucher rate limit | 10 per second per session (suggested) | SYS-1801 |
| Server | Idle period before settle and close | 30 days (example) | SYS-1508 |
| Server | Currency: well-behaved tokens only; fee-on-transfer and rebasing tokens refused at configuration | - | SYS-1016 |
| Client | Signer, optional delegated voucher signer, supported chain IDs, node endpoint | - | SYS-1002, SYS-1310 |
| Client | Escrow allowlist; another escrow only by explicit opt-in | Shipped addresses | SYS-1002, SYS-1003 |
| Client | Deposit policy and spending limit per session | - | SYS-1311 |

## 20.4 Gaps

Values or parameters the requirements do not fix yet. Each needs a requirement change or a decision
before the SDK can set a default or validate it.

1. G1: default and bounds of the confirmation timeout (SYS-507; R2 since D28).
2. G2: bound or default of the fee_limit for server-submitted transactions (SYS-510; R2 since D28).
3. G3: challenge lifetime used for expires (SYS-106).
4. G4: sponsorship Energy margin, Bandwidth cap and sponsorship minimum are not in SYS-006 (D23, D24).
5. G5: unit (number of activations or TRX) and period of the activation budget (SYS-517); activation method D18; release of sponsorship and activation D19.
6. G6: rate limit values (SYS-806, SYS-518).
7. G7: RESOLVED 15 Dec 2026 by D26: client validity-window policy (SYS-304).
8. G8: whether the client may approve Permit2 by default, and the approval amount (SYS-322).
9. G9: SYS-006 does not list the authorization token domain (SYS-405) or the challenge binding secret (SYS-111). The SDK under test also takes a server callback that names the payer expected for a hash credential; no requirement covers it.

# 21. Appendix

Baseline

The following SHA-256 digests identify the exact plain-text drafts reviewed. base is the text published on 8 December 2026 (expires 11 June 2027), reviewed on 14 December 2026. charge is the TRON charge draft, draft-tron-charge-00 dated 24 November 2026 (expires 27 May 2027), pinned on 16 December 2026 as the reference spec for the method, after the §6 reorder of D27 (the text before D27 had SHA-256 `e656fc41cbc6973d3241159cbd5c1c2d764ff69322dc09573635fc52a76a4124`). evm-charge and intent-charge are the texts published on 24 November 2026 (expire 28 May 2027), reviewed on 24 November 2026.

| Spec key | Published text | SHA-256 |
|---|---|---|
| base | [draft-httpauth-payment-01](https://paymentauth.org/draft-httpauth-payment-01.txt), local copy `reference/published/draft-httpauth-payment-01_2026-12-08.txt` | `37d4b124054a8fe718143951bae5f2165d8ac863bfa9cc19bbf53aad65d21c6b` |
| charge | draft-tron-charge-00, local copy `draft-tron-charge.txt` (project-authored) | `84f9e26ed9c9ba8b9910ed75e1cd7f06453a82ed1d3cf9fe1f1942421ed57865` |
| evm-charge | [draft-evm-charge-00](https://paymentauth.org/draft-evm-charge-00.txt), upstream method that charge adapts | `35794b26edbb2420e52e58b4d03063ab356e02bb909af0fc885d125b4ea5b351` |
| intent-charge | [draft-payment-intent-charge-00](https://paymentauth.org/draft-payment-intent-charge-00.txt), inherited through charge §1.5 | `febf701b839ac7beb7c4a22df9e7895b91e9977c0215b814c98c6987cb28304e` |

- Historical source IDs refer to `base-httpauth-payment.md` (9 Sep 2026, aligned with the 8 Dec 2026 base text on 14 Dec 2026) and `evm-charge.md` (2 Nov 2026). Section 19 also maps clauses reviewed directly against the pinned texts.
- Re-pin of base, 14 Dec 2026: the previous pin was the 24 Nov 2026 text (SHA-256 `bd19104ef4a4fe40e028c20d0c51170e0470cf14e3102a0e526b0bc287a81827`), which was not archived and could not be compared directly. Against the 8 Dec 2026 text, the requirements already reflected every clause except base §4.2 "valid credential, but resource no longer exists", now SYS-128. The HMAC layout and vectors (§5.1.2.1.1–5.1.2.1.1.1) are unchanged since the 5 Oct 2026 text.
- Re-pin of charge, 16 Dec 2026: `charge §` references previously cited draft-evm-charge-00 and now cite draft-tron-charge-00; the earlier `tron-charge §` references are folded into `charge §`. Sections 1–10 of the TRON draft adapt the EVM method with the same numbering, plus §1.6, §4.2.4 and §10.9; §11 defines TRON resource sponsorship; §§12–13 (IANA, references) were §§11–12 in the EVM draft. Step numbers in §6.2–6.4 differ, because the TRON draft moves submission, receipt and event checks into §7. EVM-xxx source IDs still refer to the EVM draft.
- session = `draft-evm-session-00` (11 Nov 2026, expires 15 May 2027) -> `evm-session.md` (SES-xxx)
- sdk    = mpp.dev "Custom payment methods" page, First-party SDK section and Gotchas (read 12 Nov 2026)

Field guide
- Spec: section in a document named in Baseline. "project" = no spec clause; decided for this SDK.
- Level: MUST / SHOULD / MAY as in the spec (RFC 2119). Combined values mean the clause has several parts.
  "(project)" marks a level assigned by this project because the source is not normative.
- Role: Client (SDK client), Server (SDK server), Both, SDK (package as a whole), Contract (channel escrow contract)
- Verification: verification level(s), ST / SIT / CT as defined above; ST/SIT = both
- Implementer: which software makes the requirement true. mppx = handled by the `mppx` library (confirm with a
  conformance check once the method is plugged in, do not re-implement); sdk = code of the TRON MPP SDK; contract =
  channel escrow contract; app = the application or deployment embedding the SDK (the SDK at most exposes a hook or
  documents it). Combined values = shared, first one leads. The mppx assignments come from the mpp.dev documentation
  (read 12 Nov 2026), not from the library source; confirm them when implementation starts.
- Release: R1 = charge intent with permit2, transaction and hash, plus everything both intents share; R2 = session
  intent (Permit2 or client-paid funding); R3 = EIP-3009 token authorization, pending decision D4. R2/R3 = the
  requirement has a part in each.
- Source: BASE/EVM/SES requirements merged into this one; "direct (see Spec)" = direct upstream clause with no local extraction ID, "-" = TRON- or SDK-specific
- TRON: same = upstream text applies as written, adapt = adapted to TRON, review = open design decision (see Note and
  the open decisions table), new = added for TRON or the SDK
- Status: open | n/a (give reason) | doc (covered by at least one test case)
- Note: TRON adaptation detail or open question (optional)
