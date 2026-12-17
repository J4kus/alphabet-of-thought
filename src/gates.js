// The gates a verdict on one file goes through, shared by verify.js and check.js
// so the two commands cannot drift apart, and matching the extension's analyse().
//
// The FCA audit (drift / exhaustion), the content-identical Gödel clash and the
// Tidy Data checks (tidy.js) are errors counted in V, and run whatever else the
// file gets wrong. The content clash surfaces only the strong case;
// `--clashes` reports both strengths, and `--fd` every dependency the rows
// bear out, which no check here reports.
//
// Nothing here runs a formula. It reads what a file says: python.js is required
// for the pure part that counts formulas, and never given a way to start one.

const fs = require("fs");
const path = require("path");
const { lint, parse, KIND } = require("./linter");
const { audit } = require("./fca");
const godel = require("./godel");
const tidy = require("./tidy");
const python = require("./python");
const units = require("./units");
const { unitsFromTree } = require("./crosslinks");

// The row checks — misfiled rows, sub-Concepts that overlap or leave gaps
// (fca.audit) — run on a file of any length: their cost grows with the rows.
function judge(text) {
  const { root, nodes, errors, warnings, subsumption } = lint(text);
  let deepErrors = [];
  let depWarnings = [];
  // every check runs whatever the others found, so a file's errors all show at
  // once: fixing one never uncovers another that was there all along
  const objects = nodes.filter((n) => n.kind === KIND.INDIVIDUAL).length;
  if (objects >= 2) deepErrors = audit(root, nodes).findings;
  // Tidy Data: a column is a variable, one variable a column, one value a cell
  deepErrors = deepErrors.concat(tidy.check(root, nodes).findings);
  deepErrors = deepErrors.concat(godel.clashes(root, nodes).findings.filter((f) => f.kind === "content"));
  // a value every child states belongs on the parent; a default every
  // child overrides is in force for nothing — warnings, as in the editor
  depWarnings = depWarnings.concat(godel.hoists(root, nodes));
  return { root, nodes, errors, warnings, subsumption, deepErrors, depWarnings };
}

// The units a repository writes (units.js), read off every file and handed
// to the units module before any file is judged, as the extension does: a value
// reads by them wherever it stands. Takes [{ text }]; answers what was
// defined, for the formulas' runtime.
// A file with no line stating one of the words a unit is written with writes no
// units, and is not parsed to find that out: verify.js on one file reads every
// file of its repository for them.
const MAY_HOLD_UNITS = /^[ \t]+(?:factor|offset|exponent|format)[ \t]*:/im;
function defineUnitsFrom(entries) {
  const quiet = { error() {}, warn() {} };
  const list = [];
  for (const { text } of entries) {
    if (!MAY_HOLD_UNITS.test(text)) continue;
    const { root, nodes } = parse(text, quiet);
    list.push(...unitsFromTree(root, nodes));
  }
  units.defineUnits(list);
  return units.definedUnits();
}

// How many formulas and rules a file carries that a check of its text alone says
// nothing about: { formulas, rules }. A rule that lists the values an attribute
// may take (`status =("draft", "sent")`) is a rule, though it runs as a formula
// does; any other `=` on an attribute calculates its values, and is formulas.
const lists = (formula) => /^[([{]/.test(String(formula || "").trim());
function uncalculated(nodes, lines) {
  return {
    formulas: python.calcHosts(nodes, lines).filter((h) => !(h.defined && lists(h.source))).length,
    rules: nodes.filter((n) => n.kind === KIND.ATTRIBUTE && n.constraints && n.constraints.some((c) => lists(c.formula))).length,
  };
}

// Every .aot under `dir`, skipping the noise directories.
function walkAot(dir) {
  const files = [];
  const skip = new Set(["node_modules", ".git", "aot.files"]);
  const walk = (d) => {
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!skip.has(e.name) && !e.name.endsWith(".tables") && !e.name.startsWith("tables.")) walk(p); }
      else if (/\.aot$/i.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  return files;
}

// The repository a path sits in: the nearest folder above it holding a .git
// (the extension's own rule), or null outside any repository.
function repoRootOf(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

module.exports = { judge, defineUnitsFrom, uncalculated, walkAot, repoRootOf };
