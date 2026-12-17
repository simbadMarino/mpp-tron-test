# TRON MPP SDK automation

Automated tests for the TRON MPP SDK, traced to the SYS requirements in `../requirements` and the manual
test cases in `../tests`. Manual test cases stay the specification; automated tests implement them.

## Layout

| Path | Content |
|---|---|
| `tests/st/` | System tests (ST): SDK client and server against a simulated TRON node. No network, no funds. |
| `tests/sit/` | System integration tests (SIT): against a live TRON network (Nile by default). |
| `tests/tools/` | Harness self-checks, not test cases (`npm run test:tools`). `tviem-crosscheck` compares the chain reader with TronWeb on Nile, read-only. |
| `src/` | Harness: server factory, client helpers, wire parsing, chain reads, simulated node, SDK source check, trace recorder (`trace.ts`) and HTML report (`trace-report.ts`). |

Chain reads in `src/chain.ts` use tviem (`@tronweb3/tviem`, pinned beta), not TronWeb. The SDK talks to
the chain through TronWeb, so the reads that check its results go through a separate implementation.
Keep tviem imports in `src/chain.ts` only. Run `npm run test:tools` after bumping tviem.
| `sdk.source.json` | Which SDK build is under test (committed). |
| `scripts/sdk.mjs` | Switches and installs the SDK source. |

## Setup

Node.js 22.13 or later.

```sh
npm run setup          # npm ci + install the SDK named in sdk.source.json
cp .env.example .env   # only needed for paid SIT cases and custom endpoints
```

## Run

```sh
npm test               # ST only (fast, offline)
npm run test:sit       # SIT (live network)
npm run test:all
npm run tc -- TC-SIT-005              # one test case, by ID
npm run tc -- "TC-SIT-01[0-3]"        # a range (the ID is a regular expression)
npm run tc -- "TC-SIT-(007|013|019)"  # a list
npm run test:regression               # every P1 test case (ST and SIT)
npm run prio -- P2                    # one or more priorities: npm run prio -- P1 P2
npm run prio -- P1 -- tests/st        # P1, ST only (arguments after the second -- go to vitest)
npm run test:full                     # everything (same as test:all)
```

Each manual test case has a `Priority:` line, and it lives only there: `scripts/prio.mjs` reads the
manual files and turns the wanted priorities into the same ID filter `npm run tc` uses, so test files
carry no priority of their own and variants follow their case.

| Priority | Meaning |
|---|---|
| P1 | R1 MUST happy paths and core rejections: the regression set |
| P2 | Other R1 cases: SHOULD, edge cases, R1 features waiting on a decision (TC-SIT-015..018, pending D19) |
| P3 | R2/R3 |

Test files group cases by topic, and every test sets up its own preconditions, so files and tests
may run in any order. The trace report lists results by test case ID.

## Tracing what the SDK does

The SDK and mppx do not log, so Vitest alone shows only results. Set `MPP_TRACE` (on the command line
or in `.env`) to record a timeline of everything the SDK exchanges with the outside world:

```sh
MPP_TRACE=1 npm run test:all                      # write the run report
MPP_TRACE=console npx vitest run -t "TC-ST-001"   # also print each entry to the console
```

Each run writes one self-contained HTML report, `reports/trace/run_<start timestamp>.html` (path printed
at the end of the run); a new run never overwrites an earlier one. Open it in any browser, offline. It
shows the SDK under test, the command, result counts, a summary table of every traced test (pass,
fail, skipped with its reason), and a collapsible timeline per test, with a name filter
and toggles per entry type. While the run is in progress the data is collected in
`run_<timestamp>.jsonl`, which is replaced by the report at the end; a `.jsonl` left behind means the run
was interrupted. Each timeline contains:

- every HTTP request and response between client and server, with the challenge `request`, the
  credential and the `Payment-Receipt` decoded from base64url, and the problem body on errors;
- every call the SDK client or server makes on its `TronTransport` (sign, simulate, inspect,
  broadcast, transaction info, block number, ...) with arguments, result or error, and duration;
- one line per harness chain read (tviem) or other external request.

Private keys, secrets and API keys are redacted, hex longer than 100 bytes is shortened (the decoded
form appears in `inspectTransaction`), and 0x addresses get their Base58 form added. `reports/` is
git-ignored; delete old traces with `rm -r reports/trace`.

Every run prints the SDK under test and writes it to `reports/sdk-under-test.json`. With `CI` set, a JUnit
report is written to `reports/junit.xml`.

## SDK under test: git commit, npm release or local checkout

`sdk.source.json` names the source; `npm run sdk:sync` installs it. Switch with:

```sh
npm run sdk:use -- git <40-character commit> [owner/repo]   # default repo aziz1975/tron-mpp-sdk
npm run sdk:use -- npm <version-or-tag>                      # once the SDK is published
npm run sdk:use -- local ../../tron-mpp-sdk                  # a checkout on this machine
npm run sdk:info
```

Git and local sources are built and packed by the script, then installed without touching
`package.json`, so the SDK uses this package's single copy of `mppx`, `tronweb` and `viem`. The SDK
embeds its session escrow addresses at build time; `buildEnv` in `sdk.source.json` supplies them.
Before every run, the global setup checks that the installed SDK matches `sdk.source.json` and stops
otherwise.

The git route exists because the SDK repository does not commit `dist/` and has no `prepare` script,
so a plain `npm install github:...` installs an unbuilt package. If the SDK adds
`"prepare": "npm run build"`, git sources could be installed directly.

## Traceability conventions

`tools/trace.py` (repository root) reads these comment lines, placed directly above a test:

| Comment | Meaning |
|---|---|
| `// Automates: TC-SIT-005` | The test implements that manual test case. Its SYS coverage is the TC's `Covers:` line. |
| `// Planned: TC-SIT-019` | Automation for that test case is not written yet (`test.todo`). Add `[blocked: reason]` when it cannot be written yet. |
| `// Covers: SYS-310, SYS-501` | Automated test without a manual TC (named `AT-ST-nnn` or `AT-SIT-nnn`), covering requirements directly. |

Test titles start with the TC or AT ID, so `-t "TC-SIT-005"` selects a case and reports read
one-to-one against the manual specs: `../tests/TC-ST-TRON-method.md` for `tests/st`,
`../tests/TC-SIT-TRON-method.md` for `tests/sit`. One TC may have several tests (variants). The
matrix records which test cases are automated, their priority and release, and the last result of
each. Every run writes `reports/results/run_<timestamp>.json` (`src/results-reporter.ts`, with or
without tracing); the tracer takes each case's last result from the latest run that included it, so a
filtered run (`tc`, `prio`) updates only the cases it ran. `reports/` is git-ignored: regenerate the
matrix on the machine that ran the tests, from the repository root:

```sh
python3 tools/trace.py --write
```

## Test results

Tests assert each test case's expected results as written. Every result is one of:

| Result | Meaning |
|---|---|
| pass | All expected results hold. |
| fail | At least one expected result does not hold, whatever the reason (SDK behavior, missing SDK feature, requirement still under discussion). Failures are reported to the SDK team; only after that discussion is a test case changed. Most checks use `expect.soft`, so one run lists every failing expected result of a case, not just the first. |
| skipped | The environment cannot run the case (a wallet or setting missing in `automation/.env`); the reason is shown next to the test and in the trace report. Not a result for the SDK. |

Cases that need an SDK feature that does not exist yet (resource sponsorship, account activation:
TC-SIT-015..018) fail at the first step that needs it. The SDK parameter names they try are in
`sponsorshipConfig()` in `src/sit.ts` and must be aligned once the SDK defines them.

## Wallets for paid SIT cases

Paid cases run on Nile with dedicated test wallets set in `automation/.env` (see `.env.example`):

| Variable | Used by | Needs |
|---|---|---|
| `PAYER_PRIVATE_KEY` | 007, 010-014, 016, 019-021 | Activated; about 15 test USDT; TRX or staked Energy for about 6 TRC-20 transfers; Permit2 allowance for USDT (007, 013) |
| `RELAYER_PRIVATE_KEY` | 006, 007, 010-013 (and observed in 014, 016) | Activated; TRX or staked Energy for Permit2 transfers |
| `RECIPIENT_ADDRESS` | all paid cases | Any activated address |
| `SPLIT_RECIPIENT_ADDRESS` | 010-013 | Account B, any address |
| `NILE_EIP3009_TOKEN`, `NILE_EIP3009_NAME`, `NILE_EIP3009_VERSION` | 011 | A TRC-3009 token (USDC clone) and its EIP-712 domain; payer holds 1.5 of it |
| `ALLOW_MAINNET_SPEND=1`, `MAINNET_*` | 008 | Spends 0.01 real USDT and real TRX; off by default |

### Nile accounts for permission cases (TC-SIT-023, TC-SIT-024)

`scripts/nile_setup.py` creates and maintains these accounts, paid by `NILE_FUNDER_PRIVATE_KEY`. It
generates each account's keys once into `.nile-accounts.json` (git-ignored, mode 600; keep it like
`.env`) and, on every run, changes only what differs from the desired state: TRX for fees, test USDT,
Permit2 allowance and account permissions. Private keys are never printed; Nile only.

| Account | State | Used by |
|---|---|---|
| M | 2-of-3 multi-signature (owner and active) | 023, 024 |
| Z | Owner key rotated: original key removed | 023, 024 |
| Y | Active permission 2 without TriggerSmartContract, 3 with it | 023 |
| W | Owner given away; original key in an active permission with TriggerSmartContract | 024 |
| V | Owner given away; original key in an active permission without TriggerSmartContract | 024 |
| F1 | Unmodified; 1.0 USDT (below the 1.5 total); allowance 1.5 | 024 |
| F2 | Unmodified; 1.5 USDT; allowance 1.0 (below the total) | 024 |

```sh
python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/nile_setup.py selftest             # offline checks of the definitions
.venv/bin/python scripts/nile_setup.py plan                 # read-only: steps and cost
.venv/bin/python scripts/nile_setup.py apply                # asks before sending; --tc TC-SIT-023 limits it
.venv/bin/python scripts/nile_setup.py show                 # addresses and on-chain state
```

Each account permission update costs the Nile chain fee (about 100 test TRX, read from the chain);
the first full run needs about 1,150 test TRX (975 in top-ups plus the funder's own fees) and 15 test
USDT in the funder. `plan` prints the exact figures. Run `apply` before each
SIT run of these cases: it tops up what the previous run spent.

TC-SIT-016 variant A funds a fresh, never-activated address with 1.5 test USDT from the payer; those
tokens stay there. TC-SIT-020 reuses the server and txID of TC-SIT-019, so run them together.
