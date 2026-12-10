// Renders a run's trace data (see trace.ts) as one self-contained HTML report: no external assets,
// light and dark themes, a summary table, filters, and a collapsible timeline per test.
import { KIND_LABEL, type Entry, type EntryKind, type RunHeader, type TestRecord } from './trace.js'

type Outcome = 'pass' | 'fail' | 'skip' | 'other'
const OUTCOME_LABEL: Record<Outcome, string> = { pass: 'pass', fail: 'fail', skip: 'skipped', other: 'not run' }

function outcome(t: TestRecord): Outcome {
  return t.state === 'pass' ? 'pass' : t.state === 'fail' ? 'fail' : t.state === 'skip' ? 'skip' : 'other'
}

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Pretty JSON with light syntax colouring. */
function json(value: unknown): string {
  const text = esc(JSON.stringify(value, null, 2) ?? 'undefined')
  return text.replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g,
    (m, str, colon, lit, num) => {
      if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`
      if (lit) return `<span class="l">${lit}</span>`
      if (num) return `<span class="n">${num}</span>`
      return m
    })
}

const shortName = (name: string) => name.split(' > ').slice(-1)[0] ?? name
const groupName = (name: string) => name.split(' > ').slice(1, -1).join(' › ')
const testDuration = (t: TestRecord) => t.entries.reduce((max, e) => Math.max(max, e.at + (e.duration ?? 0)), 0)
const fmtTime = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')

function statusClass(e: Entry): string {
  if (e.failed) return 'bad'
  if (e.status === undefined) return ''
  if (e.status >= 200 && e.status < 300) return 'good'
  if (e.status === 402) return 'warn'
  return 'bad'
}

function renderEntry(e: Entry, n: number): string {
  const head = `
      <span class="step">${n}</span>
      <span class="at">+${e.at} ms</span>
      <span class="kind kind-${e.kind}">${esc(KIND_LABEL[e.kind])}</span>
      <span class="title ${statusClass(e)}">${esc(e.title)}${e.failed ? ' <b>failed</b>' : ''}</span>
      <span class="dur">${e.duration !== undefined ? `${e.duration} ms` : ''}</span>`
  if (!e.sections.length) return `<div class="entry flat" data-kind="${e.kind}"><div class="row">${head}</div></div>`
  const body = e.sections.map(([label, value]) => `
      <div class="sec"><div class="sec-label">${esc(label)}</div><pre>${json(value)}</pre></div>`).join('')
  return `<details class="entry" data-kind="${e.kind}"><summary class="row">${head}</summary><div class="entry-body">${body}</div></details>`
}

function renderTest(t: TestRecord, i: number): string {
  const o = outcome(t)
  const errors = t.errors.length
    ? `<div class="errors"><div class="sec-label">Errors</div><pre>${json(t.errors)}</pre></div>` : ''
  const timeline = t.entries.length
    ? t.entries.map((e, n) => renderEntry(e, n + 1)).join('\n')
    : '<p class="muted">No HTTP or chain activity recorded (the test only exercises configuration).</p>'
  return `
  <details class="test" id="t${i + 1}" data-name="${esc(t.name.toLowerCase())}" data-outcome="${o}"${o === 'fail' ? ' open' : ''}>
    <summary>
      <span class="badge ${o}">${OUTCOME_LABEL[o]}</span>
      <span class="tname">${esc(shortName(t.name))}</span>
      <span class="tgroup">${esc(groupName(t.name))}</span>
      <span class="tmeta">${t.entries.length} entries · ${testDuration(t)} ms</span>
    </summary>
    <div class="test-body">
      <dl class="meta">
        <dt>Test</dt><dd>${esc(t.name)}</dd>
        <dt>File</dt><dd><code>${esc(t.file)}</code></dd>
        <dt>Started</dt><dd>${esc(fmtTime(t.started))}</dd>
        <dt>Result</dt><dd><span class="badge ${o}">${OUTCOME_LABEL[o]}</span> ${esc(t.note ?? '')}</dd>
      </dl>
      ${errors}
      <div class="toolbar-inline"><button type="button" data-expand="t${i + 1}">Expand all entries</button><button type="button" data-collapse="t${i + 1}">Collapse</button></div>
      <div class="timeline">${timeline}</div>
    </div>
  </details>`
}

/**
 * Report order: by test case ID (TC-SIT-001, TC-SIT-002, ..., then TC-ST-001, ...), whatever order the
 * files ran in. Variants of one case keep their name order; tests without an ID come last in run order.
 */
function byTestCaseId(a: TestRecord, b: TestRecord): number {
  const key = (t: TestRecord) => /\bTC-([A-Z]+)-(\d+)/.exec(shortName(t.name))
  const ka = key(a), kb = key(b)
  if (!ka || !kb) return ka ? -1 : kb ? 1 : 0
  return ka[1]!.localeCompare(kb[1]!) || Number(ka[2]) - Number(kb[2]) || shortName(a.name).localeCompare(shortName(b.name))
}

export function renderReport(run: RunHeader, recorded: TestRecord[], finished: string): string {
  const tests = [...recorded].sort(byTestCaseId)
  const counts = { pass: 0, fail: 0, skip: 0, other: 0 } as Record<Outcome, number>
  for (const t of tests) counts[outcome(t)]++
  const runMs = Date.parse(finished) - Date.parse(run.started)
  const kinds = Object.keys(KIND_LABEL) as EntryKind[]

  const rows = tests.map((t, i) => {
    const o = outcome(t)
    return `<tr data-outcome="${o}"><td class="num">${i + 1}</td><td><a href="#t${i + 1}">${esc(shortName(t.name))}</a><div class="muted small">${esc(groupName(t.name))} · <code>${esc(t.file)}</code></div></td>
      <td><span class="badge ${o}">${OUTCOME_LABEL[o]}</span>${t.note ? `<div class="muted small">${esc(t.note)}</div>` : ''}</td>
      <td class="num">${t.entries.length}</td><td class="num">${testDuration(t)} ms</td></tr>`
  }).join('\n')

  const tile = (label: string, value: number, cls: string) =>
    `<div class="tile ${cls}"><div class="tile-v">${value}</div><div class="tile-l">${label}</div></div>`

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SDK trace ${esc(fmtTime(run.started))}</title>
<style>
:root {
  --bg: #f7f7f5; --panel: #ffffff; --ink: #1d1d1b; --muted: #6b6b66; --line: #e3e2dc; --code-bg: #f2f1ec;
  --good: #1f7a4d; --good-bg: #e3f3ea; --bad: #b42318; --bad-bg: #fde8e6; --warn: #9a6700; --warn-bg: #fdf3d7;
  --info: #2d5bd7; --info-bg: #e7edfc; --violet: #6e45c7; --violet-bg: #efe9fb; --teal: #0f766e; --teal-bg: #e0f2f0;
  --grey-bg: #ecebe6; --k: #8a3ffc; --s: #0f766e; --n: #b45309; --l: #2d5bd7;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161615; --panel: #1f1f1d; --ink: #ecebe6; --muted: #9b9a93; --line: #34332f; --code-bg: #191918;
    --good: #5cc28f; --good-bg: #173326; --bad: #f2827a; --bad-bg: #3a1c19; --warn: #e3b341; --warn-bg: #352b12;
    --info: #8aa8ff; --info-bg: #1d2846; --violet: #b69cff; --violet-bg: #2a2142; --teal: #5ccfc3; --teal-bg: #123430;
    --grey-bg: #2a2a27; --k: #c4a3ff; --s: #6fd6c9; --n: #f0b46a; --l: #8aa8ff;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1180px; margin: 0 auto; padding: 28px 16px 64px; }
h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
h2 { font-size: 15px; margin: 32px 0 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
code, pre { font: 12.5px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
a { color: var(--info); text-decoration: none; } a:hover { text-decoration: underline; }
.muted { color: var(--muted); } .small { font-size: 12px; }
.meta { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 12px 0 0; }
.meta dt { color: var(--muted); } .meta dd { margin: 0; overflow-wrap: anywhere; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 20px; }
.tile { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
.tile-v { font-size: 24px; font-weight: 650; font-variant-numeric: tabular-nums; } .tile-l { color: var(--muted); font-size: 12.5px; }
.tile.pass .tile-v { color: var(--good); } .tile.fail .tile-v { color: var(--bad); } .tile.skip .tile-v { color: var(--muted); }
.table-wrap { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { font-size: 12px; color: var(--muted); font-weight: 600; background: var(--panel); }
tr:last-child td { border-bottom: 0; } td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.badge.pass { color: var(--good); background: var(--good-bg); } .badge.fail { color: var(--bad); background: var(--bad-bg); }
.badge.skip { color: var(--warn); background: var(--warn-bg); }
.badge.other { color: var(--muted); background: var(--grey-bg); }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin: 8px 0 12px; }
.toolbar input[type=search] { flex: 1 1 220px; padding: 7px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); color: var(--ink); font: inherit; }
.toolbar label { color: var(--muted); font-size: 13px; white-space: nowrap; }
button { font: inherit; font-size: 12.5px; padding: 4px 10px; border: 1px solid var(--line); border-radius: 7px; background: var(--panel); color: var(--ink); cursor: pointer; }
button:hover { border-color: var(--muted); }
.test { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; margin-bottom: 10px; }
.test > summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; padding: 12px 14px; cursor: pointer; list-style: none; }
.test > summary::-webkit-details-marker { display: none; }
.test > summary::before { content: "▸"; color: var(--muted); width: 10px; } .test[open] > summary::before { content: "▾"; }
.tname { font-weight: 600; } .tgroup { color: var(--muted); font-size: 12.5px; } .tmeta { margin-left: auto; color: var(--muted); font-size: 12.5px; white-space: nowrap; }
.test-body { padding: 0 14px 14px; border-top: 1px solid var(--line); }
.errors { margin-top: 12px; border-left: 3px solid var(--bad); padding-left: 10px; }
.toolbar-inline { display: flex; gap: 6px; margin: 14px 0 8px; }
.timeline { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.entry { border-bottom: 1px solid var(--line); } .entry:last-child { border-bottom: 0; }
.row { display: grid; grid-template-columns: 28px 70px 150px 1fr auto; gap: 10px; align-items: baseline; padding: 7px 10px; cursor: pointer; list-style: none; }
.entry.flat .row { cursor: default; } .row::-webkit-details-marker { display: none; }
details.entry[open] > .row { background: var(--code-bg); }
.step { color: var(--muted); text-align: right; font-variant-numeric: tabular-nums; }
.at, .dur { color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.title { overflow-wrap: anywhere; } .title.good { color: var(--good); } .title.bad { color: var(--bad); } .title.warn { color: var(--warn); }
.kind { font-size: 11.5px; font-weight: 600; padding: 1px 7px; border-radius: 6px; white-space: nowrap; justify-self: start; }
.kind-request { color: var(--info); background: var(--info-bg); } .kind-response { color: var(--teal); background: var(--teal-bg); }
.kind-client-sdk { color: var(--violet); background: var(--violet-bg); } .kind-server-sdk { color: var(--warn); background: var(--warn-bg); }
.kind-external { color: var(--muted); background: var(--grey-bg); }
.entry-body { padding: 4px 10px 12px 48px; background: var(--code-bg); }
.sec { margin-top: 8px; } .sec-label { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 3px; }
pre { margin: 0; padding: 10px 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 7px; overflow-x: auto; white-space: pre; }
.errors pre { background: var(--bad-bg); border-color: transparent; }
.k { color: var(--k); } .s { color: var(--s); } .n { color: var(--n); } .l { color: var(--l); }
.hidden { display: none !important; }
@media (max-width: 720px) {
  .row { grid-template-columns: 24px 1fr auto; } .row .at { display: none; } .row .kind { grid-column: 2 / 4; } .row .title { grid-column: 2 / 3; }
  .entry-body { padding-left: 10px; } .tmeta { margin-left: 0; }
}
</style>
</head>
<body>
<main>
  <h1>SDK trace report</h1>
  <div class="muted">Test run started ${esc(fmtTime(run.started))}</div>
  <dl class="meta">
    <dt>SDK under test</dt><dd>${esc(run.sdk)}</dd>
    <dt>Command</dt><dd><code>${esc(run.command)}</code></dd>
    <dt>Finished</dt><dd>${esc(fmtTime(finished))} · ${(runMs / 1000).toFixed(1)} s</dd>
  </dl>
  <div class="tiles">
    ${tile('tests traced', tests.length, '')}
    ${tile('passed', counts.pass, 'pass')}
    ${tile('failed', counts.fail, 'fail')}
    ${tile('skipped', counts.skip, 'skip')}
  </div>

  <h2>Summary</h2>
  <div class="table-wrap"><table>
    <thead><tr><th class="num">#</th><th>Test</th><th>Result</th><th class="num">Entries</th><th class="num">Duration</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>

  <h2>Timelines</h2>
  <div class="toolbar">
    <input type="search" id="filter" placeholder="Filter tests by name, e.g. TC-ST-001">
    ${kinds.map(k => `<label><input type="checkbox" data-kind-toggle="${k}" checked> ${esc(KIND_LABEL[k])}</label>`).join('\n    ')}
    <button type="button" id="open-all">Open all tests</button><button type="button" id="close-all">Close all</button>
  </div>
  ${tests.map(renderTest).join('\n')}
  ${tests.length ? '' : '<p class="muted">No tests were traced in this run.</p>'}
</main>
<script>
(() => {
  const tests = [...document.querySelectorAll('.test')]
  document.getElementById('filter').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase()
    for (const t of tests) t.classList.toggle('hidden', !!q && !t.dataset.name.includes(q))
  })
  for (const box of document.querySelectorAll('[data-kind-toggle]')) {
    box.addEventListener('change', () => {
      for (const el of document.querySelectorAll('.entry[data-kind="' + box.dataset.kindToggle + '"]')) el.classList.toggle('hidden', !box.checked)
    })
  }
  document.getElementById('open-all').onclick = () => tests.forEach(t => t.open = true)
  document.getElementById('close-all').onclick = () => tests.forEach(t => t.open = false)
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-expand],[data-collapse]')
    if (!b) return
    const open = b.hasAttribute('data-expand')
    for (const d of document.getElementById(b.dataset.expand || b.dataset.collapse).querySelectorAll('details.entry')) d.open = open
  })
  // Opening a test from the summary table.
  const openHash = () => { const t = location.hash && document.querySelector(location.hash); if (t) t.open = true }
  window.addEventListener('hashchange', openHash); openHash()
})()
</script>
</body>
</html>
`
}
