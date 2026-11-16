// Numbers as an analyst writes them, and units of measure: `30%` is 0.3, `€100` is a
// number, `n/a` × 2 is an error, and `120 km / 2 h` is `60 km/h`. No unit is built
// in: a unit is a Concept that says what it is worth, and a column takes its unit
// through its normal alias, `distance (km)`.
//
// Plain Node script, no framework — run with: node out/test-units.js
// The formula engine is the real one, skipped where this machine has no Python.

const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { lint, KIND } = require("../src/linter");
const python = require("../src/python");
const table = require("../src/table");
const derive = require("../src/derive");
const units = require("../src/units");
const csvsync = require("../src/csvsync");
const { readsAsExpression } = require("../src/pyshape");
const { unitOf, unitNamed, unitsFromTree, isUnitConcept } = require("../src/crosslinks");
const gates = require("../src/gates");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures++;
}

// The units these tests write, as a repository would: each a Concept, each
// stating how it differs from the first of its kind.
const UNITS = [
  "Length",
  "    format: # m",
  "    Kilometre (km)",
  "        factor: 1000",
  "    Mile (mi)",
  "        factor: 1609.344",
  "    Foot (ft)",
  "        factor: 0.3048",
  "Duration",
  "    format: # h",
  "    Minute (min)",
  "        factor: 1/60",
  "Temperature",
  "    format: # °C",
  "    Fahrenheit (°F)",
  "        factor: 5/9",
  "        offset: -160/9",
  "    Kelvin (K)",
  "        offset: -273.15",
  "Power",
  "    format: # W",
  "    Neper (Np)",
  "        exponent: 2",
  "Money",
  "    format: CHF #",
  "    Rappen (Rp)",
  "        factor: 0.01",
  "Effort",
  "    format: # FTE",
  "    Person Day (PD)",
  "        factor: 1/220",
  "Rand (R)",
  "    format: R#",
];
const declared = lint(UNITS.join("\n"), "Units");
const LIST = unitsFromTree(declared.root, declared.nodes);
const none = () => units.defineUnits([]);
const all = () => units.defineUnits(LIST);

// --- 1. none is built in -----------------------------------------------------------
none();
check("units: none is built in", units.known("km") === null && units.known("kg") === null && units.known("R") === null && !units.isUnit("km/h"));
check("units: a percent and any currency sign are notation", units.known("%").notation && ["$", "€", "£", "¥", "₹", "₩", "₿"].every((s) => units.known(s).notation) && units.isUnit("$/client") && units.isUnit("₹"));
check("units: a compound reads word by word", JSON.stringify(units.wordsOf("kg*m/s^2")) === JSON.stringify(["kg", "m", "s"]) && JSON.stringify(units.wordsOf("m²")) === JSON.stringify(["m"]));
check("units: isUnit wants one word it knows", !units.isUnit("and/or") && !units.isUnit("clients") && !units.isUnit("Main Street"));
check("units: a bare digit is a power only on a unit it knows", units.wordsOf("m2") === null && units.wordsOf("CO2") === null);

// --- 2. a Concept is a unit ----------------------------------------------------------
{
  check("concept: the fixture lints clean", !declared.errors.length, declared.errors.map((e) => e.message));
  const named = (n) => declared.nodes.find((x) => x.name === n && x.kind === KIND.CONCEPT);
  check("concept: one stating a factor, an offset or an exponent is a unit",
    isUnitConcept(named("Kilometre")) && isUnitConcept(named("Kelvin")) && isUnitConcept(named("Neper")));
  check("concept: so is one stating a format with a #, and one a unit sits directly under",
    isUnitConcept(named("Length")) && isUnitConcept(named("Rand")));
  const plain = lint(["Integer", "Document", "    format: PDF", "Shape", "    Circle", "        radius: 2"].join("\n"), "T");
  check("concept: any other Concept is not, so 'age (integer)' stays a plain number",
    plain.nodes.filter((n) => n.kind === KIND.CONCEPT).every((n) => !isUnitConcept(n)));
  const bare = lint(["Size", "    Big", "        factor: 2", "    Small", "        factor: 1/2"].join("\n"), "T");
  check("concept: a Concept is a unit through the units directly under it, format or none",
    isUnitConcept(bare.nodes.find((n) => n.name === "Size")));

  const by = (name) => LIST.find((u) => u.name === name);
  check("list: what a unit does not state is the first's: factor 1, offset 0, no exponent",
    JSON.stringify([by("Length").factor, by("Length").offset, by("Length").exponent, by("Length").first]) === JSON.stringify(["1", "0", "", true])
    && JSON.stringify([by("Kilometre").factor, by("Kilometre").offset, by("Kilometre").kind, by("Kilometre").first]) === JSON.stringify(["1000", "0", "Length", false]), [by("Length"), by("Kilometre")]);
  check("list: an offset and an exponent as written",
    by("Fahrenheit").factor === "5/9" && by("Fahrenheit").offset === "-160/9" && by("Kelvin").factor === "1" && by("Neper").exponent === "2" && by("Neper").kind === "Power");
  check("list: the alias is the word, the format the first's own", by("Kilometre").alias === "km" && by("Length").format === "# m" && by("Kilometre").format === "");
  check("list: read once per parse", unitsFromTree(declared.root, declared.nodes) === LIST);
  const deep = lint(["Length", "    format: # m", "    Imperial", "        Mile (mi)", "            factor: 1609.344", "        Yard (yd)", "            factor: 0.9144", "    Metre", "    Kilometre (km)", "        factor: 1000"].join("\n"), "T");
  const deepList = unitsFromTree(deep.root, deep.nodes);
  check("list: the first is the topmost unit of the chain, however deep",
    deepList.find((u) => u.name === "Mile").kind === "Length" && deepList.find((u) => u.name === "Imperial").kind === "Length", deepList);
  const sameWorth = lint(["Length", "    format: # m", "    Metre", "        factor: 1", "    Kilometre (km)", "        factor: 1000"].join("\n"), "T");
  const worth = unitsFromTree(sameWorth.root, sameWorth.nodes);
  check("list: a unit worth what the one above is worth takes its format; another writes its own word",
    worth.find((u) => u.name === "Metre").format === "# m" && worth.find((u) => u.name === "Kilometre").format === "", worth);
}

// --- 3. the alias types the attribute ----------------------------------------------
{
  const text = [
    ...UNITS,
    "Trip|distance (km)|time (h)|note (remark)|rate (%)|cost ($)|speed (km/h)",
    "A   |120          |1.5     |fine         |5       |9       |80",
    "Leg",
    "    length (m)",
    "    - One",
    "        length: 20",
    "        width: 3",
    "    - Two",
    "        length (ft): 5",
  ].join("\n");
  none(); // an alias is read off the file it stands in, with nothing handed over
  const { nodes, errors } = lint(text, "T");
  const named = (n, k) => nodes.find((x) => x.name === n && (k === undefined || x.kind === k));
  check("alias: the parser needs nothing new", !errors.length && named("distance", KIND.ATTRIBUTE).alias === "km", errors.map((e) => e.message));
  check("alias: a unit Concept's alias is the column's unit", unitOf(named("distance", KIND.DEFAULT)) === "km");
  check("alias: so is the mark a format writes", unitOf(named("time", KIND.DEFAULT)) === "h");
  check("alias: an alias naming no unit is only another name", unitOf(named("note", KIND.DEFAULT)) === null);
  check("alias: percent, a currency sign and a compound", unitOf(named("rate", KIND.DEFAULT)) === "%" && unitOf(named("cost", KIND.DEFAULT)) === "$" && unitOf(named("speed", KIND.DEFAULT)) === "km/h");
  const twenty = nodes.find((x) => x.name === "length" && x.value === "20");
  check("alias: a line-form value reads the declaration above", unitOf(twenty) === "m");
  check("alias: nothing above, no unit", unitOf(named("width", KIND.DEFAULT)) === null);
  const five = nodes.find((x) => x.name === "length" && x.value === "5");
  check("alias: its own alias wins", unitOf(five) === "ft");
}
// --- 3b. an alias without brackets: the trailing words that name a Concept --------
{
  const text = [
    ...UNITS,
    "Integer",
    "Part",
    "    length km: 5",
    "    trip duration: 2",
    "    age integer: 4",
    "    length m: 7",
    "    time minutes: 3",
    "    distance: 9",
    "    Part|width km|depth",
    "    Bolt|3       |4",
  ].join("\n");
  none(); // the file's own unit Concepts are enough
  const { nodes, errors } = lint(text, "T");
  const valued = (n) => nodes.find((x) => x.name === n && x.kind === KIND.DEFAULT);
  check("bare alias: the parser needs nothing new, and the name stays as written",
    !errors.length && valued("length km") && valued("length km").alias === null, errors.map((e) => e.message));
  check("bare alias: trailing words naming a unit Concept are the unit, as '(km)' would be",
    unitOf(valued("length km")) === "km" && unitOf(valued("trip duration")) === "duration");
  check("bare alias: so in a table's header", unitOf(nodes.find((x) => x.name === "width km" && x.kind === KIND.ATTRIBUTE)) === "km");
  check("bare alias: words naming a Concept that is no unit type the attribute and give no unit",
    unitOf(valued("age integer")) === null);
  check("bare alias: a format's mark or a plural names no Concept, so it is no alias",
    unitOf(valued("length m")) === null && unitOf(valued("time minutes")) === null);
  check("bare alias: one word has no trailing words", unitOf(valued("distance")) === null);
  // another file's unit Concept, by its name or alias: as the editor links it
  all();
  const elsewhere = lint(["Part", "    length km: 5", "    run time min: 3"].join("\n"), "T");
  const by = (n) => elsewhere.nodes.find((x) => x.name === n);
  check("bare alias: a unit another file of the repository writes", unitOf(by("length km")) === "km" && unitOf(by("run time min")) === "min");
  // a result on a line is written in its unit, by the unit's format; a table's
  // cell holds the number alone, in the unit its header names
  const line = (unit) => python.resultOf({ kind: "value", unit, value: "" }, { kind: "number", text: "1200", unit }).text;
  const cell = (unit) => python.resultOf({ kind: "cell", unit, value: "" }, { kind: "number", text: "1200", unit }).text;
  check("format: a result on a line keeps its unit, by its format or its word",
    line("km") === "1,200 km" && line("CHF") === "CHF 1,200" && line("%") === "1,200%", [line("km"), line("CHF"), line("%")]);
  check("format: a cell in its column's unit holds the number alone", cell("km") === "1,200" && cell("CHF") === "1,200");
  none();
}
{
  none();
  const own = lint(["Hour", "    - Morning", "Slot|start (hour)", "A|Morning"].join("\n"), "T");
  check("alias: a Concept that is no unit types the column, and is no unit", unitOf(own.nodes.find((n) => n.name === "start" && n.kind === KIND.DEFAULT)) === null);
  const undeclared = lint(["Trip|distance (km)", "A|120"].join("\n"), "T");
  check("alias: a word no Concept answers to is no unit until one does", unitOf(undeclared.nodes.find((n) => n.name === "distance" && n.kind === KIND.DEFAULT)) === null);
  all();
  check("alias: another file's unit is a unit here once the repository's are handed over",
    unitOf(lint(["Trip|distance (km)", "A|120"].join("\n"), "T").nodes.find((n) => n.name === "distance" && n.kind === KIND.DEFAULT)) === "km"
    && unitNamed("km", undeclared.root) === "km" && unitNamed("nonsense", undeclared.root) === null);
}

// --- 4. reading and writing a number -----------------------------------------------
all();
check("define: a unit answers to its name, its alias and its format's mark, case aside, one or many",
  ["Kilometre", "kilometres", "km", "KM", "Length", "m", "CHF", "Rp", "rappen", "°F", "R"].every((w) => units.known(w) && units.known(w).own), ["Kilometre", "kilometres", "km", "KM", "Length", "m", "CHF", "Rp", "rappen", "°F", "R"].filter((w) => !units.known(w)));
check("define: a name of several words is written by its alias", units.known("PD").name === "Person Day" && units.wordsOf("Person Day") === null);
check("define: the marks in front of a number, longest first", JSON.stringify(units.prefixes()) === JSON.stringify(["CHF", "R"]));
check("withUnit: a plain number takes the column's", table.withUnit("120", "km") === "120 km" && table.withUnit("100", "$") === "$100" && table.withUnit("30", "%") === "30%" && table.withUnit("-5", "$") === "-$5" && table.withUnit("10", "$/kg") === "$10/kg" && table.withUnit("(5)", "$") === "($5)");
check("withUnit: a Concept's format is how a value typed by it is written", table.withUnit("5", "length") === "5 m" && table.withUnit("5", "Money") === "CHF 5" && table.withUnit("1204", "Rand") === "R1204", [table.withUnit("5", "length"), table.withUnit("5", "Money"), table.withUnit("1204", "Rand")]);
check("withUnit: with no format a value keeps the word it is written with, or the unit's own where that is several",
  table.withUnit("5", "Rappen") === "5 Rappen" && table.withUnit("5", "Rp") === "5 Rp" && table.withUnit("5", "Person Day") === "5 PD", [table.withUnit("5", "Rappen"), table.withUnit("5", "Person Day")]);
check("withUnit: its own unit, or no number, stays", table.withUnit("75 mi", "km") === "75 mi" && table.withUnit("n/a", "km") === "n/a" && table.withUnit("", "km") === "" && table.withUnit("5", null) === "5");
check("write: in the unit sent", table.formatNumberText("70000", "$100", "$") === "$70,000" && table.formatNumberText("60", "", "km/h") === "60 km/h" && table.formatNumberText("70", "", "%") === "70%" && table.formatNumberText("10", "", "$/kg") === "$10/kg");
check("write: any currency sign stands in front", table.formatNumberText("1500", "", "₹") === "₹1,500" && table.formatNumberText("-5", "", "₩") === "-₩5");
check("write: no unit sent is no unit", table.formatNumberText("5", "3 km", "") === "5");
check("write: nothing said, the cell's stands", table.formatNumberText("1500", "$9") === "$1,500" && table.formatNumberText("5", "3 km") === "5 km");
check("write: a negative, and a cell that brackets one", table.formatNumberText("-5", "", "$") === "-$5" && table.formatNumberText("-1000", "(500)", "") === "(1,000)" && table.formatNumberText("1000", "(500)", "") === "1,000");
check("write: as the format says", table.formatNumberText("1200.5", "", "CHF") === "CHF 1,200.5" && table.formatNumberText("1204", "", "R") === "R1,204" && table.formatNumberText("1200", "CHF 5") === "CHF 1,200", [table.formatNumberText("1200.5", "", "CHF"), table.formatNumberText("1204", "", "R")]);
check("short: a unit stays behind", table.shortNumber("3.3333333333333335 km/h") === "3.3̅ km/h" && table.shortNumber("0.30000000000000004 km") === "0.3 km" && table.shortNumber("33.33333333333333%") === "33.3̅%");
check("short: a currency stays in front, brackets around", table.shortNumber("€0.363466") === "€0.363..." && table.shortNumber("R1,234.56789") === "R1,234.567..." && table.shortNumber("(0.3333333333333333)") === "(0.3̅)" && /^CHF 0\.3/.test(table.shortNumber("CHF 0.3333333333")));
check("short: nothing to shorten, nothing replaced", table.shortNumber("120 km") === null && table.shortNumber("3 Main Street") === null && table.shortNumber("0.5%") === null);
check("value: currencies, brackets and units have a number", table.numericValue("€1,200") === 1200 && table.numericValue("₹1,200") === 1200 && table.numericValue("R1,204") === 1204 && table.numericValue("CHF 1,200") === 1200 && table.numericValue("-CHF 5") === -5 && table.numericValue("(1,000)") === -1000 && table.numericValue("120 km") === 120 && isNaN(table.numericValue("Rabbit")));
check("form: what a cell says", table.writtenForm("$10/kg").unit === "$/kg" && table.writtenForm("30%").unit === "%" && table.writtenForm("120 km").unit === "km" && table.writtenForm("CHF 1,200").unit === "CHF" && table.writtenForm("120 Rp").unit === "Rp" && table.writtenForm("5").number && !table.writtenForm("n/a").number && !table.writtenForm("2026-01-31").number && !table.writtenForm("12 Monkeys and").number);
check("form: a word no Concept answers to is still its number's unit, a space from it", table.writtenForm("46 clients").unit === "clients" && table.writtenForm("46 clients").number && !table.writtenForm("46clients").number && table.writtenForm("5km").number);
units.defineUnits(LIST.map((u) => (u.name === "Money" ? { ...u, format: "CHF #.00" } : u)));
check("write: .00 fixes the decimals", table.formatNumberText("1200.5", "", "CHF") === "CHF 1,200.50" && table.formatNumberText("3", "", "CHF") === "CHF 3.00", [table.formatNumberText("1200.5", "", "CHF"), table.formatNumberText("3", "", "CHF")]);
all();
{
  const before = units.unitsGeneration();
  units.defineUnits(LIST.map((u) => ({ ...u })));
  check("define: the same units handed again rebuild nothing", units.unitsGeneration() === before);
}
check("describe: what one is worth in the first of its kind", units.describe("km") === "Length ▸ Kilometre (km). 1 km = 1000 m.", units.describe("km"));
check("describe: an offset", units.describe("°F") === "Temperature ▸ Fahrenheit (°F). °C = °F × 5/9 + -160/9.", units.describe("°F"));
check("describe: a natural-log scale", units.describe("Np") === "Power ▸ Neper (Np). A natural-log scale: W = 1 × e^(2 × Np).", units.describe("Np"));
check("describe: the first, and the notation", /the first of its kind/.test(units.describe("Length")) && /per hundred/.test(units.describe("%")) && /currency sign \$/.test(units.describe("$")));

// --- 5. literals in formulas ---------------------------------------------------------
{
  const lit = (s, refs) => python.quantityLiterals(s, refs).map((q) => s.slice(q.start, q.start + q.length));
  const same = (s, want, refs) => check(`literal: ${s}`, JSON.stringify(lit(s, refs)) === JSON.stringify(want), lit(s, refs));
  same("5 km", ["5 km"]);
  same("$5,000", ["$5,000"]);
  same("₹5,000", ["₹5,000"]);
  same("(1-30%)*2", ["30%"]);
  same("R500+1", ["R500"]);
  same("$5/kg*2", ["$5/kg"]);
  same("1,000 km", ["1,000 km"]);
  same("5 km/h", ["5 km/h"]);
  same("5 km / rate", ["5 km"]);
  same("[5 km, 6 km]", ["5 km", "6 km"]);
  same("3 m²", ["3 m²"]);
  same("20 °C", ["20 °C"]);
  same("7 % 3", []);
  same("7%3", []);
  same("5 if x else 6", []);
  same("f(1,000)", []);
  same("\"5 km\"", []);
  same("1e5", []);
  same("0x10", []);
  same("x.R5", []);
  same("2 # 5 km", []);
  check("literal: a reference is skipped", JSON.stringify(lit("@a + 5 km", [{ start: 0, length: 2 }])) === JSON.stringify(["5 km"]));
  check("literal: a mark of the repository's own, a space from its number or glued",
    JSON.stringify(lit("@a + CHF 5")) === JSON.stringify(["CHF 5"]) && JSON.stringify(lit("CHF1,200.50*2")) === JSON.stringify(["CHF1,200.50"]) && JSON.stringify(lit("CHF 5/PD")) === JSON.stringify(["CHF 5/PD"]), [lit("@a + CHF 5"), lit("CHF1,200.50*2"), lit("CHF 5/PD")]);
  check("literal: never the end of a name, nor a name itself", JSON.stringify(lit("xCHF 5")) === "[]" && JSON.stringify(lit("x.CHF 5")) === "[]" && JSON.stringify(lit("CHF5x")) === "[]" && JSON.stringify(lit("CHF * 5")) === "[]", [lit("xCHF 5"), lit("x.CHF 5"), lit("CHF5x"), lit("CHF * 5")]);
  none();
  check("literal: R in front of a number is a name until a Concept writes it", JSON.stringify(lit("R500+1")) === "[]", lit("R500+1"));
  all();
}
check("bound: a number with its unit reads as a bound", ["500 km", "$5,000", "30%", "40 km/h", "CHF 500", "@cap - CHF 5"].every(readsAsExpression) && !readsAsExpression("none noted") && !readsAsExpression("18 years old") && !readsAsExpression("CHF francs") && !readsAsExpression("x CHF 5"));

// --- 6. the CSV mirror ----------------------------------------------------------------
{
  const text = ["Trip|distance (km)|price ($)|note", "A   |120          |5        |x", "B   |75 mi        |6        |y"].join("\n");
  const { root, nodes } = lint(text, "T");
  const grid = derive.mirrorGrids(root, nodes).find((g) => g.name === "Trip");
  check("csv: the heading says the unit, the cells stay plain numbers",
    JSON.stringify(grid.header) === JSON.stringify(["Trip", "distance (km)", "price ($)", "note"])
    && JSON.stringify(grid.rows[0]) === JSON.stringify(["A", "120", "5", "x"]) && grid.rows[1][1] === "75 mi", grid);
  const aot = [grid.header, ...grid.rows];
  check("csv: says the same to itself", csvsync.saysTheSame(aot.map((r) => r.slice()), aot));
  const edited = [["Trip", "distance", "price ($)", "note"], ["A", "130", "5", "x"], ["B", "75 mi", "6", "y"]];
  const plan = csvsync.csvOverrides(edited, aot);
  check("csv: a column is its name, whatever its heading kept", plan.fold && plan.fold[0].includes("distance (km)") && plan.fold.some((r) => r[0] === "A" && r.includes("130")), plan);
  const ops = derive.updateScope(text.split("\n"), root, nodes, grid.node, plan.fold[0], plan.fold.slice(1), "T", {});
  const block = ops.find((o) => o.type === "block");
  check("csv: folded back, the cell is the number and the header keeps the unit", block && block.block.join("\n").includes("|130") && block.block[0].includes("distance (km)"), ops);
  check("csv: a spreadsheet's 15 digits are the same number, percent or currency", csvsync.saysTheSame([["T", "a"], ["x", "€0.333333333333333"]], [["T", "a"], ["x", "€0.3333333333333333"]]));
}

// --- 7. the flip keeps it ---------------------------------------------------------------
{
  const text = ["Trip|distance (km)", "A   |120", "B   |7"].join("\n");
  const { root, nodes } = lint(text, "T");
  const trip = nodes.find((n) => n.name === "Trip");
  const flipped = derive.flipForm(text.split("\n"), trip, "T");
  const lines = flipped.block.join("\n");
  check("flip: to lines, the alias on the declaration and each value", /distance \(km\)/.test(lines), lines);
  const again = lint(lines, "T");
  const values = again.nodes.filter((n) => n.name === "distance" && n.kind === KIND.DEFAULT);
  check("flip: and each value still in km", values.length === 2 && values.every((v) => unitOf(v) === "km"), values.map((v) => v.alias));
}

// --- 8. what the linter holds a unit to --------------------------------------------------
{
  const errorsOf = (...lines) => lint(lines.join("\n"), "T").errors.map((e) => e.message);
  const bad = errorsOf("Money", "    format: CHF", "    factor: ten", "    Cent", "        factor: 0", "        offset: lots", "        exponent: 0");
  check("lint: a factor that is no number is an error, and says so",
    bad.some((m) => /^write the factor as a plain number, as in 'factor: 1000' or 'factor: 5\/9' — the factor of 'Money' is 'ten'/.test(m)), bad);
  check("lint: so is an offset", bad.some((m) => /^write the offset as a plain number, as in 'offset: -32' or 'offset: 5\/9' — the offset of 'Cent' is 'lots'/.test(m)), bad);
  check("lint: a factor or an exponent of 0 is worth nothing",
    bad.some((m) => /^write what one 'Cent' is worth, or drop the line — a factor of 0/.test(m)) && bad.some((m) => /^write the scale's rate, or drop the line — an exponent of 0/.test(m)), bad);
  check("lint: a unit's format with no # is an error, and says so",
    bad.some((m) => /^put a '#' where the number goes, as in 'CHF #' or '# km' — the format of 'Money' is 'CHF'/.test(m)), bad);
  check("lint: a format with no # on a Concept that is no unit is its own business",
    errorsOf("Document", "    format: PDF", "    - Report").length === 0, errorsOf("Document", "    format: PDF", "    - Report"));
  check("lint: a factor may be whole, grouped, a fraction, a decimal or below zero",
    errorsOf("Money", "    format: CHF #", "    Rappen (Rp)", "        factor: 0.01", "    Grand", "        factor: 1,000", "    Half", "        factor: 1/2", "    Debt", "        factor: -1").length === 0,
    errorsOf("Money", "    format: CHF #", "    Rappen (Rp)", "        factor: 0.01", "    Grand", "        factor: 1,000", "    Half", "        factor: 1/2", "    Debt", "        factor: -1"));
  const spaced = errorsOf("Effort", "    format: # FTE days", "    Person Day", "        factor: 1/220", "    Week (wk)", "        factor: 1/44");
  check("lint: a unit answers to one word, or no value could name it",
    spaced.some((m) => /^give it a one-word alias, as in 'Person Day \(pd\)' — a value's unit is the one word after its number, so '5 Person Day' would read as text$/.test(m)), spaced);
  check("lint: and so is the mark its format writes behind the number",
    spaced.some((m) => /^write the mark behind the number as one word, as in '# FTEdays' — /.test(m)) && spaced.length === 2, spaced);
  const twice = lint(["Length", "    format: # m", "    Kilometre (km)", "        factor: 1000", "Duration", "    format: # h", "    Minute (M)", "        factor: 1/60"].join("\n"), "T").errors;
  check("lint: two units answering to one word, case aside, is an error with a place to go",
    twice.length === 1 && /^rename one, or give it another alias — 'Minute' and 'Length' both answer to 'm'/.test(twice[0].message) && twice[0].related[0].line === 1, twice.map((e) => e.message));
  const lone = lint(["Length", "    format: # m", "    Kilometre (km)", "        factor: 1000", "Animal", "    Dog", "        - Rex"].join("\n"), "T");
  check("lint: a first with one unit under it divides in two, itself and that one; any other lone subtype is told",
    !lone.warnings.some((w) => w.loneSubtype && w.loneSubtype.concept === "Length") && lone.warnings.some((w) => w.loneSubtype && w.loneSubtype.concept === "Animal"), lone.warnings.map((w) => w.message));

  check("format: # is the number, the text around it how it is written",
    JSON.stringify(units.parseFormat("CHF #", "CHF")) === JSON.stringify({ prefix: "CHF", prefixSpace: true, suffix: "", suffixSpace: false, decimals: null })
    && JSON.stringify(units.parseFormat("R#.00", "R")) === JSON.stringify({ prefix: "R", prefixSpace: false, suffix: "", suffixSpace: false, decimals: 2 })
    && JSON.stringify(units.parseFormat("#x", "x")) === JSON.stringify({ prefix: "", prefixSpace: false, suffix: "x", suffixSpace: false, decimals: null }));
  check("format: none is the number and the unit's word", JSON.stringify(units.parseFormat("", "FTE")) === JSON.stringify({ prefix: "", prefixSpace: false, suffix: "FTE", suffixSpace: true, decimals: null }));

  none();
  check("define: none handed back, none left", units.known("Rappen") === null && units.known("km") === null && isNaN(table.numericValue("CHF 1,200")) && !units.isUnit("FTE") && !readsAsExpression("CHF 500"));
  // the command line reads every file's before it judges any, as the editor does
  const defined = gates.defineUnitsFrom([{ text: "Notes\n    - A", rootName: "Notes" }, { text: UNITS.join("\n"), rootName: "Units" }]);
  const km = defined.find((u) => u.name === "km");
  check("define: the command line reads them off every file", defined.length === LIST.length && units.known("Rappen").kind === "Money"
    && km && km.kind === "length" && km.factor === "1000" && km.offset === "0" && km.exponent === "" && km.words.includes("kilometre") && km.words.includes("km") && km.first === false, km);
  none();
}

// --- 9. the formula engine --------------------------------------------------------------
function pythonHere() {
  const interpreter = (process.platform === "win32" ? ["python"] : ["python3", "python"]).find((p) => {
    const r = spawnSync(p, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8", timeout: 15000 });
    return r.status === 0 && String(r.stdout).trim() === "3";
  });
  if (!interpreter) return null;
  const pandas = spawnSync(interpreter, ["-c", "import pandas"], { encoding: "utf8", timeout: 60000 }).status === 0;
  return { interpreter, pandas };
}

// A whole file, calculated as the editor and check.js do: every result by address,
// { text } as it would be written or { error } in plain words.
async function calc(session, rootName, text) {
  const lines = text.split("\n");
  const { root, nodes, errors } = lint(text, rootName);
  if (errors.length) return { lintErrors: errors.map((e) => e.message) };
  const hosts = python.calcHosts(nodes, lines, rootName);
  const registry = table.mergeRegistries(derive.conceptRegistry(root, nodes));
  const ctx = { lines, registry, rootName, index: python.hostIndex(hosts, undefined, nodes, lines) };
  const resolved = new Map(hosts.map((h) => {
    try { return [h.address, python.resolveHost(h, ctx)]; }
    catch (e) { return [h.address, { code: "", targets: [], deps: [], errors: [e.message] }]; }
  }));
  const { order } = python.orderDerivations(hosts, (a) => (resolved.get(a) || { deps: [] }).deps);
  await session.request({ op: "reset" });
  // the repository's units go with every open, as the editor sends them
  await session.request({ op: "open", root: rootName, aotFiles: os.tmpdir(), tree: python.treeOf(root), sidecar: null, sidecarMtime: null, units: units.definedUnits() });
  const out = new Map();
  for (const a of order) {
    const h = hosts.find((x) => x.address === a);
    const r = resolved.get(a);
    if (r.errors.length) { out.set(a, { error: r.errors[0] }); continue; }
    const item = python.evalItem(h, r, r.targets.map((_, k) => k));
    try {
      const answer = await session.request(Object.assign({ op: "eval", targets: r.targets }, item));
      out.set(a, answer.many ? {} : python.resultOf(h, answer.result, 120));
    } catch (e) { out.set(a, { error: python.plainError(e.message) }); }
  }
  const items = python.checkItems(python.constraintChecks(nodes, lines), ctx);
  const asked = items.filter((p) => p.item);
  const answers = asked.length ? (await session.request({ op: "checks", items: asked.map((p) => p.item) })).results : [];
  return { out, rules: asked.map((p, k) => ({ value: p.check.value, ...answers[k] })) };
}

async function engine({ interpreter, pandas }) {
  const session = new python.Session(spawn, { python: interpreter, runtime: path.join(__dirname, "..", "src", "aot_runtime.py"), cwd: os.tmpdir(), timeoutMs: 60000 }).start();
  await session.request({ op: "hello" });
  // one value with a formula, the result as the cell would write it
  const run = async (formula, extra = [], cell = "") => {
    const text = ["Case", ...extra.map((l) => `    ${l}`), `    x: ${cell ? `${cell} ` : ""}=${formula}`].join("\n");
    const r = await calc(session, "T", text);
    if (r.lintErrors) return { error: r.lintErrors[0] };
    return r.out.get("@Case@x") || { error: "no result" };
  };
  const gives = async (name, formula, want, extra, cell) => {
    const r = await run(formula, extra, cell);
    check(name, want instanceof RegExp ? want.test(r.text || "") : r.text === want, r);
  };
  const fails = async (name, formula, re, extra, cell) => {
    const r = await run(formula, extra, cell);
    check(name, !!r.error && re.test(r.error), r);
  };
  const P = ["price: $100,000", "discount: 30%", "rate: 15%", "euro: €20,000"];

  // --- with no unit written anywhere: the notation, and words as their own units
  none();
  await gives("number: 30% reads as 0.3", "@discount", "0.3", P);
  await gives("number: a % cell shows a share as a percent", "@discount+0.05", "35%", P, "1%");
  await gives("number: $100,000 less 30%", "@price*(1-@discount)", "$70,000", P);
  await gives("number: €20,000 less 15%", "@euro*(1-@rate)", "€17,000", P);
  await gives("number: £5", "@a*2", "£10", ["a: £5"]);
  await gives("number: ¥5", "@a*2", "¥10", ["a: ¥5"]);
  await gives("number: any currency sign is its number's unit", "@a*2", "₹2,408", ["a: ₹1,204"]);
  await gives("number: (1,000) is negative", "@a+1", "-999", ["a: (1,000)"]);
  await gives("number: ($1,000) is negative", "@a*2", "-$2,000", ["a: ($1,000)"]);
  await gives("number: a cell bracketing a negative stays bracketed", "@a*2", "(2,000)", ["a: (1,000)"], "(5)");
  await fails("text: n/a × 2 is an error", "@a*2", /'n\/a' is text, so it can't be multiplied/, ["a: n/a"]);
  await fails("text: 2 × n/a is an error", "2*@a", /'n\/a' is text/, ["a: n/a"]);
  await fails("text: 1.2M stays text, and says so", "@a*2", /'1\.2M' is text/, ["a: 1.2M"]);
  await fails("text: 1.204,50 stays text", "@a*2", /is text/, ["a: 1.204,50"]);
  await fails("text: 15/01/2026 stays text", "@a*2", /is text/, ["a: 15/01/2026"]);
  await fails("text: 1.2M + 450k does not join into one", "@a+@b", /write them as plain numbers/, ["a: 1.2M", "b: 450k"]);
  await fails("text: R1,204 is text until a Concept writes R", "@a*2", /is text/, ["a: R1,204"]);
  await gives("text: words still join", "@a+\" \"+@b", "Ada Lovelace", ["a: Ada", "b: Lovelace"]);
  await gives("unit: 120 km / 2 h, with nothing written", "@d/@t", "60 km/h", ["d: 120 km", "t: 2 h"]);
  await gives("unit: 5 m × 3 m is m², with nothing written", "@a*@b", "15 m²", ["a: 5 m", "b: 3 m"]);
  await gives("unit: 46 clients needs no setup", "@a+@b", "47 clients", ["a: 46 clients", "b: 1 client"]);
  await gives("unit: $10/kg × 3 kg", "@p*@q", "$30", ["p: $10/kg", "q: 3 kg"]);
  await gives("unit: 3 m² is a square metre", "@a/1", "3 m²", ["a: 3 m²"]);
  await gives("unit: a price per client", "@a/@b", "$25/client", ["a: $100", "b: 4 clients"]);
  await fails("unit: 5 km + 500 m converts to nothing until a Concept says what they are worth", "@a+@b", /don't convert into each other/, ["a: 5 km", "b: 500 m"]);
  await fails("unit: $100 + 5 says write the unit", "@a+5", /write the unit on 5, as in \$5/, ["a: $100"]);
  await fails("unit: 5 km > 3 says write the unit", "@a>3", /write the unit on 3, as in 3 km/, ["a: 5 km"]);
  await fails("unit: $100,000 less 30% written wrong is caught", "@price-@discount", /write the unit/, P);
  await gives("unit: 0 is always allowed", "@a+0", "$100", ["a: $100"]);
  await gives("unit: 0 compares", "@a>0", "Yes", ["a: $100"]);
  await fails("unit: $5 + €5", "@a+@b", /don't convert into each other/, ["a: $5", "b: €5"]);
  await fails("unit: 3 kg + 2 km", "@a+@b", /don't convert into each other/, ["a: 3 kg", "b: 2 km"]);
  await fails("unit: months don't convert to days", "@a.to(\"days\")", /don't convert/, ["a: 6 months"]);
  await gives("date: it moves by days", "@d + 30 days", "2026-03-02", ["d: 2026-01-31"]);
  await gives("date: and by weeks and hours", "@d + 2 weeks - 24 hours", /^2026-02-13/, ["d: 2026-01-31"]);
  await fails("date: a length is no time to move one by", "@d + 3 km", /isn't a length of time a date can move by/, ["d: 2026-01-31"]);
  await gives("unit: 12 Monkeys still reads as text", "@a.upper()", "12 MONKEYS", ["a: 12 Monkeys"]);
  await gives("unit: a code like R100 still compares as text", "@a == \"R100\"", "Yes", ["a: R100"]);
  await fails("unit: float() wants .value", "float(@a)", /use \.value/, ["a: 5 km"]);
  await fails("unit: math.sqrt wants .value", "math.sqrt(@a)", /use \.value/, ["a: 4 m"]);
  await gives("unit: .value is the plain number", "@a.value+1", "6", ["a: 5 km"]);
  await gives("literal: =@price + $5,000", "@price + $5,000", "$105,000", P);
  await gives("literal: =@d + 5 km", "@d + 5 km", "125 km", ["d: 120 km"]);
  await gives("literal: =@price*30%", "@price*30%", "$30,000", P);
  await gives("literal: 7 % 3 stays remainder", "7 % 3", "1");
  await gives("cell: a plain number takes the cell's unit", "@a*2", "$10", ["a: 5"], "$1");
  await gives("cell: a word waiting for its value names nothing", "@a*2", "10", ["a: 5"], "pending");
  await gives("cell: spelled as the cell spells it", "@a*2", "4 kilometres", ["a: 2 kilometres"], "1 kilometres");

  // --- with the repository's units: each a Concept, converting through its first
  all();
  await gives("convert: 5 km + 500 m", "@a+@b", "5.5 km", ["a: 5 km", "b: 500 m"]);
  await gives("convert: in the first one's unit, either way round", "@b+@a", "5,500 m", ["a: 5 km", "b: 500 m"]);
  await gives("convert: same kind divides to a plain number", "@a/@b", "10", ["a: 10 km", "b: 1000 m"]);
  await gives("convert: glued, for a unit a Concept writes", "@d/@t", "60 km/h", ["d: 120km", "t: 2h"]);
  await gives("convert: by name, by alias, one or many", "@a+@b+@c", "3 km", ["a: 1 km", "b: 1 Kilometre", "c: 1 kilometres"]);
  await gives("convert: .to()", "@a.to(\"mi\")", /^6\.2137119\d* mi$/, ["a: 10 km"]);
  await gives("convert: aot.quantity", "aot.quantity(5, \"km\")+aot.quantity(\"500 m\")", "5.5 km");
  await gives("convert: a fraction is exact", "@a+@b", "1.5 h", ["a: 1 h", "b: 30 min"]);
  await fails("convert: two kinds still don't", "@a+@b", /don't convert into each other/, ["a: 3 km", "b: 2 h"]);
  await gives("convert: inside a compound, km/h to mi/h", "@d/@t", "74.56454306848008 mi/h", ["d: 120 km", "t: 1 h"], "1 mi/h");
  await fails("cell: a wrong kind is an error", "@d", /the formula gives km, and this cell says h/, ["d: 120 km"], "5 h");
  await gives("cell: a number's old unit converts the result", "@d", "120,000 m", ["d: 120 km"], "5 m");
  await gives("cell: glued stays glued", "@a*2", "4km", ["a: 2 km"], "1km");
  {
    const spans = lint(["Day", "    Fortnight", "        factor: 14"].join("\n"), "T");
    units.defineUnits(unitsFromTree(spans.root, spans.nodes));
    await gives("date: a unit written under one of the date words moves a date too", "@d + 1 fortnight", "2026-02-14", ["d: 2026-01-31"]);
    all();
  }
  // a currency of the repository's own
  await gives("own: CHF 10 + 50 Rp, in the first one's unit", "@a+@b", "CHF 10.5", ["a: CHF 10", "b: 50 Rp"]);
  await gives("own: and the other way round", "@b+@a", "1,050 Rp", ["a: CHF 10", "b: 50 Rp"]);
  await gives("own: R1,204 once a Concept writes R", "@a*2", "R2,408", ["a: R1,204"]);
  await gives("own: a kind converts within itself", "@a+@b", "3 FTE", ["a: 2 FTE", "b: 220 PD"]);
  await fails("own: it converts to no currency sign", "@a+@b", /don't convert into each other/, ["a: CHF 10", "b: $5"]);
  await gives("own: a literal in a formula reads by the format too", "@a + CHF 5", "CHF 15", ["a: CHF 10"]);
  await gives("own: a word no Concept answers to still adds to itself", "@a+@b", "7 seats", ["a: 5 seats", "b: 2 seats"]);
  // an offset: first = value × factor + offset
  await gives("offset: 212 °F is 100 °C", "@a.to(\"°C\")", "100 °C", ["a: 212 °F"]);
  await gives("offset: and back", "@a.to(\"°F\")", "212 °F", ["a: 100 °C"]);
  await gives("offset: with no factor stated, 0 K", "@a.to(\"°C\")", "-273.15 °C", ["a: 0 K"]);
  await gives("offset: between two units that both have one", "@a.to(\"K\")", "273.15 K", ["a: 32 °F"]);
  await gives("offset: compared across the scale", "@a > @b", "Yes", ["a: 30 °C", "b: 80 °F"]);
  await gives("offset: the cell's unit converts the result", "@a", "100 °C", ["a: 212 °F"], "1 °C");
  await gives("offset: in a compound it converts with nothing, and is kept as written", "@a/@b", "5 °F/h", ["a: 10 °F", "b: 2 h"]);
  // an exponent: first = factor × e^(exponent × value) + offset
  await gives("log: 1 Np is e² W", "@a.to(\"W\")", /^7\.38905609893\d* W$/, ["a: 1 Np"]);
  await gives("log: and back", "round(@a.to(\"Np\").value, 9)", "1", ["a: 7.38905609893065 W"]);
  await gives("log: 3 Np + 2 Np is 5 Np, which multiplies the watts", "@a+@b", "5 Np", ["a: 3 Np", "b: 2 Np"]);
  await fails("log: 3 Np + 5 W is refused, since adding means two things there", "@a+@b", /convert one of them first, with \.to\(\.\.\.\) — 3 Np and 5 W can't be added: one is on a log scale/, ["a: 3 Np", "b: 5 W"]);
  await gives("log: comparing converts, the scale only ever rising", "@a > @b", "Yes", ["a: 1 Np", "b: 5 W"]);
  await fails("log: zero has no place on a log scale", "@a.to(\"Np\")", /0 W has no place on the Np scale/, ["a: 0 W"]);
  await gives("log: in a compound it is kept as written", "@a/@b", "1.5 Np/km", ["a: 3 Np", "b: 2 km"]);

  // a column in its unit
  {
    const text = [
      ...UNITS,
      "Trip|distance (km)|time (h)|speed (km/h) =@distance/@time|total (km)",
      "A   |120          |1.5     |                             |=@distance+5 km",
      "B   |75 mi        |1       |                             |",
      "",
      "Summary",
      "    all: =@Trip@distance.sum()",
      "Bill|price (CHF)|net (Rappen) =@price|wide (length)",
      "X   |120        |                    |5",
      "Read",
      "    wide: =@Bill@wide@X + 1 km",
    ].join("\n");
    const r = await calc(session, "T", text);
    check("column: a plain number is in its alias's unit", (r.out.get("@Trip@speed@A") || {}).text === "80", r.lintErrors || r.out.get("@Trip@speed@A"));
    check("column: a cell's own unit wins and is converted", (r.out.get("@Trip@speed@B") || {}).text === "120.7008", r.out && r.out.get("@Trip@speed@B"));
    check("column: a result in the column's unit is the number alone", (r.out.get("@Trip@total@A") || {}).text === "125", r.out && r.out.get("@Trip@total@A"));
    check("column: a whole column keeps its unit", /^240\.7008[0-9]* km$/.test((r.out.get("@Summary@all") || {}).text || "") || !pandas, r.out && r.out.get("@Summary@all"));
    check("column: an alias naming the format's mark, and a result converted into the column's", (r.out.get("@Bill@net@X") || {}).text === "12,000", r.out && r.out.get("@Bill@net@X"));
    check("column: typed by the Concept, a plain number is written and read by its format", (r.out.get("@Read@wide") || {}).text === "1,005 m", r.out && r.out.get("@Read@wide"));
  }
  {
    const text = [...UNITS, "Trip", "    distance (km) <=500", "    discount (%) <=35", "    - A", "        distance: 120", "        discount: 30", "    - B", "        distance: 600", "        discount: 40"].join("\n");
    const r = await calc(session, "T", text);
    const verdict = (v) => r.rules.find((x) => x.value === v);
    check("rule: a number written straight is in the column's unit", verdict("120").ok && verdict("120").holds && verdict("600").ok && !verdict("600").holds, r.rules);
    check("rule: and a percent column's in percent", verdict("30").holds && !verdict("40").holds, r.rules);
  }
  {
    const r = await calc(session, "T", ["Trip", "    distance <=500", "    - A", "        distance: 120 km"].join("\n"));
    check("rule: a plain bound over a unit says write the unit", r.rules[0].ok === false && /write the unit on 500/.test(r.rules[0].error), r.rules);
    const with_unit = await calc(session, "T", ["Trip", "    distance <=500 km", "    - A", "        distance: 120 km", "    - B", "        distance: 600 km"].join("\n"));
    check("rule: a bound with its unit", with_unit.rules[0].holds === true && with_unit.rules[1].holds === false, with_unit.rules);
    const conv = await calc(session, "T", ["Trip", "    distance <=500 km", "    - A", "        distance: 400 mi"].join("\n"));
    check("rule: converted before it is held", conv.rules[0].holds === false, conv.rules);
    const cap = await calc(session, "T", ["Cap", "    price <=CHF 500", "    - Low", "        price: CHF 400", "    - High", "        price: CHF 600"].join("\n"));
    const held = (v) => cap.rules.find((x) => x.value === v);
    check("rule: a bound in the repository's unit", held("CHF 400") && held("CHF 400").holds === true && held("CHF 600") && held("CHF 600").holds === false, cap.rules);
  }

  // roll-ups and inheritance
  {
    const text = [
      "Deal",
      "    limit: 100",
      "    net",
      "    - Direct",
      "        net: 5",
      "    Enterprise Deal",
      "        - Acme",
      "            net: 70000",
      "        Big Deal",
      "            - Mega",
      "                net: 17000",
      "                price: 5",
      "                over: =@price>@limit",
      "Summary",
      "    total: =@Deal@net.sum()",
      "    rows: =len(@Deal)",
      "    own: =@Big Deal@net.sum()",
      "    kinds: =sorted(set(@Deal[\"kind\"]))[0]",
    ].join("\n");
    const r = await calc(session, "T", text);
    if (pandas) {
      check("rollup: @Deal@net counts every kind's rows, not 5", r.out.get("@Summary@total").text === "87,005", r.out.get("@Summary@total"));
      check("rollup: @Deal has them all", r.out.get("@Summary@rows").text === "3", r.out.get("@Summary@rows"));
      check("rollup: a kind's own stays its own", r.out.get("@Summary@own").text === "17,000", r.out.get("@Summary@own"));
      check("rollup: a kind column names each row's", r.out.get("@Summary@kinds").text === "Big Deal", r.out.get("@Summary@kinds"));
    } else console.log("SKIP rollup frames (no pandas)");
    check("inherit: a default two levels up is read", r.out.get("@Big Deal@over@Mega").text === "No", r.out.get("@Big Deal@over@Mega"));
    const longest = await calc(session, "T", ["Deal", "    discount cap: 0.2", "    Deal|discount|ok", "    Acme|0.1|=@discount cap>@discount"].join("\n"));
    check("inherit: the longest name wins across a column and a default", longest.out.get("@Deal@ok@Acme").text === "Yes", longest.out.get("@Deal@ok@Acme"));
    const nearest = await calc(session, "T", ["Deal", "    limit: 100", "    Kind", "        limit: 7", "        - A", "            x: =@limit"].join("\n"));
    check("inherit: the nearest default wins", nearest.out.get("@Kind@x@A").text === "7", nearest.out.get("@Kind@x@A"));
  }

  if (pandas) {
    const text = [
      "Trip|region|distance|price",
      "A   |x     |1 km    |$5",
      "B   |x     |2 km    |$7",
      "C   |y     |500 m   |",
      "",
      "Summary",
      "    sum: =@Trip@distance.sum()",
      "    mean: =@Trip@distance.mean()",
      "    median: =@Trip@distance.median()",
      "    min: =@Trip@distance.min()",
      "    max: =@Trip@distance.max()",
      "    std: =round(@Trip@price.std(), 3)",
      "    by region: =@Trip.groupby(\"region\")[\"distance\"].sum().iloc[0]",
      "    by mean: =@Trip.groupby(\"region\")[\"distance\"].mean().iloc[0]",
      "    double: =(@Trip@distance*2).sum()",
      "    over: =(@Trip@distance > 1 km).sum()",
      "    biggest: =@Trip@distance.idxmax()",
      "Sheet =@Trip[[\"distance\"]]",
    ].join("\n");
    const r = await calc(session, "T", text);
    const say = (a) => r.out.get(`@Summary@${a}`);
    check("pandas: .sum() keeps the unit, in the first row's", say("sum").text === "3.5 km", say("sum"));
    check("pandas: .mean() keeps the unit", say("mean").text.startsWith("1.1666") && say("mean").text.endsWith(" km"), say("mean"));
    check("pandas: .median()", say("median").text === "1 km", say("median"));
    check("pandas: .min() compares across units", say("min").text === "500 m", say("min"));
    check("pandas: .max()", say("max").text === "2 km", say("max"));
    check("pandas: .std() and round", say("std").text === "$1.414", say("std"));
    check("pandas: groupby sum", say("by region").text === "3 km", say("by region"));
    check("pandas: groupby mean", say("by mean").text === "1.5 km", say("by mean"));
    check("pandas: arithmetic on a column", say("double").text === "7 km", say("double"));
    check("pandas: a comparison with a unit", say("over").text === "1", say("over"));
    check("pandas: idxmax", say("biggest").text === "B", say("biggest"));
    const sheet = r.out.get("@Sheet");
    check("pandas: a table a formula writes carries its units", sheet.grid && sheet.grid.rows[0].includes("1 km") && sheet.grid.rows[2].includes("500 m"), sheet);
    const mixed = await calc(session, "T", ["Trip|distance", "A|1 km", "B|n/a", "Summary", "    sum: =@Trip@distance.sum()"].join("\n"));
    check("pandas: text in a column of units is an error, not a number", !!mixed.out.get("@Summary@sum").error, mixed.out.get("@Summary@sum"));
    const plain = await calc(session, "T", ["Trip|n", "A|2", "B|3", "Summary", "    cost: =(@Trip@n*$5).sum()"].join("\n"));
    check("pandas: a plain column times a unit", plain.out.get("@Summary@cost").text === "$25", plain.out.get("@Summary@cost"));
    const std = await calc(session, "T", ["Trip|r|d", "A|x|1 km", "B|x|2 km", "Summary", "    s: =@Trip.groupby(\"r\")[\"d\"].std().iloc[0]"].join("\n"));
    check("pandas: groupby std says it can't, rather than a wrong number", !!std.out.get("@Summary@s").error || /km$/.test(std.out.get("@Summary@s").text), std.out.get("@Summary@s"));
  } else console.log("SKIP pandas (not installed)");

  // none sent back, the runtime forgets them
  none();
  const plain = await calc(session, "T", ["Bill", "    a: 50 Rp", "    b: CHF 10", "    t: =@a*2", "    u: =@b"].join("\n"));
  check("define: none sent back, the runtime forgets them", (plain.out.get("@Bill@t") || {}).text === "100 Rp" && (plain.out.get("@Bill@u") || {}).text === "CHF 10", [plain.out.get("@Bill@t"), plain.out.get("@Bill@u")]);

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
