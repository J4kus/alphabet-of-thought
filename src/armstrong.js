// Functional-dependency reasoning over a parsed .aot tree, after Armstrong
// (1974), whose axioms — Reflexivity, Augmentation, Transitivity, Union,
// Decomposition, Pseudotransitivity — are the inference rules for functional
// dependencies. This module makes them part of the linter in two ways:
//
//   1. INFERRED FDs (from the Example data, via Gödel numbers). Two Examples
//      that agree on attribute X agree on Y, for every Example carrying both?
//      Then X -> Y. The check is a projection of the Gödel number: group the
//      Examples by the exponent of X's prime and ask whether Y's exponent is
//      constant in each group. An attribute Y determined by another X is
//      derivable — a redundancy worth modelling once (3NF, the normalisation
//      reasoning the README ties to the Graph rationale). X <-> Y is the same
//      distinction written twice.
//
//   2. DECLARED dependencies (from the crosslinks). attribute-is-a-Concept
//      and the value links (default-is-a-Example / example-is-a-Example,
//      read as "the owner rests on the Concept whose Example the value
//      names") are edges "C depends on D"; a Concept that merely contains
//      another in its name, or is aliased to one, names a kind, not a
//      dependency. The transitive closure (Armstrong Transitivity) answers
//      --depends: what a Concept rests on directly and what it inherits
//      through a chain (Z depends on X through Y). Without the value edges
//      a link through a value would hide its dependency. The same closure
//      polices the axioms (`axioms`): a chain that leads back to its start
//      is an error (a dependency must ground out; X -> X is Reflexivity,
//      trivially true, so the loop asserts nothing), and a direct edge a
//      chain already implies is a warning (Transitivity makes the
//      declaration redundant). A direct self-edge stays legal recursion.
//      A loop is sought between Concepts in what the Concepts state, and
//      between Examples in what the Examples state: the second read as the
//      first would make a loop of any two Concepts whose Examples take turns.
//
// Inferred-FD findings are reported on demand only, by `verify.js --fd`: no
// check in the editor or check.js reads them, and they never count in V. Pure:
// no I/O, depends only on ./linter, ./crosslinks and ./godel.

const { KIND } = require("./linter");
const { index, conceptType, individualsIndex, valueTarget, listedTarget, owningConcept } = require("./crosslinks");
const godel = require("./godel");

const { CONCEPT, INDIVIDUAL, ATTRIBUTE, DEFAULT, MAP } = KIND;

// A node is declared intentionally incomplete by an ellipsis among its
// children — either a `...` Map (the README's marker, which excuses the
// structural warnings) or a `- ...` Example. Examples under such a node are an
// admitted partial sample, so any FD read off them is provisional: still worth
// reporting, but never confirmed.
// (a saved filter's `... showing` line is a view of the rows, and says nothing is missing)
const isEllipsis = (c) => (c.kind === MAP && !/^showing\b/i.test(c.name)) || (c.kind === INDIVIDUAL && c.name === "...");
const isIncomplete = (node) => node.children.some(isEllipsis);

// An inferred FD needs a few Examples behind it; one or two coincidences are
// not a dependency.
const MIN_SUPPORT = 3;

// Confidence = the number of *confirming repeats* behind an FD: Examples that
// share an earlier Example's X-value and still agree on Y, i.e. support minus
// the count of distinct X-values. It is the evidence that Y collapses with X
// rather than merely lining up with it. Zero means a pure bijection (every
// Example distinct on both sides): the attributes covary one-to-one but no
// collapse is ever witnessed, so it could be coincidence. `verify.js --fd`
// calls findings at or above this threshold confirmed, and tags the weaker
// ones. At 2, a single confirming repeat is not enough — a 3-Example case
// (where a varying attribute can muster at most one repeat) is never
// confirmed; it takes >= 4 Examples with a genuine repeat.
const MIN_CONFIDENCE = 2;

// The Concepts named inside a Concept's own name (concept-contains-Concept):
// each longest, non-overlapping run of words that names another Concept.
function containedConcepts(concept, concepts) {
  const out = [];
  const ws = [];
  for (const m of concept.name.matchAll(/\S+/g)) ws.push({ start: m.index, end: m.index + m[0].length });
  for (let i = 0; i < ws.length; ) {
    let matched = false;
    for (let j = ws.length - 1; j >= i; j--) {
      if (i === 0 && j === ws.length - 1) continue; // the whole name is this Concept
      const target = concepts.get(concept.name.slice(ws[i].start, ws[j].end).toLowerCase());
      if (target && target !== concept) {
        out.push(target);
        i = j + 1;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }
  return out;
}

// Infer single-attribute functional dependencies from the Example data. Returns
// { holds, label, lineOf, objects }: holds is [{ x, y, support }] for every
// X -> Y that the Examples bear out under the guards above.
function inferFDs(root, nodes) {
  const { attrPrime, naming, primeKey } = godel.buildGodel(root, nodes);
  const objects = nodes.filter((n) => n.kind === INDIVIDUAL && n.gvec);
  const label = (k) => naming.get(k) || k;

  // a readable defining line per attribute key (first declaration)
  const lineOf = new Map();
  for (const n of [root, ...nodes]) {
    for (const child of n.children) {
      if (child.kind !== ATTRIBUTE && child.kind !== DEFAULT) continue;
      const k = child.name.trim().toLowerCase();
      if (!lineOf.has(k) || child.line < lineOf.get(k)) lineOf.set(k, child.line);
    }
  }

  // per attribute, the Examples that give it a value and the value code each
  // carries (exponent >= 2 means "valued") — read off each Example's own
  // factorisation, then laid out in the attributes' order
  const byKey = new Map(); // attrKey -> Map(object -> code)
  for (const o of objects) {
    for (let i = 0; i < o.gvec.p.length; i++) {
      if (o.gvec.e[i] < 2) continue;
      const aKey = primeKey.get(o.gvec.p[i]);
      if (!byKey.has(aKey)) byKey.set(aKey, new Map());
      byKey.get(aKey).set(o, o.gvec.e[i]);
    }
  }
  const valuedOn = new Map();
  for (const aKey of attrPrime.keys()) if (byKey.has(aKey)) valuedOn.set(aKey, byKey.get(aKey));
  const valuedAttrs = [...valuedOn.keys()];

  const holds = [];
  for (const x of valuedAttrs) {
    for (const y of valuedAttrs) {
      if (x === y) continue;
      const xm = valuedOn.get(x), ym = valuedOn.get(y);
      const both = objects.filter((o) => xm.has(o) && ym.has(o));
      if (both.length < MIN_SUPPORT) continue;
      // both sides must vary, else the "dependency" is a constant, not a rule
      const xVals = new Set(both.map((o) => xm.get(o)));
      const yVals = new Set(both.map((o) => ym.get(o)));
      if (xVals.size < 2 || yVals.size < 2) continue;
      // X -> Y holds iff Y is constant within every X-group
      const groups = new Map();
      let ok = true;
      for (const o of both) {
        const gx = xm.get(o);
        if (!groups.has(gx)) groups.set(gx, ym.get(o));
        else if (groups.get(gx) !== ym.get(o)) { ok = false; break; }
      }
      if (!ok) continue;
      // When X is distinct on every Example (a key), every X-group is a
      // singleton and X -> Y is vacuously true for *any* Y — no evidence. Keep
      // such a case only if Y is a key too, i.e. a genuine bijection (the "same
      // distinction written twice" pair), not a key implying an unrelated column.
      const xIsKey = xVals.size === both.length;
      if (xIsKey && yVals.size !== both.length) continue;
      // confirming repeats: Examples beyond the first in each X-group. Zero iff
      // X is distinct on every Example (a bijection) — covariation, not a
      // witnessed collapse. See MIN_CONFIDENCE.
      const confirms = both.length - xVals.size;
      // provisional if any witnessing Example sits under an ellipsis-marked
      // node: the sample is admittedly partial, so the FD never squiggles.
      const incomplete = both.some((o) => o.parent && isIncomplete(o.parent));
      holds.push({ x, y, support: both.length, confirms, incomplete });
    }
  }
  return { holds, label, lineOf, objects: objects.length };
}

// Advisory findings for the lint pass, each reported once and tagged with a
// 'kind' and a 'confidence' (see MIN_CONFIDENCE):
//   - 'covaries'  X <-> Y line up one-to-one but no value ever repeats, so the
//                 match is unconfirmed (confidence 0) — could be coincidence.
//   - 'derivable' Y is determined by X, confirmed by repeated X-values, either
//                 one-directional (X -> Y) or an equivalence (X <-> Y).
function findings(root, nodes) {
  const { holds, label, lineOf } = inferFDs(root, nodes);
  const byPair = new Map(holds.map((h) => [`${h.x} ${h.y}`, h]));
  // Transitivity's minimal cover over the inferred set: an X -> Z that
  // X -> Y and Y -> Z already give is implied (verify.js --fd tags it with
  // its witnessing chain).
  // A member of an equivalence (the back pair holds too) is immune —
  // dropping one direction could cost the pair's consequences both ways.
  // Removal is iterative in a fixed order (a dropped FD covers nothing
  // afterwards), so the surviving statements are minimal regardless of the
  // order the pairs arrived in.
  const cover = new Map(); // x -> Map(y -> h), the FDs still standing
  for (const h of holds) {
    if (!cover.has(h.x)) cover.set(h.x, new Map());
    cover.get(h.x).set(h.y, h);
  }
  const reach = (from, to) => { // one BFS path [from .. to] in cover, or null
    const prev = new Map();
    const queue = [from];
    const seen = new Set([from]);
    while (queue.length) {
      const n = queue.shift();
      for (const next of (cover.get(n) || new Map()).keys()) {
        if (seen.has(next)) continue;
        seen.add(next);
        prev.set(next, n);
        if (next === to) {
          const path = [to];
          for (let at = to; at !== from; at = prev.get(at)) path.unshift(prev.get(at));
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  };
  const candidates = holds
    .filter((h) => !byPair.has(`${h.y} ${h.x}`))
    .sort((a, b) => `${label(a.x)} ${label(a.y)}`.localeCompare(`${label(b.x)} ${label(b.y)}`));
  for (const h of candidates) {
    cover.get(h.x).delete(h.y);
    const path = reach(h.x, h.y);
    if (path) h.implied = path.map(label);
    else cover.get(h.x).set(h.y, h);
  }
  const out = [];
  const reported = new Set();
  for (const h of holds) {
    const back = byPair.get(`${h.y} ${h.x}`);
    const key = back ? [h.x, h.y].sort().join(" ") : `${h.x} ${h.y}`;
    if (reported.has(key)) continue;
    reported.add(key);
    const lx = lineOf.get(h.x) || 1, ly = lineOf.get(h.y) || 1;
    // the other attribute of a pair, the finding standing on the later one
    const pairOf = (hh, a, b) => (a === b ? [] : [a < b ? { line: a, message: `'${label(hh.x)}' is the other` } : { line: b, message: `'${label(hh.y)}' is the other` }]);
    // an ellipsis under either side's Examples makes the whole finding provisional
    const incomplete = back ? (h.incomplete || back.incomplete) : h.incomplete;
    if (back) {
      // equivalence: confidence is the collapse witnessed on either side.
      const confidence = Math.max(h.confirms, back.confirms);
      if (confidence === 0) {
        out.push({
          line: Math.max(lx, ly), kind: "covaries", confidence, incomplete, related: pairOf(h, lx, ly), x: h.x, y: h.y, both: true, support: h.support,
          message: `dependency: if they are meant to be the same distinction, model it once — '${label(h.x)}' and '${label(h.y)}' covary one-to-one across the Examples (${h.support} pairs, no value repeats): they track each other, but with no Example repeating a value this could be coincidence rather than a real equivalence (advisory: not counted in V)`,
        });
      } else {
        out.push({
          line: Math.max(lx, ly), kind: "derivable", confidence, incomplete, related: pairOf(h, lx, ly), x: h.x, y: h.y, both: true, support: h.support,
          message: `dependency: keep whichever reads clearer and derive the other — '${label(h.x)}' and '${label(h.y)}' are equivalent across the Examples (${h.support} agree, ${confidence} repeated value${confidence === 1 ? "" : "s"} confirm${confidence === 1 ? "s" : ""} it, none disagree): they record the same distinction twice, so one is redundant (advisory: not counted in V)`,
        });
      }
    } else {
      out.push({
        line: ly, kind: "derivable", confidence: h.confirms, incomplete, implied: h.implied, x: h.x, y: h.y, both: false, support: h.support, xLine: lx, yLine: ly,
        related: lx !== ly ? [{ line: lx, message: `'${label(h.x)}' determines it` }] : [],
        message: `dependency: set '${label(h.y)}' once from '${label(h.x)}' instead of repeating it — '${label(h.y)}' looks derivable: across ${h.support} Examples, every one with the same '${label(h.x)}' also has the same '${label(h.y)}' (${h.confirms} repeated '${label(h.x)}' value${h.confirms === 1 ? "" : "s"} confirm${h.confirms === 1 ? "s" : ""} it), so '${label(h.x)}' determines '${label(h.y)}' (advisory: not counted in V)`,
      });
    }
  }
  out.sort((a, b) => a.line - b.line);
  return out;
}

// The declared Concept-dependency graph and its transitive closure. An edge
// "C depends on D" comes only from an **attribute** of C that names D — the
// attribute-is-a-Concept crosslink, or a value whose Example belongs to D.
// A Concept that merely contains or is-aliased-to another names a *kind*,
// not a dependency, so those crosslinks are excluded. Each edge keeps the
// attribute's name as its label 'via' and its declaring line as 'line' (the
// first declaration wins), and two attributes reaching the same Concept stay
// two edges, so a chain can say which slot carries it.
//
// `edges` says which Concept rests on which, whoever states it. Two parts of
// it are kept apart for `axioms`: `stated`, the edges a Concept states itself
// and so holds of every Example, and `links`, Example -> Example, each a fact
// of the one Example that states it, or inherits it.
function dependencyGraph(root, nodes) {
  const { concepts } = index(root, nodes);
  const conceptNodes = [root, ...nodes].filter((n) => n.kind === CONCEPT);
  const edges = new Map(); // node -> [{ to, via, line }] direct dependencies
  const stated = new Map();
  const links = new Map();
  const lent = new Map(); // Concept -> [{ to, via, line }], the Examples its defaults name
  const add = (graph, from, to, via, line) => {
    if (from === to) return;
    if (!graph.has(from)) graph.set(from, []);
    const list = graph.get(from);
    if (!list.some((e) => e.to === to && e.via === via)) list.push({ to, via, line });
  };
  // A dependency is a Concept resting on another through an **attribute** —
  // a `human` slot makes a Concept depend on `Human`. A Concept whose name
  // merely contains another (`Recurring Tree`), or whose alias names another
  // (`Auto (Car)`), is a differentia of that kind, not a dependency on it:
  // those crosslinks still navigate, but they are not edges here.
  for (const c of conceptNodes) {
    for (const child of c.children) {
      if (child.kind !== ATTRIBUTE && child.kind !== DEFAULT) continue;
      const t = conceptType(child, concepts);
      if (!t) continue;
      add(edges, c, t, child.name, child.line);
      add(stated, c, t, child.name, child.line);
    }
  }
  // Value links declare dependencies too: a value (or listed Example) that
  // names an Example of another Concept makes its owner rest on that
  // Concept — `person: Socrates` with Socrates under Human is an edge
  // "owner depends on Human" via 'person'. Without these edges, linking
  // through a value would hide the dependency the link creates.
  const byName = individualsIndex(nodes);
  for (const d of nodes) {
    let target = null, via = null;
    if (d.kind === DEFAULT && d.value) {
      target = valueTarget(d, concepts, byName);
      via = d.name;
    } else if (d.kind === INDIVIDUAL) {
      target = listedTarget(d, concepts, byName);
      via = target && d.parent.name;
    }
    if (!target) continue;
    const from = owningConcept(d);
    const to = owningConcept(target);
    if (!from || !to) continue;
    add(edges, from, to, via, d.line);
    const stater = statedBy(d);
    if (stater.kind === INDIVIDUAL) add(links, stater, target, via, d.line);
    else {
      add(stated, from, to, via, d.line);
      if (d.parent === stater) add(lent, stater, target, via, d.line);
    }
  }
  // what an Example inherits it rests on too, unless it, or a kind nearer to
  // it, gives the attribute a value of its own
  if (lent.size) {
    for (const ex of nodes) {
      if (ex.kind !== INDIVIDUAL) continue;
      const own = new Set();
      for (let p = ex; p; p = p.parent) {
        if (p.kind === ATTRIBUTE || p.kind === DEFAULT) break; // listed under an attribute
        if (p !== ex && p.kind !== CONCEPT) continue; // a part inherits nothing from its whole
        for (const e of lent.get(p) || []) {
          if (!own.has(attrKey(e.via))) add(links, ex, e.to, e.via, e.line);
        }
        for (const c of p.children) {
          if (c.kind === DEFAULT || (c.kind === ATTRIBUTE && c.children.length)) own.add(attrKey(c.name));
        }
      }
    }
  }
  return { edges, stated, links, conceptNodes };
}

const attrKey = (name) => name.trim().toLowerCase();

// The Example or Concept whose fact a value, or an Example listed under an
// attribute, is: the nearest one above it.
function statedBy(node) {
  let p = node.parent;
  while (p.parent && p.kind !== CONCEPT && p.kind !== INDIVIDUAL) p = p.parent;
  return p;
}

// Which nodes of a graph lie on loops together (Tarjan): two nodes answer the
// same component exactly when each reaches the other. Iterative, since a chain
// of Examples can be as long as its table.
function components(edges) {
  const component = new Map(); // node -> the node standing for its component
  const order = new Map();
  const low = new Map();
  const open = [];
  const work = [];
  const enter = (node) => {
    low.set(node, order.size);
    order.set(node, order.size);
    open.push(node);
    work.push({ node, next: 0 });
  };
  for (const start of edges.keys()) {
    if (order.has(start)) continue;
    enter(start);
    while (work.length) {
      const at = work[work.length - 1];
      const e = (edges.get(at.node) || [])[at.next++];
      if (e) {
        if (!order.has(e.to)) enter(e.to);
        else if (!component.has(e.to)) low.set(at.node, Math.min(low.get(at.node), order.get(e.to)));
        continue;
      }
      work.pop();
      if (work.length) {
        const above = work[work.length - 1].node;
        low.set(above, Math.min(low.get(above), low.get(at.node)));
      }
      if (low.get(at.node) !== order.get(at.node)) continue;
      for (let n = null; n !== at.node; ) {
        n = open.pop();
        component.set(n, at.node);
      }
    }
  }
  return component;
}

// One shortest path start -> goal through a graph (BFS), skipping any banned
// edge: the edges along it, or null.
function pathBetween(edges, start, goal, banned) {
  const prev = new Map(); // node -> { from, edge }
  const queue = [start];
  const seen = new Set([start]);
  for (let i = 0; i < queue.length; i++) {
    for (const edge of edges.get(queue[i]) || []) {
      if ((banned && banned.has(edge)) || seen.has(edge.to)) continue;
      seen.add(edge.to);
      prev.set(edge.to, { from: queue[i], edge });
      if (edge.to === goal) {
        const path = [];
        for (let at = goal; at !== start; at = prev.get(at).from) path.push(prev.get(at).edge);
        return path.reverse();
      }
      queue.push(edge.to);
    }
  }
  return null;
}

// Every edge of a graph that lies on a loop, with a loop it lies on:
// [{ from, edge, loop, at }], loop[at] being the edge. A loop found is kept for
// every edge along it, so a long one is walked once.
function loopedEdges(edges) {
  const component = components(edges);
  const found = new Map(); // edge -> { loop, at }
  const out = [];
  for (const [from, list] of edges) {
    for (const edge of list) {
      if (component.get(from) !== component.get(edge.to)) continue;
      if (!found.has(edge)) {
        const loop = [edge, ...pathBetween(edges, edge.to, from)];
        loop.forEach((e, at) => { if (!found.has(e)) found.set(e, { loop, at }); });
      }
      out.push({ from, edge, ...found.get(edge) });
    }
  }
  return out;
}

// What a Concept depends on, direct and transitive. Returns
// { direct: [node], transitive: [{ node, through: [node] }] } where 'through'
// is one witnessing path (Armstrong Transitivity / Pseudotransitivity).
function dependsOf(root, nodes, concept) {
  const { edges } = dependencyGraph(root, nodes);
  const direct = new Set((edges.get(concept) || []).map((e) => e.to));
  const pathTo = new Map(); // node -> path of intermediate nodes
  const queue = [...direct].map((d) => ({ node: d, path: [] }));
  const seen = new Set([concept, ...direct]);
  while (queue.length) {
    const { node, path } = queue.shift();
    for (const { to: next } of edges.get(node) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      const through = [...path, node];
      pathTo.set(next, through);
      queue.push({ node: next, path: through });
    }
  }
  const transitive = [...pathTo].map(([node, through]) => ({ node, through }));
  return { direct: [...direct], transitive };
}

// keep a hover readable: a Concept rarely needs more chains than this shown
const MAX_CHAINS = 32;

// Every declared dependency chain out of a Concept, depth-first: follow the
// edges until a Concept with no dependencies ends the chain, or a hop that
// would revisit a Concept already on the path marks it a cycle and stops. A
// Concept with several crosslinked attributes has several chains — one per
// edge — and a chain grows by one Concept for every dependency the previous
// link declares. Returns [{ path: [node...], via: [label...], lines: [line...],
// cycle }] with via[i] naming the crosslink that carries the hop path[i] ->
// path[i+1], and lines[i] the line that declares it (in path[i]'s file).
//
// `more(node)` (optional) answers the edges this tree does not hold: those of
// a Concept another file writes, read from that file's own graph, and those
// that leave this file for one. A chain then runs on across files.
function chains(root, nodes, concept, more) {
  const { edges } = dependencyGraph(root, nodes);
  const out = [];
  const edgesOf = (node) => {
    const own = edges.get(node) || [];
    const others = more ? more(node) || [] : [];
    return others.length ? own.concat(others.filter((e) => !own.some((o) => o.to === e.to && o.via === e.via))) : own;
  };
  const walk = (node, path, via, lines) => {
    if (out.length >= MAX_CHAINS) return;
    const next = edgesOf(node);
    if (!next.length) {
      if (path.length > 1) out.push({ path, via, lines, cycle: false });
      return;
    }
    for (const { to, via: label, line } of next) {
      if (out.length >= MAX_CHAINS) return;
      if (path.includes(to)) {
        out.push({ path: [...path, to], via: [...via, label], lines: [...lines, line], cycle: true });
        continue;
      }
      walk(to, [...path, to], [...via, label], [...lines, line]);
    }
  };
  walk(concept, [concept], [], []);
  return out;
}

// a loop longer than this is told by its first steps and its last
const MAX_STEPS = 8;

// The axioms as lint rules over the declared graph, both faces of
// Transitivity. A chain that leads back to its start is an **error**: a
// dependency must ground out, and a loop derives only X -> X — Reflexivity,
// trivially true — so it asserts nothing while leaving every member defined
// through the others. Loops are sought between Concepts in what the Concepts
// state (`stated`), and between Examples in what the Examples state or inherit
// (`links`). Never in the two together: a step of one Concept after a step of
// another, itself after an earlier step of the first, leads back to the Concept
// and not to the step, so nothing loops.
//
// A direct edge that a chain through some *other* Concept already implies is a
// **warning**: the declaration is redundant, though the slot may still carry
// its own data. Two attributes of the same type (parallel edges) never imply
// each other — the witness chain must pass through an intermediate Concept.
// Direct self-reference (an attribute of one's own kind) stays legitimate
// recursion: `dependencyGraph` drops self-edges, so neither rule ever sees one,
// and Examples of one Concept may name each other round (a status workflow, a
// pair of spouses). Each finding is pinned to the attribute (or value) line
// that declares the offending edge. Single-file, like the subsumption pass.
function axioms(root, nodes) {
  const { edges, stated, links } = dependencyGraph(root, nodes);
  // render a chain the way the hover does: A ─via→ B ─via→ C
  const chainText = (start, path, cut) => {
    const steps = path.map((e) => `─${e.via}→ ${e.to.name}`);
    if (cut) steps.splice(-1, 0, "…");
    return [start.name, ...steps].join(" ");
  };
  const errors = [];
  const warnings = [];
  // One error per edge on a loop: each is declared by one line, and removing
  // any one of them breaks the loop it names.
  const cycles = (graph, say) => {
    for (const { from, edge, loop, at } of loopedEdges(graph)) {
      if (owningConcept(from) === owningConcept(edge.to)) continue;
      const cut = loop.length > MAX_STEPS;
      const round = Array.from({ length: cut ? MAX_STEPS : loop.length }, (_, k) => loop[(at + k) % loop.length]);
      if (cut) round[MAX_STEPS - 1] = loop[(at + loop.length - 1) % loop.length];
      errors.push({
        line: edge.line,
        // the other lines that carry the loop
        related: round.filter((e) => e.line && e.line !== edge.line).map((e) => ({ line: e.line, message: `'${e.via}' carries the loop on to '${e.to.name}'` })),
        message: `dependency cycle: ${say(from.name, chainText(from, round, cut))}`,
      });
    }
  };
  cycles(stated, (name, loop) => `remove or retype one of the attributes that carry the loop — '${name}' rests on itself (${loop}): a dependency chain must ground out, but this one leads back to where it began; the loop derives only '${name} -> ${name}' (Reflexivity, trivially true), so it asserts nothing and no member ever reaches solid ground`);
  cycles(links, (name, loop) => `change or remove one of the values that carry the loop — '${name}' rests on itself (${loop}): a dependency chain must ground out, but this one leads back to the Example it began at, so none of them comes first`);
  // a direct edge whose target is still reachable once every parallel direct
  // edge is banned is implied by the witnessing chain. Where two Concepts reach
  // each other, neither is told that the other's chain makes it redundant.
  const component = components(edges);
  for (const [from, list] of edges) {
    const byTarget = new Map(); // to -> the parallel direct edges
    for (const e of list) {
      if (component.get(from) === component.get(e.to)) continue;
      if (!byTarget.has(e.to)) byTarget.set(e.to, []);
      byTarget.get(e.to).push(e);
    }
    for (const [to, direct] of byTarget) {
      const witness = pathBetween(edges, from, to, new Set(direct));
      if (!witness) continue;
      const chain = chainText(from, witness);
      for (const e of direct) {
        warnings.push({
          line: e.line,
          related: witness.filter((h) => h.line && h.line !== e.line).map((h) => ({ line: h.line, message: `'${h.via}' leads to '${h.to.name}'` })),
          message: `redundant dependency: drop '${e.via}', or drop an intermediate link if the direct dependency is the one you mean — '${e.via}' makes '${from.name}' rest on '${to.name}' directly, but the chain ${chain} already implies that (Transitivity), so the direct declaration adds nothing`,
        });
      }
    }
  }
  return { errors, warnings };
}

module.exports = { inferFDs, findings, dependencyGraph, dependsOf, chains, axioms, MIN_CONFIDENCE };
