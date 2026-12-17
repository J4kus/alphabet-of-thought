// Every finding says what is wrong, then what to do: `<problem>. <fix>.`, in
// short sentences that quote the file's own words. No theory: no primes, no
// `V`, no "expected 0", no differentia, no "Reflexivity". docs/checks.md is
// where a rule's reasons live.
//
// Each case fires one rule and pins the words its message opens with. Every
// message any fixture produces, the case's own or incidental, must also read
// that way. A new rule is only held to this once a fixture here raises it:
// give it a case.
//
// Plain Node script, no framework — run with: node out/test-messages.js
const { lint } = require("../src/linter");
const { suggest } = require("../src/fca");
const godel = require("../src/godel");
const armstrong = require("../src/armstrong");
const repo = require("../src/repo");
const synonyms = require("../src/synonyms");
const spelling = require("../src/spelling");
const { unlistedValues } = require("../src/crosslinks");

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failures++;
}

const aot = (...lines) => lines.join("\n");

// what every message is: sentences, opening with a capital or with what it
// quotes and ending in a full stop, with no dash joining a fix to a reason and
// no word of the theory behind the rule
const THEORY = /\bprimes?\b|\bdifferentia\b|\bradical\b|\bReflexivity\b|\bTransitivity\b|\badvisory\b|\bexpected \d|\bnot counted in V\b|\bV = |\(G = | mod \d/i;
const plain = (m) => /^['A-Z]/.test(m) && /\.\)?$/.test(m) && !m.includes(" — ") && !THEORY.test(m);

const seen = new Set();
// a case: one of `messages` opens with `start` (a string), or is matched by it
// (a regular expression), and reads plainly
function opens(name, messages, start) {
  for (const m of messages) seen.add(m);
  const hit = messages.find((m) => (typeof start === "string" ? m.startsWith(start) : start.test(m)));
  check(`${name}: opens with ${typeof start === "string" ? `'${start}'` : start}`, !!hit && plain(hit));
  if (!hit) console.log(`     got ${JSON.stringify(messages)}`);
}

// every finding a fixture raised, whole: what it says and where it points
const raised = [];
const kept = (findings) => { raised.push(...findings); return findings; };
const said = (r) => kept([...r.errors, ...r.warnings]).map((f) => f.message);
const linted = (text) => said(lint(text));

// --- the syntax and the tables ----------------------------------------------
const nine = Array.from({ length: 9 }, (_, i) => `    ${"ABCDEFGHI"[i]}${"ABCDEFGHI"[i]}\n        - x${i}\n        - y${i}`);
for (const [name, text, start] of [
  ["a tab", aot("Thing", "\tfoo"), "Tab used to indent. Use 4 spaces per level instead."],
  ["an uneven indent", aot("Thing", "  foo"), "Indented 2 spaces. Use a multiple of 4: 0 or 4."],
  ["a depth jump", aot("Thing", "        foo"), "Indented 2 levels deeper than the line above."],
  ["a bare =", aot("="), "Nothing after '='. Write a formula, or delete the line."],
  ["no space after a dash", aot("Thing", "    -Apple"), "Missing space after '-'. Write '- Apple'."],
  ["an empty header default", aot("Currency:|symbol", "Euro|x"), "Nothing after 'Currency:'."],
  ["a derived header default", aot("Currency: =1|symbol", "Euro|x"), "A Concept's default can't be a formula."],
  ["an empty first header cell", aot("|age", "Ann|3"), "First header cell is empty."],
  ["two defaults", aot("Person: a", "    Person: b|age", "    Ann|3"), "'Person' has two defaults: 'a' (line 1) and 'b' (header). Keep one."],
  ["an empty Concept derivation", aot("Thing ="), "Nothing after 'Thing ='."],
  ["a second '...' column", aot("Thing|...|...", "A||"), "Second '...' column."],
  ["a tab in a value", aot("Thing", "    note: one\ttwo"), "'one⇥two' contains a tab. Replace it with a space."],
  ["two rows carrying the same data", aot("Pay|amount|payee|date", "P1|1,234|Shop|2026-01-05", "P2|1,234|Shop|2026-01-05", "P3|9|Rent|2026-01-06"), "'P1' and 'P2' have the same values"],
  ["a default on the parent column", aot("Thing|parent (thing): x", "A|"), "The parent column can't have a default. Delete ': x'."],
  ["a column opening with no letter", aot("Thing|2026", "A|1"), "Column '2026' must start with a lowercase letter."],
  ["an empty column default", aot("Thing|size:", "A|1"), "Nothing after 'size:'."],
  ["a derived column default", aot("Thing|size: =1", "A|1"), "A default in a header can't be a formula."],
  ["a formula on the parent column", aot("Thing|parent (thing) =1", "A|"), "The parent column can't have a formula. Delete '=1'."],
  ["an empty row name", aot("Thing|age", "|3"), "This row has no name."],
  ["too many cells", aot("Thing|age", "A|3|4"), "Row has 3 cells; the header has 2."],
  ["an empty attribute definition", aot("Thing", "    age ="), "Nothing after 'age ='."],
  ["an empty value", aot("Thing", "    age:"), "Nothing after 'age:'."],
  ["a derived Concept default", aot("Thing: =1"), "A Concept's default can't be a formula."],
  ["a row its own parent", aot("Thing|parent (thing)", "A|A"), "'A' is its own parent."],
  ["a parent no row has", aot("Thing|parent (thing)", "A|Ghost"), "No row is called 'Ghost'."],
  ["a circle of parents", aot("Thing|parent (thing)", "A|B", "B|A"), "Parents go in a circle: "],
  ["a Map holding content", aot("Thing", "    ... rest", "        age"), "Nothing can go under a '...' line."],
  ["'and' in a Concept", aot("Cats and Dogs"), "'Cats and Dogs' names two things."],
  ["a Concept defined twice", aot("Thing", "Thing"), "'Thing' is defined twice."],
  ["an alias of itself", aot("Thing (Thing)"), "The alias '(Thing)' is the same as the name."],
  ["an alias naming another Concept", aot("Dog (Cat)", "Cat"), "'Cat' is already a Concept"],
  ["one alias on two Concepts", aot("Dog (Pet)", "Cat (Pet)"), "'Dog' and 'Cat' both use the alias '(Pet)'."],
  ["one name on two Examples of a Concept", aot("Thing", "    - Socrates", "    - socrates"), "'- Socrates' is listed twice under 'Thing'"],
  ["one name under a Concept and a kind of it", aot("Thing", "    - Socrates", "    Greek", "        age", "        - Socrates"), "'- Socrates' is listed under 'Greek' and again under 'Thing'"],
  ["identical siblings", aot("Thing", "    age", "    age"), "'age' is written twice under 'Thing'. Delete one."],
  ["an Example named as its parent", aot("Thing", "    - A", "        - A"), "'- A' sits under another '- A'"],
  ["a plural Concept", aot("Animals"), "'Animals' looks plural. Concept names are singular: write 'Animal'."],
  ["nine sub-Concepts", aot("Thing", ...nine), "'Thing' has 9 sub-Concepts; the limit is 8."],
  ["a lone sub-Concept", aot("Thing", "    Part"), "'Thing' has only one sub-Concept, 'Part'."],
  ["a lone sub-Example", aot("Thing", "    - A", "        - B"), "'A' has only one Example under it."],
  ["siblings told apart by order", aot("Thing", "    Dog", "        legs: 4", "    Cat", "        legs: 4"), "'Dog' and 'Cat' have the same attributes"],
  // --- what the facts say a Concept is (subsumption.js)
  ["mutual is-a", aot("Top", "    a", "    Aa", "        b", "        c", "Other", "    b", "    Bb", "        a", "        c"), "By their attributes, "],
  ["two genera", aot("Animal", "    Fish", "        fins", "        scales", "    Bird", "        wings", "        beak", "        Trout", "            fins", "            scales", "            spots"), "By its attributes, 'Trout' is both a"],
  ["a misfiled Concept", aot("Animal", "    Fish", "        fins", "        scales", "    Bird", "        beak", "        Trout", "            fins", "            scales", "            spots"), "'Trout' has every attribute of 'Fish', so it is a kind of 'Fish', but it is filed under 'Bird'."],
  ["one definition twice", aot("Land", "    Pack", "        Dog", "            legs", "            fur", "        Stray", "Sea", "    Pod", "        Seal", "            legs", "            fur", "        Lost"), "'Seal' and 'Dog' have the same attributes."],
  // --- what the attributes rest on (armstrong.js, in the lint)
  ["a dependency cycle", aot("Hen", "    egg: Egg", "Egg", "    hen: Hen"), /^'(Hen|Egg)' leads back to itself: .*\. Remove one of these attributes, or change its type\.$/],
  ["a cycle of values", aot("Hen", "    - Ada", "        laid by egg: One", "Egg", "    - One", "        from hen: Ada"), /^'Ada' leads back to itself: .*\. Change or remove one of these values\.$/],
  ["a redundant dependency", aot("Aa", "    bb: Bb", "    cc: Cc", "Bb", "    cc: Cc", "Cc"), "'cc' on 'Aa' repeats what"],
]) {
  opens(name, linted(text), start);
}

// --- the audits, which run over a tree that lints clean ----------------------
const parsed = (...lines) => lint(aot(...lines));
{
  const misfiled = parsed("Animal", "    Fish", "        fins", "        - Trout", "        - Carp", "    Bird", "        wings", "        - Robin", "        - Goldfish", "            fins", "    - Sponge");
  opens("drift", suggest(misfiled.root, misfiled.nodes).findings.map((f) => f.message), "'- Goldfish' has every attribute the Examples of 'Fish' share, but it is filed under 'Bird'. Move it under 'Fish'");
  opens("a kind the division misses", suggest(misfiled.root, misfiled.nodes).findings.map((f) => f.message), "'- Sponge' fits none of the kinds of 'Animal' (Fish, Bird).");
  const same = parsed("Animal", "    Fish", "        fins", "        - Trout", "    Whale", "        fins", "        - Orca");
  opens("two kinds with one attribute set", suggest(same.root, same.nodes).findings.map((f) => f.message), "The Examples of 'Fish' and 'Whale' under 'Animal' have the same attributes.");

  const clash = parsed("Thing", "    Dog", "        legs: 4", "        tail: yes", "    Hound", "        legs: 4", "        tail: yes", "    Bird", "        legs: 2", "        tail: yes");
  const clashes = godel.clashes(clash.root, clash.nodes).findings.map((f) => f.message);
  opens("one content twice", clashes, /^'(Dog|Hound)' and '(Dog|Hound)' are identical\. Merge them/);
  opens("values alone apart", clashes, /have the same attributes and differ only in values\. Check that is what you mean\.$/);

  const hoists = (...lines) => { const r = parsed(...lines); return godel.hoists(r.root, r.nodes).map((h) => h.message); };
  opens("a value every child sets", hoists("Vehicle", "    Car", "        wheels: 4", "        doors: 3", "    Van", "        wheels: 4", "        doors: 5"), "Every child of 'Vehicle' says 'wheels: 4'. Write it once on 'Vehicle' and delete it from the children.");
  opens("a hoist replacing a default no child keeps", hoists("Vehicle", "    wheels: 3", "    Car", "        wheels: 4", "        doors: 3", "    Van", "        wheels: 4", "        doors: 5"), "Every child of 'Vehicle' says 'wheels: 4'. Write it once on 'Vehicle', in place of 'wheels: 3', and delete it from the children.");
  opens("a default every child overrides", hoists("Drink", "    temperature: cold", "    Tea", "        temperature: hot", "    Soup", "        temperature: warm"), "Every child of 'Drink' overrides 'temperature: cold', so it is never used.");

  const deps = (...lines) => { const r = parsed(...lines); return armstrong.findings(r.root, r.nodes).map((f) => f.message); };
  opens("one-way dependency", deps("Order|region|tax", "A|EU|20", "B|EU|20", "C|UK|20", "D|US|5"), "'tax' always follows from 'region'.");
  opens("two attributes equivalent", deps("Order|region|tax", "A|EU|20", "B|EU|20", "C|US|5", "D|US|5"), /say the same thing on every row\. Keep one, and calculate the other from it\.$/);
  opens("two attributes that only covary", deps("Order|region|tax", "A|EU|20", "B|UK|15", "C|US|5"), /always change together\. If they mean the same thing, keep one\.$/);
}

// --- across files ------------------------------------------------------------
{
  const build = (files) => Object.entries(files).map(([file, text]) => {
    return { file, text, ...lint(text) };
  });
  const found = (files, opts) => {
    const entries = build(files);
    const f = repo.findings("a.aot", repo.occurrences(entries), opts);
    return [...f.errors, ...f.warnings].map((x) => x.message);
  };
  const on = { autoReconcile: true }, off = { autoReconcile: false };
  opens("one attribute with two values", found({ "a.aot": aot("Pet", "    colour: red"), "b.aot": aot("Pet", "    colour: blue") }, on), "'colour' on 'Pet' is 'red' here but 'blue' in b.aot:2.");
  opens("one Concept under two kinds", found({ "a.aot": aot("Animal", "    Pet", "        age"), "b.aot": aot("Thing", "    Pet", "        age") }, on), "'Pet' is under 'Animal' here but under 'Thing' in b.aot:2.");
  opens("a note no other file backs", found({ "a.aot": aot("Person", "    - Ann", "    ... 1 more in b.aot:1"), "b.aot": aot("Dog") }, off), "This '...' note is out of date: no other file lists 'Person' now.");
  opens("a note that should read otherwise", found({ "a.aot": aot("Person", "    - Ann"), "b.aot": aot("Person", "    - Bob") }, off), "This '...' note should read '... 1 more in b.aot");

  const entries = build({ "a.aot": aot("Toaster", "    power: 1800", "    racks: 2"), "b.aot": aot("Grill", "    power: 1800", "    racks: 2") });
  opens("one content under two names", godel.twins(entries, "a.aot").map((t) => t.message), "'Toaster' and 'Grill' (b.aot:1) are identical.");

  const at = (name, line) => ({ name, line, file: "World.aot", alias: null });
  opens("two words for one idea", synonyms.findings([at("Client", 1), at("Customer", 2)], new Set()).map((f) => f.message), "'Client' and 'Customer' (line 2) may mean the same thing.");
  opens("one word with two endings", synonyms.findings([at("Governance", 1), at("Government", 2)], new Set()).map((f) => f.message), "'Governance' and 'Government' (line 2) look like one word with two endings.");
}

// --- the hints ---------------------------------------------------------------
{
  opens("a word no dictionary knows", spelling.check("Thing\n    - recieve", new Set()).map((h) => h.message), "'recieve' is not in the dictionary. Check the spelling.");
  const text = aot("Person", "    - Socrates", "Club", "    person: James");
  const r = lint(text);
  opens("a value no Example names", unlistedValues(text, r.root, r.nodes).map((h) => h.message), "'James' is not listed under 'Person' (Socrates).");
}

// --- the flip ------------------------------------------------------------------
{
  const { flipBlockers } = require("../src/derive");
  const flip = (...lines) => {
    const r = parsed(...lines);
    return flipBlockers(lines, r.nodes.find((n) => n.name === "Order")).map((b) => b.message);
  };
  opens("two values where a table holds one", flip("Order", "    - A1", "        tag: red", "        tag: blue"), "Can't flip: 'A1' has 2 values for 'tag'");
  opens("an allowed-values list a table has no place for", flip("Order", "    status", "        - draft", "    - A1", "        status: draft"), `Can't flip: 'status' lists its values on separate lines. Write them on one line first: 'status =("draft",)'.`);
}

// --- a finding links to what it names ------------------------------------------
// The partner of a finding — the other Concept of the pair, the rest of the
// loop, the row that matches nothing — is a place to go, so the finding
// carries it as a related location (the editor's link on hover).
{
  const linked = (name, findings, start, line) => {
    kept(findings);
    const hit = findings.find((f) => f.message.startsWith(start));
    const ok = !!hit && Array.isArray(hit.related) && hit.related.length > 0
      && hit.related.every((r) => r.line >= 1 && r.message) && (line === undefined || hit.related.some((r) => r.line === line));
    check(`${name}: links to its partner`, ok);
    if (!ok) console.log(`     got ${JSON.stringify(hit && hit.related)}`);
  };
  const errorsOf = (...lines) => { const r = parsed(...lines); return [...r.errors, ...r.warnings]; };
  linked("mutual is-a", errorsOf("Top", "    a", "    Aa", "        b", "        c", "Other", "    b", "    Bb", "        a", "        c"), "By their attributes, ");
  linked("two genera", errorsOf("Animal", "    Fish", "        fins", "        scales", "    Bird", "        wings", "        beak", "        Trout", "            fins", "            scales", "            spots"), "By its attributes, 'Trout'", 2);
  linked("a misfiled Concept", errorsOf("Animal", "    Fish", "        fins", "        scales", "    Bird", "        beak", "        Trout", "            fins", "            scales", "            spots"), "'Trout' has every attribute of 'Fish'", 2);
  linked("one definition twice", errorsOf("Land", "    Pack", "        Dog", "            legs", "            fur", "        Stray", "Sea", "    Pod", "        Seal", "            legs", "            fur", "        Lost"), "'Seal' and 'Dog' have the same attributes", 3);
  linked("a dependency cycle", errorsOf("Hen", "    egg: Egg", "Egg", "    hen: Hen"), "'Hen' leads back to itself");
  linked("a cycle of values", errorsOf("Hen", "    - Ada", "        laid by egg: One", "Egg", "    - One", "        from hen: Ada"), "'Ada' leads back to itself", 6);
  linked("a redundant dependency", errorsOf("Aa", "    bb: Bb", "    cc: Cc", "Bb", "    cc: Cc", "Cc"), "'cc' on 'Aa' repeats what", 2);
  linked("a Concept defined twice", errorsOf("Thing", "Thing"), "'Thing' is defined twice");

  const misfiled = parsed("Animal", "    Fish", "        fins", "        - Trout", "        - Carp", "    Bird", "        wings", "        - Robin", "        - Goldfish", "            fins", "    - Sponge");
  linked("drift", suggest(misfiled.root, misfiled.nodes).findings, "'- Goldfish' has every attribute", 2);
  linked("a kind the division misses", suggest(misfiled.root, misfiled.nodes).findings, "'- Sponge' fits none of the kinds", 11);
  const same = parsed("Animal", "    Fish", "        fins", "        - Trout", "    Whale", "        fins", "        - Orca");
  linked("two kinds with one attribute set", suggest(same.root, same.nodes).findings, "The Examples of 'Fish' and 'Whale'", 2);
  const fd = parsed("Order|region|tax", "A|EU|20", "B|EU|20", "C|UK|20", "D|US|5");
  kept(armstrong.findings(fd.root, fd.nodes));

  // and none says "line N" or names a file's line without a place to go there
  const names = /\(line \d+\)|\blines? \d+|\.aot:\d+/;
  const bare = raised.filter((f) => names.test(f.message) && !(f.related && f.related.length));
  check(`every finding that names a line carries it as a related location (${raised.length} findings)`, bare.length === 0);
  for (const f of bare) console.log(`     ${f.message}`);
}

// ...and whatever else any fixture happened to raise reads the same way
const late = [...seen].filter((m) => !plain(m));
check(`all ${seen.size} messages say what is wrong, then what to do, plainly`, late.length === 0);
for (const m of late) console.log(`     ${m}`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
