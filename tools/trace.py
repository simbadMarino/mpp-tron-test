#!/usr/bin/env python3
"""Requirements <-> test case traceability check.

Usage:
  python tools/trace.py              # report to stdout
  python tools/trace.py --write      # also write traceability.md
  python tools/trace.py --strict     # exit 1 if any open requirement is uncovered

Conventions
  requirements/*.md : "## <ID> <title>" headings with "- Key: value" lines.
                    Only IDs with the tracked prefix (SYS-) count for coverage and
                    appear in the matrix. Other IDs (BASE-, EVM-, SES-) are reference
                    extracts of the upstream drafts: they are read only to check that
                    each one is carried by exactly one tracked requirement through its
                    "- Source:" line, or is listed on a "Not carried: ID, ID" line.
  tests/**        : any line containing "Covers: ID, ID" (case-insensitive).
                    In .md files a "## TC-nnn title" heading names the test case;
                    in other files (code comments) the test is "file:line".
  Files in tests/ whose name starts with "_" are ignored.
  automation/tests/**/*.test.ts : automated tests, in comment lines placed above a test:
                    "// Automates: TC-ID [tag]"  the test automates that manual test case;
                                                 its SYS coverage is the TC's Covers line.
                    "// Planned: TC-ID [note]"   automation for that TC is not written yet.
                    "// Covers: ID, ID [tag]"    automated test with no manual TC that covers
                                                 requirements directly (named by the test title).
                    Automated tests assert the requirement as written: an SDK that does not
                    meet it makes the test fail. Pass/fail is a run result, not a matrix state.
  tests/*.md       : "Priority: P1|P2|P3" under the TC heading (what to test first; see tests/_template.md).
                    A TC's release is the earliest release of the requirements it covers.
  automation/reports/results/run_*.json : test results written by automation/src/results-reporter.ts.
                    The last result of a TC is taken from the latest run that included it.
Exit code 1 on unknown requirement IDs referenced by tests and on automated tests naming an
unknown TC (always), and with --strict also on uncovered open requirements, on tests that
reference a reference ID instead of a SYS ID, and on source-map inconsistencies.
"""
import re, sys, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
ID = r"[A-Z]+-\d+"
TRACKED = "SYS-"   # prefix of the requirements that tests must cover

def parse_requirements(rdir):
    """Return (all requirements by ID, IDs declared as not carried)."""
    reqs, cur, not_carried = {}, None, set()
    for path in sorted(rdir.rglob("*.md")):
        for line in path.read_text(encoding="utf-8").splitlines():
            nc = re.search(r"Not carried:\s*(.*)$", line)
            if nc:
                not_carried.update(re.findall(ID, nc[1]))
            m = re.match(rf"^## ({ID})\s+(.*)$", line)
            if m:
                if m[1] in reqs:
                    print(f"WARNING: duplicate requirement ID {m[1]} in {path.name}", file=sys.stderr)
                cur = {"id": m[1], "title": m[2].strip(), "status": "open", "doc": path.stem,
                       "level": "", "role": "", "layer": "", "tron": "", "spec": ""}
                reqs[m[1]] = cur
            elif cur:
                kv = re.match(r"^- (\w+): (.*)$", line)
                if kv:
                    key = kv[1].lower()
                    cur["layer" if key == "verification" else key] = kv[2].strip()
    return reqs, not_carried

def check_sources(tracked, reference, not_carried):
    """Each reference ID is carried by exactly one tracked requirement (or declared not carried)."""
    carried, problems = {}, []
    for r in tracked.values():
        for rid in re.findall(ID, r.get("source", "")):
            carried.setdefault(rid, []).append(r["id"])
    for rid, by in sorted(carried.items()):
        if rid not in reference:
            problems.append(f"  {rid}  named in Source of {', '.join(by)} but not found in the reference files")
        elif len(by) > 1:
            problems.append(f"  {rid}  carried by more than one requirement: {', '.join(by)}")
        if rid in not_carried:
            problems.append(f"  {rid}  listed as not carried but named in Source of {', '.join(by)}")
    for rid in reference:
        if rid not in carried and rid not in not_carried:
            problems.append(f"  {rid}  not carried by any {TRACKED}xxx requirement")
    return carried, problems

TC_HEADING = r"^## (TC-(?:[A-Za-z]+-)*\d+)\b\s*(.*)$"

def parse_manual_tcs(tdir):
    """Manual test cases: {TC-ID: {"title", "status", "file", "covers": [SYS IDs]}}."""
    tcs, cur = {}, None
    for f in sorted(tdir.rglob("*.md")):
        if f.name.startswith("_"):
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            h = re.match(TC_HEADING, line)
            if h:
                cur = tcs[h[1]] = {"title": h[2].strip(), "status": "", "file": f.name, "covers": [], "priority": ""}
            elif cur:
                s = re.match(r"^Status:\s*(\S+)", line)
                if s:
                    cur["status"] = s[1]
                p = re.match(r"^Priority:\s*(P[1-3])\b", line)
                if p:
                    cur["priority"] = p[1]
                c = re.search(r"covers:\s*(.*)$", line, re.I)
                if c:
                    cur["covers"] += re.findall(ID, c[1])
    return tcs

def parse_automation(adir):
    """Automated tests: list of dicts {kind: automates|planned|covers, tc, ids, tag, name, ref}."""
    items = []
    if not adir.exists():
        return items
    for f in sorted(adir.rglob("*.test.ts")):
        lines = f.read_text(encoding="utf-8").splitlines()
        rel = f.relative_to(ROOT)
        for n, line in enumerate(lines, 1):
            m = re.match(r"^\s*//\s*(Automates|Planned|Covers):\s*(.*?)\s*(?:\[([^\]]+)\])?\s*$", line)
            if not m:
                continue
            kind, body, tag = m[1].lower(), m[2], (m[3] or "").strip()
            name = ""
            for nxt in lines[n:n + 6]:
                t = re.search(r"\btest(?:\.\w+)?\(\s*['\"`]([^'\"`]+)", nxt)
                if t:
                    name = t[1]
                    break
            item = {"kind": kind, "tag": tag, "name": name, "ref": f"{rel}:{n}", "file": f.name}
            if kind == "covers":
                item["ids"] = re.findall(ID, body)
                item["label"] = (name.split()[0] if name else f"{rel}:{n}")
            else:
                tc = re.match(r"TC-(?:[A-Za-z]+-)*\d+", body)
                item["tc"] = tc[0] if tc else body
            items.append(item)
    return items

def release_num(req):
    """1, 2 or 3 from the requirement's Release field (R2/R3 counts as 2); None when missing."""
    m = re.match(r"R(\d)", req.get("release", ""))
    return int(m[1]) if m else None

def pending_decision(req):
    """Decision a requirement's release waits on ("Release pending decision D19"), or ''."""
    m = re.search(r"[Rr]elease pending decision (D\d+)", req.get("note", ""))
    return m[1] if m else ""

def load_results(rdir):
    """Last result per TC: {TC: (finished, [(variant, state)])} from the latest run that ran the TC."""
    runs = []
    for f in sorted(rdir.glob("run_*.json")) if rdir.exists() else []:
        try:
            runs.append(json.loads(f.read_text(encoding="utf-8")))
        except (ValueError, OSError):
            print(f"WARNING: unreadable results file {f.name}", file=sys.stderr)
    latest = {}
    for run in sorted(runs, key=lambda r: r.get("finished", "")):
        per = {}
        for t in run.get("tests", []):
            m = re.search(r"\b(TC-(?:[A-Za-z]+-)*\d+)\b(?:\s+variant\s+([A-Za-z])\b)?", t.get("name", ""), re.I)
            if m:
                per.setdefault(m[1].upper(), []).append(((m[2] or "").upper(), t.get("state", "")))
        for tc, states in per.items():
            latest[tc] = (run.get("finished", ""), states)
    return latest

SHORT = {"passed": "pass", "failed": "fail", "skipped": "skip"}

def tc_result(entry):
    """(result, date, detail): result is pass, fail, skip or 'not run'; detail lists variants when they differ."""
    if not entry:
        return "not run", "", ""
    when, states = entry
    values = [s for _, s in states]
    result = "fail" if "failed" in values else "pass" if "passed" in values else "skip"
    detail = ""
    if len(set(values)) > 1:
        detail = ", ".join(f"{v or '-'} {SHORT.get(s, s)}" for v, s in sorted(states))
    return result, when[:10], detail

def combine(results):
    """Result of a requirement from the results of the automated TCs covering it."""
    if not results:
        return "-"
    if "fail" in results:
        return "fail"
    if "pass" in results:
        return "pass"
    return "skip" if "skip" in results else "not run"

def automation_status(entries):
    """Summarize the automation entries of one TC: automated, blocked, planned."""
    if any(e["kind"] == "automates" for e in entries):
        return "automated"
    planned = [e for e in entries if e["kind"] == "planned"]
    if planned:
        return "blocked" if any(e["tag"].startswith("blocked") for e in planned) else "planned"
    return "none"

def parse_tests(tdir):
    links = []  # (test_ref, req_id, status)
    for f in sorted(tdir.rglob("*")):
        if not f.is_file() or f.name.startswith("_"):
            continue
        try:
            lines = f.read_text(encoding="utf-8").splitlines()
        except UnicodeDecodeError:
            continue
        rel = f.relative_to(ROOT)
        tc, status = None, ""
        for n, line in enumerate(lines, 1):
            h = re.match(r"^## (TC-(?:[A-Za-z]+-)*\d+)\b", line)
            if h:
                tc, status = h[1], ""
            s = re.match(r"^Status:\s*(\S+)", line)
            if s:
                status = s[1]
            c = re.search(r"covers:\s*(.*)$", line, re.I)
            if c:
                ref = f"{tc} ({rel.name})" if (f.suffix == ".md" and tc) else f"{rel}:{n}"
                for rid in re.findall(ID, c[1]):
                    links.append((ref, rid, status))
    return links

def render_summary(tcs, tc_state, tc_res, tc_rel, tc_pending, reqs, active, cover, auto_cover, req_prio, req_res):
    """Status tables and the pending list for R1 / P1."""
    md = ["## Status by priority", "",
          "| Priority | Test cases | Automated | Pass | Fail | Skip | Not run |", "|---|---|---|---|---|---|---|"]
    for p in ["P1", "P2", "P3", ""]:
        group = [tc for tc, t in tcs.items() if t["priority"] == p]
        if not group:
            continue
        auto = [tc for tc in group if tc_state[tc] == "automated"]
        count = lambda r: sum(1 for tc in auto if tc_res[tc][0] == r)
        md.append(f"| {p or 'none'} | {len(group)} | {len(auto)} | {count('pass')} | {count('fail')} | "
                  f"{count('skip')} | {count('not run')} |")
    md += ["", "## Status by release (active requirements)", "",
           "| Release | Requirements | Covered | Covered by P1 | Automated | Pass | Fail | Skip / not run |",
           "|---|---|---|---|---|---|---|---|"]
    for n in (1, 2, 3):
        group = [r for r in active if release_num(r) == n]
        if not group:
            continue
        ids = [r["id"] for r in group]
        res = [req_res[i] for i in ids]
        md.append(f"| R{n} | {len(group)} | {sum(1 for i in ids if cover[i])} | "
                  f"{sum(1 for i in ids if req_prio[i] == 'P1')} | {sum(1 for i in ids if auto_cover[i])} | "
                  f"{res.count('pass')} | {res.count('fail')} | {res.count('skip') + res.count('not run')} |")
    md += ["", "## Pending for R1 / P1", ""]
    r1_must = [r for r in active if release_num(r) == 1 and r["level"].upper().startswith("MUST")]
    no_p1 = [r for r in r1_must if req_prio[r["id"]] != "P1" and not pending_decision(r)]
    waiting = [r for r in r1_must if req_prio[r["id"]] != "P1" and pending_decision(r)]
    p1 = [tc for tc, t in tcs.items() if t["priority"] == "P1"]
    sections = [
        ("R1 MUST requirements without a P1 test case",
         [f"{r['id']} {r['title']}" + (f" (covered by {req_prio[r['id']]})" if req_prio[r["id"]] != "-" else " (no test case)")
          for r in no_p1]),
        ("R1 MUST requirements waiting on a decision (no P1 test case expected yet)",
         [f"{r['id']} {r['title']} (pending {pending_decision(r)})" for r in waiting]),
        ("P1 test cases not automated", [f"{tc} {tcs[tc]['title']} ({tc_state[tc]})" for tc in p1 if tc_state[tc] != "automated"]),
        ("P1 test cases failing", [f"{tc} {tcs[tc]['title']}" + (f" ({tc_res[tc][2]})" if tc_res[tc][2] else "")
                                   for tc in p1 if tc_res[tc][0] == "fail"]),
        ("P1 test cases skipped or not run", [f"{tc} {tcs[tc]['title']} ({tc_res[tc][0]})"
                                              for tc in p1 if tc_res[tc][0] in ("skip", "not run")]),
    ]
    for title, items in sections:
        md.append(f"**{title}:** {len(items)}")
        md += [f"- {i}" for i in items] or []
        md.append("")
    return md

def main():
    write, strict = "--write" in sys.argv, "--strict" in sys.argv
    allreqs, not_carried = parse_requirements(ROOT / "requirements")
    reqs = {i: r for i, r in allreqs.items() if i.startswith(TRACKED)}
    reference = {i: r for i, r in allreqs.items() if not i.startswith(TRACKED)}
    carried, source_problems = check_sources(reqs, reference, not_carried)
    links = parse_tests(ROOT / "tests")
    tcs = parse_manual_tcs(ROOT / "tests")
    auto = parse_automation(ROOT / "automation" / "tests")
    results = load_results(ROOT / "automation" / "reports" / "results")

    # Automation per manual TC, and automated coverage per requirement.
    by_tc, unknown_tcs = {}, []
    for a in auto:
        if a["kind"] == "covers":
            continue
        if a["tc"] not in tcs:
            unknown_tcs.append(f"  {a['tc']}  <- {a['ref']}")
        by_tc.setdefault(a["tc"], []).append(a)
    tc_state = {tc: automation_status(by_tc.get(tc, [])) for tc in tcs}
    tc_res = {tc: tc_result(results.get(tc)) if tc_state[tc] == "automated" else ("-", "", "") for tc in tcs}
    tc_rel, tc_pending = {}, {}
    for tc, t in tcs.items():
        covered = [reqs[r] for r in t["covers"] if r in reqs]
        nums = [n for n in (release_num(r) for r in covered) if n]
        tc_rel[tc] = f"R{min(nums)}" if nums else "-"
        tc_pending[tc] = sorted({pending_decision(r) for r in covered} - {""})
    req_prio, req_res = {}, {}
    for rid in reqs:
        by = [tc for tc, t in tcs.items() if rid in t["covers"]]
        prios = sorted(tcs[tc]["priority"] for tc in by if tcs[tc]["priority"])
        req_prio[rid] = prios[0] if prios else "-"
        req_res[rid] = combine([tc_res[tc][0] for tc in by if tc_state[tc] == "automated"])
    auto_cover = {rid: [] for rid in reqs}
    for tc, state in tc_state.items():
        if state == "automated":
            for rid in tcs[tc]["covers"]:
                if rid in auto_cover:
                    auto_cover[rid].append(tc)
    for a in auto:
        if a["kind"] == "covers":
            for rid in a["ids"]:
                label = a["label"]
                if rid in auto_cover:
                    auto_cover[rid].append(label)
                else:
                    links.append((a["ref"], rid, ""))  # reported below as unknown/reference ID

    cover = {rid: [] for rid in reqs}
    unknown, untracked = {}, {}
    for ref, rid, st in links:
        if rid in cover:
            cover[rid].append(ref)
        elif rid in reference:
            untracked.setdefault(rid, []).append(ref)
        else:
            unknown.setdefault(rid, []).append(ref)

    active = [r for r in reqs.values() if not r["status"].lower().startswith("n/a")]
    gaps = [r for r in active if not cover[r["id"]]]
    covered = len(active) - len(gaps)

    automated = sum(1 for r in active if auto_cover[r["id"]])
    pct = lambda n: (100 * n // len(active)) if active else 0
    states = {}
    for s in tc_state.values():
        states[s] = states.get(s, 0) + 1
    lines = [f"{TRACKED.rstrip('-')} requirements: {len(reqs)} total, {len(active)} active, "
             f"{covered} covered, {len(gaps)} uncovered "
             f"({pct(covered)}%)",
             f"Automated: {automated} of {len(active)} active requirements ({pct(automated)}%); "
             f"test cases: " + ", ".join(f"{n} {s}" for s, n in sorted(states.items()))]
    no_prio = [tc for tc, t in tcs.items() if not t["priority"]]
    if no_prio:
        lines.append("\nTest cases without a Priority line:")
        lines += [f"  {tc}" for tc in no_prio]
    odd = [tc for tc, t in tcs.items() if t["priority"] == "P1" and tc_rel[tc] != "R1"]
    if odd:
        lines.append("\nP1 test cases that cover no R1 requirement:")
        lines += [f"  {tc}  ({tc_rel[tc]})" for tc in odd]
    if unknown_tcs:
        lines.append("\nAutomated tests naming an unknown test case:")
        lines += unknown_tcs
    stale = [tc for tc, t in tcs.items() if t["status"].lower() == "automated" and tc_state[tc] != "automated"]
    if stale:
        lines.append("\nTest cases with Status: automated but no automated test:")
        lines += [f"  {tc}" for tc in stale]
    if gaps:
        lines.append("\nUncovered (open):")
        lines += [f"  {r['id']}  {r['title']}  [{r['layer'] or '-'}]" for r in gaps]
    if untracked:
        lines.append(f"\nTests referencing reference IDs (not counted; use the {TRACKED}xxx requirement instead):")
        lines += [f"  {rid}  <- {', '.join(refs)}  -> use {', '.join(carried.get(rid, ['?']))}"
                  for rid, refs in sorted(untracked.items())]
    if source_problems:
        lines.append("\nSource map inconsistencies:")
        lines += source_problems
    if unknown:
        lines.append("\nUnknown requirement IDs referenced by tests:")
        lines += [f"  {rid}  <- {', '.join(refs)}" for rid, refs in sorted(unknown.items())]
    print("\n".join(lines))

    if write:
        md = ["# Traceability matrix", "", "_Generated by `tools/trace.py --write`. Do not edit by hand._", "",
              f"**{covered}/{len(active)} active requirements covered by test cases; "
              f"{automated}/{len(active)} covered by automated tests.**", "",
              "Automated coverage comes from automated tests in `automation/tests` that automate a test case "
              "(its Covers line applies) or cover requirements directly (AT- tests). "
              "Pass/fail comes from the last results below; the full evidence is in the run's trace report.", "",
              "Priority (on each manual test case): P1 = R1 MUST happy paths and core rejections, the regression "
              "set (`npm run test:regression`); P2 = other R1 cases (SHOULD, edge cases, R1 features waiting on a "
              "decision); P3 = R2/R3. A test case's release is the earliest release of the requirements it covers. "
              "Last result: latest run of `automation` that included the test case (`automation/reports/results`); "
              "a requirement's result is fail if any automated test case covering it failed.", ""]
        md += render_summary(tcs, tc_state, tc_res, tc_rel, tc_pending, reqs, active, cover, auto_cover, req_prio, req_res)
        md += ["## Requirements", "",
              "| Requirement | Title | Release | Level | Role | Verification | TRON | Req status | Prio | Covered by | Automated by | Last result |",
              "|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for r in reqs.values():
            by = "<br>".join(cover[r["id"]]) or ("n/a" if r["status"].lower().startswith("n/a") else "**GAP**")
            ab = "<br>".join(auto_cover[r["id"]]) or "-"
            rel = (r.get("release") or "-") + (f" (pending {pending_decision(r)})" if pending_decision(r) else "")
            md.append(f"| {r['id']} | {r['title']} | {rel} | {r['level'] or '-'} | {r['role'] or '-'} | "
                      f"{r['layer'] or '-'} | {r['tron'] or '-'} | {r['status']} | {req_prio[r['id']]} | {by} | {ab} | "
                      f"{req_res[r['id']]} |")
        md += ["", "## Test cases", "",
               "| Test case | Title | Prio | Release | TC status | Automation | Last result | Run | Automated test |",
               "|---|---|---|---|---|---|---|---|---|"]
        for tc, t in tcs.items():
            where = "<br>".join(f"{e['ref']}" + (f" [{e['tag']}]" if e["tag"] else "") for e in by_tc.get(tc, [])) or "-"
            res, when, detail = tc_res[tc]
            rel = tc_rel[tc] + (f" (pending {', '.join(tc_pending[tc])})" if tc_pending[tc] else "")
            md.append(f"| {tc} | {t['title']} | {t['priority'] or '-'} | {rel} | {t['status'] or '-'} | {tc_state[tc]} | "
                      f"{res}{f' ({detail})' if detail else ''} | {when or '-'} | {where} |")
        direct = [a for a in auto if a["kind"] == "covers"]
        if direct:
            md += ["", "## Automated tests without a manual test case", "",
                   "| Test | Covers | Location |", "|---|---|---|"]
            for a in direct:
                md.append(f"| {a['name'] or a['label']} | "
                          f"{', '.join(a['ids'])} | {a['ref']} |")
        (ROOT / "traceability.md").write_text("\n".join(md) + "\n", encoding="utf-8")
        print("\nWrote traceability.md")

    if unknown or unknown_tcs or (strict and (gaps or untracked or source_problems)):
        sys.exit(1)

if __name__ == "__main__":
    main()
