// Filing a Concept or an Example where its facts say it belongs: the
// lightbulb on a misfiling (error 13, subsumption.js) and on drift (error 17,
// fca.js), and AOT: File Every Concept Under Its Kind, which with
// `verify.js --refile` writes the reasoner's whole answer into the file. The
// file is the hierarchy, so where a reasoner such as Protégé's shows an
// inferred tree beside the written one, this moves the written one.
//
// A move lands where a person would put it:
//   - a Concept goes last under its new kind, above the `...` lines that end
//     it and never inside its table, its lines moved whole and re-indented
//   - an Example goes after the new Concept's last Example, in the form that
//     Concept is written in, as derive.addExample lists one: a row of its
//     table, or a `- ` line with a line for each value. A column the table
//     lacks is added for a value the Example carries.
// An Example with parts, kinds or lines under its values has no row to
// become, so into or out of a table it is not moved; nor is a row one
// formula defines, or one naming a parent row. Nothing moves onto a name the
// new Concept already lists.
//
// Pure: lines in, edits out. An edit is { from, to, block }: lines from..to
// (0-based, inclusive) become `block`, and to < from puts `block` before line
// `from` — the shape table.updateTable and derive.addExample answer. The
// edits of one move never overlap and all name lines of the text they were
// made from, so the editor applies them as one edit, and one undo.

const { KIND, INDENT, tree } = require("./linter");
const { subsume } = require("./subsumption");
const { audit } = require("./fca");
const { lastLineOf, gridOfConcept, headerColName } = require("./derive");
const { tablesOf, updateTable, isRowAt, defaultColon, splitConstraint, numberless } = require("./table");

const { CONCEPT, INDIVIDUAL, DEFAULT, ATTRIBUTE, MAP } = KIND;
const OPEN_COLUMN = "...";

const indentOf = (line) => /^ */.exec(line || "")[0].length;
const nameKey = (s) => numberless(String(s || "")).trim().toLowerCase();
const isWithin = (node, outer) => {
  for (let n = node; n; n = n.parent) if (n === outer) return true;
  return false;
};
// a line moved by `shift` spaces; a blank line stays blank
const reindent = (line, shift) => (!line.trim() ? ""
  : shift >= 0 ? " ".repeat(shift) + line : line.slice(Math.min(-shift, indentOf(line))));

// The edits applied to `lines`, last first, so each names the text as it was.
function applyEdits(lines, edits) {
  const out = lines.slice();
  const order = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  for (const { from, to, block } of order) out.splice(from, to < from ? 0 : to - from + 1, ...block);
  return out;
}

// The one edit that turns `before` into `after`: from the first line that
// differs to the last, as one replacement.
function changedSpan(before, after) {
  let top = 0;
  while (top < before.length && top < after.length && before[top] === after[top]) top++;
  let bottom = 0;
  while (bottom < before.length - top && bottom < after.length - top
    && before[before.length - 1 - bottom] === after[after.length - 1 - bottom]) bottom++;
  return { from: top, to: before.length - 1 - bottom, block: after.slice(top, after.length - bottom) };
}

// The 1-based line a Concept moved under `target` goes after: its last line,
// above a run of `...` lines that ends it, and below its table's grid.
function conceptLanding(lines, target) {
  const kids = [...target.children].sort((a, b) => a.line - b.line);
  let k = kids.length;
  while (k > 0 && kids[k - 1].kind === MAP) k--;
  let after = k > 0 ? Math.max(target.line, lastLineOf(kids[k - 1])) : target.line;
  const grid = gridOfConcept(lines, target);
  if (grid) after = Math.max(after, grid.end + 1);
  return after;
}

// The 1-based line an Example moved under `target` in line form goes after:
// the last line of its last Example, as derive.addExample lists one, or where
// a Concept would go when it has none.
function exampleLanding(lines, target) {
  const examples = target.children.filter((c) => c.kind === INDIVIDUAL && String(c.name).trim() !== "...");
  if (examples.length) return lastLineOf(examples[examples.length - 1]);
  return conceptLanding(lines, target);
}

// Lines s..e (0-based) moved to stand before line `at`, as `block`. Landing
// where they stood, they stay and are re-indented. A blank line on both sides
// of the old place goes with them, so the gap they leave is one blank line,
// and so does one before them when they end the file.
function relocate(lines, s, e, at, block) {
  if (at >= s && at <= e + 1) return [{ from: s, to: e, block }];
  const blank = (i) => i >= 0 && i < lines.length && !lines[i].trim();
  let from = s, to = e;
  if (blank(s - 1) && blank(e + 1)) to = e + 1;
  else if (blank(s - 1) && e + 1 >= lines.length) from = s - 1;
  return [{ from, to, block: [] }, { from: at, to: at - 1, block }];
}

// The edits that file Concept `node` under Concept `target`, or null when it
// is already under it, or `target` is part of it.
function moveConcept(lines, node, target) {
  if (!node || !target || node.kind !== CONCEPT || target.kind !== CONCEPT || node === target) return null;
  if (!node.parent || isWithin(target, node) || isWithin(node, target)) return null;
  const s = node.line - 1, e = lastLineOf(node) - 1;
  const at = conceptLanding(lines, target);
  const shift = indentOf(lines[target.line - 1]) + INDENT - indentOf(lines[s]);
  return relocate(lines, s, e, at, lines.slice(s, e + 1).map((l) => reindent(l, shift)));
}

// An Example as a row holds it: its name, a { name, label, text } for each
// value (label the attribute as a value line writes it, text the value with
// its formula, as typed) and its `...`, or null when it has no row to become.
function lineItem(lines, ex) {
  const values = [];
  const seen = new Set();
  let dots = null;
  for (const c of ex.children) {
    const raw = (lines[c.line - 1] || "").trim();
    if (c.kind === MAP && !c.children.length && dots === null) {
      dots = raw;
      continue;
    }
    if ((c.kind !== DEFAULT && c.kind !== ATTRIBUTE) || c.children.length || c.cell || c.constraints) return null;
    if (seen.has(nameKey(c.name))) return null; // a cell holds one value
    seen.add(nameKey(c.name));
    const colon = c.kind === DEFAULT ? raw.indexOf(":") : -1;
    const label = colon === -1 ? raw : raw.slice(0, colon).trim();
    values.push({ name: c.name, label, text: colon === -1 ? "" : raw.slice(colon + 1).trim() });
  }
  if (values.some((v) => v.text.includes("|") || v.label.includes("|"))) return null;
  return { name: (lines[ex.line - 1] || "").trim().replace(/^-\s+/, ""), values, dots };
}
function rowItem(lines, ex) {
  const grid = tablesOf(lines).find((t) => t.rowLines.includes(ex.line));
  if (!grid || ex.rowFormula !== undefined || ex.children.some((c) => c.kind === INDIVIDUAL)) return null;
  const row = grid.rows[grid.rowLines.indexOf(ex.line)];
  const pcol = grid.parentCol;
  if (pcol > 0 && String(row[pcol] || "").trim()) return null; // a part of another row
  const values = [];
  let dots = null;
  grid.header.forEach((h, k) => {
    const cell = String(row[k] || "").trim();
    if (k === 0 || k === pcol || !cell) return;
    const bare = String(h).trim();
    if (bare === OPEN_COLUMN) {
      dots = cell.startsWith("...") ? cell : `... ${cell}`;
      return;
    }
    // a value line writes the name and its (alias), never the column's
    // bound or default
    const colon = defaultColon(bare);
    const label = (colon !== -1 ? bare.slice(0, colon).trim() : splitConstraint(bare).value.trim()) || bare;
    values.push({ name: headerColName(h), label, text: cell });
  });
  return { name: String(row[0] || "").trim(), values, dots };
}

// Whether `target` or a Concept above it already lists an Example called
// `name`: moved there, the two would be one name twice (error 10).
function nameTaken(target, name, ex) {
  const key = nameKey(name);
  const listed = (n) => n.children.some((c) => c !== ex && c.kind === INDIVIDUAL && nameKey(c.name) === key);
  const below = (n) => listed(n) || n.children.some((c) => c.kind === CONCEPT && below(c));
  if (below(target)) return true;
  for (let a = target.parent; a; a = a.parent) if (a.kind === CONCEPT && listed(a)) return true;
  return false;
}

// The edits that file Example `ex` under Concept `target`, in the form
// `target` is written in, or null when it cannot go there as it stands.
function moveExample(lines, ex, target) {
  if (!ex || !target || ex.kind !== INDIVIDUAL || target.kind !== CONCEPT) return null;
  if (String(ex.name).trim() === "..." || isWithin(target, ex) || isWithin(ex, target)) return null;
  if (nameTaken(target, ex.name, ex)) return null;
  const fromRow = isRowAt(lines, ex.line - 1);
  const grid = gridOfConcept(lines, target);
  // a `- ` line into a Concept written as lines: its lines move whole
  if (!fromRow && !grid) {
    const s = ex.line - 1, e = lastLineOf(ex) - 1;
    const shift = indentOf(lines[target.line - 1]) + INDENT - indentOf(lines[s]);
    return relocate(lines, s, e, exampleLanding(lines, target), lines.slice(s, e + 1).map((l) => reindent(l, shift)));
  }
  const item = fromRow ? rowItem(lines, ex) : lineItem(lines, ex);
  if (!item || !item.name) return null;
  // out of its place: the row's line, or the Example's lines
  const out = fromRow
    ? { from: ex.line - 1, to: ex.line - 1, block: [] }
    : { from: ex.line - 1, to: lastLineOf(ex) - 1, block: [] };
  if (grid) {
    // a row of the target's table, with a column for each value it lacks
    const header = grid.header.slice();
    const rows = grid.rows.map((r) => r.slice());
    const column = (test, label) => {
      let k = header.findIndex((h, j) => j > 0 && test(h));
      if (k === -1) {
        header.push(label);
        rows.forEach((r) => r.push(""));
        k = header.length - 1;
      }
      return k;
    };
    const cells = new Map([[0, item.name]]);
    for (const v of item.values) cells.set(column((h) => nameKey(headerColName(h)) === nameKey(v.name), v.label), v.text);
    if (item.dots) cells.set(column((h) => String(h).trim() === OPEN_COLUMN, OPEN_COLUMN), item.dots);
    rows.push(header.map((_, k) => cells.get(k) || ""));
    const put = updateTable(lines, grid.name, header, rows, undefined, grid.breaks);
    if (!put) return null;
    return [out, { from: put.from, to: put.to, block: put.block }];
  }
  // a `- ` line with a line for each value, in a Concept written as lines
  const base = " ".repeat(indentOf(lines[target.line - 1]) + INDENT);
  const inner = base + " ".repeat(INDENT);
  const block = [
    `${base}- ${item.name}`,
    ...item.values.map((v) => inner + (v.text ? `${v.label}: ${v.text}` : v.label)),
    ...(item.dots ? [inner + item.dots] : []),
  ];
  const at = exampleLanding(lines, target);
  return [out, { from: at, to: at - 1, block }];
}

// The moves the lightbulb offers on a finding at `line` (1-based): the
// misfiled Concept (`kind` "concept") or the drifting Example ("example")
// under each place its facts name. [{ node, target, edits }], empty when the
// file no longer bears the finding out or the move cannot be written.
function offersAt(lines, root, nodes, line, kind) {
  const out = [];
  const found = kind === "concept"
    ? subsume(root, nodes).findings.filter((f) => f.line === line && f.move)
    : audit(root, nodes).findings.filter((f) => f.line === line && f.move);
  for (const { move } of found) {
    for (const target of move.to) {
      const edits = kind === "concept" ? moveConcept(lines, move.node, target) : moveExample(lines, move.node, target);
      if (edits) out.push({ node: move.node, target, edits });
    }
  }
  return out;
}

// Every misfiled Concept filed under its kind, one at a time, the file read
// again after each: a Concept takes its kind's facts with it when it moves,
// which can place another. Only a misfiling with one kind to go to moves, and
// a Concept moves once. Answers { text, moves: [{ name, to, from }] }, `from`
// the kind it stood under, or null at the file's top level.
function fileEveryConcept(text) {
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  let lines = text.split(/\r?\n/);
  const moves = [];
  const moved = new Set();
  for (;;) {
    const { root, nodes } = tree(lines.join("\n"));
    let next = null;
    for (const f of subsume(root, nodes).findings) {
      if (!f.move || f.move.to.length !== 1 || moved.has(nameKey(f.move.node.name))) continue;
      const edits = moveConcept(lines, f.move.node, f.move.to[0]);
      if (edits) {
        next = { node: f.move.node, target: f.move.to[0], edits };
        break;
      }
    }
    if (!next) break;
    let was = next.node.parent;
    while (was && was.kind === INDIVIDUAL) was = was.parent;
    moves.push({ name: next.node.name, to: next.target.name, from: was && was !== root ? was.name : null });
    moved.add(nameKey(next.node.name));
    lines = applyEdits(lines, next.edits);
  }
  return { text: lines.join(eol), moves };
}

module.exports = { moveConcept, moveExample, offersAt, fileEveryConcept, applyEdits, changedSpan };
