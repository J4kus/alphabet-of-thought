// Smoke test for filing by facts (src/refile.js), the reasoner's answer about
// one Concept (subsumption.whereOf), what follows for each Example
// (src/facts.js), why each finding of the reasoner and the row audit holds
// (the justification it carries), and the verify.js flags over them:
// --refile, --where and --facts.
//
// Plain Node script, no framework — run with: node out/test-refile.js
// Fixtures on disk live in os.tmpdir(), since a folder under OneDrive gets
// rewritten mid-test.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { lint, tree } = require("../src/linter");
const { subsume, whereOf } = require("../src/subsumption");
const { audit } = require("../src/fca");
const refile = require("../src/refile");
const { factsOf } = require("../src/facts");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

const VERIFY = path.join(__dirname, "..", "verify.js");
const moved = (text, line, kind) => {
  const lines = text.split("\n");
  const { root, nodes } = tree(text);
  return refile.offersAt(lines, root, nodes, line, kind)
    .map((o) => ({ title: `Move '${o.node.name}' under '${o.target.name}'`, text: refile.applyEdits(lines, o.edits).join("\n") }));
};

const MENU = [
  "Pizza",          // 1
  "    base",
  "    topping",
  "    Cheesy Pizza", // 4
  "        cheese topping",
  "        melted",
  "    Vegetarian Pizza", // 7
  "        meat free",
  "        vegetable topping",
  "    Hawaiian Pizza", // 10
  "        cheese topping",
  "        melted",
  "        fruit",
  "        - Aloha",
  "",
  "Seafood Pizza", // 16
  "    base",
  "    topping",
  "    cheese topping",
  "    melted",
  "    fish",
].join("\n");

// --- 1. the reasoner says where a misfiled Concept goes -----------------------
{
  const { root, nodes } = tree(MENU);
  const found = subsume(root, nodes).findings.filter((f) => f.move);
  const hawaiian = found.find((f) => f.line === 10);
  const seafood = found.find((f) => f.line === 16);
  check("a misfiling carries its move: the Concept and the kind it goes under",
    hawaiian && hawaiian.move.node.name === "Hawaiian Pizza" && hawaiian.move.to.map((d) => d.name).join() === "Cheesy Pizza");
  check("a misfiled Concept at the top level is said to be there, never 'filed under' a nameless top",
    seafood && /, but it is written at the file's top level\. Move it under 'Cheesy Pizza', or give 'Cheesy Pizza' an attribute 'Seafood Pizza' lacks\.$/.test(seafood.message)
      && !/filed under ''/.test(seafood.message), seafood && seafood.message);
  const { errors } = lint(MENU);
  check("the editor's message is the same one, so the lightbulb finds it",
    errors.some((e) => e.line === 16 && /^'Seafood Pizza' has every attribute of 'Cheesy Pizza', so it is a kind of /.test(e.message)));
}

// --- 2. a Concept moves whole, last under its kind -----------------------------
{
  const [offer] = moved(MENU, 10, "concept");
  check("the lightbulb's move: 'Move 'Hawaiian Pizza' under 'Cheesy Pizza''", offer && offer.title === "Move 'Hawaiian Pizza' under 'Cheesy Pizza'");
  const want = [
    "Pizza", "    base", "    topping", "    Cheesy Pizza", "        cheese topping", "        melted",
    "        Hawaiian Pizza", "            cheese topping", "            melted", "            fruit", "            - Aloha",
    "    Vegetarian Pizza", "        meat free", "        vegetable topping",
  ].join("\n");
  check("the Concept and everything under it move, re-indented, after its new kind's last line",
    offer && offer.text.startsWith(want + "\n\nSeafood Pizza"), offer && offer.text);
  const [top] = moved(MENU, 16, "concept");
  check("a Concept at the end of the file moves with the blank line before it, so none is left behind",
    top && top.text.endsWith("            fish\n    Vegetarian Pizza\n        meat free\n        vegetable topping\n    Hawaiian Pizza\n        cheese topping\n        melted\n        fruit\n        - Aloha"), top && JSON.stringify(top.text));
  const after = top && tree(top.text);
  check("after the move the reasoner places it where it now stands",
    after && !subsume(after.root, after.nodes).findings.some((f) => /Seafood Pizza/.test(f.message)));
}
{
  // a table Concept moves with its rows and the lines under its grid, above
  // the '...' that ends its new kind
  const text = [
    "Contract",
    "    discount <=@max discount",
    "    Standard Contract|customer|annual value|discount",
    "    Kite 2026        |Kite    |$20,000     |15%",
    "        max discount: 20%",
    "    ...",
    "Enterprise Contract|customer|annual value|discount",
    "Acme 2026          |Acme    |$100,000    |30%",
    "    max discount: 35%",
  ].join("\n");
  const lines = text.split("\n");
  const { nodes } = tree(text);
  const edits = refile.moveConcept(lines, nodes.find((n) => n.name === "Enterprise Contract"), nodes.find((n) => n.name === "Contract"));
  check("a table moves with its rows and the lines under it, above the '...' that ends its new kind",
    edits && refile.applyEdits(lines, edits).join("\n") === [
      "Contract",
      "    discount <=@max discount",
      "    Standard Contract|customer|annual value|discount",
      "    Kite 2026        |Kite    |$20,000     |15%",
      "        max discount: 20%",
      "    Enterprise Contract|customer|annual value|discount",
      "    Acme 2026          |Acme    |$100,000    |30%",
      "        max discount: 35%",
      "    ...",
    ].join("\n"), edits && refile.applyEdits(lines, edits).join("\n"));
  check("nothing moves under what it already stands under, or into itself",
    refile.moveConcept(lines, nodes.find((n) => n.name === "Standard Contract"), nodes.find((n) => n.name === "Contract")) === null
      && refile.moveConcept(lines, nodes.find((n) => n.name === "Contract"), nodes.find((n) => n.name === "Standard Contract")) === null);
}

// --- 3. an Example lands in the form its new Concept is written in -------------
{
  const lines2lines = [
    "Mammal", "    feeds milk", "    - Dog", "        feeds milk: yes", "    - Cat", "        feeds milk: yes",
    "Bird", "    has wings", "    - Sparrow", "        has wings: yes", "    - Bat", "        has wings: yes", "        feeds milk: yes",
  ].join("\n");
  const [bat] = moved(lines2lines, 11, "example");
  check("drift: a '- ' line moves after its new Concept's last Example",
    bat && bat.title === "Move 'Bat' under 'Mammal'" && bat.text === [
      "Mammal", "    feeds milk", "    - Dog", "        feeds milk: yes", "    - Cat", "        feeds milk: yes",
      "    - Bat", "        has wings: yes", "        feeds milk: yes",
      "Bird", "    has wings", "    - Sparrow", "        has wings: yes",
    ].join("\n"), bat && bat.text);

  const rows = ["Mammal|feeds milk", "Dog   |yes", "Cat   |yes", "", "Bird|has wings|feeds milk", "Sparrow|yes|", "Bat    |yes|yes"].join("\n");
  const [row] = moved(rows, 7, "example");
  check("drift: a row becomes a row of the other table, which gains a column for a value it lacks",
    row && row.text === ["Mammal|feeds milk|has wings", "Dog   |yes       |", "Cat   |yes       |", "Bat   |yes       |yes", "", "Bird|has wings|feeds milk", "Sparrow|yes|"].join("\n"), row && row.text);

  const rowToLines = ["Mammal", "    feeds milk", "    - Dog", "        feeds milk: yes", "    - Cat", "        feeds milk: yes",
    "Bird|has wings|feeds milk", "Sparrow|yes|", "Bat    |yes|yes"].join("\n");
  const [r2l] = moved(rowToLines, 9, "example");
  check("drift: a row becomes a '- ' line with a line for each value it fills",
    r2l && r2l.text.split("\n").slice(6, 9).join("|") === "    - Bat|        has wings: yes|        feeds milk: yes"
      && !/Bat    \|/.test(r2l.text), r2l && r2l.text);

  const linesToRow = ["Mammal|feeds milk", "Dog   |yes", "Cat   |yes", "Bird", "    has wings", "    - Sparrow", "        has wings: yes",
    "    - Bat", "        has wings: yes", "        feeds milk: yes", "        ... is it a bird at all?"].join("\n");
  const [l2r] = moved(linesToRow, 8, "example");
  check("drift: a '- ' line becomes a row, its '...' in the '...' column",
    l2r && l2r.text.split("\n")[3] === "Bat   |yes       |yes      |... is it a bird at all?" && !/- Bat/.test(l2r.text), l2r && l2r.text);

  const parts = lines2lines.replace("        feeds milk: yes\n", "        feeds milk: yes\n").replace(/(    - Bat\n)/, "$1").concat("\n        - Wing");
  const partsLines = parts.split("\n");
  const { nodes: pn } = tree(parts);
  const batNode = pn.find((n) => n.name === "Bat");
  const mammal = pn.find((n) => n.name === "Mammal");
  check("an Example with parts still moves whole into a Concept written as lines", !!refile.moveExample(partsLines, batNode, mammal));
  const tableMammal = ["Mammal|feeds milk", "Dog|yes", "Cat|yes", "Bird", "    has wings", "    - Bat", "        has wings: yes", "        feeds milk: yes", "        - Wing"].join("\n");
  const { nodes: tn } = tree(tableMammal);
  check("but has no row to become, so it is not moved into a table",
    refile.moveExample(tableMammal.split("\n"), tn.find((n) => n.name === "Bat"), tn.find((n) => n.name === "Mammal")) === null);
  const taken = ["Mammal", "    feeds milk", "    - Bat", "        feeds milk: yes", "Bird", "    has wings", "    - Bat", "        has wings: yes", "        feeds milk: yes"].join("\n");
  const { nodes: kn } = tree(taken);
  check("nothing moves onto a name its new Concept already lists",
    refile.moveExample(taken.split("\n"), kn.filter((n) => n.name === "Bat")[1], kn.find((n) => n.name === "Mammal")) === null);
  check("a line no finding stands on offers nothing", moved(lines2lines, 9, "example").length === 0 && moved(MENU, 4, "concept").length === 0);
}

// --- 4. every Concept filed where its facts say --------------------------------
{
  const flat = [
    "Animal", "    breathes", "    moves",
    "Mammal", "    breathes", "    moves", "    feeds milk", "    has fur",
    "Dog", "    breathes", "    moves", "    feeds milk", "    has fur", "    barks", "    fetches",
  ].join("\n");
  const { text, moves } = refile.fileEveryConcept(flat);
  check("a flat file of Concepts becomes the tree their facts say",
    text === [
      "Animal", "    breathes", "    moves",
      "    Mammal", "        breathes", "        moves", "        feeds milk", "        has fur",
      "        Dog", "            breathes", "            moves", "            feeds milk", "            has fur", "            barks", "            fetches",
    ].join("\n"), text);
  check("each move is reported, with where it was",
    JSON.stringify(moves) === JSON.stringify([{ name: "Mammal", to: "Animal", from: null }, { name: "Dog", to: "Mammal", from: null }]), JSON.stringify(moves));
  const again = refile.fileEveryConcept(text);
  check("a second run changes nothing", again.text === text && again.moves.length === 0);
  const twoKinds = refile.fileEveryConcept(MENU.replace("    Hawaiian Pizza", "    Margherita Pizza\n        meat free\n        vegetable topping\n        cheese topping\n        melted\n    Hawaiian Pizza"));
  check("a Concept whose facts name two kinds stays where it is", !twoKinds.moves.some((m) => m.name === "Margherita Pizza"));
  const crlf = refile.fileEveryConcept(flat.replace(/\n/g, "\r\n"));
  check("a file written with CRLF stays CRLF", crlf.text === text.replace(/\n/g, "\r\n"));
}

// --- 5. where a Concept belongs by its facts -----------------------------------
{
  const { root, nodes } = tree(MENU);
  const w = whereOf(root, nodes, nodes.find((n) => n.name === "Hawaiian Pizza"));
  check("whereOf: a misfiled Concept's kind, and that it is not filed there",
    w && w.kinds.length === 1 && w.kinds[0][0].name === "Cheesy Pizza" && !w.placed);
  const cheesy = whereOf(root, nodes, nodes.find((n) => n.name === "Cheesy Pizza"));
  check("whereOf: a Concept filed under its kind, and the kinds that belong under it",
    cheesy.placed && cheesy.under.map((c) => c.name).join() === "Hawaiian Pizza,Seafood Pizza" && cheesy.asKind === null);
  const both = MENU.replace("    Hawaiian Pizza", "    Margherita Pizza\n        meat free\n        vegetable topping\n        cheese topping\n        melted\n    Hawaiian Pizza");
  const t2 = tree(both);
  const m = whereOf(t2.root, t2.nodes, t2.nodes.find((n) => n.name === "Margherita Pizza"));
  check("whereOf: two kinds, neither of which is the other", m.kinds.length === 2);
  const open = whereOf(t2.root, t2.nodes, t2.nodes.find((n) => n.name === "Seafood Pizza"));
  check("whereOf: a Concept no other kind's facts take in has nothing under it", open.under.length === 0);
  const rows = tree(["Pet", "    owner", "    name", "    Dog Pet", "        barks", "        fetches", "        - Rex", "            barks: yes", "            fetches: yes",
    "    Cat Pet", "        purrs", "        climbs", "        - Tom", "            purrs: yes"].join("\n"));
  const dog = whereOf(rows.root, rows.nodes, rows.nodes.find((n) => n.name === "Dog Pet"));
  check("whereOf: the Examples whose facts take in its whole definition", dog.examples.map((e) => e.name).join() === "Rex");
  const thin = tree(["Thing", "    weight", "    Box", "        - Crate"].join("\n"));
  check("whereOf: a Concept with fewer than two facts is no one's kind",
    whereOf(thin.root, thin.nodes, thin.nodes.find((n) => n.name === "Thing")).asKind === "thin");
}

// --- 6. what follows for each Example ------------------------------------------
{
  const text = [
    "Currency: EUR",
    "Contract",
    "    currency",
    "    discount =(\"10%\", \"15%\", \"20%\")",
    "    net =@annual value*(1-@discount)",
    "    Standard Contract|customer|annual value|discount|net",
    "    Kite 2026        |Kite    |$20,000     |15%     |$17,000",
    "        max discount: 20%",
    "Item",
    "    price",
    "    note",
    "    - Pen",
    "        price: 5",
    "        vat: 1 =@price*0.2",
  ].join("\n");
  const { root, nodes } = tree(text);
  const all = factsOf(root, nodes, text.split("\n"));
  const kite = all.find((f) => f.node.name === "Kite 2026");
  const val = (f, attr) => f.values.find((v) => v.attr === attr);
  check("facts: the kinds an Example is filed under, the most general first", kite && kite.kinds.map((k) => k.name).join(" > ") === "Contract > Standard Contract");
  check("facts: a value of its own", val(kite, "customer").own && val(kite, "customer").value === "Kite");
  check("facts: an inherited value says where it came from",
    val(kite, "max discount").value === "20%" && !val(kite, "max discount").own && val(kite, "max discount").from.name === "Standard Contract" && val(kite, "max discount").fromLine === 8);
  check("facts: a type's default, said to be one", val(kite, "currency").value === "EUR" && val(kite, "currency").typeDefault);
  check("facts: the rule over a value, quoted as check.js quotes it",
    JSON.stringify(val(kite, "discount").rules) === JSON.stringify([{ text: 'discount =("10%", "15%", "20%")', line: 4 }]));
  check("facts: the definition that gives a value", JSON.stringify(val(kite, "net").formula) === JSON.stringify({ text: "net =@annual value*(1-@discount)", line: 5 }));
  const pen = all.find((f) => f.node.name === "Pen");
  check("facts: a value's own formula", JSON.stringify(val(pen, "vat").formula) === JSON.stringify({ text: "=@price*0.2", line: 14 }));
  check("facts: an attribute declared and valued by nothing", val(pen, "note").value === null && val(pen, "note").from.name === "Item");
  const cells = ["Order|price|qty =(1, 2, 3)", "A|10|3 =1+2"].join("\n");
  const c = tree(cells);
  const a = factsOf(c.root, c.nodes, cells.split("\n"))[0];
  const qty = val(a, "qty");
  check("facts: a cell's own formula, and the rule beside it",
    JSON.stringify([qty.formula, qty.rules]) === JSON.stringify([{ text: "=1+2", line: 2 }, [{ text: "qty =(1, 2, 3)", line: 1 }]]), JSON.stringify([qty.formula, qty.rules]));
}

// --- 7. why: each finding says what its verdict rests on -------------------------
// A kind's definition, each fact with the line that gives it to the Concept (or
// Example) judged: the finding's `why`, and its related lines too.
{
  const said = (why) => why && why.map((w) => `${w.line}${w.startCol !== undefined ? `:${w.startCol}-${w.endCol}` : ""} ${w.message}`);
  const whyOf = (text, line) => {
    const f = lint(text).errors.find((e) => e.line === line && e.why);
    return f && said(f.why);
  };
  const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);

  const hawaiian = whyOf(MENU, 10);
  check("a misfiling's why: the kind and how many facts define it, then each fact with the line that gives it",
    same(hawaiian, [
      "4 'Cheesy Pizza' is defined by these 3 facts",
      "10 'Pizza' — a word of the name 'Hawaiian Pizza'",
      "11 'cheese topping' — stated here",
      "12 'melted' — stated here",
    ]), JSON.stringify(hawaiian));
  const f10 = lint(MENU).errors.find((e) => e.line === 10);
  check("the why is the finding's related lines too, the kind first, so the editor shows it and links the kind",
    f10 && JSON.stringify(f10.related) === JSON.stringify(f10.why) && f10.related[0].line === 4);

  const KINDS = ["Animal", "    Fish", "        fins", "        scales", "    Bird", "        wings", "        beak",
    "        Trout", "            fins", "            scales", "            spots"].join("\n");
  const trout = whyOf(KINDS, 8);
  check("two kinds: each kind's definition in turn, and an inherited fact names where it is inherited from",
    same(trout, [
      "2 'Fish' is one kind its facts satisfy, defined by these 2 facts",
      "9 'fins' — stated here",
      "10 'scales' — stated here",
      "5 'Bird' is the other, defined by these 2 facts",
      "6 'wings' — inherited from 'Bird'",
      "7 'beak' — inherited from 'Bird'",
    ]), JSON.stringify(trout));

  // the kinds told apart only by their rules: the why shows the rules are no facts
  const DEALS = ["Contract", "    discount =(\"5%\", \"35%\")", "    Premium Contract", "        discount =(\"40%\", \"50%\")",
    "    Standard Contract", "        discount =(\"10%\", \"20%\")"].join("\n");
  const standard = whyOf(DEALS, 5);
  check("one definition twice: the shared facts, and a rule on a fact's line is said to be no part of the definition",
    same(standard, [
      "3 'Premium Contract' is defined by the same 2 facts",
      "5 'Contract' — a word of the name 'Standard Contract'",
      "6 'discount' — stated here; its rule '=(\"10%\", \"20%\")' is not part of the definition",
    ]), JSON.stringify(standard));

  const LOOP = ["Top", "    a", "    Aa", "        b", "        c", "Other", "    b", "    Bb", "        a", "        c"].join("\n");
  const loop = whyOf(LOOP, 8);
  check("a loop: every link, starting from the member it is reported on, so the first place to go is another member",
    same(loop, [
      "3 'Bb' is a 'Aa', which is defined by these 2 facts",
      "7 'b' — inherited from 'Other'",
      "10 'c' — stated here",
      "8 'Aa' is a 'Bb', which is defined by these 2 facts",
      "2 'a' — inherited from 'Top'",
      "5 'c' — stated here",
    ]), JSON.stringify(loop));

  const SOURCES = ["Operation", "    - Arithmetic", "        - Ratio", "        - Sum", "Topping", "    - Cheese", "    - Ham",
    "Measure", "    Derived", "        operation: Arithmetic", "        unit", "    Speed", "        operation: Ratio", "        unit", "        distance",
    "Pizza", "    base", "    Cheesy Pizza", "        cheese topping", "        melted",
    "    Pizza Hawaii", "        melted", "        fruit", "        cheese topping"].join("\n");
  const speed = whyOf(SOURCES, 12);
  check("a value read as the kind its Example is filed under, said once for its line (its attribute folded in)",
    same(speed, [
      "9 'Derived' is defined by these 2 facts",
      "13 'operation: Arithmetic' — 'operation: Ratio' names 'Ratio', filed under 'Arithmetic'",
      "14 'unit' — stated here",
    ]), JSON.stringify(speed));
  const typed = whyOf(SOURCES, 21);
  check("the Concept an attribute is typed by is a fact of its own, on the attribute's line",
    typed && typed.includes("24 'cheese topping' — stated here") && typed.includes("24 'Topping' — 'cheese topping' is typed by 'Topping'")
      && typed[0] === "18 'Cheesy Pizza' is defined by these 4 facts", JSON.stringify(typed));

  // the row audit: a drifting row, each attribute on its cell
  const ZOO = ["Animal", "    Mammal", "        - Dog", "            fur: yes", "            milk: yes", "        - Bat", "            fur: yes",
    "            milk: yes", "    Fish|fins|fur|milk", "    Trout|yes||", "    Whale|yes|yes|yes"].join("\n");
  const zoo = tree(ZOO);
  const drift = audit(zoo.root, zoo.nodes).findings.find((f) => f.line === 11);
  check("a drifting row: what the kind's Examples all carry, each on the cell of the row that gives it",
    drift && same(said(drift.why), [
      "2 the Examples of 'Mammal' all carry these 2 attributes",
      "11:14-17 'fur: yes' — stated here",
      "11:18-21 'milk: yes' — stated here",
    ]) && JSON.stringify(drift.related) === JSON.stringify(drift.why), drift && JSON.stringify(said(drift.why)));
  const one = tree(["Mammal|feeds milk", "Dog   |yes", "Cat   |yes", "", "Bird|has wings|feeds milk", "Sparrow|yes|", "Bat    |yes|yes"].join("\n"));
  const bat = audit(one.root, one.nodes).findings.find((f) => f.line === 7);
  check("one attribute is 'this one attribute', never 'these 1'",
    bat && bat.why[0].message === "the Examples of 'Mammal' all carry this one attribute", bat && JSON.stringify(said(bat.why)));

  // a column read from the default of the Concept typing the attribute
  const priced = tree(["Currency: EUR", "    - EUR", "    - USD", "Order", "    currency", "    - A1"].join("\n"));
  const { buildContext } = require("../src/fca");
  const { factsSaid, derive } = require("../src/subsumption");
  const ctx = buildContext(priced.root, priced.nodes);
  const a1 = ctx.objects.find((g) => g.name === "A1");
  check("a value read from a type's default is said to be that Concept's default",
    same(said(factsSaid(["currency: eur"], ctx.sourcesOf(a1), a1)), ["1 'currency: EUR' — the default of 'Currency', which types 'currency'"]),
    JSON.stringify(said(factsSaid(["currency: eur"], ctx.sourcesOf(a1), a1))));

  // where each fact comes from must cover exactly what the reasoner and the row
  // audit hold in force, or a why could leave a fact out: every example file
  const examples = path.join(__dirname, "..", "examples");
  const keyset = (keys) => [...keys].sort().join("\0");
  let concepts = 0, rows = 0;
  const off = [];
  for (const f of fs.readdirSync(examples).filter((x) => x.endsWith(".aot"))) {
    const { root, nodes } = tree(fs.readFileSync(path.join(examples, f), "utf8"));
    const d = derive(root, nodes);
    for (const c of d.all) {
      concepts++;
      if (keyset(d.sourcesOf(c).keys()) !== keyset(d.effIntent.get(c))) off.push(`${f}: ${c.name}`);
    }
    const context = buildContext(root, nodes);
    for (const g of context.objects) {
      rows++;
      if (keyset(context.sourcesOf(g).keys()) !== keyset(context.intents.get(g))) off.push(`${f}: - ${g.name}`);
    }
  }
  check(`where each fact comes from covers exactly the facts in force, for all ${concepts} Concepts and ${rows} Examples of examples/`,
    off.length === 0 && concepts > 100 && rows > 100, off.slice(0, 5).join("; "));
}

// --- 8. the command line ---------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aot-refile-"));
try {
  fs.mkdirSync(path.join(dir, ".git"));
  const run = (file, args) => spawnSync(process.execPath, [VERIFY, file, ...args], { cwd: dir, encoding: "utf8", timeout: 60000 });
  fs.writeFileSync(path.join(dir, "menu.aot"), MENU);

  // the why, under the error it explains, in both commands
  const WHY = "\n    line 4: 'Cheesy Pizza' is defined by these 3 facts\n    line 10: 'Pizza' — a word of the name 'Hawaiian Pizza'"
    + "\n    line 11: 'cheese topping' — stated here\n    line 12: 'melted' — stated here\n";
  const verified = run("menu.aot", []);
  check("verify.js prints each finding's why under it, one line each",
    verified.status === 1 && verified.stdout.includes(`menu.aot:10: error: 'Hawaiian Pizza' has every attribute of 'Cheesy Pizza'`)
      && verified.stdout.includes(`an attribute 'Hawaiian Pizza' lacks.${WHY}menu.aot:16: error:`), verified.stdout);
  const checked = spawnSync(process.execPath, [path.join(__dirname, "..", "check.js"), "menu.aot"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  check("check.js prints the same why under the same error",
    checked.status === 1 && checked.stdout.includes(`an attribute 'Hawaiian Pizza' lacks.${WHY}menu.aot:16: error:`), checked.stdout + checked.stderr);

  const where = run("menu.aot", ["--where", "Hawaiian Pizza"]);
  check("--where a Concept: where it is filed, and where its facts put it",
    where.status === 0 && where.stdout.includes("'Hawaiian Pizza' (line 10), filed under 'Pizza'")
      && where.stdout.includes("=> file it under 'Cheesy Pizza' (line 4): its facts take in that Concept's whole definition"), where.stdout + where.stderr);
  check("--where says why: the kind's definition, each fact with the line that gives it",
    where.stdout.includes("whole definition\n   'Cheesy Pizza' is defined by these 3 facts:\n     line 10: 'Pizza' — a word of the name 'Hawaiian Pizza'"
      + "\n     line 11: 'cheese topping' — stated here\n     line 12: 'melted' — stated here\n"), where.stdout);
  const asked = run("menu.aot", ["--where", "Calzone Pizza", "cheese topping", "melted", "folded"]);
  check("--where a Concept described by its facts, read as it would be if written",
    asked.status === 0 && asked.stdout.includes("a Concept named 'Calzone Pizza' stating cheese topping, melted, folded")
      && asked.stdout.includes("=> file it under 'Cheesy Pizza' (line 4)"), asked.stdout + asked.stderr);
  check("--where for a described Concept: its facts are the query's, with no line number past the file's",
    asked.stdout.includes("   'Cheesy Pizza' is defined by these 3 facts:\n     'Pizza' — a word of the name 'Calzone Pizza'"
      + "\n     'cheese topping' — stated in the query\n     'melted' — stated in the query\n"), asked.stdout);
  const above = run("menu.aot", ["--where", "cheese topping", "melted"]);
  check("--where: the kinds a new Concept would become the nearest kind of",
    above.stdout.includes("kinds that belong under it by their facts: 'Cheesy Pizza' (line 4), filed under 'Pizza'"), above.stdout);
  const notFact = run("menu.aot", ["--where", "cheese topping", "Melted"]);
  const twice = run("menu.aot", ["--where", "Pizza", "crust"]);
  check("--where refuses a capitalised fact, and facts for a Concept already written (exit 2)",
    notFact.status === 2 && /'Melted' is no fact/.test(notFact.stderr) && twice.status === 2 && /'Pizza' is written already \(line 1\)/.test(twice.stderr), notFact.stderr + twice.stderr);
  check("--where leaves the file as it was", fs.readFileSync(path.join(dir, "menu.aot"), "utf8") === MENU);

  fs.writeFileSync(path.join(dir, "deals.aot"), ["Contract", "    discount =(\"10%\", \"15%\", \"20%\")", "    Standard Contract|customer|discount", "    Kite 2026        |Kite    |15%", "        max discount: 20%"].join("\n"));
  const facts = run("deals.aot", ["--facts"]);
  check("--facts: each Example with its kinds, and each value with where it came from and the rule over it",
    facts.status === 0 && facts.stdout.includes("- Kite 2026   (line 4)\n    kinds: Contract ▸ Standard Contract\n    customer: Kite\n    discount: 15% — rule 'discount =(\"10%\", \"15%\", \"20%\")' (line 2)\n    max discount: 20% — from 'Standard Contract' (line 5)")
      && /\n1 Example\n$/.test(facts.stdout), facts.stdout);
  const one = run("deals.aot", ["--facts", "Kite 2026"]);
  const none = run("deals.aot", ["--facts", "Nobody"]);
  check("--facts X: one Example's facts, and exit 2 for a name the file lacks", one.status === 0 && one.stdout.startsWith("- Kite 2026") && none.status === 2, one.stdout + none.stderr);

  const refiled = run("menu.aot", ["--refile"]);
  const written = fs.readFileSync(path.join(dir, "menu.aot"), "utf8");
  check("--refile moves every misfiled Concept, says so, writes the file and checks it",
    refiled.stdout.includes("menu.aot: moved 'Hawaiian Pizza' under 'Cheesy Pizza' (it was under 'Pizza')")
      && refiled.stdout.includes("menu.aot: moved 'Seafood Pizza' under 'Cheesy Pizza' (it was at the file's top level)")
      && refiled.stdout.includes("2 Concepts moved, and menu.aot written")
      && /violations V = 0/.test(refiled.stdout) && refiled.status === 0
      && written === refile.fileEveryConcept(MENU).text, refiled.stdout + refiled.stderr);
  const still = run("menu.aot", ["--refile"]);
  check("--refile on a file already filed changes nothing", still.stdout.startsWith("every Concept is filed under the kind its facts name")
    && fs.readFileSync(path.join(dir, "menu.aot"), "utf8") === written);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
