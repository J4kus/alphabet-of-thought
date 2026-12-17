// Description-logic subsumption over a parsed .aot tree — the authority on
// the Concept hierarchy.
//
// The prime/divisibility numbering in linter.js records where each line was
// written; on its own it takes that placement on faith. This reasoner
// derives the hierarchy a second time from each Concept's declared facts and
// holds the written tree to it: a placement the definitions contradict is an
// error, so primes are now a cache the reasoner validates, not the last word.
//
// A Concept's conjunction-only definition is read, with no new syntax, from
// the features it already declares (after Description Logics' EL, where a
// definition is a conjunction of attributes and other Concepts):
//
//     intent(C)     the features C declares directly: its attribute and
//                   default children (name, and name: value), the Concepts
//                   it crosslinks to, and a value's own ancestry when the
//                   value names an Example (`operation: Ratio` also gives
//                   `operation: Formula`)
//     effIntent(C)  intent(C) plus everything C inherits from its ancestors,
//                   with overrides honoured: the nearest declaration of an
//                   attribute's value wins, so a child's `: hot` shadows an
//                   ancestor's `: cold`
//
//     C is-a D   D's whole definition is satisfied by C
//                <=>  intent(D) is a subset of effIntent(C)
//
// A definition is closed (necessary and sufficient, the kind ≡ its facts)
// unless the Concept carries a `...` Map child, which marks it open (its
// facts are merely necessary, ⊑, with more differentiae to come — the same
// "still incomplete" the differentia and child-count checks already read a
// `...` to mean). An open Concept is never an inferred genus (its facts are
// not sufficient to classify another), and is itself left unjudged (its
// definition is not yet complete enough to call misfiled or equivalent).
//
// Holding the tree to the derived order yields the errors:
//
//     misfiling      C's one most-specific genus is a Concept filed
//                    elsewhere — the Whale whose facts are a Mammal's but is
//                    filed under Fish
//     multiple kinds C satisfies two genera, neither under the other — a
//                    Concept must name one kind (the real single-inheritance
//                    check, replacing the tautological gcd one in linter.js)
//     equivalence    two Concepts share one definition, indistinguishable
//     cycle          a loop of mutual is-a, an inconsistent order
//
// A genus must rest on at least two declared attribute names: one shared
// word is coincidence, not a kind. Value pairs refine a name and never, on
// their own, make a kind. Shared by the linter, so findings surface as
// errors in the CLI and the VS Code extension. Pure: no I/O, no dependencies
// beyond ./linter and ./crosslinks.
//
// Each finding carries its justification (`why`): since is-a is set
// inclusion, why C is a D is D's definition, each fact paired with the line
// that gives it to C — stated there, inherited from a kind above, the Concept
// an attribute is typed by, the kind a value's Example is filed under, or a
// word of C's own name. One pass and one answer: a reasoner over a richer
// logic has to search for the axioms behind what it infers, and this needs none.

const { KIND } = require("./linter");
const { index, wordStarts, instantiates } = require("./crosslinks");
const { CONCEPT, ATTRIBUTE, DEFAULT, MAP, INDIVIDUAL } = KIND;

function isSuperset(sup, sub) {
  for (const x of sub) if (!sup.has(x)) return false;
  return true;
}

const setKey = (s) => [...s].sort().join("\0");

// The Concept a node's name (or exclusive alias) names, as in crosslinks.js
// (attribute-is-a-Concept): an alias, when present, is the only type.
const conceptOf = (node, concepts) => {
  if (node.alias) {
    const target = concepts.get(node.alias.toLowerCase());
    return target && target !== node ? target : null;
  }
  for (const start of wordStarts(node.name)) {
    const target = concepts.get(node.name.slice(start).toLowerCase());
    if (target && target !== node) return target;
  }
  return null;
};

// The first line to give a fact wins: a nearer one shadows the rest.
const give = (from, key, src) => { if (!from.has(key)) from.set(key, src); };

// The features a node declares through its attribute and default children,
// independent of what it inherits: { names, valuesByAttr }. names holds the
// attribute names and the Concepts those attributes crosslink to; for the
// override-aware merge in effIntent, value pairs are grouped by the name
// they refine. A default whose value names an Example contributes that
// Example's ancestry too (`operation: Ratio` -> `: Formula`, `: Arithmetic`),
// reusing crosslinks.instantiates exactly as fca.buildContext does.
//
// Given a map `from`, it also records where each fact comes from, for a
// finding's justification: { at (the line), owner (this node), how
// ("attribute", "type", "value" or "ancestry"), fact (as written), and type,
// or value and kind }. Left out on every keystroke's pass, which needs none.
function attrFeatures(node, concepts, individuals, root, keyOf, from) {
  const names = new Set();
  const valuesByAttr = new Map();
  for (const child of node.children) {
    if (child.kind !== ATTRIBUTE && child.kind !== DEFAULT) continue;
    const attrKey = keyOf(child.name);
    names.add(attrKey);
    if (from) give(from, attrKey, { at: child, owner: node, how: "attribute", fact: child.name.trim() });
    const type = conceptOf(child, concepts);
    if (type) {
      names.add(keyOf(type.name));
      if (from) give(from, keyOf(type.name), { at: child, owner: node, how: "type", fact: type.name, type });
    }
    if (child.kind !== DEFAULT) continue;
    const vals = valuesByAttr.get(attrKey) || new Set();
    vals.add(keyOf(`${child.name}: ${child.value}`));
    if (from) give(from, keyOf(`${child.name}: ${child.value}`), { at: child, owner: node, how: "value", fact: `${child.name.trim()}: ${String(child.value).trim()}` });
    const target = individuals.get(child.value.toLowerCase());
    if (target && target !== child && instantiates(target, child.name)) {
      for (let a = target.parent; a && a !== root; a = a.parent) {
        if (a.name.toLowerCase() === child.name.toLowerCase()) break;
        vals.add(keyOf(`${child.name}: ${a.name}`));
        if (from) give(from, keyOf(`${child.name}: ${a.name}`), { at: child, owner: node, how: "ancestry", fact: `${child.name.trim()}: ${a.name}`, value: target, kind: a });
      }
    }
    valuesByAttr.set(attrKey, vals);
  }
  return { names, valuesByAttr };
}

// The Concepts named inside a Concept's own name (concept-contains-Concept):
// each longest, non-overlapping run of words that names another Concept, by
// its key, with the Concept and the words as the name writes them. A name
// inside a name is short, so only runs of MAX_NAME_WORDS are tried: a
// paragraph pasted at the left margin reads as one very long Concept, and
// trying every run of its words took seconds on every keystroke.
const MAX_NAME_WORDS = 16;
function containedConcepts(concept, concepts, keyOf) {
  const out = new Map();
  const ws = [];
  for (const m of concept.name.matchAll(/\S+/g)) ws.push({ start: m.index, end: m.index + m[0].length });
  for (let i = 0; i < ws.length; ) {
    let matched = false;
    for (let j = Math.min(ws.length - 1, i + MAX_NAME_WORDS - 1); j >= i; j--) {
      if (i === 0 && j === ws.length - 1) continue; // the whole name is this Concept
      const target = concepts.get(concept.name.slice(ws[i].start, ws[j].end).toLowerCase());
      if (target && target !== concept) {
        out.set(keyOf(target.name), { target, words: concept.name.slice(ws[i].start, ws[j].end) });
        i = j + 1;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }
  return out;
}

// a partner of a finding, as a place to go: its line and what it is there
const where = (n, message) => ({ line: Math.max(n.line || 1, 1), message });

// The place a fact's line is: a table cell's value when a row's cell gives it,
// so the editor goes to that cell, else the whole line.
function placeOf(src) {
  const at = src.at;
  const line = Math.max(at.line || 1, 1);
  if (src.how !== "words" && at.cell && at.kind === DEFAULT && at.valueCol !== undefined && at.value != null) {
    return { line, startCol: at.valueCol, endCol: at.valueCol + String(at.value).trim().length };
  }
  return { line };
}

// One fact of a definition, and how `subject` comes to have it, said of the
// line that gives it (srcs from attrFeatures, derive's sourcesOf and
// fca.buildContext): stated there, inherited from a kind above, the Concept
// an attribute is typed by, the kind a value's Example is filed under, a word
// of the subject's own name, or the default of the Concept typing an
// attribute. Answers { line, startCol?, endCol?, message }.
function factSaid(src, subject) {
  const fact = `'${src.fact}'`;
  const inherited = src.owner === subject ? ""
    : `, inherited from ${src.owner.parent ? `'${src.owner.name}'` : "the file's top level"}`;
  let how;
  if (src.how === "words") {
    const same = src.words.toLowerCase() === src.fact.toLowerCase();
    const many = /\s/.test(src.words.trim());
    how = same ? `${many ? "words" : "a word"} of the name '${subject.name}'` : `'${src.words}' in the name '${subject.name}'`;
  } else if (src.how === "type") how = `'${src.at.name}' is typed by '${src.type.name}'${inherited}`;
  else if (src.how === "ancestry") how = `'${src.at.name}: ${String(src.at.value).trim()}' names '${src.value.name}', filed under '${src.kind.name}'${inherited}`;
  else if (src.how === "default") how = `the default of '${src.owner.name}', which types '${src.attr.name}'`;
  else how = inherited ? inherited.slice(2) : "stated here";
  // a rule on the line is no fact the reasoner reads, so two kinds told apart
  // only by their rules read as one: said where it would be taken for one
  // a rule that lists the values an attribute may take; one that calculates
  // it is its formula, no rule (facts.js reads them the same way)
  const rules = src.how === "attribute" ? (src.at.constraints || []).filter((k) => /^[([{]/.test(String(k.formula).trim())) : [];
  if (rules.length) {
    const quoted = rules.map((k) => `'${k.opText}${k.formula}'`).join(" and ");
    how += `; its rule${rules.length === 1 ? "" : "s"} ${quoted} ${rules.length === 1 ? "is" : "are"} not part of the definition`;
  }
  return { ...placeOf(src), message: `${fact} — ${how}` };
}

// The facts behind a verdict — keys, with `sources` saying where the subject
// gets each — said in the order of their lines. A line stating a value
// (`fur: yes`, or `operation: Ratio` read as `operation: Arithmetic`) states
// its attribute too, so that attribute is not said again for the same line.
function factsSaid(keys, sources, subject) {
  const srcs = [];
  for (const k of keys) if (sources.has(k)) srcs.push(sources.get(k));
  const valued = new Set(srcs.filter((s) => s.how === "value" || s.how === "ancestry").map((s) => s.at));
  return srcs.filter((s) => !(s.how === "attribute" && valued.has(s.at)))
    .map((s) => factSaid(s, subject))
    .sort((x, y) => x.line - y.line);
}
// how many facts a header says there are: "these 3 facts", "this one fact",
// and of a kind sharing another's, "the same 3 facts"
const counted = (n, word, same) => (n === 1
  ? `${same ? "the same" : "this"} one ${word}`
  : `${same ? "the same" : "these"} ${n} ${word}s`);

// The derived order itself, for the audit below and for `verify.js --where`:
// each Concept's definition (intent), what it has in force (effIntent), and
// its genera, the most specific Concepts whose whole definition it satisfies.
function derive(root, nodes) {
  const { concepts, individuals } = index(root, nodes);
  const keyOf = (text) => text.trim().toLowerCase();
  const everyNode = [root, ...nodes];
  const all = everyNode.filter((n) => n.kind === CONCEPT);

  // Per-node declared features (any kind: a Concept can inherit from an
  // Example ancestor, e.g. `Mind` under `- Network`).
  const feat = new Map();
  for (const node of everyNode) feat.set(node, attrFeatures(node, concepts, individuals, root, keyOf));

  // Per-Concept own definition: declared names (incl. contained Concepts)
  // and the full intent (names plus every value pair).
  const names = new Map(); // names only, for the two-feature genus threshold
  const intent = new Map(); // full definition, for subset matching
  for (const c of all) {
    const f = feat.get(c);
    const nm = new Set(f.names);
    for (const k of containedConcepts(c, concepts, keyOf).keys()) nm.add(k);
    names.set(c, nm);
    const full = new Set(nm);
    for (const vals of f.valuesByAttr.values()) for (const v of vals) full.add(v);
    intent.set(c, full);
  }

  // effIntent: own definition, then every ancestor's declared features, with
  // the nearest value for each attribute winning (overrides shadow defaults).
  const effIntent = new Map();
  for (const c of all) {
    const eff = new Set(names.get(c));
    const valued = new Set();
    for (const [attr, vals] of feat.get(c).valuesByAttr) {
      valued.add(attr);
      for (const v of vals) eff.add(v);
    }
    for (let a = c.parent; a; a = a.parent) {
      const f = feat.get(a);
      for (const n of f.names) eff.add(n);
      for (const [attr, vals] of f.valuesByAttr) {
        if (valued.has(attr)) continue; // a nearer declaration already won
        valued.add(attr);
        for (const v of vals) eff.add(v);
      }
    }
    effIntent.set(c, eff);
  }

  const isAncestor = (a, c) => {
    for (let p = c.parent; p; p = p.parent) if (p === a) return true;
    return false;
  };
  const related = (a, b) => a === b || isAncestor(a, b) || isAncestor(b, a);

  // A Concept whose definition equals its nearest Concept-ancestor's adds no
  // differentia of its own, so it is no one's genus.
  const ancestorConcept = (c) => {
    for (let a = c.parent; a; a = a.parent) if (a.kind === CONCEPT) return a;
    return null;
  };
  const vacuous = (c) => {
    const anc = ancestorConcept(c);
    return anc && setKey(intent.get(c)) === setKey(intent.get(anc));
  };

  // An open definition (a `...` Map child) is merely necessary, not
  // sufficient: more differentiae may come. Such a Concept never classifies
  // another (excluded as a genus) and is itself left unjudged below.
  const isOpen = (c) => c.children.some((ch) => ch.kind === MAP && !/^showing\b/i.test(ch.name));

  // Every Concept whose whole definition C satisfies — ancestors included,
  // because the placement is correct only when C's genus is one of them. A
  // genus rests on two declared names; an equal definition is an equivalence,
  // not a genus, and is handled on its own below.
  const subsumers = (c) => {
    const ck = setKey(intent.get(c));
    return all.filter((d) =>
      d !== c && d !== root &&
      names.get(d).size >= 2 &&
      !vacuous(d) &&
      !isOpen(d) &&
      setKey(intent.get(d)) !== ck &&
      isSuperset(effIntent.get(c), intent.get(d)));
  };

  // The most-specific subsumers: C's genera. A subsumer another subsumer is
  // a kind of is left out. "Kind of" is the is-a above, read with inherited
  // facts: Duration under Time declares only its differentiae, so its own
  // intent never repeats Time's, yet its effective intent satisfies Time.
  const generaOf = (c) => {
    const cands = subsumers(c);
    return cands.filter((d) =>
      !cands.some((e) => e !== d && isSuperset(effIntent.get(e), intent.get(d)) && !isSuperset(effIntent.get(d), intent.get(e))));
  };

  // Where C gets each fact in force: the line that gives it and how, read
  // exactly as effIntent reads them above — its own lines, then the words of
  // its name, then its own values, then each node above it, whose values count
  // only for an attribute no nearer line has valued. Worked out only for a
  // finding's justification, never on the pass every keystroke makes.
  const sourcesOf = (c) => {
    const out = new Map();
    const linesOf = (n) => {
      const from = new Map();
      return { f: attrFeatures(n, concepts, individuals, root, keyOf, from), from };
    };
    const own = linesOf(c);
    for (const k of own.f.names) give(out, k, own.from.get(k));
    for (const [k, { target, words }] of containedConcepts(c, concepts, keyOf)) {
      give(out, k, { at: c, owner: c, how: "words", fact: target.name, words });
    }
    const valued = new Set();
    for (const [attr, vals] of own.f.valuesByAttr) {
      valued.add(attr);
      for (const v of vals) give(out, v, own.from.get(v));
    }
    for (let a = c.parent; a; a = a.parent) {
      const { f, from } = linesOf(a);
      for (const n of f.names) give(out, n, from.get(n));
      for (const [attr, vals] of f.valuesByAttr) {
        if (valued.has(attr)) continue;
        valued.add(attr);
        for (const v of vals) give(out, v, from.get(v));
      }
    }
    return out;
  };

  // Why C is a D: each fact of D's definition, with the line that gives it to
  // C, in the order of those lines — [{ line, startCol?, endCol?, message }].
  const factsBehind = (c, d) => factsSaid(intent.get(d), sourcesOf(c), c);
  return { all, names, intent, effIntent, isAncestor, related, vacuous, isOpen, generaOf, sourcesOf, factsBehind };
}

// Genera grouped by definition: Concepts sharing one definition are one kind
// twice written, and either is a place to file under.
function byDefinition(genera, intent) {
  const out = new Map();
  for (const d of genera) {
    const k = setKey(intent.get(d));
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(d);
  }
  return [...out.values()];
}

// Derive subsumption from the Concepts' definitions and audit the written
// tree against it. Returns { findings, edges }: findings are { line, message }
// sorted by line (all errors), edges is the count of derived is-a links. A
// misfiling also carries `move: { node, to }`, the Concept and the kinds it
// may be filed under, for the lightbulb that moves it (refile.js).
//
// Every finding carries `why`, its justification, as its related lines too:
// each kind it rests on with the number of facts defining it, and under it
// those facts, each with the line that gives it to the Concept judged. The
// editor shows them as related information; verify.js and check.js print
// them under the finding.
function subsume(root, nodes) {
  const { all, names, intent, isAncestor, related, vacuous, isOpen, generaOf, factsBehind } = derive(root, nodes);
  const genera = new Map();
  for (const c of all) genera.set(c, generaOf(c));
  let edges = 0;
  for (const g of genera.values()) edges += g.length;

  const findings = [];

  // Cycle: a loop of mutual is-a in the derived order. Distinct definitions
  // that subsume one another (an equal definition is the equivalence case)
  // cannot be laid out as a hierarchy at all. Depth-first search for a back
  // edge; report each loop once, and leave its members out of the placement
  // checks, which assume an acyclic order.
  const color = new Map();
  const stack = [];
  const cycleMembers = new Set();
  const seenCycle = new Set();
  const walk = (u) => {
    color.set(u, 1);
    stack.push(u);
    for (const v of genera.get(u)) {
      if (color.get(v) === 1) {
        const loop = stack.slice(stack.indexOf(v));
        const k = setKey(new Set(loop));
        if (!seenCycle.has(k)) {
          seenCycle.add(k);
          for (const n of loop) cycleMembers.add(n);
          // each link of the loop, from the member the finding stands on, so
          // the first place to go is another member
          const last = loop.reduce((m, n) => (n.line > m.line ? n : m));
          const round = [...loop.slice(loop.indexOf(last)), ...loop.slice(0, loop.indexOf(last))];
          const why = round.flatMap((x, at) => {
            const y = round[(at + 1) % round.length];
            const facts = factsBehind(x, y);
            return [where(y, `'${x.name}' is a '${y.name}', which is defined by ${counted(facts.length, "fact")}`), ...facts];
          });
          findings.push({
            line: last.line,
            related: why,
            why,
            message: loop.length === 2
              ? `By their attributes, '${loop[0].name}' and '${loop[1].name}' are each a kind of the other. Give one an attribute the other lacks.`
              : `By their attributes, ${loop.slice(0, -1).map((n) => `'${n.name}'`).join(", ")} and '${loop[loop.length - 1].name}' are each a kind of the next, in a loop. Give one an attribute the others lack.`,
          });
        }
      } else if (!color.get(v)) {
        walk(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  };
  for (const c of all) if (!color.get(c)) walk(c);

  // Placement: each Concept's genera must be exactly the ancestor it is
  // written under. One genus elsewhere is a misfiling; two incomparable
  // genera are two kinds under one name (single-inheritance, for real).
  for (const c of all) {
    if (c === root || !intent.get(c).size || vacuous(c) || cycleMembers.has(c) || isOpen(c)) continue;
    const g = genera.get(c);
    if (!g.length) continue;
    const groups = byDefinition(g, intent);
    if (groups.length >= 2) {
      const [a, b] = groups.map((grp) => grp[0]);
      const [ofA, ofB] = [factsBehind(c, a), factsBehind(c, b)];
      const why = [
        where(a, `'${a.name}' is one kind its facts satisfy, defined by ${counted(ofA.length, "fact")}`), ...ofA,
        where(b, `'${b.name}' is the other, defined by ${counted(ofB.length, "fact")}`), ...ofB,
      ];
      findings.push({
        line: c.line,
        related: why,
        why,
        message: `By its attributes, '${c.name}' is both a '${a.name}' and a '${b.name}'. Put it under one and refer to the other with an attribute, or split it in two.`,
      });
      continue;
    }
    const group = groups[0];
    if (group.some((d) => isAncestor(d, c))) continue; // genus is the written ancestor: consistent
    const who = group.map((d) => `'${d.name}'`).join(" or ");
    // the top of the tree has no name, so a Concept written there is said to be
    // at the file's top level
    const filed = c.parent && c.parent.parent ? `filed under '${c.parent.name}'` : "written at the file's top level";
    // the kinds of one definition share their facts, so these are listed once
    const facts = factsBehind(c, group[0]);
    const why = [
      ...group.map((d, at) => where(d, `'${d.name}' is defined by ${counted(facts.length, "fact", at > 0)}`)),
      ...facts,
    ];
    findings.push({
      line: c.line,
      related: why,
      why,
      message: `'${c.name}' has every attribute of ${who}, so it is a kind of ${group.length === 1 ? who : "one of them"}, but it is ${filed}. Move it under ${who}, or give ${group.length === 1 ? who : "them"} an attribute '${c.name}' lacks.`,
      move: { node: c, to: group },
    });
  }

  // Equivalence: two Concepts with one definition, filed neither above nor
  // below one another, cannot be told apart by their facts. Report once per
  // pair, on the later line.
  for (let i = 0; i < all.length; i++) {
    const c = all[i];
    if (c === root || names.get(c).size < 2 || vacuous(c) || isOpen(c)) continue;
    for (let j = i + 1; j < all.length; j++) {
      const d = all[j];
      if (d === root || vacuous(d) || isOpen(d) || related(c, d)) continue;
      if (setKey(intent.get(c)) === setKey(intent.get(d))) {
        const late = d.line >= c.line ? d : c;
        const other = late === d ? c : d;
        const facts = factsBehind(late, other);
        const why = [where(other, `'${other.name}' is defined by ${counted(facts.length, "fact", true)}`), ...facts];
        findings.push({
          line: late.line,
          related: why,
          why,
          message: `'${late.name}' and '${other.name}' have the same attributes. Merge them, or give one an attribute the other lacks.`,
        });
      }
    }
  }

  findings.sort((a, b) => a.line - b.line);
  return { findings, edges };
}

// Where a Concept belongs by its facts: the reasoner's answer about one
// Concept, for `verify.js --where`, read exactly as the audit reads it. `q` is
// a Concept of the tree: one written there, or one the query added. Answers
// null for anything else, or
//   kinds     its genera, grouped by definition: one group is the kind to
//             file it under, two or more are kinds neither of which is the
//             other, and none is no kind written here
//   placed    whether it is filed under its one kind
//   same      Concepts neither above nor below it with its very definition
//   under     Concepts whose nearest kind by their facts is q
//   asKind    why q is no one's kind: "open" (a `...` under it), "vacuous"
//             (it adds nothing to the kind above it) or "thin" (fewer than two
//             facts); null when it can be one
//   examples  the Examples whose facts take in q's whole definition: their
//             own and inherited columns, as fca.buildContext reads them, and
//             the kinds they are filed under
//   because   for each group of kinds, why q is one: that kind's definition,
//             each fact with the line that gives it to q, as a finding's
//             justification says it
function whereOf(root, nodes, q) {
  if (!q || q === root || q.kind !== CONCEPT) return null;
  const d = derive(root, nodes);
  const def = d.intent.get(q);
  if (!def) return null;
  const kinds = byDefinition(d.generaOf(q), d.intent);
  const placed = kinds.length === 1 && kinds[0].some((k) => d.isAncestor(k, q));
  const asKind = d.isOpen(q) ? "open" : d.vacuous(q) ? "vacuous" : d.names.get(q).size < 2 ? "thin" : null;
  const key = setKey(def);
  const same = asKind ? [] : d.all.filter((c) =>
    c !== q && c !== root && !d.vacuous(c) && !d.isOpen(c) && !d.related(c, q) && setKey(d.intent.get(c)) === key);
  const under = asKind ? [] : d.all.filter((c) => c !== q && c !== root && d.generaOf(c).includes(q));
  // required here, not above: fca.js reads KIND from linter.js too
  const { buildContext } = require("./fca");
  const { objects, intents } = buildContext(root, nodes);
  const keyOf = (text) => text.trim().toLowerCase();
  const examples = [];
  for (const g of objects) {
    if (String(g.name).trim() === "...") continue;
    // an Example listed under an attribute is that attribute's vocabulary
    let home = g.parent;
    while (home && home.kind === INDIVIDUAL) home = home.parent;
    if (home && home !== root && home.kind !== CONCEPT) continue;
    const facts = new Set(intents.get(g));
    for (let a = home; a && a !== root; a = a.parent) if (a.kind === CONCEPT) facts.add(keyOf(a.name));
    if (isSuperset(facts, def)) examples.push(g);
  }
  const because = kinds.map((group) => d.factsBehind(q, group[0]));
  return { kinds, placed, same, under, asKind, examples, because };
}

module.exports = { subsume, derive, attrFeatures, whereOf, factsSaid, counted };
