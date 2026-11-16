// Totals, as a spreadsheet has them: a column added up on a line its Concept
// owns (`total price: =sum(@price)`), the six helpers — sum, average, count,
// min, max, median — over columns, ranges and values, ranges by name
// (`@jan:@mar`), rows a formula defines, kinds a formula names, and tables
// grouped by a column.
//
// Plain Node script, no framework — run with: node out/test-totals.js
// The formula engine is the real one, skipped where this machine has no Python.

const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { lint } = require("../src/linter");
const python = require("../src/python");
const table = require("../src/table");
const derive = require("../src/derive");
const units = require("../src/units");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures++;
}

function pythonHere() {
  const interpreter = (process.platform === "win32" ? ["python"] : ["python3", "python"]).find((p) => {
    const r = spawnSync(p, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8", timeout: 15000 });
    return r.status === 0 && String(r.stdout).trim() === "3";
  });
  return interpreter || null;
}

// A whole file, calculated as the editor and check.js do: every result by address,
// { text } as it would be written or { error } in plain words.
async function calc(session, rootName, text) {
  const lines = text.split("\n");
  const { root, nodes, errors } = lint(text, rootName);
  if (errors.length) return { lintErrors: errors.map((e) => e.message), out: new Map() };
  const hosts = python.calcHosts(nodes, lines, rootName);
  const registry = table.mergeRegistries(derive.conceptRegistry(root, nodes));
  const ctx = { lines, registry, rootName, index: python.hostIndex(hosts, undefined, nodes, lines) };
  const resolved = new Map(hosts.map((h) => {
    try { return [h.address, python.resolveHost(h, ctx)]; }
    catch (e) { return [h.address, { code: "", targets: [], deps: [], errors: [e.message] }]; }
  }));
  const { order } = python.orderDerivations(hosts, (a) => (resolved.get(a) || { deps: [] }).deps);
  await session.request({ op: "reset" });
  await session.request({ op: "open", root: rootName, aotFiles: os.tmpdir(), tree: python.treeOf(root), sidecar: null, sidecarMtime: null, units: units.definedUnits() });
  const out = new Map();
  for (const a of order) {
    const h = hosts.find((x) => x.address === a);
    const r = resolved.get(a);
    if (r.errors.length) { out.set(a, { error: r.errors[0] }); continue; }
    const item = python.evalItem(h, r, r.targets.map((_, k) => k));
    try {
      const answer = await session.request(Object.assign({ op: "eval", targets: r.targets }, item));
      out.set(a, answer.many ? { many: answer } : python.resultOf(h, answer.result, 120));
    } catch (e) { out.set(a, { error: python.plainError(e.message) }); }
  }
  return { out, hosts, resolved };
}

async function engine(interpreter) {
  const session = new python.Session(spawn, { python: interpreter, runtime: path.join(__dirname, "..", "src", "aot_runtime.py"), cwd: os.tmpdir(), timeoutMs: 60000 }).start();
  await session.request({ op: "hello" });
  units.defineUnits([]);
  const said = (r, address) => {
    const at = r.out.get(address);
    return at ? (at.text !== undefined ? at.text : at.error) : r.lintErrors ? r.lintErrors[0] : "no result";
  };
  const gives = (name, r, address, want) => {
    const got = said(r, address);
    check(name, want instanceof RegExp ? want.test(String(got)) : got === want, got);
  };

  // --- a column on a line its Concept owns ------------------------------------------
  {
    const r = await calc(session, "T", [
      "Order|price|qty|note",
      "A    |$10  |2  |x",
      "B    |$20  |   |n/a",
      "C    |$30  |4  |",
      "    total price: =sum(@price)",
      "    orders: =count(@price)",
      "    filled: =count(@qty)",
      "    mean: =average(@price)",
      "    low: =min(@price)",
      "    high: =max(@price)",
      "    middle: =median(@price)",
      "    units: =sum(@qty)",
      "    with more: =sum(@price, $5, @qty)",
      "    bad: =sum(@note)",
      "    words: =count(@note)",
    ].join("\n"));
    gives("total: a name only the rows carry is the whole column, on a line the Concept owns", r, "@Order@total price", "$60");
    gives("total: count is the cells that hold something", r, "@Order@orders", "3");
    gives("total: a blank counts for nothing", r, "@Order@filled", "2");
    gives("total: average keeps the unit", r, "@Order@mean", "$20");
    gives("total: min", r, "@Order@low", "$10");
    gives("total: max", r, "@Order@high", "$30");
    gives("total: median", r, "@Order@middle", "$20");
    gives("total: a blank is left out of a sum", r, "@Order@units", "6");
    gives("total: a column and a value of another unit do not add", r, "@Order@with more", /write the unit|don't convert/);
    gives("total: text among the numbers is an error, not a zero", r, "@Order@bad", /'x' is text, so it can't be added/);
    gives("total: but it counts", r, "@Order@words", "2");
  }
  {
    const r = await calc(session, "T", [
      "Deal",
      "    net",
      "    floor: 3",
      "    - A",
      "        net: 5",
      "    - B",
      "        net: 7",
      "    - C",
      "        floor: 9",
      "    total: =sum(@net)",
      "    lowest: =min(@floor)",
      "    twice: =sum(@net) * 2 + sum(1, 2, 3)",
      "Summary",
      "    all: =sum(@Deal@net)",
      "    two: =sum(@Deal@net, @Deal[\"floor\"])",
      "    stated: =@Deal@floor",
      "    several: =average(4, 8)",
    ].join("\n"));
    gives("total: in line form alike", r, "@Deal@total", "12");
    gives("total: a name the Concept gives a value for is that value, as before", r, "@Deal@lowest", "3");
    gives("total: plain values add as in a spreadsheet", r, "@Deal@twice", "30");
    gives("total: a column named whole, from anywhere", r, "@Summary@all", "12");
    gives("total: several columns in one, a default filling each row that states none", r, "@Summary@two", "27");
    gives("total: from anywhere, a name the Concept gives a value for is that value", r, "@Summary@stated", "3");
    gives("total: average of values", r, "@Summary@several", "6");
  }
  {
    const r = await calc(session, "T", [
      "Case",
      "    a: =sum([1, 2, 3])",
      "    b: =sum(x * 2 for x in [1, 2])",
      "    c: =sum([1, 2], 10)",
      "    d: =max([3, 9, 4], key=lambda x: -x)",
      "    e: =min(\"pear\", \"apple\", key=len)",
      "    f: =max([], default=0)",
    ].join("\n"));
    gives("python: sum of a list is Python's own", r, "@Case@a", "6");
    gives("python: sum of a generator", r, "@Case@b", "6");
    gives("python: sum with a start", r, "@Case@c", "13");
    gives("python: max with a key", r, "@Case@d", "3");
    gives("python: min of words with a key", r, "@Case@e", "pear");
    gives("python: max with a default", r, "@Case@f", "0");
  }

  // --- ranges by name -----------------------------------------------------------------
  {
    const r = await calc(session, "T", [
      "Ledger |jan|feb|mar|q1 =sum(@jan:@mar)|back|mean",
      "Revenue|10 |20 |30 |                  |=sum(@mar:@jan)|=average(@jan:@mar)",
      "Cost   |4  |5  |   |                  |               |",
      "Tax    |1  |2  |3  |                  |               |",
      "Total  |=sum(@Revenue:@Tax)|=sum(@Tax:@Revenue)|=count(@Revenue:@Tax)|||",
      "Slice  |=[1, 2, 3][0:2][1]|={1: 2}[1]|=sum(@jan:@feb, 100)|||",
    ].join("\n"));
    gives("range: @jan:@mar is this row's cells from one column to the other", r, "@Ledger@q1@Revenue", "60");
    gives("range: a blank in it counts for nothing", r, "@Ledger@q1@Cost", "9");
    gives("range: either way round", r, "@Ledger@back@Revenue", "60");
    gives("range: any of the six reads it", r, "@Ledger@mean@Revenue", "20");
    gives("range: @Revenue:@Tax is this column's cells from one row to the other", r, "@Ledger@jan@Total", "15");
    gives("range: either way round, down a column too", r, "@Ledger@feb@Total", "27");
    gives("range: counted, blanks left out", r, "@Ledger@mar@Total", "2");
    gives("range: a slice's colon is Python's own", r, "@Ledger@jan@Slice", "2");
    gives("range: and a dict's", r, "@Ledger@feb@Slice", "2");
    gives("range: with other values beside it, a formula's result read live", r, "@Ledger@mar@Slice", "104");
    const host = r.hosts.find((h) => h.address === "@Ledger@q1@Revenue");
    const names = r.resolved.get(host.address).names.map((n) => n.text);
    check("range: both ends are names a rename follows", JSON.stringify(names) === JSON.stringify(["jan", "mar"]), names);
  }
  {
    const r = await calc(session, "T", [
      "Ledger |jan|feb|sum|mar",
      "Revenue|10 |20 |=sum(@jan:@mar)|30",
    ].join("\n"));
    gives("range: a total standing inside its own range adds up the rest", r, "@Ledger@sum@Revenue", "60");
  }

  // --- a row a formula defines ------------------------------------------------------------
  {
    const text = [
      "Ledger |jan|feb|mar|q1 =sum(@jan:@mar)",
      "Revenue|10 |20 |30 |",
      "Cost   |4  |5  |6  |",
      "Margin =@Revenue-@Cost|||99 =@Revenue@mar|",
      "Share =@Margin/@Revenue|||   |",
    ].join("\n");
    const r = await calc(session, "T", text);
    gives("row: a formula in the name cell defines every cell of the row", r, "@Ledger@jan@Margin", "6");
    gives("row: in it a row's name is that row's cell in the same column", r, "@Ledger@feb@Margin", "15");
    gives("row: a cell's own formula is the nearer word", r, "@Ledger@mar@Margin", "30");
    gives("row: then the row's, before the column's: the quarter's margin is the two quarters apart", r, "@Ledger@q1@Margin", "45");
    gives("row: a column's definition still fills the rows that define nothing", r, "@Ledger@q1@Revenue", "60");
    gives("row: one defined row reads another, each cell live", r, "@Ledger@jan@Share", "0.6");
    const linted = lint(text, "T");
    const margin = linted.nodes.find((n) => n.name === "Margin");
    check("row: the Example is named by what stands before the formula", !!margin && margin.rowFormula === "@Revenue-@Cost" && linted.errors.length === 0, linted.errors.map((e) => e.message));
    const plain = lint(["Law|note", "E =mc squared|x", "Zero|y"].join("\n"), "T");
    check("row: a name that merely holds an '=' stays a name", plain.nodes.some((n) => n.name === "E =mc squared" && n.rowFormula === undefined));
    const blockers = derive.flipBlockers(text.split("\n"), linted.nodes.find((n) => n.name === "Ledger"), "T");
    check("row: the flip to lines stops on a defined row and says why",
      blockers.length === 2 && /^write the formula in each cell of 'Margin' before flipping — one formula defines its whole row/.test(blockers[0].message), blockers);
    const free = lint(["Ledger|jan", "Revenue|10"].join("\n"), "T");
    check("row: a table with none flips as before", derive.flipBlockers(["Ledger|jan", "Revenue|10"], free.nodes.find((n) => n.name === "Ledger"), "T").length === 0);
  }

  // --- a table grouped by a column ---------------------------------------------------------
  {
    const text = [
      "Order|region|price|qty",
      "A    |EU    |$10  |1",
      "B    |US    |$20  |2",
      "C    |EU    |$30  |",
      "D    |      |$5   |4",
      "",
      "By Region =@Order by @region|total ($) =sum(@price)|orders =count()|units =sum(@qty)|share =sum(@price)/sum(@Order@price)",
      "",
      "Summary",
      "    eu: =@By Region@total@EU",
      "    most: =max(@By Region@orders)",
    ].join("\n");
    const r = await calc(session, "T", text);
    const grouped = r.out.get("@By Region");
    const grid = grouped && grouped.grid;
    check("grouped: one row for each value of the key, in the order first seen, a blank among them",
      !!grid && JSON.stringify(grid.rows.map((row) => row[0])) === JSON.stringify(["EU", "US", "(blank)"]) && JSON.stringify(grid.header.slice(1)) === JSON.stringify(["total", "orders", "units", "share"]), grouped || r.lintErrors);
    check("grouped: each header formula reads its group's columns, units kept",
      !!grid && JSON.stringify(grid.rows[0].slice(1, 4)) === JSON.stringify(["$40", "2", "1"]) && JSON.stringify(grid.rows[1].slice(1, 4)) === JSON.stringify(["$20", "1", "2"]), grid && grid.rows);
    check("grouped: a reference to anything else is the whole of it", !!grid && /^0\.61538/.test(grid.rows[0][4]), grid && grid.rows[0]);
    gives("grouped: its rows are read like any table's", r, "@Summary@eu", "$40");
    gives("grouped: and its columns", r, "@Summary@most", "2");
    const host = r.hosts.find((h) => h.address === "@By Region");
    check("grouped: the table's formula alone calculates — no cell of it is a formula of its own",
      r.hosts.filter((h) => /^@By Region@/.test(h.address)).length === 0 && !!host, r.hosts.map((h) => h.address));
    // written, the header keeps what it says
    const lines = text.split("\n");
    const linted = lint(text, "T");
    const written = python.writeGrid(lines, linted.nodes.find((n) => n.name === "By Region"), grid);
    const header = written.find((l) => /^By Region/.test(l));
    check("grouped: the header keeps its formulas and aliases when the rows are written",
      /^By Region =@Order by @region\s*\|total \(\$\) =sum\(@price\)\s*\|orders =count\(\)\s*\|units =sum\(@qty\)\s*\|share =/.test(header) && written.some((l) => /^EU\s*\|\$40\s*\|2\s*\|1\s*\|0\.6/.test(l)), written);
    // calculated again over its own rows: still one formula, and nothing a rule checks
    const again = await calc(session, "T", written.join("\n"));
    check("grouped: over its written rows it calculates the same, and its header formulas hold no cell to a rule",
      !again.lintErrors && again.hosts.filter((h) => /^@By Region@/.test(h.address)).length === 0 && JSON.stringify((again.out.get("@By Region").grid || {}).rows) === JSON.stringify(grid.rows), again.lintErrors || again.out.get("@By Region"));
    const none = await calc(session, "T", ["Order|region|price", "A|EU|$10", "", "By Kind =@Order by @colour|total =sum(@price)"].join("\n"));
    gives("grouped: a key that is no column says so", none, "@By Kind", /name a column of 'Order' to group by — @colour names none of them/);
  }

  // --- a kind a formula names -----------------------------------------------------------
  {
    const text = [
      "Order|price |region",
      "A    |$500  |EU",
      "B    |$2,000|US",
      "C    |$3,000|EU",
      "D    |      |EU",
      "    Big Order =@price > $1,000",
      "    Home Order =@region == \"EU\"",
      "    total: =sum(@price)",
      "Summary",
      "    big: =len(@Big Order)",
      "    worth: =sum(@Big Order@price)",
      "    names: =\", \".join(@Big Order.index)",
      "    both: =count(@Home Order@price)",
    ].join("\n");
    const r = await calc(session, "T", text);
    const kind = r.out.get("@Big Order");
    check("kind: a Concept's formula saying yes or no for each row above is those rows", !!kind && !!kind.kindOf && kind.kindOf.shown === 2 && kind.kindOf.of === 4 && kind.grid === undefined, kind || r.lintErrors);
    gives("kind: @Big Order reads its rows", r, "@Summary@big", "2");
    gives("kind: @Big Order@price reads a column of them", r, "@Summary@worth", "$5,000");
    gives("kind: by the names the rows have", r, "@Summary@names", "B, C");
    gives("kind: a blank says no, and text compares as text", r, "@Summary@both", "2");
    gives("kind: the Concept's own totals still read every row", r, "@Order@total", "$5,500");
    const linted = lint(text, "T");
    check("kind: a Concept a formula defines is no lone subtype, and two of them are no siblings to tell apart",
      linted.errors.length === 0 && !linted.warnings.some((w) => /sub-Concept|differentia/.test(w.message)), [...linted.errors, ...linted.warnings].map((w) => w.message.slice(0, 90)));
  }

  // --- the unit a result lands in -----------------------------------------------------
  {
    // the unit an attribute names, with brackets or without, wins over the one
    // its value was last written in; where it names none, the value's own
    // unit chooses, a unit standing alone too
    const text = [
      "Length",
      "    format: # m",
      "    Millimetre (mm)",
      "        factor: 0.001",
      "    Kilometre (km)",
      "        factor: 1000",
      "    - Length test",
      "        length: 1 m",
      "    - Length test 2",
      "        length mm: 1 m =@Length test@length",
      "    - Length test 3",
      "        length (mm): 1,000 =@Length test@length",
      "    - Length test 4",
      "        far: 5 km =@Length test@length",
      "        near: mm =@Length test@length",
    ].join("\n");
    const parsed = lint(text, "U");
    units.defineUnits(require("../src/crosslinks").unitsFromTree(parsed.root, parsed.nodes));
    const r = await calc(session, "U", text);
    const at = (name) => (r.hosts || []).find((h) => h.node && h.node.name === name);
    const address = (name) => (at(name) || {}).address;
    gives("unit: 'length mm' is written in mm, though its value said m", r, address("length mm"), "1,000 mm");
    gives("unit: 'length (mm)' is written in mm on its line, its unit and all", r, address("length"), "1,000 mm");
    gives("unit: an attribute naming no unit lands in the unit its value is written in", r, address("far"), "0.001 km");
    gives("unit: and in a unit standing alone, before the first calculation", r, address("near"), "1,000 mm");
    units.defineUnits([]);
  }

  try { await session.request({ op: "bye" }, 2000); } catch { /* gone */ }
  session.kill("done");
}

(async () => {
  const here = pythonHere();
  if (here) await engine(here);
  else console.log("SKIP formula engine (no python on PATH)");
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL threw ${e && e.stack}`);
  process.exit(1);
});
