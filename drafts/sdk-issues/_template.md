# <One line: what is wrong, from the reader's side>

**SDK under test:** git aziz1975/tron-mpp-sdk@<full commit> (version <x.y.z>, synced <timestamp>)
**Requirements not met:** SYS-xxx
**Test case:** TC-xx-xxx variant X
**Severity:** Major | Minor: <consequence>

<!--
SDK under test: copy the "SDK under test" line printed at the start of the test run that shows the failure
(also in automation/reports/sdk-under-test.json, overwritten by every run). Use the full commit.
Anywhere else in the report, also write the full commit (GitHub shortens it to 7 characters and links it).
Only write "added in <commit>" after checking which commit made the change.
If the cause is in mppx, add its version: ", mppx <x.y.z>".
When the failure is confirmed again on a newer SDK, keep the original line and add below it:
**Also seen on:** <full commit>
When it is fixed, add:
**Status:** Fixed, verified on <full commit> (<where>, <date>). GitHub: <link>
-->

## Summary

## Requirements
- **SYS-xxx:** <what it requires>

## Steps to reproduce
```bash
cd automation && npm run tc -- "TC-xx-xxx"
```

## Expected

## Actual

## Cause

## Suggested fix

## Notes
