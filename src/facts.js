// What follows for each Example, for `verify.js --facts`: the kinds it is
// filed under, every value it has in force and where each came from, and the
// formula and the rules over each value. An agent reading a file otherwise
// works inheritance out for itself; this prints what holds, as a reasoner
// exports what it inferred.
//
// The values are the ones the hover's Content lists (godel.effFeatures): the
// Example's own, then each kind's above it, the nearest winning, and a type's
// default where nothing values an attribute typed by it. A part inherits
// nothing from its whole. Nothing is calculated: a value is what the file
// says, and a formula is named, not run.
//
// Pure: no I/O.

const { KIND } = require("./linter");
const { index } = require("./crosslinks");
const { effFeatures } = require("./godel");
const { constraintOf, kindAbove } = require("./derive");
const { splitCell } = require("./table");

const { CONCEPT, INDIVIDUAL, DEFAULT } = KIND;

// The Examples worth listing: every one but `- ...`, which says more are to
// come, and those listed under an attribute, which are its vocabulary.
function examplesOf(root, nodes) {
  return nodes.filter((n) => {
    if (n.kind !== INDIVIDUAL || String(n.name).trim() === "...") return false;
    const home = kindAbove(n);
    return !home || home === root || home.kind === CONCEPT;
  });
}

// A value's own formula as written: a value line's (`vat: 2 =@price*0.2`), or
// its cell's (`3 =1+2`).
function ownFormula(lines, v) {
  if (v.formula !== undefined) return `${v.op}${v.formula}`;
  if (!v.cell || !v.derived || v.valueCol === undefined) return null;
  const cell = String(lines[v.line - 1] || "").slice(v.valueCol).split("|")[0].trim();
  const split = splitCell(cell);
  return split.eq === -1 ? null : cell.slice(split.eq).trim();
}

// For each Example: { node, kinds, values }. `kinds` runs from the most
// general to the one it is filed under. Each value is { attr, value (null when
// the attribute is declared and nothing values it), from (the node it came
// from), fromLine, own, typeDefault, formula: { text, line } | null, rules:
// [{ text, line }] }.
function factsOf(root, nodes, lines, examples) {
  const { concepts } = index(root, nodes);
  return (examples || examplesOf(root, nodes)).map((ex) => {
    const kinds = [];
    for (let k = kindAbove(ex); k && k !== root; k = kindAbove(k)) if (k.kind === CONCEPT) kinds.unshift(k);
    const f = effFeatures(ex, concepts);
    const values = [];
    for (const [aKey, decl] of f.fromByAttr) {
      const typed = f.typed.get(aKey) || null;
      const has = f.valueByAttr.has(aKey);
      const from = typed || decl.parent;
      // the formula: the value's own, else the attribute's definition; the
      // rules: those of the nearest declaration that states any, as a value is
      // held to them
      const governs = constraintOf({ name: decl.name, alias: decl.alias || null, parent: ex });
      const clauses = governs ? governs.constraints : [];
      const own = decl.kind === DEFAULT && !typed ? ownFormula(lines, decl) : null;
      // a rule that lists values (`=("draft", "sent")`) is the values it may
      // take; any other is the formula that gives it, as godel.js reads them
      const lists = (c) => /^[([{]/.test(String(c.formula).trim());
      const def = clauses.find((c) => c.op === "==" && !lists(c));
      values.push({
        attr: decl.name,
        value: has ? String(f.valueByAttr.get(aKey)) : null,
        from, fromLine: typed ? typed.line : decl.line,
        own: !typed && from === ex,
        typeDefault: !!typed,
        formula: own ? { text: own, line: decl.line }
          : def ? { text: `${governs.a.name} ${def.opText}${def.formula}`, line: governs.a.line } : null,
        rules: clauses.filter(lists)
          .map((c) => ({ text: `${governs.a.name} ${c.opText}${c.formula}`, line: governs.a.line })),
      });
    }
    return { node: ex, kinds, values };
  });
}

module.exports = { factsOf, examplesOf };
