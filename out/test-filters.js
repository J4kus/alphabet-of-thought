// A table's filter (src/filters.js): the conditions a column is held to, how a
// value passes them, and the one line a filter is saved as under its table.
//
// Plain Node script, no framework — run with: node out/test-filters.js
const filters = require("../src/filters");
const { lint } = require("../src/linter");
const armstrong = require("../src/armstrong");

let failures = 0;
function check(name, ok, got) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) { failures++; if (got !== undefined) console.log(`     got ${JSON.stringify(got)}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- a condition as typed ------------------------------------------------------
check("typed: a comparison, with or without a space", same(filters.parseTest(">1000"), { op: ">", value: "1000" }) && same(filters.parseTest(">= 5"), { op: ">=", value: "5" })
  && same(filters.parseTest("<2026-01-01"), { op: "<", value: "2026-01-01" }) && same(filters.parseTest("!= Acme"), { op: "!=", value: "Acme" }));
check("typed: contains, blank and not blank", same(filters.parseTest("contains acme"), { op: "contains", value: "acme" })
  && same(filters.parseTest("blank"), { op: "blank", value: "" }) && same(filters.parseTest("Not Blank"), { op: "not blank", value: "" }));
check("typed: a word is a search of the list, not a condition", filters.parseTest("acme") === null && filters.parseTest(">") === null && filters.parseTest("") === null);

// --- how a value passes ----------------------------------------------------------
const gt = (v, bound) => filters.passes(v, { op: ">", value: bound });
check("passes: numbers compare as numbers, whatever they are written with", gt("$1,200", "1000") && !gt("900", "1000") && gt("120 km", "100") && gt("30%", "25"));
check("passes: dates compare as dates", filters.passes("2026-02-01", { op: "<", value: "2026-03-01" }) && !filters.passes("2026-04-01", { op: "<=", value: "2026-03-01" }));
check("passes: text compares as text, case aside, Row 9 before Row 10", gt("Row 10", "Row 9") && filters.passes("bolt", { op: ">", value: "Acme" }));
check("passes: a blank is neither above nor below anything, and a word is not a number", !gt("", "0") && !filters.passes("", { op: "<", value: "5" }) && !gt("n/a", "5"));
check("passes: equal and not equal, case aside and number for number", filters.passes("acme", { op: "=", value: "Acme" }) && filters.passes("1,000", { op: "=", value: "1000" }) && filters.passes("Bolt", { op: "!=", value: "Acme" }) && filters.passes("", { op: "!=", value: "Acme" }));
check("passes: contains, blank, not blank", filters.passes("Acme Ltd", { op: "contains", value: "acme" }) && filters.passes(" ", { op: "blank", value: "" }) && filters.passes("x", { op: "not blank", value: "" }) && !filters.passes("", { op: "not blank", value: "" }));

const cond = { col: "region", label: "region", values: ["EU", "US"], tests: [{ op: "!=", value: "eu" }] };
check("keeps: any ticked value, and every typed condition", filters.keeps("us", cond) && !filters.keeps("EU", cond) && !filters.keeps("Asia", cond));
check("keeps: no ticks is no condition on the values", filters.keeps("anything", { values: [], tests: [] }) && filters.keeps("", { values: [""], tests: [] }));

// --- the saved line ----------------------------------------------------------------
{
  const filter = { name: "Order", conds: [
    { col: "region", label: "region", values: ["EU", "US"], tests: [] },
    { col: "price", label: "price", values: [], tests: [{ op: ">", value: "1,000" }] },
    { col: "note", label: "note", values: ["a, b", ""], tests: [{ op: "contains", value: "late" }] },
    { col: "", label: "Order", values: [], tests: [{ op: "not blank", value: "" }] },
  ] };
  const line = filters.savedLine(filter, "    ");
  check("saved: one line, in words", line === "    ... showing region = EU, US; price > 1,000; note = \"a, b\", (blank); note contains late; Order not blank", line);
  const back = filters.parseSaved(line);
  check("saved: read back, it says the same", back && filters.describe({ conds: back }) === filters.describe(filter), back);
  check("saved: a bound keeps its thousands comma, and a value its own", back && back[1].tests[0].value === "1,000" && same(back[2].values, ["a, b", ""]), back);
  check("saved: only such a line is one", filters.isSavedLine("    ... showing x = 1") && !filters.isSavedLine("    ... 3 more in other.aot:1") && !filters.isSavedLine("    ...") && filters.parseSaved("... showing nonsense") === null);
}

// --- the column's list ---------------------------------------------------------------
check("tally: each value with its count, commonest first, case aside, blanks last among equals",
  same(filters.tally(["North", "south", "north", "", "East", ""]), [{ value: "North", count: 2 }, { value: "", count: 2 }, { value: "East", count: 1 }, { value: "south", count: 1 }]), filters.tally(["North", "south", "north", "", "East", ""]));

// --- a view excuses nothing ------------------------------------------------------------
{
  const rows = ["Payment|amount|payee|date", "P1|1,234.56|Shop|2026-01-05", "P2|1,234.56|Shop|2026-01-05", "P3|250|Rent|2026-01-06"];
  const dots = lint([...rows, "    ..."].join("\n"), "Books").warnings.filter((w) => w.identicalRows).length;
  const showing = lint([...rows, "    ... showing payee = Shop"].join("\n"), "Books");
  check("a `...` among the rows says some are missing; a saved filter does not",
    dots === 0 && showing.errors.length === 0 && showing.warnings.filter((w) => w.identicalRows).length === 2, showing.warnings.map((w) => w.message.slice(0, 50)));
  const orders = ["Order|customer|city|amount", "O1|Acme|Paris|10", "O2|Acme|Paris|20", "O3|Acme|Paris|30", "O4|Bolt|Rome|40", "O5|Bolt|Rome|50", "O6|Cog|Oslo|60", "O7|Acme|Paris|70"];
  const judged = (extra) => { const r = lint([...orders, ...extra].join("\n"), "Books"); return armstrong.findings(r.root, r.nodes).filter((f) => !f.incomplete).length; };
  check("so the checks that read every row still do", judged(["    ..."]) === 0 && judged(["    ... showing city = Paris"]) === 1, [judged(["    ..."]), judged(["    ... showing city = Paris"])]);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
