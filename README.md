# MPP TRON Method
## System Requirements Specification (SyRS) & System Test Specification (STS/SITS)

SyRs, STS and SITS for the [tron-mpp-sdk](https://github.com/aziz1975/tron-mpp-sdk)


⚠️ This repo is under active development; expect regular updates to both SyRS and STS/SITS. 

For up-to-date status on test results and the overal SDK maturity check traceability.md, it records the current progress on coverage and a general traceability matrix.

### Repo Layout
- `requirements/base-httpauth-payment.md`  BASE-001..060 from draft-httpauth-payment-01 (chain-agnostic core scheme, used as reference only)
- `requirements/evm-charge.md`             EVM-001..042 from draft-evm-charge-00 (Used as reference only)
- `requirements/evm-session.md`            SES-001..144 from draft-evm-session-00 (Used as reference only)
- `requirements/draft-tron-system_requirements.md`  SYS-xxx: TRON system requirements (SyRS) for the charge and session intents, merged from the three references above; this is the set tests must cover
- `requirements/`                          collection of tron mpp requirements (system requirements, evm references and base reference)
- `tests/`                                 test cases: markdown (`## TC-nnn`) or code comments containing `Covers: SYS-012`
- `tests/_template.md`                     template for new test cases
- `automation/`                            automated ST/SIT tests (Vitest) that implement the manual test cases; separate npm package, see `automation/README.md`
- `tools/trace.py`                         coverage check and matrix generator (manual test cases and automated tests)
- `traceability.md`                        auto-generated traceability matrix; do not edit

### Workflow
1. Write or update requirements (SYS); never renumber IDs.
    1.1 Mark a requirement not applicable with `- Status: n/a (reason)`; it leaves the coverage count but stays in the matrix.
    1.2 Mark a requirement "doc", meaning its covered by at least 1 TC.
2. Add test cases that name their requirements in a `Covers:` line.
    2.1 Automate a test case in `automation/tests` and tag the test with `// Automates: TC-...` (see `automation/README.md`).
3. `python tools/trace.py --write` (add `--strict` in CI to fail on gaps). # Not ready



Pin the draft versions in each requirements file header and update them deliberately.
