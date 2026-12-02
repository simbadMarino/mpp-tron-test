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
Exit code 1 on unknown requirement IDs referenced by tests and on automated tests naming an
unknown TC (always), and with --strict also on uncovered open requirements, on tests that
reference a reference ID instead of a SYS ID, and on source-map inconsistencies.
"""
import re, sys, pathlib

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
                cur = tcs[h[1]] = {"title": h[2].strip(), "status": "", "file": f.name, "covers": []}
            elif cur:
                s = re.match(r"^Status:\s*(\S+)", line)
                if s:
                    cur["status"] = s[1]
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

def main():
    write, strict = "--write" in sys.argv, "--strict" in sys.argv
    allreqs, not_carried = parse_requirements(ROOT / "requirements")
    reqs = {i: r for i, r in allreqs.items() if i.startswith(TRACKED)}
    reference = {i: r for i, r in allreqs.items() if not i.startswith(TRACKED)}
    carried, source_problems = check_sources(reqs, reference, not_carried)
    links = parse_tests(ROOT / "tests")
    tcs = parse_manual_tcs(ROOT / "tests")
    auto = parse_automation(ROOT / "automation" / "tests")

    # Automation per manual TC, and automated coverage per requirement.
    by_tc, unknown_tcs = {}, []
    for a in auto:
        if a["kind"] == "covers":
            continue
        if a["tc"] not in tcs:
            unknown_tcs.append(f"  {a['tc']}  <- {a['ref']}")
        by_tc.setdefault(a["tc"], []).append(a)
    tc_state = {tc: automation_status(by_tc.get(tc, [])) for tc in tcs}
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
              "It shows which requirements have automated tests, not whether they pass: see the test run results.", "",
              "## Requirements", "",
              "| Requirement | Title | Level | Role | Verification | TRON | Req status | Covered by | Automated by |",
              "|---|---|---|---|---|---|---|---|---|"]
        for r in reqs.values():
            by = "<br>".join(cover[r["id"]]) or "**GAP**"
            ab = "<br>".join(auto_cover[r["id"]]) or "-"
            md.append(f"| {r['id']} | {r['title']} | {r['level'] or '-'} | {r['role'] or '-'} | "
                      f"{r['layer'] or '-'} | {r['tron'] or '-'} | {r['status']} | {by} | {ab} |")
        md += ["", "## Test case automation", "",
               "| Test case | Title | TC status | Automation | Automated test |", "|---|---|---|---|---|"]
        for tc, t in tcs.items():
            where = "<br>".join(f"{e['ref']}" + (f" [{e['tag']}]" if e["tag"] else "") for e in by_tc.get(tc, [])) or "-"
            md.append(f"| {tc} | {t['title']} | {t['status'] or '-'} | {tc_state[tc]} | {where} |")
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
