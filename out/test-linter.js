// Unit tests for the arithmetic linter (src/linter.js) and the advisory
// "hint" channel it feeds. Every exported function gets a direct test;
// the internal helpers (classify, realChildren, looksPlural, slotSignature,
// makeReport) are exercised through the public parse / verify they back.
//
// The hint sources are the three advisory streams extension.js processes:
//   godel.clashes (content)   identical-content nodes
//   armstrong.findings        derivable / equivalent attributes (FDs)
//   fca.suggest               the FCA audit (confirmed / drift / exhaustion)
//
// Plain Node script, no framework — run with: node out/test-linter.js
const {
  lint, parse, number, verify, gcd, primes, INDENT, KIND,
} = require("../src/linter");
const godel = require("../src/godel");
const armstrong = require("../src/armstrong");
const { suggest } = require("../src/fca");

const { INDIVIDUAL, DEFAULT, CONCEPT, ATTRIBUTE, MAP } = KIND;

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failures++;
}

const aot = (...lines) => lines.join("\n");
const node = (root, nodes, name) => [root, ...nodes].find((n) => n.name === name);

// A standalone report, identical in shape to the linter's internal
// makeReport(), so parse / verify can be driven in isolation from lint()
// (and its subsumption pass). This also covers makeReport's contract.
function makeReport() {
  const errors = [], warnings = [];
  return {
    errors, warnings,
    error: (line, message, extra) => errors.push({ line, message, ...extra }),
    warn: (line, message, extra) => warnings.push({ line, message, ...extra }),
  };
}

// parse + number + verify, without lint()'s subsumption pass, so a check's
// own error/warning is the only thing under test.
function lintTree(text) {
  const report = makeReport();
  const { root, nodes } = parse(text, report);
  number(root, nodes);
  verify(root, nodes, report);
  return { root, nodes, report };
}

const hasError = (report, re) => report.errors.some((e) => re.test(e.message));

// ---------------------------------------------------------------------------
// gcd, primes, INDENT, KIND  (the pure exports)
// ---------------------------------------------------------------------------
{
  check("gcd(12, 18) = 6", gcd(12n, 18n) === 6n);
  check("gcd(17, 5) = 1 (coprime)", gcd(17n, 5n) === 1n);
  check("gcd(a, 0) = a (identity)", gcd(42n, 0n) === 42n);

  const gen = primes();
  const first = [gen.next().value, gen.next().value, gen.next().value, gen.next().value, gen.next().value];
  check("primes() yields 2, 3, 5, 7, 11 as BigInts", first.join(",") === "2,3,5,7,11" && typeof first[0] === "bigint");

  check("INDENT is 4", INDENT === 4);
  check("KIND tags are distinct 0..4", new Set(Object.values(KIND)).size === 5 && KIND.INDIVIDUAL === 0 && KIND.MAP === 4);
}

// ---------------------------------------------------------------------------
// classify (via parse): one node kind per line shape, alias stripping
// ---------------------------------------------------------------------------
{
  const text = aot(
    "Animal",
    "    weight: 5",
    "    height",
    "    - Apple",
    "    ... rest",
    "    Run Command (cmd)",
  );
  const report = makeReport();
  const { root, nodes } = parse(text, report);
  const animal = node(root, nodes, "Animal");
  const kid = (name) => animal.children.find((c) => c.name === name);

  check("classify: capitalised term -> CONCEPT", kid("Animal") === undefined && node(root, nodes, "Animal").kind === CONCEPT);
  check("classify: 'weight: 5' -> DEFAULT with value", kid("weight").kind === DEFAULT && kid("weight").value === "5");
  check("classify: bare 'height' -> ATTRIBUTE, value null", kid("height").kind === ATTRIBUTE && kid("height").value === null);
  check("classify: '- Apple' -> INDIVIDUAL", kid("Apple").kind === INDIVIDUAL);
  check("classify: '... rest' -> MAP named 'rest'", kid("rest").kind === MAP);
  check("classify: trailing (alias) dropped from the name", kid("Run Command") && kid("Run Command").kind === CONCEPT);
}

// ---------------------------------------------------------------------------
// parse: tree shape, inline-Example materialisation, indentation reporting
// ---------------------------------------------------------------------------
{
  // structure: parent / child wiring and depths
  const { root, nodes } = (() => {
    const report = makeReport();
    return parse(aot("Thing", "    - Apple", "        colour: red"), report);
  })();
  const thing = node(root, nodes, "Thing"), apple = node(root, nodes, "Apple");
  check("parse: the top of the tree has no name and no line, at depth -1 (the file's name means nothing)",
    root.name === "" && root.line === 0 && root.depth === -1);
  check("parse: Thing is a child of root at depth 0", thing.parent === root && thing.depth === 0);
  check("parse: Apple nests under Thing at depth 1", apple.parent === thing && apple.depth === 1);
  check("parse: colour nests under Apple at depth 2", node(root, nodes, "colour").parent === apple);

  // a Concept's default: a capitalised line with a colon states it, and it
  // is no Example — no child, no row, no member of the Concept's extension
  {
    const report = makeReport();
    const p = parse(aot("Run Command: code ."), report);
    const rc = node(p.root, p.nodes, "Run Command");
    check("parse: 'Concept: value' states the Concept's default, and materialises no Example",
      rc && rc.value === "code ." && !rc.children.some((c) => c.kind === INDIVIDUAL) && !p.nodes.some((n) => n.kind === INDIVIDUAL));
    const derived = makeReport();
    parse(aot("Run Command: code =x"), derived);
    const doubled = makeReport();
    parse(aot("Run Command: code ==x"), doubled);
    const inWord = makeReport();
    const pw = parse(aot("Run Command: code a=x"), inWord);
    check("parse: a Concept's default is stated, not calculated — an '=' after a space opens a formula, a doubled one too; one inside a word is text",
      derived.errors.some((e) => /^A Concept's default can't be a formula\./.test(e.message))
      && doubled.errors.some((e) => /^A Concept's default can't be a formula\./.test(e.message))
      && !inWord.errors.length && node(pw.root, pw.nodes, "Run Command").value === "code a=x");
  }

  // tab character
  {
    const report = makeReport();
    parse("Thing\n\tfoo", report);
    check("parse: tab character is an error", hasError(report, /^Tab used to indent\./));
  }
  // indent not a multiple of 4
  {
    const report = makeReport();
    parse(aot("Thing", "  foo"), report);
    check("parse: 2-space indent is an error (2 mod 4)", hasError(report, /^Indented 2 spaces\./));
  }
  // depth jump with no intermediate parent
  {
    const report = makeReport();
    parse(aot("Thing", "            Deep"), report);
    check("parse: depth jump 0 -> 3 is an error", hasError(report, /^Indented 3 levels deeper than the line above\./));
  }
  // colon with nothing after it
  {
    const report = makeReport();
    parse(aot("Thing", "    weight:"), report);
    check("parse: empty value after ':' is an error", hasError(report, /^Nothing after '.*:'\./));
  }
  // dash or pipe with no following space
  {
    const report = makeReport();
    parse(aot("Thing", "    -Apple"), report);
    check("parse: '-Apple' (no space after dash) is an error", hasError(report, /^Missing space after '-'\./));
  }
  {
    const report = makeReport();
    parse(aot("Otter|size", "Ollie|5"), report);
    check("parse: a row needs no gutter after its divider", !hasError(report, /Missing space after/));
  }
  // blank lines are skipped, not numbered
  {
    const report = makeReport();
    const p = parse(aot("Thing", "", "    - Apple"), report);
    check("parse: blank lines produce no nodes", p.nodes.length === 2);
  }
}

// ---------------------------------------------------------------------------
// A row's indent means nothing: it stands at its table's depth, and only a
// parent cell files it under another row.
// ---------------------------------------------------------------------------
{
  const report = makeReport();
  const { root, nodes } = parse(aot(
    "Thing       |age",
    "Parent      |",
    "    Child 1 |10",
    "  Child 2   |12",
  ), report);
  const at = (n) => node(root, nodes, n);
  check("indent: an indented row raises nothing, however far it is indented", report.errors.length === 0 && report.warnings.length === 0);
  check("indent: an indented row is an Example of the Concept, like any other",
    at("Child 1").kind === INDIVIDUAL && at("Child 1").parent === at("Thing") && at("Child 2").parent === at("Thing"));
  check("indent: its cells are its own", at("Child 1").children.length === 1 && at("Child 1").children[0].value === "10");
  check("indent: a parent row with an empty cell asserts nothing",
    at("Parent").children.filter((c) => c.kind === DEFAULT).length === 0);

  // a tree written as a table parses to the very tree it is as lines
  const shape = (n) => n.children
    .map((c) => `${c.kind}:${c.name}:${c.value || ""}:${c.depth}[${shape(c)}]`).join(",");
  const names = (n) => n.children.filter((c) => c.kind === INDIVIDUAL)
    .map((c) => `${c.name}(${names(c)})`).join(" ");
  const asLines = parse(aot(
    "Thing",
    "    age",
    "    - Parent",
    "        - Child 1",
    "            age: 10",
    "    - Other Parent",
    "        - Child 3",
    "            age: 7",
  ), makeReport());
  const asTable = parse(aot(
    "Thing",
    "    Thing       |parent (thing)|age",
    "    Parent      |              |",
    "    Child 1     |Parent        |10",
    "    Other Parent|              |",
    "    Child 3     |Other Parent  |7",
  ), makeReport());
  check("indent: a table's parent column gives the tree the nested lines give",
    names(asLines.root.children[0]) === names(asTable.root.children[0]));

  const errs = (...ls) => {
    const r = makeReport();
    parse(aot(...ls), r);
    return r.errors;
  };
  check("indent: gutter spaces are padding", errs("Otter | size", "Ollie | 5").length === 0);
  check("indent: a row shallower than the header still opens a table of its own",
    errs("Thing", "    Sub|age", "    A  |1", "Other|n", "B    |2").length === 0);
}

// tables: org-style plain-text spreadsheets — header + separator + data rows.
// A table is a grid of Examples: header cells declare the columns as
// attributes of the parent, each data row is an Example named by its first
// cell, and each further cell is that Example's Attribute Value.
// ---------------------------------------------------------------------------
{
  const text = aot(
    "Otter  | size | colour",
    "Ollie  | 5    | brown",
    "Pebble | 3    |",
  );
  const report = makeReport();
  const { root, nodes } = parse(text, report);
  const otter = node(root, nodes, "Otter");
  check("table: a well-formed table parses without errors", report.errors.length === 0);
  check("table: the first header cell declares the Concept the table describes",
    otter && otter.kind === CONCEPT && otter.parent === root && otter.cell === true);
  check("table: header cells after the first declare attributes on that Concept",
    otter.children.some((c) => c.kind === ATTRIBUTE && c.name === "size")
    && otter.children.some((c) => c.kind === ATTRIBUTE && c.name === "colour"));
  const ollie = node(root, nodes, "Ollie");
  check("table: a data row is an Example named by its first cell",
    ollie && ollie.kind === INDIVIDUAL && ollie.parent === otter);
  check("table: cells become Attribute Values under the row's Example",
    ollie.children.some((c) => c.kind === DEFAULT && c.name === "size" && c.value === "5")
    && ollie.children.some((c) => c.kind === DEFAULT && c.name === "colour" && c.value === "brown"));
  const pebble = node(root, nodes, "Pebble");
  check("table: an empty cell asserts nothing",
    pebble.children.length === 1 && pebble.children[0].name === "size" && pebble.children[0].value === "3");
  check("table: the separator row is layout, not a node",
    nodes.every((n) => !n.name.includes()));

  // the full pipeline accepts a table (subsumption included)
  check("table: a table verifies (V = 0)", lint(text).errors.length === 0);

  // the row that opens a run is the header: no rule declares it
  {
    const r = makeReport();
    const p = parse(aot("Thing", "    Otter | size", "    Ollie | 5"), r);
    check("table: the row standing first is the header, no rule needed",
      r.errors.length === 0
      && node(p.root, p.nodes, "Otter").kind === CONCEPT
      && node(p.root, p.nodes, "Ollie").kind === INDIVIDUAL);
  }
  // a lone multi-cell row is a header being typed: assumed, not demanded
  {
    const r = makeReport();
    const p = parse(aot("Organisation | full name | sort name"), r);
    const org = node(p.root, p.nodes, "Organisation");
    check("table: a lone multi-cell row is assumed to be the header",
      r.errors.length === 0
      && org.children.some((c) => c.kind === ATTRIBUTE && c.name === "full name")
      && org.children.some((c) => c.kind === ATTRIBUTE && c.name === "sort name"));
  }
  // a table needs a divider: a rule under a line that carries none heads no
  // table, and the lines around it read exactly as they are written
  {
    const r = makeReport();
    const p = parse(aot("Person", "John Doe"), r);
    const person = node(p.root, p.nodes, "Person");
    check("table: a line with no divider is no header, rule or no rule",
      r.errors.length === 0 && person && person.kind === CONCEPT && !person.cell
      && node(p.root, p.nodes, "John Doe").kind === CONCEPT);
  }
  // more cells than the header names
  {
    const r = makeReport();
    parse(aot("Otter | size", "Ollie | 5 | extra"), r);
    check("table: more cells than header columns is an error", hasError(r, /; the header has 2\./));
  }
  // a column names an attribute: a capital is no error, since the editor
  // lowercases a column as it is typed, and the column is the attribute
  {
    const r = makeReport();
    const p = parse(aot("Otter | Size", "Ollie | 5"), r);
    const size = node(p.root, p.nodes, "Size");
    check("table: a capitalised column is the attribute, and no error", !r.errors.length && size && size.kind === ATTRIBUTE);
  }
  // a header cell is an attribute term, so it carries a (alias) like one
  {
    const r = makeReport();
    const p = parse(aot("Otter | size (length)", "Ollie | 5"), r);
    const attr = p.nodes.find((n) => n.name === "size");
    check("table: a header cell's (alias) is parsed off the name",
      attr && attr.kind === ATTRIBUTE && attr.alias === "length" && attr.aliasCol === 14);
    check("table: the row's cells still value the stripped name",
      node(p.root, p.nodes, "Ollie").children.some((c) => c.name === "size" && c.value === "5"));
    check("table: a header alias parses without errors", r.errors.length === 0);
  }
  // a formula rides after the value ('20 =@price*2'); the model sees only the value
  {
    const r = makeReport();
    const p = parse(aot(
      "Order | price | total",
      "A     | 10    | 20 =@price*2",
      "B     | 10    | =@price*2",
    ), r);
    const a = node(p.root, p.nodes, "A"), b = node(p.root, p.nodes, "B");
    check("table: a cell's formula is stripped from its Attribute Value",
      a.children.some((c) => c.name === "total" && c.value === "20"));
    check("table: a not-yet-computed formula cell asserts nothing",
      !b.children.some((c) => c.name === "total") && r.errors.length === 0);
  }
  // line-form values carry '=' formulas the same way; only the value part
  // enters the model, the formula rides on the node. Constraints belong to
  // the attribute declaration, never to a value.
  {
    const r = makeReport();
    const p = parse(aot(
      "Order",
      "    - A",
      "        total: 30 =sum(@price)",
      "        speed: 5 >=3",
      "        note: 10 < 20 knots",
    ), r);
    const a = node(p.root, p.nodes, "A");
    const total = a.children.find((c) => c.name === "total");
    const speed = a.children.find((c) => c.name === "speed");
    const note = a.children.find((c) => c.name === "note");
    check("line form: a value's '=' formula is stripped onto the node",
      total && total.value === "30" && total.op === "=" && total.formula === "sum(@price)");
    check("line form: a comparison in a value stays a plain value (constraints live on attributes)",
      speed && speed.value === "5 >=3" && speed.op === undefined);
    check("line form: prose comparisons stay whole values",
      note && note.value === "10 < 20 knots" && note.op === undefined && r.errors.length === 0);
  }
  // an attribute declaration may carry a rule, bare line and table header cell
  // alike; the term (and its alias) parse off cleanly. A comparison is no rule:
  // `limit >=18` is a name like any other
  {
    const r = makeReport();
    const p = parse(aot(
      "Person",
      "    age (years) =@born*2",
      "    limit >=18",
      "    Metric|qty =(1, 2)",
      "    A     |2",
    ), r);
    const age = node(p.root, p.nodes, "age");
    const qty = node(p.root, p.nodes, "qty");
    const limit = node(p.root, p.nodes, "limit >=18");
    check("attribute: a bare line's rule rides on the node",
      age && age.kind === ATTRIBUTE && age.constraints.length === 1
      && age.constraints[0].op === "==" && age.constraints[0].formula === "@born*2"
      && age.alias === "years" && age.constraints[0].opCol === 4 + "age (years) ".length);
    check("attribute: a header cell's rule holds the column",
      qty && qty.kind === ATTRIBUTE && qty.constraints.length === 1
      && qty.constraints[0].op === "==" && qty.constraints[0].formula === "(1, 2)" && qty.cell === true);
    check("attribute: a comparison is part of the name, and no rule",
      limit && limit.kind === ATTRIBUTE && !limit.constraints);
    check("attribute: declarations with rules parse without errors", r.errors.length === 0);
  }
  // table findings pin the offending cell, not the whole line
  {
    const r = makeReport();
    parse(aot("Otter | 2026", "Ollie | 5"), r);
    const e = r.errors.find((x) => /^Column '2026' must start/.test(x.message));
    check("table: the column-letter error carries its cell's columns",
      e && e.startCol === 8 && e.endCol === 12);
  }
  // a blank line ends the table, as in org: what follows it is a table of
  // its own, its first row the header again
  {
    const r = makeReport();
    const p = parse(aot("Otter | size", "", "Ollie | 5", "Pebble | 3"), r);
    check("table: a blank line ends the table",
      node(p.root, p.nodes, "Ollie").kind === CONCEPT
      && node(p.root, p.nodes, "Pebble").kind === INDIVIDUAL
      && node(p.root, p.nodes, "Pebble").parent.name === "Ollie");
  }
}

// the spreadsheet payoff: the whole engine reads table rows as Examples,
// so dependency inference works straight off the grid
{
  const ledger = aot(
    "Order   | country | currency",
    "A       | France  | EUR",
    "B       | France  | EUR",
    "C       | Germany | EUR",
    "D       | Japan   | JPY",
  );
  const { root, nodes, errors } = lint(ledger);
  check("table/FD: the ledger table verifies", errors.length === 0);
  check("table/FD: dependencies are inferred across table rows",
    armstrong.findings(root, nodes).some((f) => /'currency' always follows from 'country'/.test(f.message)));
}

// ---------------------------------------------------------------------------
// table.align: org's TAB — every column padded to its widest cell
// ---------------------------------------------------------------------------
{
  const { align, cells, isSeparator } = require("../src/table");
  check("cells: '| a | b |' -> two cells", cells("a | b").map((c) => c.text).join(",") === "a,b");
  check("cells: offsets point at the cell text", cells("a | b")[1].col === 4);
  check("cells: a leading divider opens an empty name cell", cells("|gegeg").length === 2
    && cells("|gegeg")[0].text === "" && cells("|gegeg")[1].text === "gegeg");
  check("isSeparator: a '+' rule and the older pipe rule yes; a name and a lone dash no",
    isSeparator("---+---") && isSeparator("---|---") && !isSeparator("a") && !isSeparator("-"));

  const messy = aot(
    "Otter",
    "    name | size",
    "    Ollie | 5",
  );
  const edits = align(messy);
  check("align: rows are padded to the widest cell",
    edits.some((e) => e.text === "    name |size")
    && edits.some((e) => e.text === "    Ollie|5"));
  check("align: a divider is redrawn to its columns",
    align(aot("Otter", "    name|size", "    ----|----", "    Ollie|5"))
      .some((e) => e.line === 3 && e.text === "    -----+----"));
  check("align: an already aligned table needs no edits",
    align(aot("Otter", "    name |size", "    Ollie|5")).length === 0);
  // no attributes, no pair of cells to divide: there the pipe closes the row,
  // which is the only thing keeping the lines a table rather than an outline
  check("align: a table with no attributes is drawn closed",
    align(aot("Otter", "    Otter|", "    Ollie|")).length === 0
    && align(aot("Otter", "    Otter |", "    Ollie|")).some((e) => e.text === "    Otter|"));
}

// ---------------------------------------------------------------------------
// number: chi = prime * chi(parent), so ancestry is divisibility
// ---------------------------------------------------------------------------
{
  const report = makeReport();
  const { root, nodes } = parse(aot("Thing", "    - Apple"), report);
  number(root, nodes);
  const thing = node(root, nodes, "Thing"), apple = node(root, nodes, "Apple");
  check("number: the top takes no prime, and its number is 1", root.chi === 1n && root.prime === undefined);
  check("number: the first line takes the first prime, 2", thing.prime === 2n && thing.chi === 2n);
  check("number: chi(child) = prime(child) * chi(parent)", apple.chi === apple.prime * thing.chi);
  check("number: 'is-a' is divisibility — chi(Thing) | chi(Apple)", apple.chi % thing.chi === 0n);
  check("number: every node under root — chi(root) | chi(Apple)", apple.chi % root.chi === 0n);
  check("number: genus by gcd — gcd(chi(Apple), chi(Thing)) = chi(Thing)", gcd(apple.chi, thing.chi) === thing.chi);
  const two = parse(aot("Thing", "Other"), makeReport());
  number(two.root, two.nodes);
  check("number: two top-level lines share no kind — their gcd is 1",
    gcd(two.nodes[0].chi, two.nodes[1].chi) === 1n);
}

// ---------------------------------------------------------------------------
// verify: one fixture per arithmetic check (errors, then warnings)
// ---------------------------------------------------------------------------
// the file's name means nothing: a file about Human may start with its Human line
{
  const human = lint(aot("Human", "    is alive", "    - Socrates", "        is alive: No", "    - Plato", "        is alive: No"));
  check("verify: no line is an error for the file's name — a file may start with its subject's line",
    human.errors.length === 0 && human.nodes[0].name === "Human" && human.nodes[0].parent === human.root);
}

// Map with non-Map content
check("verify: a Map with non-Map children is an error",
  hasError(lintTree(aot("Thing", "    ... omitted", "        leftover")).report, /^Nothing can go under a '\.\.\.' line\./));

// 'and' joins two kinds
check("verify: a Concept containing 'and' is an error",
  hasError(lintTree(aot("Salt and Pepper")).report, /names two things\./));

// univocity: one Concept name, one prime
check("verify: the same Concept name defined twice is an error",
  hasError(lintTree(aot("Dog", "    Animal", "Cat", "    Animal")).report, /'Animal' is defined twice/));

// ambiguity: identical siblings (same name AND value)
check("verify: identical sibling defaults are an error",
  hasError(lintTree(aot("Box", "    colour: red", "    colour: red")).report, /is written twice under 'Box'/));

// a sub-Example cannot carry the name of an Example it sits under — whole
// and part would be one name — in '- ' lines and nested table rows alike
{
  const SAME = /sits under another '- /;
  const errs = (...lines) => lint(aot(...lines)).errors;
  const child = errs("Thing", "    - Parent", "        - Parent", "        - Other");
  check("verify: a sub-Example named like its parent is an error, on the child",
    child.some((e) => SAME.test(e.message) && e.line === 3 && e.related && e.related[0].line === 2));
  check("verify: ... under a grandparent too, whatever the case or numbering",
    errs("Thing", "    - Root", "        - Mid", "            - 1. root", "            - Leaf", "        - Side").some((e) => SAME.test(e.message) && e.line === 4));
  const rows = lint(aot("Thing |parent (thing)|age", "Parent|              |", "Parent|Parent        |10", "Child |Parent        |12")).errors;
  check("verify: ... in a table row naming its parent, pinned on its name cell",
    rows.some((e) => SAME.test(e.message) && e.line === 3 && e.startCol === 0));
  check("verify: same-named Examples under different parents are not this error",
    !errs("Thing", "    - A", "        - X", "        - Y", "    - B", "        - X", "        - Z").some((e) => SAME.test(e.message)));
}

// a bare `=` line — Python that writes Concepts — is no node of the model:
// it rides beside the tree, filed under the line it stands beneath
{
  const r = lint(aot("=load_all()", "Person", "    =per_person()", "    - Ann"));
  check("bare =: no node of the model, and no error",
    r.errors.length === 0 && !r.nodes.some((n) => /load_all|per_person/.test(n.name)));
  check("bare =: recorded with its Python and the node it is filed under",
    r.generators.length === 2 && r.generators[0].formula === "load_all()" && r.generators[0].parent === r.root
    && r.generators[1].parent.name === "Person" && r.nodes.generators === r.generators);
  check("bare =: a lone '=' is an error",
    lint(aot("Person", "    =")).errors.some((e) => /^Nothing after '='\./.test(e.message)));
  const doubled = lint(aot('==("a", "b")'));
  check("bare =: a doubled '=' opens a bare line too, its Python starting with the second",
    !doubled.errors.length && !doubled.nodes.length && doubled.generators.length === 1 && doubled.generators[0].formula === '=("a", "b")');
  check("bare =: a pipe on it is its Python's, never a table's",
    lint(aot("=a() | b()", "Other")).errors.length === 0);
}

// names fold case everywhere references do: 'Animal' and 'ANIMAL' are one
// Concept name, 'red' and 'RED' one value
check("verify: Concept names differing only in case are one name (univocity)",
  hasError(lintTree(aot("Dog", "    Animal", "Cat", "    ANIMAL")).report,
    /is defined twice \('.+' and '.+' count as one name\)/));
check("verify: sibling defaults differing only in value case are identical",
  hasError(lintTree(aot("Box", "    colour: red", "    colour: RED")).report,
    /is written twice under 'Box'/));
// what stands at the top level is said to be there: the top has no name to quote
check("verify: identical siblings at the top level are said to be at the file's top level",
  hasError(lintTree(aot("colour: red", "colour: red")).report, /'colour: red' is written twice at the file's top level/));
check("verify: two numbers on one attribute at the top level are said to be there",
  hasError(lintTree(aot("n: 1", "n: 2")).report, /'n' at the file's top level is both '1' and '2'/));
check("verify: an Example at the top level and one under a Concept are one name, said without quoting the top",
  hasError(lintTree(aot("- X", "Foo", "    - X")).report, /under 'Foo' and again at the file's top level, which is above it/));
check("verify: a numbering prefix never makes a second name ('2. Animal' duplicates 'Animal')",
  hasError(lintTree(aot("Dog", "    Animal", "Cat", "    2. Animal")).report, /is defined twice/));
check("verify: sibling slots differing only in case still share a signature",
  lintTree(aot("Shape", "    Circle", "        colour: red", "    Disc", "        colour: RED"))
    .report.warnings.some((w) => /have the same attributes, so nothing tells them apart\. .*under 'Shape'/.test(w.message)));

// a duplicate names two places, so it reports at both — each finding
// carrying the other's location as related information
{
  const both = lintTree(aot("Dog", "    Animal", "Cat", "    Animal"))
    .report.errors.filter((e) => /'Animal' is defined twice/.test(e.message));
  check("verify: both duplicate definitions error, each related to the other",
    both.length === 2
    && both[0].related && both[0].related.length === 1 && both[0].related[0].line === both[1].line
    && both[1].related && both[1].related.length === 1 && both[1].related[0].line === both[0].line);
  const twins = lintTree(aot("Person", "    - Socrates", "    Greek", "        - socrates"))
    .report.errors.filter((e) => /^'- .*' is listed /.test(e.message));
  check("verify: one name under a Concept and a kind of it reports at both, each related to the other",
    twins.length === 2 && twins.every((e) => e.related && e.related.length === 1)
    && twins[0].related[0].line === twins[1].line && twins[1].related[0].line === twins[0].line);
}

// an identifier resolves to exactly one target: shared aliases, self-aliases
// and an alias that names another Concept (a duplicate identity) are all errors
check("verify: two Concepts sharing an alias is an error",
  hasError(lintTree(aot("Automobile (Auto)", "Vehicle (Auto)")).report, /both use the alias '\(Auto\)'/));
check("verify: an alias repeating its own Concept's name is an error",
  hasError(lintTree(aot("Car (car)")).report, /is the same as the name\./));
check("verify: an alias naming another Concept is a duplicate-identity error",
  hasError(lintTree(aot("Car", "Auto (Car)")).report, /is already a Concept \(line \d+\), so it can't be an alias/));

// One name is one Example of a Concept, and of every Concept above it. Under
// Concepts neither of which is above the other, two Examples may share a name.
{
  const named = (...lines) => lintTree(aot(...lines)).report.errors
    .filter((e) => /^'- .*' is listed /.test(e.message));
  check("names: one name twice under one Concept is an error at both",
    named("Person", "    - Socrates", "    - Plato", "    - Socrates").length === 2);
  check("names: case and numbering set no two names apart",
    named("Person", "    - Socrates", "    - 2. socrates").some((e) => /written '- Socrates' there/.test(e.message)));
  const kind = named("Person", "    - Socrates", "    Greek", "        age", "        - Socrates");
  check("names: one name under a Concept and under a kind of it is an error, saying which is above",
    kind.length === 2 && kind.some((e) => /under 'Greek' and again under 'Person', which is above it/.test(e.message))
    && kind.some((e) => /under 'Person' and again under 'Greek', a kind of 'Person'/.test(e.message)));
  check("names: the same name under Concepts neither above the other is two things",
    named("Planet", "    - Mercury", "Element", "    - Mercury").length === 0);
  check("names: ...and under two kinds of one Concept, which are not above each other",
    named("Body", "    Planet", "        - Mercury", "    Element", "        - Mercury").length === 0);
  check("names: a sub-Example is an Example of the Concept its parent is",
    named("Order", "    - A", "        - Part", "        - Bolt", "    - B", "        - Part", "        - Nut").length === 2);
  check("names: the file's top level is a Concept above every other",
    named("- Mercury", "Planet", "    - Mercury").length === 2);
  check("names: an Example listed under an attribute is that attribute's vocabulary, and is left out",
    named("Person", "    - Socrates", "Note", "    person: value", "        - socrates").length === 0);
  check("names: a table's rows are held to it too, on the name's cell",
    named("Order|price", "A|1", "B|2", "A|3").every((e) => e.startCol === 0 && e.endCol === 1)
    && named("Order|price", "A|1", "B|2", "A|3").length === 2);
  const part = lintTree(aot("Thing", "    - A", "        - A", "        - B")).report.errors;
  check("names: a sub-Example named as the Example it sits under keeps its own finding, said once",
    part.filter((e) => /sits under another '- /.test(e.message)).length === 1
    && !part.some((e) => /^'- .*' is listed /.test(e.message)));
}

// a data row's first cell names its Example, so an empty one is an error —
// whatever the header says. The width cookie that used to make an exception
// of it (a continuation row carrying the next fragment of a wrapped value)
// went in 1.12, and `<10>` is now part of a column's name like any other
// characters.
{
  const plain = lintTree(aot(
    "Note|d",
    "A   |x",
    "    |y",
  ));
  check("table: a row with an empty first cell is an error",
    hasError(plain.report, /^This row has no name\./));
  const cookie = lintTree(aot(
    "Note|d <10>",
    "A   |a rather",
    "    |long note",
  ));
  check("table: '<10>' declares no width, so the empty first cell is still the error",
    hasError(cookie.report, /^This row has no name\./));
  const a = cookie.nodes.find((n) => n.name === "A");
  const d = a && a.children.find((c) => c.name === "d <10>");
  check("table: the cell keeps its own value — nothing joins across two rows",
    !!d && d.value === "a rather");
}

// plural Concept (warning)
check("verify: a plural Concept name warns",
  lintTree(aot("Animals")).report.warnings.some((w) => /looks plural\./.test(w.message)));

// an accepted word (lint's third argument, fed by the editor's Quick Fix via
// aot.acceptedWords) is not read as plural
check("verify: an accepted word is not flagged plural",
  !lint(aot("Animals"), new Set(["animals"])).warnings.some((w) => /looks plural\./.test(w.message)));

// a possessive is not a plural: the 's says whose the idea is, not how many
// there are, so it comes off before the number is judged
check("verify: a possessive Concept name is not read as plural",
  !lintTree(aot("Aristotle's")).report.warnings.some((w) => /looks plural\./.test(w.message)));

// and taking it off catches the plural possessive pluralize misses whole
// ("Farmers'" is not a word it knows; "Farmers" is)
check("verify: a plural possessive still warns",
  lintTree(aot("Farmers'")).report.warnings.some((w) => /looks plural\./.test(w.message)));

// the Quick Fix accepts the word as written, apostrophe and all
check("verify: an accepted possessive is not flagged plural",
  !lint(aot("Farmers'"), new Set(["farmers'"])).warnings.some((w) => /looks plural\./.test(w.message)));

// a plural is a word with a singular to use instead. One that is the same either
// way has none, and pluralize calls it both; so it does every word its rules, being
// English, cannot read: another script's, or one ending in an accent
for (const name of ["名前", "Цена", "שם", "Café", "Information", "Series", "Contact Information"]) {
  check(`verify: '${name}' has no other singular, so it is not read as plural`,
    !lintTree(aot(name)).report.warnings.some((w) => /looks plural\./.test(w.message)));
}
for (const name of ["People", "Categories", "Cafés", "Bank Accounts"]) {
  check(`verify: '${name}' has a singular of its own, so it still warns`,
    lintTree(aot(name)).report.warnings.some((w) => /looks plural\./.test(w.message)));
}

// no attribute's name means anything to the checks: 'actual' and 'target' are
// words a writer chose, and a file that pairs them says so with a rule of its own
check("verify: no name is special — 'actual' without 'target' is an attribute like any other",
  lintTree(aot("Metric", "    actual: 5", "    note: x")).report.warnings.every((w) => !/actual|target/.test(w.message))
  && lintTree(aot("Metric", "    target: 5", "    note: x")).report.warnings.every((w) => !/actual|target/.test(w.message)));

// more than eight sub-Concepts (warning)
check("verify: more than eight sub-Concepts warns",
  lintTree(aot("Genus", "    Aa", "    Bb", "    Cc", "    Dd", "    Ee", "    Ff", "    Gg", "    Hh", "    Ii"))
    .report.warnings.some((w) => /has 9 sub-Concepts; the limit is 8/.test(w.message)));

// exactly one sub-Concept (warning)
check("verify: a lone sub-Concept warns (the kind is its subtype)",
  lintTree(aot("Genus", "    Species")).report.warnings.some((w) => /has only one sub-Concept/.test(w.message)));

// exactly one sub-Example (warning)
check("verify: a lone sub-Example warns",
  lintTree(aot("Group", "    - Parent", "        - Child")).report.warnings.some((w) => /has only one Example under it/.test(w.message)));

// differentia: two sub-Concepts told apart by position only (warning)
check("verify: sibling sub-Concepts with identical slots warn",
  lintTree(aot("Drink", "    Coffee", "        temperature: hot", "    Tea", "        temperature: hot"))
    .report.warnings.some((w) => /have the same attributes, so nothing tells them apart/.test(w.message)));

// a clean tree raises nothing in verify
check("verify: a well-formed tree yields no errors",
  lintTree(aot("Fruit", "    - Apple", "        colour: red", "    - Pear", "        colour: green")).report.errors.length === 0);

// ---------------------------------------------------------------------------
// lint: the full pipeline — numbered tree, sorted findings, subsumption
// ---------------------------------------------------------------------------
{
  const clean = aot(
    "Thing",
    "    - Cherry",
    "        colour: red",
    "    - Apple",
    "        colour: green",
  );
  const r = lint(clean);
  check("lint: a clean file verifies (V = 0)", r.errors.length === 0);
  check("lint: the tree is numbered (root.chi present)", typeof r.root.chi === "bigint");
  check("lint: subsumption report is attached and consistent", r.subsumption && r.subsumption.consistent === true);

  // findings come back sorted by line
  const bad = lint(aot("World", "  x", "        deep"));
  const lines = bad.errors.map((e) => e.line);
  check("lint: errors are sorted by line", lines.every((l, i) => i === 0 || lines[i - 1] <= l));
  check("lint: errors and warnings are reported separately", Array.isArray(bad.errors) && Array.isArray(bad.warnings));
}

// subsumption: a three-level chain is one kind, not two. Minute satisfies
// both Time and Duration; Duration declares only its differentiae, so its own
// facts never repeat Time's, but what it inherits makes it a Time.
{
  const twoKinds = (r) => r.errors.filter((e) => /is both a '.+' and a '/.test(e.message));
  const chain = lint(aot(
    "Time",
    "    result",
    "    timeout",
    "    Duration",
    "        interval count: 1",
    "        format: # s",
    "        Minute",
    "            factor: 60",
    "        Hour",
    "            factor: 3600",
  ));
  check("subsumption: a Concept under a Concept under a Concept is not two kinds",
    twoKinds(chain).length === 0 && chain.subsumption.consistent === true);

  const duck = lint(aot(
    "Animal",
    "    Swimmer",
    "        fins",
    "        gills",
    "    Flyer",
    "        wings",
    "        feathers",
    "    Bird",
    "        Duck",
    "            fins",
    "            gills",
    "            wings",
    "            feathers",
  ));
  const found = twoKinds(duck);
  check("subsumption: two unrelated kinds are still caught",
    found.length === 1 && found[0].line === 9 && /both a 'Swimmer' and a 'Flyer'/.test(found[0].message));
}

// ---------------------------------------------------------------------------
// HINTS — godel.clashes (content): identical-content nodes
// ---------------------------------------------------------------------------
{
  // one content under two names: two Concepts nothing in the data tells apart
  const twins = aot(
    "Pair",
    "    Left",
    "        height: tall",
    "    Right",
    "        height: tall",
    "    Other",
    "        height: short",
  );
  const { root, nodes, errors } = lint(twins);
  check("hint/clash: twins fixture verifies", errors.length === 0);
  const content = godel.clashes(root, nodes).findings.filter((f) => f.kind === "content");
  check("hint/clash: identical-content twins raise a content clash", content.length >= 1);
  check("hint/clash: message says the two are identical",
    content.some((f) => / are identical\. Merge them, or add something that tells them apart\.$/.test(f.message)));

  // distinct content -> no content clash
  const distinct = lint(aot("Left", "    - A", "        h: tall", "Right", "    - B", "        h: short"));
  check("hint/clash: differing content raises no content clash",
    godel.clashes(distinct.root, distinct.nodes).findings.filter((f) => f.kind === "content").length === 0);
}

// ---------------------------------------------------------------------------
// HINTS — an Example's name is part of what it is: a ledger's twins are two
// ---------------------------------------------------------------------------
{
  const ledger = aot(
    "Payment|amount|payee",
    "P1     |100   |Shop",
    "P2     |100   |Shop",
  );
  const { root, nodes, errors } = lint(ledger);
  check("name identity: two payments of one amount to one payee verify",
    errors.length === 0
    && godel.clashes(root, nodes).findings.filter((f) => f.kind === "content").length === 0);
  const again = lint(aot(
    "Payment|amount|payee",
    "P1     |100   |Shop",
    "",
    "Refund",
    "    Payment|amount|payee",
    "    P1     |100   |Shop",
  ));
  check("name identity: Examples are never compared by content — a name and its Concept tell one apart",
    godel.clashes(again.root, again.nodes).findings.every((f) => !/'- P1'/.test(f.message)));
  const sameContent = lint(aot("Left", "    - Twin", "        height: tall", "Right", "    - Twin", "        height: tall"));
  check("name identity: the same name and values under two unrelated Concepts verify",
    sameContent.errors.length === 0
    && godel.clashes(sameContent.root, sameContent.nodes).findings.filter((f) => f.kind === "content" && /Twin/.test(f.message)).length === 0);
}

// ---------------------------------------------------------------------------
// an Example's name may hold a colon under its table
// ---------------------------------------------------------------------------
{
  const colons = lint(aot(
    "Email|subject|n",
    "Re: Invoice|a|1",
    "re: other|b|2",
    "last|d|4",
    "    rule: a | b",
    "",
    "note: a|b",
  ));
  const named = (n) => colons.nodes.find((x) => x.name === n);
  check("colon in a row's name: a lowercase colon under the table is a row, and the table goes on past it",
    colons.errors.length === 0 && named("re: other") && named("re: other").kind === INDIVIDUAL
    && named("last") && named("last").kind === INDIVIDUAL && named("last").parent.name === "Email");
  check("colon in a row's name: one level deeper it is still a value holding a pipe",
    named("rule") && named("rule").kind === DEFAULT && named("rule").value === "a | b" && named("rule").parent.name === "Email");
  check("colon in a row's name: with no table open, a lowercase colon line is a value",
    named("note") && named("note").kind === DEFAULT && named("note").value === "a|b");
}

// ---------------------------------------------------------------------------
// two rows carrying the same data
// ---------------------------------------------------------------------------
{
  const same = (...lines) => lint(aot(...lines)).warnings.filter((w) => w.identicalRows);
  check("identical rows: two rows stating the same three values, one of them uncommon, warn at both",
    same("Payment|amount|payee|date", "P1|1,234.56|Shop|2026-01-05", "P2|1,234.56|Shop|2026-01-05", "P3|250|Rent|2026-01-06")
      .map((w) => w.line).join(",") === "2,3");
  check("identical rows: two values are not enough",
    same("Payment|amount|payee", "P1|100|Shop", "P2|100|Shop").length === 0);
  check("identical rows: a `...` on either row excuses them, and one under the table excuses all",
    same("Payment|amount|payee|date|...", "P1|1|Shop|2026-01-05|", "P2|1|Shop|2026-01-05|...").length === 0
    && same("Payment|amount|payee|date", "P1|1|Shop|2026-01-05", "P2|1|Shop|2026-01-05", "    ...").length === 0);
  check("identical rows: the maintained '... N more' note excuses nothing",
    same("Payment|amount|payee|date", "P1|1|Shop|2026-01-05", "P2|1|Shop|2026-01-05", "    ... 3 more in other.aot:1").length === 2);
  check("identical rows: a value a formula computes is no evidence",
    same("Deal|list price|discount|net =@list price*(1-@discount)", "A|100|10%|90", "B|100|10%|90").length === 0
    && same("Deal|price|qty|net", "A|100|2|200 =@price*@qty", "B|100|2|200 =@price*@qty").length === 0);
  const flags = ["Survey|q1|q2|q3"];
  for (let i = 0; i < 20; i++) flags.push(`R${i}|${["yes", "no"][i % 2]}|${["yes", "no"][(i >> 1) % 2]}|${["yes", "no"][(i >> 2) % 2]}`);
  check("identical rows: rows agreeing only on common values (three yes/no columns, 20 rows) do not warn",
    same(...flags).length === 0);
  // a blank is something not yet said: it sets a row apart, even from a row
  // leaving the same cell blank
  check("identical rows: a row leaving a column blank is no copy, though another leaves the same one blank",
    same("Payment|amount|payee|date|note", "P1|1,234.56|Shop|2026-01-05|", "P2|1,234.56|Shop|2026-01-05|", "P3|250|Rent|2026-01-06|late").length === 0
    && same("Payment|amount|payee|date|note", "P1|1,234.56|Shop|2026-01-05|", "P2|1,234.56|Shop|2026-01-05|").length === 0);
  check("identical rows: a column the Concept gives a default for is not blank, and one a formula fills is not a row's to state",
    same("Payment|amount|payee|date|currency: EUR|vat =@amount*0.2", "P1|1,234.56|Shop|2026-01-05||", "P2|1,234.56|Shop|2026-01-05||").length === 2);
  check("identical rows: line form alike, blanks too",
    same("Person", "    - Ann", "        age: 30", "        city: Paris", "        role: Lead", "    - Anne", "        age: 30", "        city: Paris", "        role: Lead", "    - Bob", "        age: 41", "        city: Rome", "        role: Lead", "        team: Ops").length === 0);
  check("identical rows: line form alike",
    same("Person", "    - Ann", "        age: 30", "        city: Paris", "        role: Lead", "    - Anne", "        age: 30", "        city: Paris", "        role: Lead").length === 2);
}

// ---------------------------------------------------------------------------
// the `...` column: what each row leaves out
// ---------------------------------------------------------------------------
{
  const dots = lint(aot("Payment|amount|...", "P1|1|", "P2|2|...", "P3|3|... still checking"));
  const maps = dots.nodes.filter((n) => n.kind === MAP);
  check("'...' column: a mark in a row is a Map under that row's Example, its text the note",
    dots.errors.length === 0 && maps.length === 2 && maps[0].parent.name === "P2" && maps[0].name === ""
    && maps[1].parent.name === "P3" && maps[1].name === "still checking");
  check("'...' column: it is no attribute",
    !dots.nodes.some((n) => n.kind === ATTRIBUTE && n.name === "..."));
}

// ---------------------------------------------------------------------------
// a pipe inside a value is part of the value, not a table
// ---------------------------------------------------------------------------
{
  const piped = lint(aot(
    "Person",
    "    rule: a | b",
    "    - Ann",
    "        motto: keep | going",
    "    - Bob",
    "        motto: onward",
  ));
  const values = piped.nodes.filter((n) => n.kind === KIND.DEFAULT).map((n) => `${n.name}=${n.value}`);
  check("pipe in value: a 'name: value' line with a pipe lints clean",
    piped.errors.length === 0);
  check("pipe in value: the pipe stays in the value, whole",
    values.includes("rule=a | b") && values.includes("motto=keep | going"));
}

// ---------------------------------------------------------------------------
// HINTS — armstrong.findings: derivable / equivalent attributes
// ---------------------------------------------------------------------------
{
  const sales = aot(
    "Ledger",
    "    - Order A",
    "        country: France",
    "        currency: EUR",
    "    - Order B",
    "        country: France",
    "        currency: EUR",
    "    - Order C",
    "        country: Germany",
    "        currency: EUR",
    "    - Order D",
    "        country: Japan",
    "        currency: JPY",
  );
  const { root, nodes, errors } = lint(sales);
  check("hint/FD: sales fixture verifies", errors.length === 0);
  const fd = armstrong.findings(root, nodes);
  check("hint/FD: 'currency' is flagged derivable from 'country'",
    fd.some((f) => /'currency' always follows from 'country'/.test(f.message)));

  // one-to-one attributes collapse to a single equivalence hint
  const twins = aot(
    "Catalogue",
    "    - Row 1",
    "        code: A",
    "        label: Alpha",
    "    - Row 2",
    "        code: B",
    "        label: Beta",
    "    - Row 3",
    "        code: C",
    "        label: Gamma",
  );
  const t = lint(twins);
  const eq = armstrong.findings(t.root, t.nodes).filter((f) => /always change together/.test(f.message) && f.message.includes("code"));
  check("hint/FD: equivalent attributes reported once", eq.length === 1);
}

// ---------------------------------------------------------------------------
// HINTS — fca.suggest: the FCA audit (confirmed / drift / exhaustion)
// ---------------------------------------------------------------------------
{
  // confirmed: Fish and Bird are exactly formal concepts in the lattice
  const zoo = aot(
    "Fish",
    "    lives in water",
    "    - Trout",
    "    - Whale",
    "        bears live young",
    "Bird",
    "    has wings",
    "    - Sparrow",
    "    - Bat",
    "        bears live young",
  );
  const z = lint(zoo);
  check("hint/FCA: zoo fixture verifies", z.errors.length === 0);
  const report = suggest(z.root, z.nodes);
  check("hint/FCA: Fish and Bird confirmed by the lattice",
    report.confirmed.includes("Fish") && report.confirmed.includes("Bird"));

  // drift + exhaustion: a misfiled Example and an unmatched one
  const misfiled = aot(
    "Fish",
    "    lives in water",
    "    - Trout",
    "    - Salmon",
    "Bird",
    "    has wings",
    "    - Sparrow",
    "    - Goldfish",
    "        lives in water",
    "- Sponge",
  );
  const m = lint(misfiled);
  const mr = suggest(m.root, m.nodes);
  check("hint/FCA: drift flags Goldfish filed under Bird",
    mr.findings.some((f) => /^'- Goldfish' has every attribute the Examples of .* share, but it is filed under 'Bird'\./.test(f.message)));
  check("hint/FCA: exhaustion flags Sponge matching no Concept at the file's top level",
    mr.findings.some((f) => /fits none of the kinds at the file's top level \(Fish, Bird\)\./.test(f.message) && f.message.includes("- Sponge")));

  // fewer than two Examples: nothing to analyse
  const tiny = lint(aot("Solo", "    - Only"));
  check("hint/FCA: fewer than two Examples -> tooFew", suggest(tiny.root, tiny.nodes).tooFew === true);
}

// lint() folds the Armstrong axiom checks over the declared dependency
// graph: a dependency cycle is an error counted in V, a transitively
// implied direct edge a warning (never in V). Recursion stays legal.
{
  const looped = lint(aot(
    "Loop A",
    "    partner loop b",
    "Loop B",
    "    partner loop a",
  ));
  const cycles = looped.errors.filter((e) => / leads back to itself: /.test(e.message));
  check("lint: a mutual dependency is two errors, counted in V", cycles.length === 2 && looped.errors.length === 2);
  const redundant = lint(aot(
    "Alpha",
    "    beta",
    "    gamma",
    "Beta",
    "    gamma",
    "Gamma",
    "    size",
  ));
  check("lint: a transitively implied direct edge is a warning, not in V",
    redundant.errors.length === 0
      && redundant.warnings.some((w) => / repeats what .* already gives\./.test(w.message) && w.line === 3));
  const recursive = lint(aot("Node", "    parent node", "    label"));
  check("lint: recursion (an attribute of one's own kind) raises nothing",
    !recursive.errors.some((e) => /leads back to itself|repeats what/.test(e.message))
      && !recursive.warnings.some((w) => /leads back to itself|repeats what/.test(w.message)));
}

// '=' defines on a declaration, a header cell or a bare line; there is no
// escape for one, so a space then '=' always opens a formula
{
  const header = lint(aot("Invoice|price|vat =@price*0.2", "A      |100  |20"));
  const vat = header.nodes.find((n) => n.name === "vat" && n.cell && n.kind === 3);
  check("lint: '=' on a header cell is the column's definition, not part of its name",
    header.errors.length === 0 && vat && vat.constraints && vat.constraints[0].op === "==" && vat.constraints[0].formula === "@price*0.2");
  const doubled = lint(aot("Invoice|price|vat ==@price*0.2", "A      |100  |20"));
  const dvat = doubled.nodes.find((n) => n.name === "vat" && n.cell && n.kind === 3);
  check("lint: '==' is no escape: on a header cell it opens the rule, whose Python starts with the second '='",
    dvat && dvat.constraints && dvat.constraints[0].formula === "=@price*0.2");
  const prose = lint(aot("Invoice|price|note = some words", "A      |100  |x"));
  const note = prose.nodes.find((n) => n.name === "note" && n.kind === 3);
  check("lint: a rule that is no Python is still the rule, and the parse says nothing of it",
    prose.errors.length === 0 && note && note.constraints && note.constraints[0].formula === "some words");
  const values = lint(aot("Note", "    - A", "        text: a == b", "        plain: a \\= b", "        word: a=b", "        bent: a ≡ b"));
  const of = (name) => values.nodes.find((n) => n.name === name);
  check("lint: a doubled '=' in a value opens its formula; a backslash, an '=' inside a word and a '≡' are text",
    values.errors.length === 0
    && of("text").value === "a" && of("text").formula === "= b"
    && of("plain").value === "a \\= b" && of("plain").formula === undefined
    && of("word").value === "a=b" && of("bent").value === "a ≡ b" && of("bent").formula === undefined);
}

// --- the parent column (1.13): a table nests through it, never by indent -------
{
  const parentsOf = (text) => {
    const r = lint(text);
    return { r, of: (name) => { const n = r.nodes.find((x) => x.kind === 0 && x.name === name); return n && n.parent.name; } };
  };
  const ok = parentsOf(aot("Thing  |parent (thing)|age", "Parent |              |", "Child 1|Parent        |10", "Child 2|parent        |12"));
  check("parent column: a row is filed under the row its cell names, case aside",
    ok.of("Child 1") === "Parent" && ok.of("Child 2") === "Parent" && ok.of("Parent") === "Thing" && ok.r.errors.length === 0);
  check("parent column: it is structure, not an attribute — no node, no value",
    !ok.r.nodes.some((n) => n.name === "parent") && ok.r.nodes.find((n) => n.name === "Thing").parentColumns.length === 1);
  // the first parent column says where each row sits; a second is a column like any other
  const twice = parentsOf(aot("Thing  |...|parent (thing)|parent (thing)", "Parent |   |              |", "Child 1|   |Parent        |Other", "Other  |   |              |"));
  check("parent column: a second one is no error, and an ordinary column; the first files the rows",
    twice.r.errors.length === 0 && twice.of("Child 1") === "Parent"
    && twice.r.nodes.find((n) => n.name === "Thing").parentColumns.length === 1
    && twice.r.nodes.some((n) => n.kind === ATTRIBUTE && n.name === "parent")
    && twice.r.nodes.some((n) => n.kind === DEFAULT && n.name === "parent" && n.value === "Other"));
  const fwd = parentsOf(aot("Thing  |parent (thing)", "Child 1|Parent", "Parent |"));
  check("parent column: a parent written below its child is still its parent",
    fwd.of("Child 1") === "Parent" && fwd.r.errors.length === 0);
  const same = parentsOf(aot("Thing|parent (thing)", "X    |", "X    |X"));
  check("parent column: a child named like its parent is filed under it, and meets the whole-and-part rule",
    same.r.nodes.filter((n) => n.kind === 0)[1].parent === same.r.nodes.filter((n) => n.kind === 0)[0]
    && same.r.errors.some((e) => /sits under another '- /.test(e.message)));
  const bad = parentsOf(aot("Thing|parent (thing)", "A    |Nobody", "B    |B", "C    |D", "D    |C"));
  check("parent column: a name no row carries, a row naming itself and a circle are errors, each row left a row of the Concept",
    bad.r.errors.some((e) => e.line === 2 && /^No row is called 'Nobody'\./.test(e.message) && e.startCol === 6 && e.endCol === 12)
    && bad.r.errors.some((e) => e.line === 3 && /is its own parent\./.test(e.message))
    && bad.r.errors.filter((e) => /^Parents go in a circle: /.test(e.message)).length === 2
    && ["A", "B", "C", "D"].every((n) => bad.of(n) === "Thing"));
  const alias = parentsOf(aot("1. Thing (stuff)|parent (stuff)", "A               |", "B               |A"));
  check("parent column: its (alias) may be any name the Concept answers to, numbering aside", alias.of("B") === "A");
  const plain = parentsOf(aot("Person|parent (person)|age", "Ann   |              |40", "Bob   |Ann           |9", "", "Dog|parent (person)", "Rex|Ann"));
  check("parent column: a 'parent' typed by another Concept is an attribute like any other",
    plain.of("Rex") === "Dog" && plain.r.nodes.some((n) => n.kind === 1 && n.name === "parent" && n.value === "Ann"));
  const noDefault = lint(aot("Thing|parent (thing): X", "A    |"));
  check("parent column: it takes no default, and says so", noDefault.errors.some((e) => /^The parent column can't have a default\./.test(e.message)));
  const chi = lint(aot("Thing  |parent (thing)", "Child 1|Parent", "Parent |"));
  const child = chi.nodes.find((n) => n.name === "Child 1"), parent = chi.nodes.find((n) => n.name === "Parent");
  check("parent column: a child written above its parent is still numbered under it (chi divisible)",
    child.chi % parent.chi === 0n);
}

// What stands one level under a table is the Concept's, never the last row's
{
  const owner = (text, name) => {
    const n = lint(text).nodes.find((x) => x.name === name);
    return n && n.parent.name;
  };
  const trip = aot("Trip|distance", "A   |120", "B   |75", "    total: 195", "    stops");
  check("under a table: a value and a bare attribute are the Concept's",
    owner(trip, "total") === "Trip" && owner(trip, "stops") === "Trip" && lint(trip).errors.length === 0);
  check("under a table: the last row holds only its own cells",
    lint(trip).nodes.find((n) => n.name === "B").children.every((c) => c.cell));
  check("under a table: a blank line above it changes nothing", owner(aot("Trip|distance", "A   |120", "", "    total: 195"), "total") === "Trip");
  check("under a table: a header with no rows yet has its lines too", owner(aot("Trip|distance", "    total: 195"), "total") === "Trip");
  const whole = aot("Trip|distance", "A   |120", "    Leg", "        x: 1", "    - Odd", "        ... why", "    y: 2");
  check("under a table: a sub-Concept, an Example and what they hold keep their places",
    owner(whole, "Leg") === "Trip" && owner(whole, "x") === "Leg" && owner(whole, "Odd") === "Trip" && owner(whole, "y") === "Trip"
    && lint(whole).errors.length === 0);
  const nested = aot("Outer", "    Trip|distance", "    A   |120", "        total: 195", "    other: 1");
  check("under a table: at any depth, and a line level with the table is the table's neighbour",
    owner(nested, "total") === "Trip" && owner(nested, "other") === "Outer");
  const tree = aot("Thing  |parent (thing)|age", "Parent |              |", "Child 1|Parent        |10", "    note: x");
  check("under a table: nor the last row's when that row sits under another", owner(tree, "note") === "Thing" && owner(tree, "Child 1") === "Parent");
  const merged = aot("Order", "    Order|price", "    A    |1", "        deep: 1", "    level: 2");
  check("under a table: a table filling in its Concept's line files them on that Concept",
    owner(merged, "deep") === "Order" && owner(merged, "level") === "Order");
  check("under a table: a bare = line is filed there too",
    lint(aot("Trip|distance", "A   |120", "    =write()")).generators[0].parent.name === "Trip");
  const ends = lint(aot("Trip|distance", "A   |120", "    total: 195", "B   |75"));
  check("under a table: the line ends the table, as any line carrying no pipe does",
    ends.nodes.find((n) => n.name === "B").parent === ends.root);
}

// ---------------------------------------------------------------------------
// any alphabet: case is read from Unicode, so a lowercase first letter means an
// attribute whichever alphabet it is from, and every other first character is a
// capital: a digit, a symbol, a letter of a script with no capitals
// ---------------------------------------------------------------------------
{
  const kindOf = (term) => {
    const r = lint(["Thing", `    ${term}`, ""].join("\n"));
    return r.nodes[1] && r.nodes[1].kind;
  };
  check("alphabets: a lowercase letter of any alphabet opens an attribute",
    kindOf("ête") === ATTRIBUTE && kindOf("цена") === ATTRIBUTE && kindOf("ñandu") === ATTRIBUTE);
  check("alphabets: with a value it is a value line",
    kindOf("één: 1") === DEFAULT && kindOf("ñandu: x") === DEFAULT && kindOf("цена: 3") === DEFAULT);
  check("alphabets: a capital of any alphabet opens a Concept",
    kindOf("Éclair") === CONCEPT && kindOf("Цена") === CONCEPT);
  check("alphabets: a number opens a Concept",
    kindOf("3D Print") === CONCEPT && kindOf("1. Trip") === CONCEPT);
  check("alphabets: a lowercase letter of any alphabet is told by its accent too",
    ["ê", "é", "ñ", "ß", "ц", "ő", "ø", "ω"].every((c) => kindOf(c + "x") === ATTRIBUTE && kindOf(c + "x: 1") === DEFAULT));
  check("alphabets: and its capital opens a Concept",
    ["Ê", "É", "Ñ", "Ц", "Ő", "Ø", "Ω"].every((c) => kindOf(c + "x") === CONCEPT && kindOf(c + "x: 1") === CONCEPT));
  const nameOf = (term) => {
    const r = lint(["Thing", `    ${term}`, ""].join("\n"));
    return r.nodes[1] && r.nodes[1].name;
  };
  const OPENERS = ["2nd Order", "2026", "1. trip", "# Orders", "€ Price", "$ price", "% margin", "@Home", "_private", "*star", "&more",
    "+plus", "/path", "!now", "?why", "<tag>", "[list]", "{set}", "\"quoted\"", "‘x’", "→ next", "½ share", "°C", "😀 mood", "日本語", "العربية", "(Old) trip"];
  check("characters: every other first character opens a Concept, named as it is written",
    OPENERS.every((t) => kindOf(t) === CONCEPT && nameOf(t) === t), OPENERS.filter((t) => kindOf(t) !== CONCEPT || nameOf(t) !== t));
  check("characters: with a value it is that Concept's default, a script with no capitals no exception",
    [...OPENERS, "名前"].every((t) => kindOf(`${t}: 太郎`) === CONCEPT && nameOf(`${t}: 太郎`) === t));
  check("characters: a name in brackets is a name, and brackets behind one an alias",
    nameOf("(draft)") === "(draft)" && nameOf("(draft): x") === "(draft)" && nameOf("Trip (journey)") === "Trip" && nameOf("(Old) Trip (way)") === "(Old) Trip");
  const bound = lint(["Thing", "    ête =@x*2", "    価格 =@x*2", "    Price =@x*2", ""].join("\n"));
  check("characters: a rule is an attribute's, so only a lowercase term has one; a Concept's '=' is its formula",
    bound.nodes.filter((n) => n.kind === ATTRIBUTE && n.constraints).map((n) => n.name).join() === "ête"
    && bound.nodes.filter((n) => n.kind === CONCEPT).map((n) => `${n.name}${n.formula ? " =" + n.formula : ""}`).join() === "Thing,価格 =@x*2,Price =@x*2");
  const headers = ["€ Price: EUR|cost", "# Orders: 0|cost", "日本語: EUR|cost", "@Home: x|cost", "1. Trip: EUR|cost", "Trip: EUR|cost"];
  check("characters: a table's header states a default behind any of them",
    headers.every((h) => {
      const r = lint([h, "A|5", ""].join("\n"));
      const [c, a] = r.nodes;
      return r.errors.length === 0 && c.kind === CONCEPT && c.name === h.split(":")[0] && c.value === h.slice(h.indexOf(":") + 2, h.indexOf("|"))
        && a.kind === ATTRIBUTE && a.name === "cost" && r.nodes.some((n) => n.kind === INDIVIDUAL && n.name === "A");
    }));
  check("characters: a lowercase term with a pipe in its value is still a value, and an Example's line an Example",
    kindOf("rule: a | b") === DEFAULT && kindOf("ête: a | b") === DEFAULT && kindOf("- Ann: x|y") === INDIVIDUAL);
  const shouty = lint(["Thing|Цена", "A|1", ""].join("\n"));
  check("alphabets: a capitalised column is the attribute in any alphabet, and no error",
    !shouty.errors.length && shouty.nodes.some((n) => n.kind === ATTRIBUTE && n.name === "Цена"));
  const columns = (header) => lint([header, `A${"|1".repeat(header.split("|").length - 1)}`, ""].join("\n")).errors.map((e) => e.message);
  check("characters: a column starts with a lowercase letter, and one that does not is told so",
    ["2026", "% margin", "€ price", "# orders", "名前", "_x", "(old)"].every((c) => {
      const said = columns(`Trip|${c}`);
      return said.length === 1 && said[0] === `Column '${c}' must start with a lowercase letter. Put a word in front, as in 'year 2026'.`;
    }), columns("Trip|2026"));
  check("characters: one that states a default or a rule too",
    columns("Trip|3d volume: 5").length === 1 && /^Column '3d volume' must /.test(columns("Trip|3d volume: 5")[0])
    && columns("Trip|2026 =1").length === 1 && /^Column '2026' must /.test(columns("Trip|2026 =1")[0]));
  check("characters: the same columns written with their word first are columns like any other",
    columns("Trip|year 2026|margin %|volume 3d|ête|price (zar)|...").length === 0);
  const low = lint(["ête|size", "A|1", ""].join("\n"));
  check("alphabets: a lowercase first header cell names the Concept in any alphabet, and no error",
    !low.errors.length && low.nodes.some((n) => n.kind === CONCEPT && n.name === "ête")
    && low.nodes.some((n) => n.kind === INDIVIDUAL && n.name === "A"));
  const row = lint(["Trip|cost", "10:30 Standup|5", "Éclair|6", "3D Print|7", ""].join("\n"));
  check("alphabets: a row name opening with a number or a capital of any alphabet stays a row, colon and all",
    row.errors.length === 0 && row.nodes.filter((n) => n.kind === INDIVIDUAL).map((n) => n.name).join() === "10:30 Standup,Éclair,3D Print");
}

// ---------------------------------------------------------------------------
// a `...` line: what Ctrl+/ makes of a line — out of the model, and a table
// goes on past it
// ---------------------------------------------------------------------------
{
  const row = lint(["Trip|cost", "Bus|10", "... Rail|20", "Air|30", ""].join("\n"));
  const names = row.nodes.filter((n) => n.kind === INDIVIDUAL).map((n) => n.name);
  const map = row.nodes.find((n) => n.kind === MAP);
  check("'...' row: it is no Example, and the rows around it are one table",
    row.errors.length === 0 && names.join() === "Bus,Air");
  check("'...' row: it is the table's Concept's Map", map && map.parent.name === "Trip" && map.name === "Rail|20");
  check("'...' row: a row after it keeps the table's columns",
    row.nodes.find((n) => n.name === "Air").children.some((c) => c.name === "cost" && c.value === "30"));
  const line = lint(["Trip", "    cost", "    ... Hotel", "    - Bus", "        cost: 10", ""].join("\n"));
  check("'...' line: out of the model in line form too",
    line.errors.length === 0 && !line.nodes.some((n) => n.kind === CONCEPT && /Hotel/.test(n.name)));
  const two = lint(["Trip", "    ... Hotel", "    ...     cost: 10", "    - Bus", ""].join("\n"));
  check("'...' lines: a parent and its child taken out together read with no error",
    two.errors.length === 0 && two.nodes.filter((n) => n.kind === MAP).length === 2);
  const orphan = lint(["Trip", "    ... Hotel", "        cost: 10", ""].join("\n"));
  check("'...' line: a parent taken out with its child left behind is the Map error",
    orphan.errors.some((e) => /^Nothing can go under a '\.\.\.' line\./.test(e.message)));
  const shallow = lint(["Trip", "    Pet|age", "    Rex|3", "... rest", "Other", ""].join("\n"));
  check("'...' line: one shallower than the rows still ends the table",
    shallow.errors.length === 0 && shallow.nodes.find((n) => n.kind === MAP).parent === shallow.root);
}

// ---------------------------------------------------------------------------
// a tab: a value or a name holds none, and the indentation is still the indent's
// ---------------------------------------------------------------------------
{
  const tabError = (r) => r.errors.filter((e) => / contains a tab\. Replace it with a space\.$/.test(e.message));
  const inValue = lint(["Thing", "    note: one\ttwo", ""].join("\n"));
  check("tab: inside a value it is an error, squiggled on the tab",
    tabError(inValue).length === 1 && tabError(inValue)[0].startCol === 13 && tabError(inValue)[0].endCol === 14
    && /^'one⇥two' contains a tab\./.test(tabError(inValue)[0].message));
  const inRow = lint(["Thing|note", "A|one\ttwo", "B\tC|x", ""].join("\n"));
  check("tab: inside a table cell and an Example's name likewise",
    tabError(inRow).length === 2 && tabError(inRow).some((e) => /^'B⇥C' contains a tab\./.test(e.message)));
  const pasted = lint(["Name\tAge", "Ann\t30", ""].join("\n"));
  check("tab: tab-separated lines pasted outside a table are flagged, so the Quick Fix can make them a table",
    tabError(pasted).length === 2);
  const inFormula = lint(["Thing", "    note: =len(\"a\tb\")", ""].join("\n"));
  check("tab: inside a formula it is Python's own, and no error", tabError(inFormula).length === 0);
  const leading = lint(["Thing", "\tfoo", ""].join("\n"));
  check("tab: in the indentation it is still an error, and reads as a level",
    leading.errors.some((e) => /^Tab used to indent\./.test(e.message)) && leading.nodes.find((n) => n.name === "foo").depth === 1);
}

// ---------------------------------------------------------------------------
// no line can stall a keystroke's parse
// ---------------------------------------------------------------------------
{
  const quick = (name, text) => {
    const t = Date.now();
    lint(text);
    const ms = Date.now() - t;
    check(`pathological line: ${name} (${ms} ms)`, ms < 1500);
  };
  quick("a line of nothing but '='", "x " + "= ".repeat(3200) + "\n");
  quick("a long line of mixed operators", "x " + ">= <= = ".repeat(1200) + "\n");
  quick("a bound made of a long reference", "x =@" + "a ".repeat(2000) + "\n");
  quick("a paragraph at the left margin", "Word " + Array.from({ length: 1600 }, (_, i) => `word${i}`).join(" ") + "\nOther\n");
  const ruled = lint(["Thing", "    age =@born*2 if @born else 0", ""].join("\n")).nodes.find((n) => n.name === "age");
  check("pathological line: an ordinary rule still reads as one, whole", ruled && ruled.constraints.length === 1
    && ruled.constraints[0].formula === "@born*2 if @born else 0");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
