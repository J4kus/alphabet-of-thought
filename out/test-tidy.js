// Tidy Data as checks (src/tidy.js): a column is a variable (28), one variable
// per column (29), one value per cell (30).
// Each is an error counted in V, by the editor and the command line alike.
//
// Plain Node script, no framework — run with: node out/test-tidy.js
const { lint } = require("../src/linter");
const tidy = require("../src/tidy");
const gates = require("../src/gates");

let failures = 0;
function check(name, ok, got) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) { failures++; if (got !== undefined) console.log(`     got ${JSON.stringify(got)}`); }
}

const aot = (...lines) => lines.join("\n");
const found = (...lines) => {
  const r = lint(aot(...lines));
  return tidy.check(r.root, r.nodes).findings;
};
const rule = (n, ...lines) => found(...lines).filter((f) => f.rule === n);
// what each finding is: what is wrong, then what to do, as plain sentences
const PLAIN = /^['A-Z][^]*\.$/;

// --- 28: a column is a variable ------------------------------------------------
{
  const years = rule(28, "Sales|2024|2025|2026", "North|10|12|15", "South|7|9|11");
  check("28: columns named after numbers are values in the header",
    years.length === 1 && years[0].line === 1 && years[0].startCol === 6 && years[0].endCol === 10
    && /^Columns '2024', '2025', '2026' are values, not attributes\./.test(years[0].message), years);
  check("28: the other columns are places to go", years.length === 1 && years[0].related.length === 2 && years[0].related[0].startCol === 11, years[0] && years[0].related);
  check("28: dates too", rule(28, "Stock|2024-01|2024-02", "Bolt|4|6").length === 1);
  check("28: one such column is no evidence", rule(28, "Sales|2024|note", "North|10|x").length === 0);

  const months = rule(28, "Month", "    - jan", "    - feb", "    - mar", "Sales|jan|feb|mar", "North|10|12|15");
  check("28: columns that name Examples of one Concept are that Concept's values",
    months.length === 1 && /^Columns 'jan', 'feb', 'mar' are Examples of 'Month', not attributes\. Use one 'month' column/.test(months[0].message)
    && months[0].related.some((r) => r.line === 2), months);
  check("28: the same table is tidy while no Concept lists the months",
    rule(28, "Sales|jan|feb|mar", "North|10|12|15").length === 0);
  check("28: one attribute sharing a name with an Example is chance",
    rule(28, "Term", "    - Factor", "    - Scale", "Unit|factor|format", "Km|1000|# km").length === 0);
  check("28: Examples of two different Concepts are not one variable",
    rule(28, "Month", "    - jan", "Planet", "    - mars", "Sales|jan|mars", "North|10|12").length === 0);
  check("28: a column typed by a Concept is a variable",
    rule(28, "Region", "    - EU", "Country", "    - FR", "Sale|region|country", "S1|EU|FR").length === 0);
}

// --- 29: one variable per column -----------------------------------------------
{
  const and = rule(29, "Person", "    height and weight", "    - Ann");
  check("29: a name joining two with 'and' is two variables",
    and.length === 1 && and[0].line === 2 && /^'height and weight' is two attributes in one\. Split it into 'height' and 'weight'\./.test(and[0].message), and);
  check("29: '&' and '/' join two as well",
    rule(29, "Person|name & age", "Ann|x").length === 1 && rule(29, "Person|input/output", "Ann|x").length === 1);
  check("29: a ratio is one number", rule(29, "Shop|cost/unit", "A|12", "B|9").length === 0);
  check("29: a word holding 'and' is a word", rule(29, "Shop|brand|standard", "A|x|y").length === 0);

  const joined = rule(29, "Case|group", "C1|m_14", "C2|f_25", "C3|m_31", "C4|f_44", "C5|m_52");
  check("29: values that each join a word and a number are two variables in one column",
    joined.length === 1 && joined[0].line === 1 && /^Every '.+' value mixes a word and a number \(/.test(joined[0].message)
    && joined[0].related.length === 1 && joined[0].related[0].line === 2, joined);
  check("29: four filled cells are too few", rule(29, "Case|group", "C1|m_14", "C2|f_25", "C3|m_31", "C4|f_44").length === 0);
  check("29: a code with one prefix is one variable",
    rule(29, "Part|sku", "P1|SKU-14", "P2|SKU-25", "P3|SKU-31", "P4|SKU-44", "P5|SKU-52").length === 0);
  check("29: dates and ranges of numbers are not a word and a number",
    rule(29, "Run|day|span", "R1|2024-01-05|1-5", "R2|2024-01-06|2-6", "R3|2024-01-07|3-7", "R4|2024-01-08|4-8", "R5|2024-01-09|5-9").length === 0);
  check("29: one value that does not split clears the column",
    rule(29, "Case|group", "C1|m_14", "C2|f_25", "C3|m_31", "C4|f_44", "C5|unknown").length === 0);
  check("29: a value a formula writes is not read",
    rule(29, "Case|n|group", "C1|14|m_14 =\"m_\"+str(@n)", "C2|25|f_25 =\"f_\"+str(@n)", "C3|31|m_31 =\"m_\"+str(@n)", "C4|44|f_44 =\"f_\"+str(@n)", "C5|52|m_52 =\"m_\"+str(@n)").length === 0);
}

// --- 30: one value per cell ----------------------------------------------------
{
  const regions = ["Region", "    - EU", "    - US", "    - Asia"];
  const several = rule(30, ...regions, "Sale|region", "S1|EU, US", "S2|Asia");
  check("30: several Examples of the column's Concept in one cell",
    several.length === 1 && several[0].line === 6 && several[0].startCol === 3 && several[0].endCol === 9
    && /^'EU, US' names 2 Examples of 'Region' in one value\./.test(several[0].message)
    && several[0].related[0].line === 1, several);
  check("30: ';', '/', '&' and 'and' part values too",
    ["EU; US", "EU/US", "EU & US", "EU and US"].every((v) => rule(30, ...regions, "Sale|region", `S1|${v}`).length === 1));
  check("30: line form alike", rule(30, ...regions, "Sale", "    - S1", "        region: EU, US, Asia").length === 1);
  check("30: a part that is no Example leaves it to the unlisted-value hint",
    rule(30, ...regions, "Sale|region", "S1|EU, Mars").length === 0);
  check("30: a listed Example whose own name holds a comma is one value",
    rule(30, "Region", "    - EU", "    - US", "    - EU, US", "Sale|region", "S1|EU, US").length === 0);
  check("30: an untyped column is prose", rule(30, ...regions, "Sale|note", "S1|EU, US").length === 0);
}

// --- all three: fix first, and counted in V -------------------------------------
{
  const every = [
    ...found("Sales|2024|2025", "North|10|12"),
    ...found("Person|height and weight", "Ann|x"),
    ...found("Region", "    - EU", "    - US", "Sale|region", "S1|EU, US"),
  ];
  check("every finding says what is wrong, then what to do",
    every.length === 3 && every.every((f) => PLAIN.test(f.message) && !f.message.includes(" — ")), every.map((f) => f.message.slice(0, 50)));
  check("a tidy table says nothing",
    found("Sale|region|amount", "S1|EU|10", "S2|US|20", "S3|EU|30").length === 0);

  const judged = gates.judge(aot("Month", "    - jan", "    - feb", "Sales|jan|feb", "North|10|12", "South|7|9"));
  check("the command line counts them in V, as the editor does",
    judged.errors.length === 0 && judged.deepErrors.some((f) => f.rule === 28) && !("armstrong" in judged));
  // a column that starts with a digit is also no attribute's name, and both are said
  const years = gates.judge(aot("Sales|2024|2025", "North|10|12", "South|7|9"));
  check("columns that are numbers are told both what they are and that a column starts lowercase",
    years.errors.length === 2 && years.errors.every((e) => /^Column '202[45]' must start with a lowercase letter\./.test(e.message))
    && years.deepErrors.some((f) => f.rule === 28), years.errors.map((e) => e.message));
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
