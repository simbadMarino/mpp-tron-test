# Node API key is carried inside the errors the SDK throws when a node call fails

**Requirements not met:** SYS-802
**Test case:** TC-ST-030 variant G
**Severity:** Major: any application that logs the error object (`console.error(err)`, a JSON logger, an error
tracker) writes the TronGrid API key to its logs.

## Summary
When the SDK client's node answers with an HTTP error while the client builds a credential, the SDK lets
TronWeb's `AxiosError` escape unchanged. Its message is clean ("Request failed with status code 500"), but the
object keeps the full request configuration, including the `TRON-PRO-API-KEY` header the transport was
created with.

## Requirements
- **SYS-802:** credentials, receipts, signer keys and node API keys are not written to logs, error messages,
  debug output or analytics.

## Steps to reproduce
Offline, no funds:
```bash
cd automation && npm run tc -- "TC-ST-030 variant G"
```
1. A local endpoint answers every request with HTTP 500.
2. The SDK client's transport is `createTronWebTransport(new TronWeb({ fullHost: <endpoint>, privateKey,
   headers: { 'TRON-PRO-API-KEY': <key> } }))`.
3. The client creates a transaction credential for a valid challenge; the call throws.
4. The test renders the thrown object in full (`util.inspect(error, { depth: Infinity })`) and searches it.

## Expected
No node API key and no signer key anywhere in the thrown error, its message or its cause chain.

## Actual
- Message and stack: no key (correct).
- The thrown object is an `AxiosError` whose `config.headers` holds `TRON-PRO-API-KEY` with the key value.
- The signer key is not in it (correct).

## Cause
- `src/tronweb/Transport.ts:42`: `tronWeb.transactionBuilder.triggerSmartContract(...)` is awaited without a
  `try`, so TronWeb's (axios) error is thrown to the caller as is. Other node calls in the transport do the
  same.
- `src/tronweb/Transport.ts:147` and `:150`: the server's broadcast path wraps the error, but keeps it as
  `cause` of `TransactionNotSubmittedError` and `TransactionOutcomeUnknownError`, so the same object is
  reachable there too.

TronWeb 6.5.2 uses axios, whose errors keep the request config by design.

## Suggested fix
Catch errors from TronWeb calls in the transport and rethrow an SDK error that carries only safe facts (the
endpoint path, the HTTP status, the node's error code). Do not keep the axios error as `cause`, or strip its
`config`, `request` and `response.config` before attaching it.

## Notes
- The server did not log anything in TC-ST-030; E (the server's node answers 500) returned a 500 with no key
  in the body. The leak needs an application that logs the error object, which is common.
