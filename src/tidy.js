// Tidy Data, as checks over a parsed .aot tree (after Wickham, 2014). A table
// is tidy when each variable is a column, each observation a row, and each
// kind of thing a table of its own. A Concept with its Examples is such a
// table, in line form as in pipes, so three ways a table goes untidy are
// three findings, each an error counted in V:
//
//   28  a column is a variable     columns named after values (`2024|2025`,
//                                  or `jan|feb` where a Concept lists months)
//   29  one variable per column    a name joining two (`height and weight`),
//                                  or values that each join two (`m_14`)
//   30  one value per cell         `EU, US` where each part is an Example of
//                                  the Concept that types the column
//
// One column fixing another (Wickham's "each kind of thing a table of its
// own") is no finding here: armstrong.js infers those dependencies, and
// `verify.js --fd` prints them.
//
// Each needs evidence before it speaks. Rule 28 wants two columns, since one
// attribute sharing a name with an Example is often chance; rule 29's values
// want five filled cells, every one of them splitting, both parts varying;
// rule 30 wants every part to be a listed Example.
//
// Pure: no I/O. Reads ./linter (KIND), ./crosslinks and ./table.

const { KIND } = require("./linter");
const { index, conceptType, individualsIndex, valueTarget, listedExamples } = require("./crosslinks");
const { numberless } = require("./table");

const { CONCEPT, INDIVIDUAL, ATTRIBUTE, DEFAULT } = KIND;

// How many filled cells a column needs before its values are read for two
// variables written as one (rule 29).
const MIN_CELLS = 5;

const fold = (name) => numberless(String(name || "")).trim().toLowerCase();
const quoted = (names, most = 4) => {
  const shown = names.slice(0, most).map((n) => `'${n}'`).join(", ");
  return names.length > most ? `${shown}, …` : shown;
};
// where a name stands: its cell when it is one, else its whole line
const spanOf = (n) => (n.nameCol !== undefined ? { startCol: n.nameCol, endCol: n.nameCol + n.name.length } : {});
const valueSpan = (n) => (n.valueCol !== undefined ? { startCol: n.valueCol, endCol: n.valueCol + String(n.value).length } : {});

// A name that reads as a value: a number (`2024`, `10%`, `1,000`) or a date
// (`2024-01`, `2024-01-31`, `31/01/2024`). Month and weekday names are words:
// they are values only where a Concept lists them, which rule 28 also reads.
const NUMBER = /^[-+]?\d[\d,]*(?:\.\d+)?%?$/;
const DATE = /^(?:\d{4}-\d{1,2}(?:-\d{1,2})?|\d{1,2}[/.]\d{1,2}[/.]\d{2,4})$/;
const readsAsValue = (name) => NUMBER.test(name.trim()) || DATE.test(name.trim());

// The Concept an Example is an Example of: the nearest Concept above it,
// through Examples only. One listed under an attribute is vocabulary.
function conceptOf(ex) {
  let p = ex.parent;
  while (p && p.kind === INDIVIDUAL) p = p.parent;
  return p && p.kind === CONCEPT ? p : null;
}

// The attributes a Concept declares: its columns, in a table or in lines.
const columnsOf = (concept) => concept.children.filter((c) => (c.kind === ATTRIBUTE || c.kind === DEFAULT) && c.name);

// Every Example of a Concept, sub-Examples included — and, with `kinds`, the
// Examples of the kinds beneath it, which are Examples of it too.
function rowsOf(concept, kinds) {
  const out = [];
  const walk = (n) => {
    for (const c of n.children) {
      if (c.kind === INDIVIDUAL) { out.push(c); walk(c); } else if (kinds && c.kind === CONCEPT) walk(c);
    }
  };
  walk(concept);
  return out;
}

// --- 28: a column is a variable ----------------------------------------------
function columnsThatAreValues(all, concepts, byName, out) {
  for (const c of all) {
    if (c.kind !== CONCEPT) continue;
    const cols = columnsOf(c);
    if (cols.length < 2) continue;
    const taken = new Set();
    // names that read as numbers or dates
    const values = cols.filter((a) => readsAsValue(a.name));
    if (values.length >= 2) {
      for (const a of values) taken.add(a);
      const [first, ...rest] = values;
      out.push({
        line: first.line, rule: 28, ...spanOf(first),
        message: `put them in one column, with a second column for what is measured — '${c.name}' has columns named after values (${quoted(values.map((a) => a.name))}): each is a value of one variable, and a column is a variable, so that variable's values are written in the header where its rows should hold them`,
        related: rest.slice(0, 10).map((a) => ({ line: a.line, ...spanOf(a), message: `'${a.name}' is another of them` })),
      });
    }
    // names that are Examples of one Concept
    const byConcept = new Map(); // the Concept listing them -> [{ column, example }]
    for (const a of cols) {
      if (taken.has(a) || conceptType(a, concepts)) continue; // typed by a Concept: a variable
      const seen = new Set();
      for (const ex of byName.get(fold(a.name)) || []) {
        const of = conceptOf(ex);
        if (!of || of === c || seen.has(of)) continue;
        // an Example of this very Concept, or of one it sits under, is a row here
        let under = false;
        for (let p = ex.parent; p; p = p.parent) if (p === c) under = true;
        if (under) continue;
        seen.add(of);
        if (!byConcept.has(of)) byConcept.set(of, []);
        byConcept.get(of).push({ column: a, example: ex });
      }
    }
    for (const [of, hits] of byConcept) {
      if (hits.length < 2) continue;
      const [first, ...rest] = hits;
      out.push({
        line: first.column.line, rule: 28, ...spanOf(first.column),
        message: `put them in one column of '${of.name}', one row for each — '${c.name}' has columns named after Examples of '${of.name}' (${quoted(hits.map((h) => h.column.name))}): each is a value of that one variable, and a column is a variable, not a value of one`,
        related: [
          ...rest.slice(0, 6).map((h) => ({ line: h.column.line, ...spanOf(h.column), message: `'${h.column.name}' is another of them` })),
          ...hits.slice(0, 4).map((h) => ({ line: h.example.line, message: `'- ${h.example.name}' is an Example of '${of.name}' here` })),
        ],
      });
    }
  }
}

// --- 29: one variable per column ---------------------------------------------
const JOINED = /^(.*\S)\s+(and|&)\s+(\S.*)$|^(.*[^\s/])\s*(\/)\s*([^\s/].*)$/i;
const SPLIT = /^(.+?)([_/:|-])(.+)$/;

function twoVariablesInOne(all, concepts, out) {
  for (const c of all) {
    if (c.kind !== CONCEPT) continue;
    const rows = rowsOf(c);
    // what each column holds, over the Concept's Examples
    const held = new Map(); // folded name -> [value nodes]
    for (const r of rows) {
      for (const v of r.children) {
        if (v.kind !== DEFAULT || v.value == null || String(v.value).trim() === "" || v.formula !== undefined || v.derived) continue;
        if (!held.has(fold(v.name))) held.set(fold(v.name), []);
        held.get(fold(v.name)).push(v);
      }
    }
    const declared = new Map(); // folded name -> the node that declares it here
    for (const a of columnsOf(c)) if (!declared.has(fold(a.name))) declared.set(fold(a.name), a);
    for (const [key, list] of held) if (!declared.has(key)) declared.set(key, list[0]);

    for (const [key, a] of declared) {
      const values = (held.get(key) || []).map((v) => String(v.value).trim());
      // (a) the name joins two
      const m = JOINED.exec(a.name);
      if (m) {
        const by = m[2] || m[5];
        // a ratio is one number: `cost/unit` holding numbers is one variable
        const own = a.kind === DEFAULT && a.value != null && !a.cell ? [String(a.value).trim(), ...values] : values;
        const ratio = by === "/" && own.length > 0 && own.every((v) => /\d/.test(v));
        if (!ratio) {
          out.push({
            line: a.line, rule: 29, ...spanOf(a),
            message: `split '${a.name}' into two attributes, '${(m[1] || m[4]).trim()}' and '${(m[3] || m[6]).trim()}' — its name joins two with '${by}', and a column is one variable: two written as one cannot be sorted, filtered or checked apart`,
          });
          continue;
        }
      }
      // (b) every value joins a word and a number
      if (values.length < MIN_CELLS || conceptType(a, concepts)) continue;
      let sep = null, wordFirst = null, ok = true;
      const words = new Set(), numbers = new Set();
      for (const v of values) {
        const s = SPLIT.exec(v);
        if (!s) { ok = false; break; }
        const [left, right] = [s[1].trim(), s[3].trim()];
        const leftIsNumber = NUMBER.test(left), rightIsNumber = NUMBER.test(right);
        // one side a number, the other a word with no digit in it
        if (leftIsNumber === rightIsNumber || /\d/.test(leftIsNumber ? right : left) || !/\p{L}/u.test(leftIsNumber ? right : left)) { ok = false; break; }
        if ((sep !== null && sep !== s[2]) || (wordFirst !== null && wordFirst !== rightIsNumber)) { ok = false; break; }
        sep = s[2];
        wordFirst = rightIsNumber;
        words.add((leftIsNumber ? right : left).toLowerCase());
        numbers.add(leftIsNumber ? left : right);
      }
      if (!ok || words.size < 2 || numbers.size < 2) continue;
      const first = (held.get(key) || [])[0];
      out.push({
        line: a.line, rule: 29, ...spanOf(a),
        message: `split '${a.name}' into two columns, one for the word and one for the number — every one of its ${values.length} values joins the two with '${sep}' (${quoted(values, 3)}), and a column is one variable`,
        related: first && first.line !== a.line ? [{ line: first.line, ...valueSpan(first), message: `'${first.value}' is the first of them` }] : [],
      });
    }
  }
}

// --- 30: one value per cell --------------------------------------------------
const PARTS = /\s*(?:[,;/&]|\band\b)\s*/i;

function severalValuesInOne(nodes, concepts, byName, out) {
  for (const node of nodes) {
    if (node.kind !== DEFAULT || !node.value || node.formula !== undefined || node.header) continue;
    const value = String(node.value).trim();
    if (!PARTS.test(value)) continue;
    const type = conceptType(node, concepts);
    if (!type) continue;
    const listed = new Set(listedExamples(type).map((e) => fold(e.name)));
    for (const ex of rowsOf(type, true)) listed.add(fold(ex.name));
    if (!listed.size || listed.has(fold(value)) || valueTarget(node, concepts, byName)) continue;
    const parts = value.split(PARTS).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2 || !parts.every((p) => listed.has(fold(p)))) continue;
    out.push({
      line: node.line, rule: 30, ...valueSpan(node),
      message: `write one of them here, and give each of the others a row of its own — '${value}' is ${parts.length} Examples of '${type.name}' in one value (${quoted(parts)}): a cell holds one value, and several in one cannot be counted, linked or checked`,
      related: type.line ? [{ line: type.line, message: `'${type.name}' lists them here` }] : [],
    });
  }
}

// Every Tidy Data finding of a tree: { findings: [{ line, rule, message,
// startCol?, endCol?, related }] }. `external` (optional) is the repository's
// index, so a column typed by a Concept another file writes is read as typed.
function check(root, nodes, options = {}) {
  const { concepts } = index(root, nodes);
  const byName = individualsIndex(nodes);
  if (options.external) {
    for (const [key, ent] of options.external.concepts) if (!concepts.has(key)) concepts.set(key, ent.node);
  }
  const all = [root, ...nodes];
  const findings = [];
  columnsThatAreValues(all, concepts, byName, findings);
  twoVariablesInOne(all, concepts, findings);
  severalValuesInOne(nodes, concepts, byName, findings);
  findings.sort((a, b) => a.line - b.line);
  return { findings };
}

module.exports = { check, MIN_CELLS };
