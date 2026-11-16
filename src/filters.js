// A table's filter: which of its rows show. A view, never a change to the
// rows: formulas read every row whatever shows.
//
// A filter is { name, conds }: the table's Concept, and one condition for each
// column it holds to, all of which a row must pass.
//
//     { col, label, values: [..], tests: [{ op, value }] }
//
// `values` are the ones ticked in the column's list: a row passes with any of
// them. `tests` are the conditions typed there: a row passes with all of them.
//
//     > 1000    >= 5    < 2026-01-01    <= 9      numbers as numbers, dates as dates
//     = Acme    != Acme                           case aside
//     contains acme                               anywhere in the value, case aside
//     blank     not blank
//
// Saved, it is one line under its table, which opening the file applies:
//
//     ... showing region = EU, US; price > 1000; note contains late
//
// Pure: no vscode. Reads ./table for what a cell's number is.

const { numericValue } = require("./table");

const OPS = [">=", "<=", "!=", ">", "<", "="];
const SAVED = /^\s*\.\.\.\s+showing\s+(.*)$/i;
const DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
const fold = (s) => String(s == null ? "" : s).trim().toLowerCase();

// A condition as typed in a column's list — `>1000`, `>= 5`, `contains acme`,
// `blank`, `not blank`, `!= x`, `= x` — or null when the text is none.
function parseTest(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  if (/^blank$/i.test(t)) return { op: "blank", value: "" };
  if (/^not blank$/i.test(t)) return { op: "not blank", value: "" };
  const contains = /^contains\s+(.+)$/i.exec(t);
  if (contains) return { op: "contains", value: contains[1].trim() };
  for (const op of OPS) {
    if (t.startsWith(op)) {
      const value = t.slice(op.length).trim();
      return value ? { op, value } : null;
    }
  }
  return null;
}

// Two values in order: numbers as numbers, dates as dates, text as text with
// case aside and `Row 9` before `Row 10`. NaN when they are not of one kind.
function compare(a, b) {
  const x = String(a).trim(), y = String(b).trim();
  const nx = numericValue(x), ny = numericValue(y);
  if (!isNaN(nx) && !isNaN(ny) && !DATE.test(x) && !DATE.test(y)) return nx - ny;
  if (DATE.test(x) && DATE.test(y)) return x.replace(" ", "T") < y.replace(" ", "T") ? -1 : x.replace(" ", "T") > y.replace(" ", "T") ? 1 : 0;
  if (!isNaN(nx) !== !isNaN(ny)) return NaN; // a number against a word: neither is the larger
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
}

function passes(value, test) {
  const v = String(value == null ? "" : value).trim();
  switch (test.op) {
    case "blank": return v === "";
    case "not blank": return v !== "";
    case "contains": return fold(v).includes(fold(test.value));
    case "=": return fold(v) === fold(test.value) || (v !== "" && compare(v, test.value) === 0);
    case "!=": return !(fold(v) === fold(test.value) || (v !== "" && compare(v, test.value) === 0));
    default: {
      if (v === "") return false; // a blank is neither above nor below anything
      const d = compare(v, test.value);
      if (isNaN(d)) return false;
      return test.op === ">" ? d > 0 : test.op === ">=" ? d >= 0 : test.op === "<" ? d < 0 : d <= 0;
    }
  }
}

// Whether a cell's value passes its column's condition.
function keeps(value, cond) {
  const values = cond.values || [], tests = cond.tests || [];
  if (values.length && !values.some((x) => fold(x) === fold(value))) return false;
  return tests.every((t) => passes(value, t));
}

// A value as the saved line writes it: quoted where a comma, a semicolon or a
// quote in it would be read as the line's own.
const written = (v) => (v === "" ? "(blank)" : /[,;"]|^\s|\s$|^\(blank\)$/i.test(v) ? `"${String(v).replace(/"/g, "\"\"")}"` : String(v));
function read(text) {
  const out = [];
  let i = 0;
  const s = String(text);
  while (i <= s.length) {
    while (s[i] === " ") i++;
    let v = "";
    if (s[i] === "\"") {
      i++;
      while (i < s.length && !(s[i] === "\"" && s[i + 1] !== "\"")) { v += s[i] === "\"" ? (i++, "\"") : s[i]; i++; }
      i++;
      while (i < s.length && s[i] !== ",") i++;
    } else {
      const end = s.indexOf(",", i);
      v = s.slice(i, end === -1 ? s.length : end).trim();
      if (/^\(blank\)$/i.test(v)) v = "";
      i = end === -1 ? s.length : end;
    }
    out.push(v);
    if (i >= s.length) break;
    i++; // past the comma
  }
  return out;
}

// What a filter holds its table to, in words: `region = EU, US; price > 1000`.
function describe(filter) {
  const parts = [];
  for (const c of filter.conds) {
    if ((c.values || []).length) parts.push(`${c.label} = ${c.values.map(written).join(", ")}`);
    for (const t of c.tests || []) {
      const value = /[;"]/.test(t.value) ? `"${String(t.value).replace(/"/g, "\"\"")}"` : t.value;
      parts.push(t.op === "blank" || t.op === "not blank" ? `${c.label} ${t.op}` : `${c.label} ${t.op} ${value}`);
    }
  }
  return parts.join("; ");
}

// The line a filter is saved as, under its table.
const savedLine = (filter, indent) => `${indent || ""}... showing ${describe(filter)}`;
const isSavedLine = (line) => SAVED.test(String(line || ""));

// The conditions a saved line states, or null when the line is none:
// [{ col, label, values, tests }], one for each column it names. `col` is the
// column's name with case aside; the caller says which is the name column.
function parseSaved(line) {
  const m = SAVED.exec(String(line || ""));
  if (!m) return null;
  const conds = [];
  const of = (label) => {
    let c = conds.find((x) => x.col === fold(label));
    if (!c) { c = { col: fold(label), label: label.trim(), values: [], tests: [] }; conds.push(c); }
    return c;
  };
  // split on the semicolons that stand outside quotes
  const parts = [];
  let part = "", quoted = false;
  for (const ch of m[1]) {
    if (ch === "\"") quoted = !quoted;
    if (ch === ";" && !quoted) { parts.push(part); part = ""; } else part += ch;
  }
  parts.push(part);
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const blank = /^(.*?)\s+(not blank|blank)$/i.exec(p);
    if (blank) { of(blank[1]).tests.push({ op: blank[2].toLowerCase(), value: "" }); continue; }
    const cmp = /^(.*?)\s+(>=|<=|!=|>|<|=|contains)\s+(.*)$/i.exec(p);
    if (!cmp) return null;
    const op = cmp[2].toLowerCase();
    if (op === "=") of(cmp[1]).values.push(...read(cmp[3]));
    else {
      // one value, commas and all (`price > 1,000`); quoted where it holds a semicolon
      const v = cmp[3].trim();
      of(cmp[1]).tests.push({ op, value: /^".*"$/.test(v) ? v.slice(1, -1).replace(/""/g, "\"") : v });
    }
  }
  return conds.length ? conds : null;
}

// A column's values with how often each stands, commonest first, then by
// value: [{ value, count }]. A blank is the value "".
function tally(values) {
  const counts = new Map();
  const shown = new Map();
  for (const v of values) {
    const text = String(v == null ? "" : v).trim();
    const k = fold(text);
    counts.set(k, (counts.get(k) || 0) + 1);
    if (!shown.has(k)) shown.set(k, text);
  }
  return [...counts].map(([k, count]) => ({ value: shown.get(k), count }))
    .sort((a, b) => b.count - a.count || (a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })));
}

module.exports = { parseTest, passes, keeps, compare, describe, savedLine, isSavedLine, parseSaved, tally };
