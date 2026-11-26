// Org-style plain-text tables: the '|' row grammar, shared by the linter
// (which reads a table as Examples x attributes) and the VS Code extension's
// formatter (which re-aligns the columns as org-mode's TAB does).
//
//     name  |size|colour     <- header: the first row, each cell an attribute
//     Ollie |5   |brown      <- data row: one Example per row,
//     Pebble|3   |              one Attribute Value per cell
//
// The pipe is a DIVIDER, never a border: a row carries one between each
// pair of cells and none at either end. So a
// table is exactly as wide as its widest content, and the first column
// stands where every other line of the language stands. Columns are padded
// to their widest cell so they align, but carry no gutter spaces around the
// pipes — a file's width is precious.
//
// One table has no pair of cells to divide: the table of a Concept with no
// attributes, one column of names and nothing else. A divider between
// nothing and nothing is no character at all, so such a table drawn by the
// rule above would come back as plain outline lines — it would stop being a
// table between one draw and the next. So a row of a table that has no
// attributes CLOSES with its pipe instead:
//
//     Org Structure|
//     Department A |
//     Department B |
//
// which is the same pipe doing the only job it has left. It is drawn
// wherever such a table is drawn — folded back from a one-column CSV,
// flipped over from free text, typed by hand — and it is READ as the empty
// last cell it looks like, exactly as any other trailing pipe is, which is
// why drawing it again changes nothing: the padding of an empty last column
// is trailing whitespace, and what is left when that goes is the pipe.
//
// The HEADER is the first row, and that is all it takes to be one. Columns
// line up with no rule under it, since every cell is padded to its column and
// every column padded to its widest cell.
//
// A data row's first cell is the Example's name; an empty cell leaves that
// attribute unasserted. With no border to hold it open, an empty NAME cell
// is written by the divider that closes it standing first on the line —
// '|frag' — which is what a row still being filled looks like. Every row
// therefore has at least one pipe, and one pipe is all it takes to be a
// row — unless a colon stands before it, which makes the line a
// 'name: value' line with a pipe in its value (isRowText).
//
// A row never nests by its indent, and its indent means nothing. A
// sub-Example names the row it sits under in the table's `parent (thing)` column — the column named parent
// whose (alias) is the table's own Concept, so by the alias rule every cell
// in it names one of the table's rows:
//
//     Otter|parent (otter)|size
//     Ollie|              |5      <- an Example of Otter
//     Pup  |Ollie         |1      <- a sub-Example of Ollie
//
// It is the column the CSV mirror has always carried the tree in, so the
// table, its spreadsheet and a DataFrame of it are one shape, and a row can
// stand anywhere: sorted, moved, parent below child.
//
// A DIVIDER — dashes crossed where the columns divide, `-----+----` — groups
// the rows, as a blank line groups an outline's lines (the flip turns one into
// the other). It holds no cells, says nothing to the model, and every key steps
// over it. A divider drawn before 1.15 crossed with pipes, `-----|----`; it
// still reads as one, and any redraw writes it with '+'.

const { readsAsExpression } = require("./pyshape");
const { isUnit, wordsOf, ownUnit, prefixes, unitsGeneration, ONE_WORD } = require("./units");

// A term's first character says what it is. A lowercase letter of any alphabet
// opens an attribute: `size`, `ête`, `één`, `цена`. Every other character counts
// as a capital and opens a Concept: a capital (`Éclair`, `Цена`), a number
// (`3D Print`, the prefix of `1. Trip`), a symbol (`€ Price`, `# Orders`), a
// letter of a script with no capitals at all (`日本語`). There is no exception,
// on a line, in a table's first cell or in a column's, so `名前: 太郎` states a
// Concept's default as `Currency: EUR` does.
const startsLower = (text) => /^\p{Ll}/u.test(String(text));
// A capital letter proper, for the words of a finding that asks for a lowercase
// one: `Size` can be lowercased, `2026` has to be written another way.
const startsUpper = (text) => /^[\p{Lu}\p{Lt}]/u.test(String(text));

// Where a term's trailing (alias) opens, or -1. A bracket the term itself opens
// with is the first character of its name, so `(draft)` is a name and no alias,
// where `trip (cost)` is `trip` with one.
const aliasOpen = (text) => {
  const t = String(text);
  const open = t.endsWith(")") ? t.lastIndexOf("(") : -1;
  return open > 0 ? open : -1;
};

// A divider row — '----+----' — groups a table's rows: dashes crossed by '+'
// where the columns divide, spaces aside. The cross is what keeps a lone '-',
// an Example whose name is still being typed, from reading as one, and a line
// opening '- ' is an Example ('- +' names one), never a divider. The pipe form
// '----|----' drawn before 1.15 still reads as a divider: read any other way it
// would be an Example called '----'.
const isSeparator = (text) => {
  const t = String(text);
  if (!t.includes("-")) return false;
  if (/^[\s\-|]*$/.test(t) && t.includes("|")) return true;
  return /^[\s\-+]*$/.test(t) && t.includes("+") && !/^\s*-\s/.test(t);
};

// A line is a table row when it carries a '|': the divider between two
// cells is the only pipe a row has, so one is all it takes.
//
// Except behind a colon. A name never holds one (the line grammar splits
// on it), so a colon standing before the first pipe says the line is a
// 'name: value' line whose VALUE carries the pipe — `rule: a | b`,
// `- Ann: x|y` — and a value is the one place a pipe is only a character.
// A row's own colons stand after its first divider, in the cells: `|12:30`
// and `Ollie|http://…` are rows as they always were.
//
// A derivation before the first pipe is a Concept's own, and it decides by
// whether it is finished there. `Quarter =quarters()|units|revenue` is the
// header of the table that derivation wrote — the Concept and its Python in
// the first cell, which is where a table names its Concept — so its pipe
// divides. `Sales =df[df.a | df.b]` is a Concept line whose Python is still
// open at the pipe (a bracket, a string), so the pipe is the Python's. A
// colon inside a derivation (`=rows()[:1]`) is the Python's too: only one
// standing before the '=' makes a `name: value` line.
//
// A capitalised line is a Concept, and a Concept's colon states its default
// (`Currency: EUR`) — which a table writes in its first header cell,
// `Currency: EUR|symbol`. So behind a capitalised name the colon makes no
// value line, and the pipe divides; a literal pipe in a Concept's default
// is written `¦`, as it is in every cell. A name opening with anything else but
// a lowercase letter is the same: `10:30 Standup|room` is a row, and
// `1. Trip: EUR|symbol` and `€ Price: EUR|symbol` are headers. An Example's
// line (`- Ann: x|y`) is an Example's, whatever its name holds.
//
// A `...` line is never a row, pipes and all: it is a Map, and the line a row
// turns into when Ctrl+/ takes it out of the model (`... Rail|20`).
const isRowText = (text) => {
  const t = String(text).trim();
  if (!t || t.startsWith("...")) return false;
  if (isSeparator(t)) return true;
  const ds = dividers(t);
  if (!ds.length) return false;
  const head = t.slice(0, ds[0]);
  const d = splitCell(head);
  const term = (d.eq > 0 ? head.slice(0, d.eq) : head).trim();
  return !term.includes(":") || !(startsLower(term) || /^[-:]/.test(term));
};

// A line whose first divider stands behind a lowercase colon — `re: other|b|2`
// — which isRowText, reading the line alone, takes for a value holding a pipe.
// A `- ` line, a `...` line and a bare `=` line are never one.
const pipeBehindColon = (text) => {
  const t = String(text || "").trim();
  if (!t || t.startsWith("...") || t.startsWith("- ") || t.startsWith("=") || isRowText(t)) return false;
  return dividers(t).length > 0;
};

// Whether line `i` is a table row, read with the lines above it. A line alone
// is a row as isRowText says; under a row of an open table, at that row's own
// indent, a line whose first pipe stands behind a colon is one more row — an
// Example's name may hold a colon, `re: other|b|2` — and one level deeper it is
// a value holding a pipe, as everywhere else. `lines` is an array, or a
// function from an index to its line (undefined past either end).
//
// The rows above are walked over `...` lines and dividers to the nearest named
// row. A caller asking about many lines of one text (blockAt) passes a `memo`
// Map of its own, so a long run of such rows is walked once, not once a row.
const indentWidth = (text) => String(text).match(/^ */)[0].length;
function isRowAt(lines, i, memo) {
  const at = typeof lines === "function" ? lines : (j) => lines[j];
  const text = at(i);
  if (text === undefined || text === null) return false;
  if (isRowText(text)) return true;
  if (!pipeBehindColon(text)) return false;
  if (memo && memo.has(i)) return memo.get(i);
  const lead = indentWidth(text);
  const waiting = [i];
  let answer = false;
  for (let j = i - 1; j >= 0; j--) {
    const above = at(j);
    if (above === undefined || above === null || !above.trim()) break;
    if (/^ *\.\.\./.test(above) || isSeparator(above.trim())) continue;
    if (memo && memo.has(j)) { answer = memo.get(j) && indentWidth(above) === lead; break; }
    if (isRowText(above)) {
      // a row still waiting for its name is padded, not indented: the named
      // row above it says where the table stands
      if (!(cells(above)[0] || {}).text) continue;
      answer = indentWidth(above) === lead;
      break;
    }
    if (!pipeBehindColon(above) || indentWidth(above) !== lead) break;
    waiting.push(j);
  }
  if (memo) for (const k of waiting) memo.set(k, answer);
  return answer;
}

// Where a row's dividers stand. Every pipe divides — except inside the
// Python a Concept's derivation carries in the first cell, while that
// Python is still open, in a bracket or a string: in
// `Flag Row =[{"on": True | False}]|on` the first pipe is Python's `or`, and
// only the one after the closing bracket divides. A derivation that never
// closes before the line ends leaves no divider at all, so the line is the
// Concept's line, pipes and all.
//
// Every later cell reads the same way: once its derivation opens — the '='
// that splitCell finds, which always stands before any pipe of its cell,
// since a value holds none — a pipe inside the Python's open brackets or
// strings is the Python's, so `A|=len("a|b")|=@x` is three cells. A cell's
// Python that never closes before the line ends is read with every pipe a
// divider after all: a data row must stay a row, and a half-typed bracket is
// no reason to swallow the cells after it.
function dividers(text) {
  const t = String(text);
  const out = [];
  const pipe = t.indexOf("|");
  if (pipe === -1) return out;
  let from = 0;
  const head = t.slice(0, pipe);
  const lead = head.length - head.trimStart().length;
  const d = splitCell(head.trimStart());
  // a line that opens with its '=' names nothing before it: no header (a
  // table names its Concept first) and no row, but the bare derivation that
  // writes Concepts — every pipe on it is its Python's
  if (d.eq === 0) return out;
  if (d.eq > 0 && !head.trimStart().slice(0, d.eq).includes(":")) {
    const found = pythonPipe(t, lead + d.eq + 1).at;
    if (found === -1) return out;
    out.push(found);
    from = found + 1;
  }
  // the cells after the first, one at a time
  let at = from;
  while (at < t.length) {
    const next = t.indexOf("|", at);
    if (next === -1) break;
    const seg = t.slice(at, next);
    const segLead = seg.length - seg.trimStart().length;
    const cd = splitCell(seg.trimStart());
    if (cd.eq === -1) {
      out.push(next);
      at = next + 1;
      continue;
    }
    const scan = pythonPipe(t, at + segLead + cd.eq + 1);
    if (scan.at !== -1) {
      out.push(scan.at);
      at = scan.at + 1;
    } else if (scan.closed) {
      break; // the Python runs to the line's end, its pipes all its own
    } else {
      for (let k = next; k < t.length; k++) if (t[k] === "|") out.push(k);
      break;
    }
  }
  return out;
}

// From `start` inside a derivation: the first pipe standing outside the
// Python's brackets and strings ({ at }, -1 for none), and whether the
// Python is closed where the line ends.
function pythonPipe(t, start) {
  let depth = 0, quote = null;
  for (let k = start; k < t.length; k++) {
    const ch = t[k];
    if (quote) {
      if (ch === "\\") k++;
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === "\"" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "|" && depth <= 0) return { at: k, closed: true };
  }
  return { at: -1, closed: !quote && depth <= 0 };
}

// A derivation written on a line that carries no value — `Sales =by_month(@raw)`
// — as { head, formula, eq }: the term before the '=', the source after it,
// and the '=''s index in `text`. null when the line carries none, and when a
// colon stands first: `Run Command: code =x` is a Concept with an inline
// Example whose text is the Example's business, and `total: 5 =sum(@x)` is a
// value's derivation, which splitCell reads off the value. A '- ' Example and
// a '...' Map carry no derivation. `text` is the line trimmed.
function lineDerivation(text) {
  const t = String(text || "");
  if (!t || t.startsWith("- ") || t.startsWith("...")) return null;
  const split = splitCell(t);
  if (split.eq <= 0) return null;
  const head = t.slice(0, split.eq);
  if (head.includes(":")) return null;
  return { head: head.trim(), formula: t.slice(split.eq + 1).trim(), eq: split.eq };
}

// The block's header: its first row. Standing first is what makes a row the
// header — the cells that name the Concept and its columns — and every row
// under it is an Example. -1 when the block is nothing but dividers.
const headerIndex = (block) => block.rows.findIndex((r) => !r.sep);

// A cell padded to its column's width. An over-long cell is never
// truncated — the column widens instead.
function padCell(text, width) {
  const gap = width - text.length;
  return gap <= 0 ? text : text + " ".repeat(gap);
}

// Split a row into its cells with their column offsets in the line. The
// pipe divides, so the line opens the first cell and ends the last: the
// content between two consecutive pipes is one cell, a LEADING pipe opens
// on an empty name cell, and a TRAILING one leaves an empty cell after it
// (which asserts nothing, exactly as any other empty cell does — and which
// is how the closing pipe of an attribute-less table reads back).
function cells(line) {
  const text0 = String(line);
  if (!text0.trim()) return [];
  const out = [];
  let start = 0;
  // the dividers, not every pipe: a derivation in the first cell may hold one
  for (const i of [...dividers(text0), text0.length]) {
    const seg = text0.slice(start, i);
    const text = seg.trim();
    out.push({ text, col: start + (seg.length - seg.trimStart().length) });
    start = i + 1;
  }
  return out;
}

// The table block around one line: the unbroken run of rows around it.
// Rows carry their cell texts, and divider rows carry none. null when the
// line is not a row.
//
// The run is bounded by what is not a row: a blank line, or any line
// carrying no pipe. The block's own indent is its header's, and a row
// SHALLOWER than the header opens a table of its own, exactly as the linter
// reads one — which is why two standalone tables need a blank line between
// them, as the header of the second would otherwise read as more rows of
// the first. A row whose name cell is empty stands at its table's depth,
// whatever its leading spaces: they are its empty cell.
//
// A `...` line between two rows stays in the block rather than ending it, as a
// divider does: it holds no cells, every key steps over it, and it is drawn
// back exactly as written ({ sep: true, note: the line }). That is what lets
// Ctrl+/ take one row out of a table and leave one table. One shallower than
// the rows ends the table, and one past the last row is the table's Map, under
// it, as the linter reads both.
function blockAt(lines, lineIdx) {
  const memo = new Map();
  const isRow = (i) => i >= 0 && i < lines.length && isRowAt(lines, i, memo);
  if (!isRow(lineIdx)) return null;
  const isNote = (i) => i >= 0 && i < lines.length && /^ *\.\.\./.test(lines[i]);
  const indentOf = (i) => lines[i].match(/^ */)[0];
  // a line's own indent, or null for one that has none to give: a divider, a
  // `...` line, or a row still waiting for its name
  const leadOf = (i) => (isNote(i) || isSeparator(lines[i].trim()) || !(cells(lines[i])[0] || {}).text ? null : indentOf(i).length);
  // the next row from a row, over any `...` lines standing level with it or deeper
  const rowFrom = (i, dir) => {
    const floor = leadOf(i);
    let j = i + dir;
    while (isNote(j) && (floor === null || indentOf(j).length >= floor)) j += dir;
    return isRow(j) ? j : -1;
  };
  let start = lineIdx, end = lineIdx;
  for (let j = rowFrom(start, -1); j !== -1; j = rowFrom(start, -1)) start = j;
  for (let j = rowFrom(end, 1); j !== -1; j = rowFrom(end, 1)) end = j;
  let head = null;
  for (let i = start; i <= end; i++) {
    const lead = leadOf(i);
    if (lead === null) continue;
    if (head === null) { head = lead; continue; }
    if (lead >= head) continue;
    // a shallower row is the next table's header
    if (i > lineIdx) { end = i - 1; break; }
    start = i;
    head = lead;
  }
  // a block opens and closes on a row: a `...` line left at either edge by the
  // cut above stands outside it
  while (isNote(end)) end--;
  while (isNote(start)) start++;
  let indent = head === null ? indentOf(start) : " ".repeat(head);
  if (head === null) {
    for (let i = start + 1; i <= end; i++) {
      if (indentOf(i).length < indent.length) indent = indentOf(i);
    }
  }
  const rows = [];
  for (let i = start; i <= end; i++) {
    if (isNote(i)) {
      rows.push({ sep: true, note: lines[i], cells: [] });
      continue;
    }
    // a divider is kept in the block, so every row still answers to its own
    // line, and drawn again to the columns' widths
    const sep = isSeparator(lines[i].trim());
    if (sep) {
      rows.push({ sep, cells: [] });
      continue;
    }
    rows.push({ sep, cells: cells(lines[i]).map((c) => c.text) });
  }
  return { start, end, indent, rows };
}

// A header cell's term and its (alias): its default, bounds and derivation
// set aside. The first cell names the Concept, so a colon there opens the
// Concept's default; in any other cell only defaultColon's does.
function headerTerm(cell, first) {
  let text = String(cell || "").trim();
  if (first) {
    const d = lineDerivation(text);
    if (d) text = d.head;
    const colon = text.indexOf(":");
    if (colon !== -1) text = text.slice(0, colon).trim();
  } else {
    const colon = defaultColon(text);
    text = colon !== -1 ? text.slice(0, colon).trim() : splitConstraint(text).value;
  }
  let alias = null;
  const open = aliasOpen(text);
  if (open !== -1) {
    alias = text.slice(open + 1, -1).trim() || null;
    text = text.slice(0, open).trim();
  }
  return { name: text, alias };
}

// The column a table nests its rows through: `parent (thing)`, named
// parent, its (alias) the table's own Concept — any name the Concept answers
// to (`owners`: its name, its alias), numbering and case aside. By the alias
// rule the column is typed by the table's own Concept, which is what makes
// each of its cells name one of the table's rows. A `parent` column with no
// alias, or one naming another Concept, is an attribute like any other.
const PARENT_TERM = "parent";
function isParentColumn(name, alias, owners) {
  if (!alias || String(name || "").trim().toLowerCase() !== PARENT_TERM) return false;
  const key = numberless(alias).trim().toLowerCase();
  return owners.some((n) => n && numberless(n).trim().toLowerCase() === key);
}

// Where a header's parent column stands, or -1.
function parentColumnOf(header) {
  const cells = header || [];
  if (!cells.length) return -1;
  const own = headerTerm(cells[0], true);
  return cells.findIndex((cell, k) => {
    if (k === 0) return false;
    const t = headerTerm(cell, false);
    return isParentColumn(t.name, t.alias, [own.name, own.alias]);
  });
}

// The parent column's header cell for a table: `parent (otter)` under
// `Otter|…` — the Concept's name lowercased, as an attribute's alias is
// written, its numbering left off.
const parentHeader = (header) => `${PARENT_TERM} (${numberless(headerTerm((header || [])[0], true).name).trim().toLowerCase()})`;

// Each data row's parent row, as the linter files it (linter.refile): the
// row index (into block.rows) its parent cell names — the nearest row above
// of that name, numbering and case aside, else the first below, never
// itself — or -1 for a row of the Concept itself, an empty cell, or a name
// no row carries. A circle of parents files none of its rows. A Map from
// row index.
function parentsOf(block) {
  const out = new Map();
  const head = headerIndex(block);
  if (head === -1) return out;
  const col = parentColumnOf(block.rows[head].cells);
  const data = [];
  block.rows.forEach((r, i) => { if (i > head && !r.sep) data.push(i); });
  const keyOf = (text) => numberless(text).trim().toLowerCase();
  for (const i of data) out.set(i, -1);
  if (col === -1) return out;
  data.forEach((i, at) => {
    const key = keyOf(block.rows[i].cells[col] || "");
    if (!key) return;
    let found = -1;
    for (let j = at - 1; j >= 0 && found === -1; j--) if (keyOf(block.rows[data[j]].cells[0] || "") === key) found = data[j];
    for (let j = at + 1; j < data.length && found === -1; j++) if (keyOf(block.rows[data[j]].cells[0] || "") === key) found = data[j];
    out.set(i, found);
  });
  // a chain that comes back round has no top: none of it is filed
  for (const i of data) {
    const seen = new Set();
    let p = i;
    while (p !== -1 && !seen.has(p)) { seen.add(p); p = out.get(p); }
    if (p === -1) continue;
    const loop = [p];
    for (let q = out.get(p); q !== p; q = out.get(q)) loop.push(q);
    for (const q of loop) out.set(q, -1);
  }
  return out;
}

// The rows that sit under the row at `i`, at any depth (row indices).
function branchOf(block, i) {
  const parents = parentsOf(block);
  const out = [];
  for (const [r] of parents) {
    if (r === i) continue;
    for (let p = parents.get(r); p !== -1 && p !== undefined; p = parents.get(p)) {
      if (p === i) { out.push(r); break; }
    }
  }
  return out;
}

// A numbering prefix — `1. `, `2.3 `, `1.1.1 ` — is presentation, never
// part of a name's identity: `trip` types by the Concept `1. Trip` exactly
// as it would by `Trip`, so numbering a tree breaks no reference. Shared
// by every index that resolves names. A number must be followed by a dot
// (`3 Foo` carries no prefix; `- 35` stays the Example it always was).
const NUMBER_PREFIX = /^\d+\.(\d+(\.\d+)*)?\s+/;
const numberless = (name) => String(name || "").replace(NUMBER_PREFIX, "");

// --- column widths ----------------------------------------------------------
// A column is as wide as its widest cell and no wider, and a cell is never
// broken to fit. Between 1.8 and 1.12 a header cell could carry an
// org-style width cookie — `description <24>` — capping its column and
// wrapping longer cells onto continuation rows, data rows with an empty
// name cell each holding one fragment. It is gone: one row of a table is
// one line of the file again, an empty name cell is the error it was
// before the cookie made an exception of it, and `<24>` is now nothing but
// part of a column's name. A table that has a genuinely long value is one
// wide table, and every reader of it — the cursor, the CSV mirror, a
// formula's `len()` — reads the value where it stands.

// Each column's width: its widest cell across the rows.
function widthsOf(block) {
  const widths = [];
  block.rows.forEach((row) => {
    if (row.sep) return;
    row.cells.forEach((c, k) => {
      widths[k] = Math.max(widths[k] || 0, c.length);
    });
  });
  // never narrower than one character: a zero-width column would leave
  // nowhere to put the cursor
  for (let k = 0; k < widths.length; k++) widths[k] = Math.max(widths[k], 1);
  return widths.length ? widths : [0];
}

// Draw the block aligned: every column padded to its widest cell, no gutter
// spaces around the pipes, and every divider drawn as dashes to its
// columns' widths — `------|---|----`. One row is one line: nothing here
// splits a cell across two.
function render(block) {
  const widths = widthsOf(block);
  const drawn = (row, k) => row.cells[k] || "";
  // The pipes divide, so a drawn row opens with its name and ends with its
  // last written cell: the padding past that is trailing whitespace, and no
  // line keeps that. A row with nothing in its name cell is padded to the
  // column like any other, so it opens with spaces — those are the empty
  // cell, never an indent, and every reader of a row knows it.
  //
  // One column and no more is the table that has no attributes to divide
  // off: there the row closes with its pipe, since a row drawn with no pipe
  // at all would read back as an outline line and the table would be gone.
  // (A block read from the file already carries that pipe as its empty last
  // cell, so this is the drawing that puts one there in the first place —
  // a one-column CSV folded back, free text flipped over, a row appended to
  // a table that has nothing in it yet.)
  const closes = widths.length === 1;
  const drawRow = (parts) => (closes
    ? block.indent + parts.join("|") + "|"
    : (block.indent + parts.join("|")).replace(/\s+$/, ""));
  // a divider is dashes the width of each column, crossed where the rows
  // divide — a one-column table's closing with its cross as its rows close
  // with their pipe (read back from the file, that pipe is an empty last
  // column, nothing to draw)
  const last = widths.length - 1;
  const emptyLast = last > 0 && block.rows.every((r) => r.sep || !String(r.cells[last] || "").trim());
  const dashed = (emptyLast ? widths.slice(0, -1) : widths).map((w) => "-".repeat(Math.max(w, 1))).join("+");
  const rule = block.indent + dashed + (closes || emptyLast ? "+" : "");
  return block.rows.map((row) => (row.note !== undefined ? row.note
    : row.sep ? rule
    : drawRow(widths.map((w, k) => padCell(drawn(row, k), w)))));
}

// Where a cell's text begins on an aligned line, so a command can land the
// cursor at the start of a field, as org does.
function cellStart(block, col) {
  const widths = widthsOf(block);
  let x = block.indent.length;
  for (let k = 0; k < Math.min(col, widths.length); k++) x += widths[k] + 1;
  return x;
}

// The cell a character position falls in: the line opens the first field
// and each pipe closes one, so the count of pipes behind the cursor is the
// column it stands in.
function colAt(lineText, character) {
  return dividers(lineText).filter((i) => i < Math.min(character, lineText.length)).length;
}

// Give every data row the block's full complement of cells, so the column
// operations can move and swap without falling off ragged rows.
function padRows(block) {
  const n = widthsOf(block).length;
  for (const row of block.rows) {
    if (row.sep) continue;
    while (row.cells.length < n) row.cells.push("");
  }
}

// The nearest data row from `from` in direction `dir`, skipping separator
// rows; -1 when there is none.
function dataRow(block, from, dir) {
  for (let i = from + dir; i >= 0 && i < block.rows.length; i += dir) {
    if (!block.rows[i].sep) return i;
  }
  return -1;
}

// --- the org table editor's operations -------------------------------------
// Each operation takes the block plus the cursor's block-relative row and
// column, mutates the block's rows, and returns { row, col } — the cell the
// cursor should land in once the block is redrawn — or null to leave the
// document untouched. The caller re-renders, so every operation re-aligns
// the table, exactly as org re-aligns on any table command.

// TAB: the next field, wrapping to the next data row; at the table's last
// field a new empty row is appended, as org does.
function nextCell(block, row, col) {
  const numCols = widthsOf(block).length;
  if (!block.rows[row].sep && col + 1 < numCols) return { row, col: col + 1 };
  const below = dataRow(block, row, 1);
  if (below !== -1) return { row: below, col: 0 };
  block.rows.push({ sep: false, cells: [] });
  return { row: block.rows.length - 1, col: 0 };
}

// Shift+TAB: the previous field, wrapping to the row above; never grows.
function prevCell(block, row, col) {
  if (!block.rows[row].sep && col > 0) return { row, col: col - 1 };
  const above = dataRow(block, row, -1);
  if (above === -1) return { row, col: 0 };
  return { row: above, col: widthsOf(block).length - 1 };
}

// RET: same column, next data row; a new row is appended at the bottom.
function nextRow(block, row, col) {
  const numCols = widthsOf(block).length;
  const target = Math.min(col, numCols - 1);
  const below = dataRow(block, row, 1);
  if (below !== -1) return { row: below, col: target };
  block.rows.push({ sep: false, cells: [] });
  return { row: block.rows.length - 1, col: target };
}

// The first column is no attribute: its header cell names the Concept and
// each row's cell names that row's Example. So the column keys never move,
// delete or copy it, and a column inserted from it goes in just after it — the
// names always stay first.

// M-left / M-right: carry the cursor's column left or right.
function moveColumn(block, row, col, dir) {
  const numCols = widthsOf(block).length;
  const other = col + dir;
  if (col < 1 || col >= numCols || other < 1 || other >= numCols) return null;
  padRows(block);
  for (const r of block.rows) {
    if (!r.sep) [r.cells[col], r.cells[other]] = [r.cells[other], r.cells[col]];
  }
  return { row, col: other };
}

// M-up / M-down: carry the cursor's row over the adjacent line, divider or
// not — a data row can hop a divider into the next group, as in org. A row
// names its parent rather than standing under it, so it moves alone and its
// place in the tree goes with it; the header stays first.
function moveRow(block, row, col, dir) {
  const here = block.rows[row];
  const other = row + dir;
  if (!here || other < 0 || other >= block.rows.length) return null;
  const head = headerIndex(block);
  if (row === head || other === head) return null;
  [block.rows[row], block.rows[other]] = [block.rows[other], block.rows[row]];
  return { row: other, col };
}

// Alt+Shift+→: a new empty column to the right of the cursor's, where the arrow
// points.
function insertColumn(block, row, col) {
  const at = col + 1;
  padRows(block);
  for (const r of block.rows) {
    if (!r.sep) r.cells.splice(Math.min(at, r.cells.length), 0, "");
  }
  return { row, col: at };
}

// M-S-left: kill the cursor's column.
function deleteColumn(block, row, col) {
  const numCols = widthsOf(block).length;
  if (col < 1 || col >= numCols) return null;
  padRows(block);
  for (const r of block.rows) {
    if (!r.sep) r.cells.splice(col, 1);
  }
  return { row, col: Math.max(0, Math.min(col, numCols - 2)) };
}

// Alt+Shift+↓: a new empty row below the cursor's, where the arrow points. On
// the header that is the first row under it, so the header stays first.
function insertRow(block, row, col) {
  block.rows.splice(row + 1, 0, { sep: false, cells: [] });
  return { row: row + 1, col: 0 };
}

// M-S-up: kill the cursor's row (or divider). A row's sub-Examples go with
// it, wherever in the table they stand — every row whose parents lead back
// to it — exactly as deleting a '- Parent' line takes the lines under it;
// one Ctrl+Z brings the whole branch back.
function deleteRow(block, row, col) {
  const here = block.rows[row];
  if (!here) return null;
  const gone = new Set([row, ...(here.sep ? [] : branchOf(block, row))]);
  block.rows = block.rows.filter((_, i) => !gone.has(i));
  if (!block.rows.length) return null;
  const before = [...gone].filter((i) => i < row).length;
  return { row: Math.min(row - before, block.rows.length - 1), col };
}

// --- the keys over a range of rows and columns ------------------------------
// A rectangle of cells selected (Ctrl+Shift+arrow, Shift+arrow) reaches these
// as `span`, { anchor: { row, col }, active: { row, col } } in block rows, and
// each acts on every row or column the rectangle covers, as a spreadsheet's
// keys do. Each answers { row, col, range } — `range` the rectangle to select
// again where it now stands — or null to leave the table alone.

const spanBounds = (span) => ({
  top: Math.min(span.anchor.row, span.active.row), bottom: Math.max(span.anchor.row, span.active.row),
  left: Math.min(span.anchor.col, span.active.col), right: Math.max(span.anchor.col, span.active.col),
});
const shifted = (span, dRow, dCol) => ({
  anchor: { row: span.anchor.row + dRow, col: span.anchor.col + dCol },
  active: { row: span.active.row + dRow, col: span.active.col + dCol },
});

// Alt+↑ / Alt+↓ over several rows: they move together past the line beyond
// them — a row, a divider or a `...` line — and the header stays first.
function moveRows(block, span, dir) {
  const { top, bottom } = spanBounds(span);
  const head = headerIndex(block);
  if (top <= head) return null;
  const other = dir < 0 ? top - 1 : bottom + 1;
  if (other <= head || other >= block.rows.length) return null;
  const moving = block.rows.slice(top, bottom + 1);
  const passed = block.rows[other];
  if (dir < 0) block.rows.splice(other, moving.length + 1, ...moving, passed);
  else block.rows.splice(top, moving.length + 1, passed, ...moving);
  const range = shifted(span, dir, 0);
  return { row: range.active.row, col: range.active.col, range };
}

// Alt+← / Alt+→ over several columns: they move together past the column
// beyond them. The name column stays first.
function moveColumns(block, span, dir) {
  const { left, right } = spanBounds(span);
  const numCols = widthsOf(block).length;
  const other = dir < 0 ? left - 1 : right + 1;
  if (left < 1 || other < 1 || other >= numCols) return null;
  padRows(block);
  for (const r of block.rows) {
    if (r.sep) continue;
    const moving = r.cells.slice(left, right + 1);
    const passed = r.cells[other];
    if (dir < 0) r.cells.splice(other, moving.length + 1, ...moving, passed);
    else r.cells.splice(left, moving.length + 1, passed, ...moving);
  }
  const range = shifted(span, 0, dir);
  return { row: range.active.row, col: range.active.col, range };
}

// The data rows a span covers, as block indices.
const spanDataRows = (block, span) => {
  const { top, bottom } = spanBounds(span);
  const head = headerIndex(block);
  const out = [];
  for (let i = Math.max(top, head + 1); i <= bottom && i < block.rows.length; i++) if (!block.rows[i].sep) out.push(i);
  return out;
};

// As many empty rows as the span covers: above it, as a spreadsheet's insert
// puts them (Ctrl+Plus), or `below` it, where Alt+Shift+↓ points. The header
// stays first either way.
function insertRows(block, span, below) {
  const head = headerIndex(block);
  const { top, bottom } = spanBounds(span);
  const n = Math.max(1, spanDataRows(block, span).length || bottom - top + 1);
  const at = below ? Math.max(bottom, head) + 1 : Math.max(top, head + 1);
  block.rows.splice(at, 0, ...Array.from({ length: n }, () => ({ sep: false, cells: [] })));
  return { row: at, col: 0 };
}

// Every row the span covers goes, each with the rows whose parents lead back to
// it, as deleteRow takes one.
function deleteRows(block, span) {
  const rows = spanDataRows(block, span);
  if (!rows.length) return null;
  const gone = new Set();
  for (const r of rows) for (const g of [r, ...branchOf(block, r)]) gone.add(g);
  const first = rows[0];
  block.rows = block.rows.filter((_, i) => !gone.has(i));
  if (!block.rows.length) return null;
  const before = [...gone].filter((i) => i < first).length;
  return { row: Math.min(first - before, block.rows.length - 1), col: span.active.col };
}

// As many empty columns as the span covers: where it starts, as a spreadsheet's
// insert puts them (the name column stays first), or with `after` to its right,
// as Alt+Shift+→ does.
function insertColumns(block, span, after) {
  const { left, right } = spanBounds(span);
  const at = after ? right + 1 : Math.max(1, left);
  const n = right - left + 1;
  padRows(block);
  for (const r of block.rows) {
    if (!r.sep) r.cells.splice(Math.min(at, r.cells.length), 0, ...Array.from({ length: n }, () => ""));
  }
  return { row: span.active.row, col: at };
}

// Every column the span covers goes; the name column never does.
function deleteColumns(block, span) {
  const { left, right } = spanBounds(span);
  const numCols = widthsOf(block).length;
  const from = Math.max(1, left);
  if (from > right || from >= numCols) return null;
  padRows(block);
  for (const r of block.rows) if (!r.sep) r.cells.splice(from, right - from + 1);
  return { row: span.active.row, col: Math.max(0, Math.min(from, widthsOf(block).length - 1)) };
}

// Excel's insert and delete of cells, the rest of the rows or columns moving
// to make room or close the gap: "right" and "down" insert, "left" and "up"
// delete. Only data cells move — the header names the columns, and the name
// column names the rows — so a span reaching into either moves only the data
// it covers. A shift that would push a value past the last column moves
// nothing: a table gains a column only by naming one ({ refused }).
function shiftCells(block, span, how) {
  const { left, right } = spanBounds(span);
  const from = Math.max(1, left);
  if (from > right) return null;
  const n = right - from + 1;
  const numCols = widthsOf(block).length;
  const rows = spanDataRows(block, span);
  if (!rows.length) return null;
  padRows(block);
  const head = headerIndex(block);
  const data = [];
  block.rows.forEach((r, i) => { if (i > head && !r.sep) data.push(i); });
  if (how === "right") {
    for (const i of rows) {
      if (block.rows[i].cells.slice(numCols - n).some((c) => String(c || "").trim())) return { refused: "a value would be pushed past the last column" };
    }
    for (const i of rows) {
      block.rows[i].cells.splice(from, 0, ...Array.from({ length: n }, () => ""));
      block.rows[i].cells.length = numCols;
    }
  } else if (how === "left") {
    for (const i of rows) {
      block.rows[i].cells.splice(from, n);
      while (block.rows[i].cells.length < numCols) block.rows[i].cells.push("");
    }
  } else {
    const first = data.indexOf(rows[0]);
    const count = rows.length;
    for (let c = from; c <= right; c++) {
      const column = data.map((i) => block.rows[i].cells[c] || "");
      const next = how === "down"
        ? [...column.slice(0, first), ...Array.from({ length: count }, () => ""), ...column.slice(first)]
        : [...column.slice(0, first), ...column.slice(first + count), ...Array.from({ length: count }, () => "")];
      // what moves past the last row lands in new rows below it
      while (data.length < next.length && next.slice(data.length).some((v) => String(v).trim())) {
        block.rows.push({ sep: false, cells: Array.from({ length: numCols }, () => "") });
        data.push(block.rows.length - 1);
      }
      data.forEach((i, k) => { block.rows[i].cells[c] = next[k] || ""; });
    }
  }
  return { row: rows[0], col: from };
}

// The order a sort puts keys in, as indices into them: numbers as numbers
// when every key that is not blank reads as one ($, % and thousands commas
// aside), text otherwise — `Row 9` before `Row 10` — and blanks last either
// way, so one empty cell never turns a column of numbers into text. Stable, so
// equal keys keep their order. Keys already in that order sort the other way
// round, blanks still last: pressing the key again turns the sort.
function sortOrder(keys) {
  const all = keys.map((k, i) => ({ k: String(k == null ? "" : k).trim(), i }));
  const filled = all.filter((x) => x.k !== "");
  const blanks = all.filter((x) => x.k === "");
  const numeric = filled.length > 0 && filled.every((x) => !isNaN(numericValue(x.k)));
  const cmp = (a, b) => (numeric ? numericValue(a.k) - numericValue(b.k) : a.k.localeCompare(b.k, undefined, { numeric: true, sensitivity: "base" }));
  const up = [...filled].sort((a, b) => cmp(a, b) || a.i - b.i).concat(blanks).map((x) => x.i);
  if (!up.every((v, j) => v === j)) return { order: up, descending: false };
  const down = [...filled].sort((a, b) => cmp(b, a) || a.i - b.i).concat(blanks).map((x) => x.i);
  return { order: down, descending: true };
}

// The same over several columns: rows in order of the first, ties by the
// second, and so on. Each column is read as sortOrder reads one — numbers as
// numbers when every filled key is one, blanks last — and rows already in
// that order sort the other way round, every column of them, blanks still last.
function sortOrderBy(columns) {
  const n = columns.length ? columns[0].length : 0;
  const text = (k) => String(k == null ? "" : k).trim();
  const readers = columns.map((keys) => {
    const filled = keys.map(text).filter((k) => k !== "");
    const numeric = filled.length > 0 && filled.every((k) => !isNaN(numericValue(k)));
    return (a, b) => (numeric ? numericValue(a) - numericValue(b) : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  });
  const compare = (dir) => (i, j) => {
    for (let c = 0; c < columns.length; c++) {
      const a = text(columns[c][i]), b = text(columns[c][j]);
      if ((a === "") !== (b === "")) return a === "" ? 1 : -1;
      const d = a === "" ? 0 : readers[c](a, b) * dir;
      if (d) return d;
    }
    return i - j;
  };
  const rows = Array.from({ length: n }, (_, i) => i);
  const up = [...rows].sort(compare(1));
  if (!up.every((v, j) => v === j)) return { order: up, descending: false };
  return { order: [...rows].sort(compare(-1)), descending: true };
}

// C-c ^: sort the data rows around the cursor — the header standing first
// is what keeps it out of the run — by the cursor's column (sortOrder): the
// name column sorts by Example name. Pressed on the header, every group of
// rows (a divider bounds one) sorts by that column, each within itself. With
// several columns selected (`span`) the rows sort by each, left to right.
// Answers the cursor's cell with `sorted`, the columns' names, and
// `descending`, for whoever says what happened.
function sortRows(block, row, col, span) {
  if (block.rows[row].sep) return null;
  const head = headerIndex(block);
  if (row < head) return null;
  const runs = [];
  if (row === head) {
    for (let a = head + 1; a < block.rows.length; a++) {
      if (block.rows[a].sep) continue;
      let b = a;
      while (b < block.rows.length - 1 && !block.rows[b + 1].sep) b++;
      runs.push([a, b]);
      a = b;
    }
  } else {
    let a = row, b = row;
    while (a > head + 1 && !block.rows[a - 1].sep) a--;
    while (b < block.rows.length - 1 && !block.rows[b + 1].sep) b++;
    runs.push([a, b]);
  }
  const cols = [];
  if (span) for (let c = Math.min(span.anchor.col, span.active.col); c <= Math.max(span.anchor.col, span.active.col); c++) cols.push(c);
  if (cols.length < 2) cols.splice(0, cols.length, col);
  const key = (c) => (r) => readValue(splitCell((r.cells[c] || "").trim()).value);
  let moved = false, descending = false;
  for (const [a, b] of runs) {
    if (a === b) continue;
    // A row names its parent rather than standing under it, so the run sorts
    // as the flat list it is and the tree comes through whole: a child sorted
    // above its parent still names it.
    const run = block.rows.slice(a, b + 1);
    const found = cols.length === 1 ? sortOrder(run.map(key(cols[0]))) : sortOrderBy(cols.map((c) => run.map(key(c))));
    block.rows.splice(a, run.length, ...found.order.map((i) => run[i]));
    descending = found.descending;
    moved = true;
  }
  if (!moved) return null;
  const header = block.rows[head].cells;
  const sorted = cols.map((c) => columnTerm(header[c] || "") || (c === 0 ? "name" : `column ${c + 1}`));
  return { row, col, sorted, descending };
}

// Nest Row Under the Row Above, and Lift Row Out: the row's place in the
// tree, written into its parent cell. Nesting names the data row above it
// as its parent — the column added second when the table has none, which
// moves the cursor's column one right with it — and lifting names its
// parent's parent instead, or nothing when its parent is the Concept's own
// row. The row's own sub-Examples name it, so they travel along unasked.
// Nothing happens where nothing can: the first row has no row above it, a
// row cannot nest under a row that sits under it, and a row of the Concept
// itself has nowhere further out to go.
function shiftRowDepth(block, row, col, dir) {
  const here = block.rows[row];
  const head = headerIndex(block);
  if (!here || here.sep || head === -1 || row <= head) return null;
  const parents = parentsOf(block);
  let name, shift = 0;
  if (dir > 0) {
    const above = dataRow(block, row, -1);
    if (above <= head) return null;
    for (let p = above; p !== -1; p = parents.get(p)) if (p === row) return null;
    name = block.rows[above].cells[0] || "";
  } else {
    const parent = parents.get(row);
    if (parent === undefined || parent === -1) return null;
    const grand = parents.get(parent);
    name = grand === undefined || grand === -1 ? "" : block.rows[grand].cells[0] || "";
  }
  let at = parentColumnOf(block.rows[head].cells);
  if (at === -1) {
    padRows(block);
    block.rows[head].cells.splice(1, 0, parentHeader(block.rows[head].cells));
    for (const r of block.rows) if (!r.sep && r !== block.rows[head]) r.cells.splice(1, 0, "");
    at = 1;
    shift = col >= 1 ? 1 : 0;
  }
  while (here.cells.length <= at) here.cells.push("");
  here.cells[at] = name;
  return { row, col: col + shift };
}

const demoteRow = (block, row, col) => shiftRowDepth(block, row, col, 1);
const promoteRow = (block, row, col) => shiftRowDepth(block, row, col, -1);

// A cell's text as a copy carries it somewhere else: a derivation alone,
// without the value it computed where it stood — its value in the new place
// is the next run's to write, and until then it holds none.
function carried(text) {
  const t = text || "";
  const { eq } = splitCell(t);
  return eq === -1 ? t : t.slice(eq).trim();
}

// Copy the cursor cell's derivation onto every other data row's cell in the
// same column. A copy arrives without a value — the one there was not this
// derivation's — and computes when the file next calculates.
function copyFormulaDown(block, row, col) {
  const r = block.rows[row];
  if (!r || r.sep) return null;
  const anchor = r.cells[col] || "";
  if (splitCell(anchor).eq === -1) return null;
  const rows = dataRowsOf(block);
  if (!rows.includes(r)) return null;
  padRows(block);
  for (const other of rows) {
    if (other !== r) other.cells[col] = carried(anchor);
  }
  return { row, col };
}

// A calculated column. When every data row of a column carries the same
// derivation (or nothing yet), that derivation is not a fact about each row
// but the definition of the column — and the language has a place for it:
// `=` on the header cell, which a run writes into every value of the column
// that has no derivation of its own. Moving it there leaves each cell its
// value alone, so two formula columns side by side read as plain data.
//
// columnDefinition answers { source, name } for the column — the one source
// its derivations share and the column's name — or null when it has none,
// when two rows derive it differently, when the column is already defined,
// for the name column, or when the source would not read as Python on a
// header (it would become part of the column's name there instead).
function columnDefinition(block, col) {
  const head = headerIndex(block);
  if (col < 1 || head === -1) return null;
  const header = block.rows[head].cells[col];
  if (!header || splitConstraint(header).constraints.some((c) => c.op === "==")) return null;
  let source = null;
  for (const r of dataRowsOf(block)) {
    const text = r.cells[col] || "";
    const split = splitCell(text);
    if (split.eq === -1) {
      if (text.trim()) return null; // a value typed by hand is its own
      continue;
    }
    const own = text.slice(split.eq + 1).trim();
    if (source === null) source = own;
    else if (own !== source) return null;
  }
  return source && readsAsExpression(source) ? { source, name: columnTerm(header) } : null;
}

// The edit: the shared derivation onto the header as `=`, each cell left
// holding its value. The values computed so far stay; the next run checks
// them against the definition and fills the empty ones.
function defineColumn(block, row, col) {
  const def = columnDefinition(block, col);
  if (!def) return null;
  const head = headerIndex(block);
  padRows(block);
  block.rows[head].cells[col] = `${block.rows[head].cells[col].trim()} =${def.source}`;
  for (const r of dataRowsOf(block)) r.cells[col] = splitCell(r.cells[col] || "").value;
  return { row, col };
}

// Copy the cursor cell's derivation onto every other cell in the same ROW,
// each without a value until the next run. The name column (0) is left
// alone — it names the Example.
function copyFormulaAcross(block, row, col) {
  const r = block.rows[row];
  if (!r || r.sep) return null;
  const anchor = r.cells[col] || "";
  if (splitCell(anchor).eq === -1) return null;
  const n = widthsOf(block).length;
  padRows(block);
  for (let k = 1; k < n; k++) {
    if (k !== col) r.cells[k] = carried(anchor);
  }
  return { row, col };
}

// --- copying and cutting in a direction ------------------------------------
// The formula copies above move a *derivation* and keep each cell's own
// value. These four move the text itself, which is what building a table by
// hand actually needs: the next Example is usually the last one with two
// fields changed, and a value typed into the wrong column wants moving, not
// retyping. Each is a copy or a cut in one of the four directions, and each
// carries the cursor to what it just wrote, so holding the key fills a run.
//
// Nothing here is clever about content: a cell arrives exactly as it was
// written, formula and all. A copy that makes a duplicate Example name or a
// second column of one attribute is reported by the linter as it always is —
// refusing the movement would be the worse answer, since the copy is usually
// the fastest way *to* the row you meant.

// The cell one step from (row, col) in a direction, or null when the table
// has no such cell. Vertical steps skip separator rows, exactly as TAB and
// RET do; a step down past the last row appends one, since a column is
// usually filled downward into a table that is still growing. Horizontal
// steps never grow the table: a new column needs an attribute name of its
// own, so there is nothing sensible to widen into.
function neighbourCell(block, row, col, dRow, dCol) {
  if (dRow) {
    const other = dataRow(block, row, dRow);
    if (other !== -1) return { row: other, col };
    if (dRow < 0) return null;
    block.rows.push({ sep: false, cells: [] });
    return { row: block.rows.length - 1, col };
  }
  const other = col + dCol;
  if (other < 0 || other >= widthsOf(block).length) return null;
  return { row, col: other };
}

// Copy the cursor's cell into its neighbour, leaving this one as written.
function copyCell(block, row, col, dRow, dCol) {
  const here = block.rows[row];
  if (!here || here.sep) return null;
  const to = neighbourCell(block, row, col, dRow, dCol);
  if (!to) return null;
  padRows(block);
  block.rows[to.row].cells[to.col] = here.cells[col] || "";
  return to;
}

// Cut the cursor's cell into its neighbour: the same move, with this cell
// left empty behind it.
function moveCell(block, row, col, dRow, dCol) {
  const here = block.rows[row];
  if (!here || here.sep) return null;
  const to = neighbourCell(block, row, col, dRow, dCol);
  if (!to) return null;
  padRows(block);
  block.rows[to.row].cells[to.col] = here.cells[col] || "";
  here.cells[col] = "";
  return to;
}

// Duplicate the cursor's whole data row, above it or below it. The header is
// not a row to duplicate — a table has one — so the cursor must stand in the
// data; the copy takes the cursor with it.
function copyRow(block, row, col, dir) {
  const here = block.rows[row];
  if (!here || here.sep || !dataRowsOf(block).includes(here)) return null;
  padRows(block);
  const at = dir < 0 ? row : row + 1;
  block.rows.splice(at, 0, { sep: false, cells: here.cells.slice() });
  return { row: at, col };
}

// Duplicate the cursor's whole column, to its left or its right — the
// header and every value follow. The new column
// carries the old one's attribute name, which the linter will report as a
// repeat until you rename it: that rename is the point of the copy.
function copyColumn(block, row, col, dir) {
  const numCols = widthsOf(block).length;
  if (col < 1 || col >= numCols) return null;
  padRows(block);
  const at = dir < 0 ? col : col + 1;
  for (const r of block.rows) {
    if (!r.sep) r.cells.splice(at, 0, r.cells[col] || "");
  }
  return { row, col: at };
}

// --- the spreadsheet keys ----------------------------------------------------
// The keys a spreadsheet hand reaches for without looking. The jumps only
// answer where the cursor goes — the caller moves it and redraws nothing,
// since moving is not editing. The fills and the copies from above are
// table operations like every other, re-aligned by the caller.

// Does the cell hold anything? Padding is not content.
const filledAt = (block, row, col) => !!String(block.rows[row].cells[col] || "").trim();

// Ctrl+arrow: the spreadsheet's jump to the edge of the data. From a filled
// cell whose neighbour is filled too, the cursor runs to the last filled
// cell before a gap; from anywhere else, to the next filled cell; with none
// that way, to the table's edge. The header is a row like any other, as it
// is to Tab, and a leftover rule is stepped over.
function jumpCell(block, row, col, dRow, dCol) {
  const here = block.rows[row];
  if (!here || here.sep) return null;
  const numCols = widthsOf(block).length;
  const from = Math.min(col, numCols - 1);
  // the cells along the direction of travel, nearest first
  const path = [];
  if (dRow) {
    for (let i = dataRow(block, row, dRow); i !== -1; i = dataRow(block, i, dRow)) path.push({ row: i, col: from });
  } else {
    for (let k = from + dCol; k >= 0 && k < numCols; k += dCol) path.push({ row, col: k });
  }
  if (!path.length) return { row, col: from };
  const has = (c) => filledAt(block, c.row, c.col);
  if (filledAt(block, row, from) && has(path[0])) {
    let at = 0;
    while (at + 1 < path.length && has(path[at + 1])) at++;
    return path[at];
  }
  return path.find(has) || path[path.length - 1];
}

// Ctrl+Home / Ctrl+End: the table's first cell — the header's, which names
// the Concept — and its last, the last row's last column.
function cornerCell(block, which) {
  if (which === "home") {
    const head = headerIndex(block);
    return head === -1 ? null : { row: head, col: 0 };
  }
  const last = dataRow(block, block.rows.length, -1);
  return last === -1 ? null : { row: last, col: widthsOf(block).length - 1 };
}

// Ctrl+D / Ctrl+R: the spreadsheet's fill, down or right. `span` is the
// selection, { anchor: { row, col }, active: { row, col } } relative to the
// block, or absent for the cursor's cell alone.
//
// Down: over a run of selected rows, the first is copied into the rest;
// over one row (or none selected), the row above is copied into it. Right:
// the same across, the first selected column into the rest, or the column
// to the left into a lone one. Text arrives exactly as written; a
// derivation arrives alone, its value left for the next run to write in its
// new row (carried). The header and the name column are never
// a source — an attribute's name or an Example's is no value a cell means
// to hold — so a fill that would start from either does nothing.
function fill(block, row, col, span, axis) {
  const here = block.rows[row];
  if (!here || here.sep) return null;
  const head = headerIndex(block);
  const numCols = widthsOf(block).length;
  const isData = (i) => i > head && i < block.rows.length && !block.rows[i].sep;
  const sel = span || { anchor: { row, col }, active: { row, col } };
  const top = Math.max(Math.min(sel.anchor.row, sel.active.row), 0);
  const bottom = Math.min(Math.max(sel.anchor.row, sel.active.row), block.rows.length - 1);
  const left = Math.max(Math.min(sel.anchor.col, sel.active.col), 1);
  const right = Math.min(Math.max(sel.anchor.col, sel.active.col), numCols - 1);
  const rows = [];
  for (let i = top; i <= bottom; i++) if (isData(i)) rows.push(i);
  if (!rows.length || right < left) return null;
  padRows(block);
  if (axis === "down") {
    const source = rows.length > 1 ? rows[0] : dataRow(block, rows[0], -1);
    if (!isData(source)) return null;
    const targets = rows.length > 1 ? rows.slice(1) : rows;
    for (let k = left; k <= right; k++) {
      for (const t of targets) block.rows[t].cells[k] = carried(block.rows[source].cells[k]);
    }
  } else {
    const source = right > left ? left : left - 1;
    if (source < 1) return null;
    for (const t of rows) {
      for (let k = right > left ? left + 1 : left; k <= right; k++) block.rows[t].cells[k] = carried(block.rows[t].cells[source]);
    }
  }
  return span ? { row: sel.active.row, col: sel.active.col, anchor: sel.anchor } : { row, col };
}

const fillDown = (block, row, col, span) => fill(block, row, col, span, "down");
const fillRight = (block, row, col, span) => fill(block, row, col, span, "right");

// Ctrl+' / Ctrl+Shift+': the spreadsheet's copy from the cell above — the
// derivation alone (its value comes the next time it runs), or the value
// alone, its derivation left behind. The header stands
// above nothing, and a name is never copied.
function fromAbove(block, row, col, part) {
  const here = block.rows[row];
  const head = headerIndex(block);
  if (!here || here.sep || row <= head || col < 1 || col >= widthsOf(block).length) return null;
  const above = dataRow(block, row, -1);
  if (above <= head) return null;
  const text = block.rows[above].cells[col] || "";
  const split = splitCell(text);
  if (part === "formula" && split.eq === -1) return null;
  padRows(block);
  here.cells[col] = part === "formula" ? text.slice(split.eq).trim() : split.value;
  return { row, col };
}

const copyFormulaFromAbove = (block, row, col) => fromAbove(block, row, col, "formula");
const copyValueFromAbove = (block, row, col) => fromAbove(block, row, col, "value");

// Where a header cell's default begins: the index of the colon in
// `tax rate: 0.2` — the cell states the column's default, exactly the line
// that would state it under the Concept — or -1 for a cell that declares.
// Only a colon before any constraint is a default's: `when =("09:00", "17:00")`
// keeps its colon inside its Python. A default's value is never a bound, as
// on a line: `age: 18 >=0` is the default '18 >=0'.
function defaultColon(cell) {
  const text = String(cell || "");
  const colon = text.indexOf(":");
  if (colon === -1) return -1;
  const con = splitConstraint(text);
  return con.eq === -1 || colon < con.eq ? colon : -1;
}

// A header cell's column name: the attribute it declares or gives a default,
// its default, trailing constraint and (alias) set aside — the name a
// reference writes.
function columnTerm(cell) {
  const text = String(cell || "");
  const colon = defaultColon(text);
  const name = colon !== -1 ? text.slice(0, colon).trim() : splitConstraint(text).value;
  const open = aliasOpen(name);
  return open === -1 ? name : name.slice(0, open).trim();
}

// A header cell's (alias), or null: what types the column, `km` in `distance (km)`.
function columnAlias(cell) {
  const text = String(cell || "");
  const colon = defaultColon(text);
  const name = colon !== -1 ? text.slice(0, colon).trim() : splitConstraint(text).value;
  const open = aliasOpen(name);
  return open === -1 ? null : name.slice(open + 1, -1).trim() || null;
}

// C-c |: turn plain delimited lines (tab-, comma- or multi-space-separated)
// into a table — first line the header, with the separator drawn beneath it.
// The header's first cell names the Concept (kept as written), the rest name
// attributes (lowercased, since a column is an attribute of that Concept).
function fromRegion(lines) {
  const delim = lines.some((l) => l.includes("\t")) ? "\t"
    : lines.some((l) => l.includes(",")) ? ","
    : /\s{2,}/;
  const rows = lines.filter((l) => l.trim()).map((l) => ({
    sep: false,
    cells: l.trim().split(delim).map((s) => s.trim()),
  }));
  if (!rows.length) return null;
  rows[0].cells = rows[0].cells.map((c, k) => (k === 0 ? c : c.toLowerCase()));
  const block = {
    indent: lines[0].match(/^ */)[0],
    rows,
  };
  return render(block);
}

// A cell of outside data as a row holds it, the first naming the row: a pipe
// would divide and is bent, and an '=' is written as data.
const dataCell = (text, col) => {
  const v = String(text).trim().replace(/\|/g, "¦");
  return col === 0 ? rowName(v) : writtenValue(v);
};

// A spreadsheet's cells as a table's lines, the first row its header: the first
// cell names the Concept, so it is capitalised, and the rest name attributes, so
// they are lowercased. They are data, the header's too: nothing in them is read as
// a derivation, a bound or a default. A row or a column with nothing in it is left
// out. null when there is nothing at all.
function fromCells(grid) {
  const said = (c) => c !== undefined && !!String(c).trim();
  const wide = grid.reduce((w, r) => Math.max(w, r.length), 0);
  const cols = Array.from({ length: wide }, (_, c) => c).filter((c) => grid.some((r) => said(r[c])));
  const rows = grid.filter((r) => r.some(said)).map((r) => cols.map((c) => (said(r[c]) ? String(r[c]) : "")));
  if (!rows.length) return null;
  const header = rows[0].map((h, c) => {
    const t = inertName(h.trim().split(LINE_BREAK).join(" ").replace(/\|/g, "¦"));
    return c === 0 ? t.replace(/^\p{Ll}/u, (ch) => ch.toUpperCase()) : t.toLowerCase();
  });
  const body = rows.slice(1).map((r) => r.map(dataCell));
  return render({ indent: "", rows: [header, ...body].map((row) => ({ sep: false, cells: row })) });
}

// --- derivations and constraints --------------------------------------------
// A value may be derived: `20 =@price*0.2` keeps the value first and its
// derivation after it — Python, run when the file calculates (python.js). An attribute
// may be constrained — `age >=18` on a bare attribute line or a table header
// cell — and every value it takes is held to the bound, also Python, checked
// when the derivations run. Nothing here evaluates either: this is the
// grammar that finds them in the text.

// A value may hold a literal '=' by doubling it: `note: a == b` is the value
// 'a = b', not a derivation of 'a'. Only an '=' standing where a derivation
// could open needs it — at the start of the value or after a space — and
// there any run of them is read one shorter, so `a === b` is 'a == b' and
// `==x` is '=x'; an '=' inside a word (`a=b`) never opened anything and is
// always itself. splitCell needs no rule for it: a run of two or more never
// opens a derivation, which leaves exactly one step — shorten the runs when
// a value is read *as data* (the model, the evaluator, a sort key) and leave
// them in the text, which is what every rewrite path copies verbatim.
// readValue is that step; call it wherever a value becomes meaning rather
// than characters.
const readValue = (text) => String(text)
  .replace(/(^|\s)(={2,})/g, (m, lead, run) => lead + run.slice(1));

// readValue's inverse: a value as the file must write it so that it reads
// back as itself — every run of '=' at its start or after a space one
// longer, so none of them can open a derivation. What Python returns, what a
// CSV brings and every fact a quick fix moves is written through here: data
// never becomes code.
// A tab becomes a space on the way in: a value holds none (linter noTabs).
const writtenValue = (value) => String(value == null ? "" : value)
  .replace(/\t/g, " ")
  .replace(/(^|\s)(=+)/g, (m, lead, run) => lead + run + "=");

// Split a cell (or line-form value) into its value and its '=' derivation:
// eq is the index of the '=' (the cell's start, or following a space), -1
// when the cell is a plain value. The scan is left-to-right and skips
// '==', so a comparison inside the Python ('=1 if @a == 3 else 0') never
// splits the cell. The value comes back as written — escapes and all — because
// most callers put it straight back on the line; read it with readValue.
// Values carry derivations only — constraints live on the attribute
// declaration (splitConstraint) and validate the values.
function splitCell(text) {
  if (!text) return { value: text || "", eq: -1, op: null };
  for (let i = 0; i < text.length; i++) {
    if (i > 0 && text[i - 1] !== " ") continue;
    if (text[i] !== "=" || text[i + 1] === "=") continue;
    return { value: text.slice(0, i).trim(), eq: i, op: "=" };
  }
  return { value: text, eq: -1, op: null };
}

// The constraint operators an attribute declaration may carry. `=` defines:
// one value it computes is what every value of the attribute is, a
// collection the values it may take. Longest first, so `<=` and `>=` are
// never read as an `=` with something in front of it.
const CONSTRAINT_OPS = ["<=", ">=", "=", "<", ">"];
// the operators of a chain as the .formulas store spells it (park.js), where
// a definition is `==` so it never reads as a value's derivation
const STORED_OPS = ["==", "<=", ">=", "<", ">"];
// the operator a clause means: a definition is an equality, spelled as Python
// spells one
const meaningOf = (op) => (op === "=" ? "==" : op);
// the operator standing at `i`, if one does: an `=` with another behind it is
// no definition, so `size ==4` is a name and never a bound of `=4`
const operatorAt = (text, i, ops) => {
  const op = ops.find((o) => text.startsWith(o, i));
  return op === "=" && text[i + 1] === "=" ? undefined : op;
};

// Split an attribute declaration into its term and its constraints —
// comparison bounds such as `age >=18`, `cap <=@price*1.5`, a definition
// `vat =@price*0.2`, or several chained on the one declaration:
// `age >=18 <=65` bounds the attribute both ways. Returns { value (the
// term), eq (index the first clause starts, -1 for none), op, formula (the
// first bound, for the callers that only name the clause), constraints:
// [{ op, opText, formula, eq }] } — `op` the operator meant (an equality is
// always "=="), `opText` the one written. A bound is Python, and only
// believed when its right side reads as an expression (pyshape.js), so a
// prose term such as 'speed > none noted' stays a plain name. `ops` is
// STORED_OPS for a chain read from the store.
//
// This runs on every line of every keystroke's parse, and a line of nothing but
// operators (`x = = = = …`, 3 KB of it took 12 s) makes each one a candidate
// with every later one a place to split. A real declaration has a handful, so
// the search gives up past MAX_CHAIN operators, and a line past MAX_DECLARATION
// characters is no declaration at all.
const MAX_CHAIN = 32;
const MAX_DECLARATION = 4000;
function splitConstraint(text, ops = CONSTRAINT_OPS) {
  if (!text || text.length > MAX_DECLARATION) return { value: text || "", eq: -1, op: null, formula: "", constraints: [] };
  let tried = 0;
  for (let i = 0; i < text.length; i++) {
    if (i > 0 && text[i - 1] !== " ") continue;
    const op = operatorAt(text, i, ops);
    if (!op) continue;
    if (++tried > MAX_CHAIN) break;
    const constraints = chainOf(text, i, ops);
    if (constraints) {
      return {
        value: text.slice(0, i).trim(), eq: i,
        op: constraints[0].op, formula: constraints[0].formula, constraints,
      };
    }
    i += op.length - 1; // an unaccepted candidate is skipped whole
  }
  return { value: text, eq: -1, op: null, formula: "", constraints: [] };
}

// Whether a segment stands whole on its own: its brackets and its strings
// close. Text cut off inside either is a fragment, whatever else it holds.
function standsWhole(text) {
  let depth = 0, quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === "\"") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if ((ch === ")" || ch === "]" || ch === "}") && --depth < 0) return false;
  }
  return depth === 0 && !quote;
}

// The bounds chained from `from` (which indexes an operator) to the end of
// the text: each further space-preceded operator whose preceding segment
// stands as an expression of its own starts a new bound — so 'age >=18 <=65'
// carries two, while an operator inside a bound's own Python (a string, a
// bracket) never splits it. Answers null when a segment fails to read as an
// expression; the caller then treats the text as prose.
function chainOf(text, from, ops) {
  const constraints = [];
  let opAt = from;
  let op = operatorAt(text, opAt, ops);
  let segStart = opAt + op.length;
  let met = 0;
  for (let j = segStart; j <= text.length; j++) {
    let next = null;
    const boundary = j === text.length;
    if (!boundary) {
      if (text[j - 1] !== " ") continue;
      next = operatorAt(text, j, ops);
      if (!next) continue;
      if (++met > MAX_CHAIN) return null;
    }
    const seg = text.slice(segStart, boundary ? text.length : j).trim();
    // Mid-text, a cut inside a string or a bracket is the middle of the
    // bound already being read, never a new one, so '=("a > b",)' keeps its
    // quoted operator.
    if (!seg || !readsAsExpression(seg) || (!boundary && !standsWhole(seg))) {
      if (boundary) return null; // every bound must read as an expression
      continue;                  // an operator inside the bound, not a new one
    }
    constraints.push({ op: meaningOf(op), opText: op, formula: seg, eq: opAt });
    if (boundary) return constraints;
    opAt = j;
    op = next;
    segStart = j + op.length;
    j = segStart - 1; // resume the scan right after the new operator
  }
  return null;
}

// A value's kind: a date (ISO `YYYY-MM-DD`, optionally with a time) reads
// as a date, a `$`/comma/%-tolerant number reads as a number, anything
// else is text. Disjoint; comparisons use it to compare dates
// chronologically, crosslinks to match value kinds.
const DATE_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;
const isDateValue = (v) => { const s = String(v).trim(); return DATE_RE.test(s) && !isNaN(Date.parse(s)); };
const isNumberValue = (v) => !isNaN(numericValue(v));
function valueType(v) {
  if (isDateValue(v)) return "date";
  if (isNumberValue(v)) return "number";
  return "text";
}

// A value's number, for a sort or a comparison of kinds: its currency, separators
// and percent sign aside, brackets a negative. `120 km` is 120 here: the arithmetic
// of units is the formula engine's.
const numericValue = (text) => {
  const t = String(text).trim();
  const bracketed = /^\(.*\)$/.test(t);
  let body = bracketed ? t.slice(1, -1).trim() : t;
  // a mark the repository writes in front of its own unit (`CHF 1,200`)
  const sign = /^[-+]/.test(body) ? body[0] : "";
  const mark = prefixes().find((p) => body.slice(sign.length).startsWith(p));
  if (mark) body = sign + body.slice(sign.length + mark.length);
  const n = parseFloat(body.replace(/[\p{Sc},%\s]/gu, ""));
  return bracketed ? -n : n;
};

// The longest case-insensitive name match at the head of `rest`, over
// [{ key, id }] candidates (keys lowercased). The character after the
// match must not continue a word, so `@price2` never half-matches `price`;
// names may hold spaces, so `@basket size+1` matches 'basket size' whole.
//
// A table of thousands of rows offers thousands of candidates to every
// reference of every formula, so they are looked at by first character.
const byFirstChar = new WeakMap(); // candidates -> Map(first character -> candidates)
function candidatesFor(low, candidates) {
  if (candidates.length < 32) return candidates;
  let index = byFirstChar.get(candidates);
  if (!index) {
    index = new Map();
    for (const c of candidates) {
      if (!c.key) continue;
      const k = c.key[0];
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(c);
    }
    byFirstChar.set(candidates, index);
  }
  return index.get(low[0]) || [];
}
function longestMatch(rest, candidates) {
  const low = rest.toLowerCase();
  let best = null;
  for (const { key, id } of candidatesFor(low, candidates)) {
    if (!key || !low.startsWith(key)) continue;
    if (rest.length > key.length && /[a-z0-9_]/i.test(rest[key.length])) continue;
    if (!best || key.length > best.length) best = { id, length: key.length };
  }
  return best;
}

// A number written to a fixed number of decimals, its thousands grouped:
// `1,215.6` to 2 is `1,215.60`.
function fixedDecimals(digits, decimals) {
  const n = Number(String(digits).replace(/,/g, ""));
  if (!isFinite(n)) return digits;
  const [whole, frac] = Math.abs(n).toFixed(decimals).split(".");
  return `${n < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac ? `.${frac}` : ""}`;
}

// A number and its unit, as the file writes them: `$1,204`, `$10/kg`, `30%`,
// `120 km` — and a unit the repository writes itself in its own format
// (units.js): `CHF 1,200`, `R1,200.00`, `3x`.
const composed = (digits, unit, glued) => {
  if (!unit) return digits;
  const mine = ownUnit(unit);
  // a unit with a format is written by it; one with none keeps the word it was
  // written with, unless that is no one word (`Person Day`), which its own is
  if (mine && (mine.formatted || !ONE_WORD.test(unit)) && (mine.format.prefix || mine.format.suffix)) {
    const f = mine.format;
    const d = f.decimals === null ? digits : fixedDecimals(digits, f.decimals);
    const behind = f.suffix ? `${f.suffixSpace ? " " : ""}${f.suffix}` : "";
    return f.prefix ? `${f.prefix}${f.prefixSpace ? " " : ""}${d}${behind}` : `${d}${behind}`;
  }
  if (/^\p{Sc}(?=$|[/*·])/u.test(unit)) return `${unit[0]}${digits}${unit.slice(1)}`;
  return unit === "%" || glued ? `${digits}${unit}` : `${digits} ${unit}`;
};

// How a cell writes its number: its unit, whether that is glued on (`5km`), and
// whether a negative stands in brackets. A text that is no number has no form.
// The marks in front of a number are any currency sign and the prefixes of
// the repository's units (`R`, `CHF`), longest first, so the pattern is
// built again whenever those change (units.unitsGeneration).
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let writtenNumberMemo = { gen: -1, re: null };
function writtenNumber() {
  const gen = unitsGeneration();
  if (writtenNumberMemo.gen !== gen) {
    const marks = [...prefixes().map(escapeRe), "\\p{Sc}"].join("|");
    writtenNumberMemo = { gen, re: new RegExp(`^([-+]?)(${marks})? ?([-+]?)((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)(.*)$`, "su") };
  }
  return writtenNumberMemo.re;
}
function writtenForm(old) {
  const t = String(old == null ? "" : old).trim();
  const brackets = /^\(.*\)$/.test(t);
  const m = writtenNumber().exec(brackets ? t.slice(1, -1).trim() : t);
  const none = { unit: "", glued: false, brackets: false, number: false };
  if (!m) return none;
  const tail = m[5];
  const word = tail.trim();
  let unit = "";
  if (m[2]) {
    if (word && !/^[/*·]/.test(tail)) return none;
    unit = m[2] + tail;
  } else if (word === "%") unit = "%";
  else if (word) {
    if (!wordsOf(word) || (tail === word && !isUnit(word))) return none;
    unit = word;
  }
  return { unit, glued: !m[2] && !!tail && tail === word && word !== "%", brackets, number: true };
}

// Render a computed result. A number is written with every digit it has and
// thousands separators (`1,215.6`, `0.30000000000000004`), in the unit the
// runtime sends: the file is what the CSV, git and other files read, so it holds
// the value itself, and shortNumber says what the screen shows of it. The unit is
// spelled as the cell spells it, and a negative where the cell brackets one stands
// in brackets. With no word from the runtime the cell's own unit stands.
// A string is written as it is, with any '|' bent to a broken bar (a pipe cannot
// live inside a pipe table). A value somebody typed is never passed through
// here, so a typed year or ID keeps the digits it was written with.
//
// `v` is a JavaScript number or, as the runtime sends one so that no digit is
// lost on the way, the number's own text.
function formatNumberText(text, old, unit) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!m) throw new Error("the result is not a number");
  const whole = m[2].replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const zero = /^0*$/.test(m[2]) && /^0*$/.test(m[3] || "");
  const form = writtenForm(old);
  const label = unit === undefined ? form.unit : unit;
  const body = composed(`${whole}${m[3] ? `.${m[3]}` : ""}`, label, form.glued && form.unit === label);
  if (!m[1] || zero) return body;
  return form.brackets ? `(${body})` : `-${body}`;
}
function formatValue(v, old, unit) {
  // a tab is no character of a value (linter noTabs): it becomes a space
  if (typeof v === "string") return v.replace(/\|/g, "¦").replace(/\t/g, " ");
  if (!isFinite(v)) throw new Error("the result is not a number");
  const digits = v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
  return formatNumberText(digits, old, unit);
}

// A value as a formula reads it: a plain number under a column with a unit is in
// that unit, so `120` under `distance (km)` reads `120 km`. A value with a unit of
// its own, and anything that is no number, stays as it is.
const PLAIN_NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
function withUnit(text, unit) {
  const t = String(text == null ? "" : text).trim();
  if (!unit || !t) return text;
  const bracketed = /^\(.*\)$/.test(t);
  const inner = bracketed ? t.slice(1, -1).trim() : t;
  if (!PLAIN_NUMBER.test(inner)) return text;
  const sign = /^[-+]/.test(inner) ? inner[0] : "";
  const body = sign + composed(inner.slice(sign.length), unit, false);
  return bracketed ? `(${body})` : body;
}

// What the screen shows of a computed number. The file holds every digit; a
// cell shows the first digits that are any use, by these rules, in this order:
//
//   1. A whole number shows every digit.
//   2. Round to 15 significant digits and drop trailing zeros. A double holds
//      about that many digits that mean anything, so this takes off the noise
//      of its binary form: 0.30000000000000004 is 0.3. If nothing is left after
//      the point, it is rule 1.
//   3. Three or fewer decimals, not counting zeros straight after the point,
//      show in full: 13.225, 0.0000001.
//   4. Repeating decimals show the repeating digits once, each with an overline.
//      Leaving out the last of the 15 digits (it may be rounded), a block of 1
//      to 3 digits repeats when it runs through the end, covers at least the
//      last 5 digits and repeats at least 3 times; a block of all 0s or all 9s
//      does not count: 0.3̅, 0.83̅, 0.0̅9̅, 333.3̅.
//   5. Anything else shows the zeros straight after the point, then 3 digits,
//      cut rather than rounded, then "...": 0.363..., 1,234.567..., 0.000123...
//
// A sign and a currency stay in front, a unit behind, and brackets around.
// Answers the text to show, or null when that is the text as written, so there is
// nothing to replace.
const OVERLINE = "̅";
const MIN_REPEAT_DIGITS = 5, MIN_REPEATS = 3, MAX_BLOCK = 3, SHOWN_DIGITS = 3;
let shortMemo = { gen: -1, re: null };
function shortPattern() {
  const gen = unitsGeneration();
  if (shortMemo.gen !== gen) {
    // a repository's own prefix may stand a space from its number: `CHF 1.5`
    const own = prefixes().map(escapeRe);
    const front = own.length ? `(?:(?:${own.join("|")}) ?|\\p{Sc})?` : "\\p{Sc}?";
    shortMemo = { gen, re: new RegExp(`^(-?${front}-?)((?:\\d{1,3}(?:,\\d{3})+|\\d+))(?:\\.(\\d+))?(%|\\s*(?:\\p{L}|\\p{Sc}|[°/])\\S*)?$`, "u") };
  }
  return shortMemo.re;
}
function shortNumber(written) {
  const t = String(written).trim();
  const bracketed = /^\(.*\)$/.test(t);
  const m = shortPattern().exec(bracketed ? t.slice(1, -1).trim() : t);
  if (!m || !m[3]) return null; // not a number, or a whole one (rule 1)
  const sign = `${bracketed ? "(" : ""}${m[1]}`;
  const after = `${m[4] || ""}${bracketed ? ")" : ""}`;
  const whole = m[2].replace(/,/g, "");
  const value = Number(`${whole}.${m[3]}`);
  if (!isFinite(value)) return null;
  // rule 2: 15 significant digits, written out in full
  const rounded = Number(value.toPrecision(15));
  const fixed = rounded.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
  const [int, frac = ""] = fixed.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const show = (text) => (text === t ? null : text);
  if (!frac) return show(`${sign}${grouped}${after}`);
  // rule 3
  const zeros = /^0*/.exec(frac)[0].length;
  if (frac.length - zeros <= SHOWN_DIGITS) return show(`${sign}${grouped}.${frac}${after}`);
  // rule 4, over all the digits the 15 give, before any trailing zero went
  const significant = value.toPrecision(15);
  const body = (significant.split(".")[1] || "").replace(/^(.*)$/, (s) => s.slice(0, -1));
  for (let from = 0; from < body.length; from++) {
    for (let size = 1; size <= MAX_BLOCK; size++) {
      const block = body.slice(from, from + size);
      if (block.length < size || /^0+$/.test(block) || /^9+$/.test(block)) continue;
      const tail = body.slice(from);
      if (tail.length < Math.max(MIN_REPEAT_DIGITS, MIN_REPEATS * size)) continue;
      let holds = true;
      for (let k = 0; k < tail.length; k++) if (tail[k] !== block[k % size]) { holds = false; break; }
      if (holds) {
        const lined = [...block].map((d) => d + OVERLINE).join("");
        return `${sign}${grouped}.${body.slice(0, from)}${lined}${after}`;
      }
    }
  }
  // rule 5
  return `${sign}${grouped}.${frac.slice(0, zeros + SHOWN_DIGITS)}...${after}`;
}

// The data rows of a table block: everything under the header.
function dataRowsOf(block) {
  return block.rows.filter((r) => !r.sep).slice(1);
}

// The name→column candidates a header offers, for longest-match reference
// resolution: each column's cleaned name and its `(alias)` both point at the
// column (1-based). A trailing constraint (`qty >=1`) is not part of the name.
// The first cell names the Concept the table describes, not an attribute
// (1.9), so it offers no column candidate — `@Person` inside Person's own
// grid is not a reference to its name column.
function headerNameCands(header) {
  const cands = [];
  (header || []).forEach((cell, k) => {
    if (k === 0) return;
    const colon = defaultColon(cell);
    let name = colon !== -1 ? String(cell).slice(0, colon).trim() : splitConstraint(cell).value, alias = null;
    const open = aliasOpen(name);
    if (open !== -1) {
      alias = name.slice(open + 1, -1).trim() || null;
      name = name.slice(0, open).trim();
    }
    if (name) cands.push({ key: name.toLowerCase(), id: k + 1 });
    if (alias) cands.push({ key: alias.toLowerCase(), id: k + 1 });
  });
  return cands;
}

// The reference names a grid offers for completion, from raw cell arrays:
// the header's column names (constraint/alias stripped, the name column
// aside) and each data row's Example name. Columns come first, the
// best-practice reference being @column.
function referenceNamesFrom(header, rows) {
  const columns = [];
  (header || []).slice(1).forEach((cell) => {
    const name = columnTerm(cell);
    // the `...` column says what each row leaves out: no value to reference
    if (name && name !== "...") columns.push(name);
  });
  const rowNames = rows.map((cells) => splitCell(cells[0] || "").value).filter((n) => n);
  return { columns, rows: rowNames };
}

// The @-reference names a table block offers, for completion. Returns
// { columns: [name], rows: [name] } — columns first.
function referenceNames(block) {
  const head = headerIndex(block);
  const header = head === -1 ? [] : block.rows[head].cells;
  return referenceNamesFrom(header, dataRowsOf(block).map((r) => r.cells));
}

// Merge per-file scope maps (derive.js's conceptRegistry — the one scope
// kind, built over the parsed tree, whether a Concept's Examples are rows
// in a grid or '- ' lines) into the registry the evaluator reads: later
// maps win a shared name (so the current file's own scopes shadow the
// repo's), and the name candidates are precomputed once. Pass the result
// as the trailing `registry` argument to the calls that resolve references.
function mergeRegistries(...maps) {
  const scopes = new Map();
  for (const m of maps) if (m) for (const [k, v] of m) scopes.set(k, v);
  return { scopes, cands: [...scopes.keys()].map((k) => ({ key: k, id: k })) };
}

// The table's evaluation context: header cells (and their aliases) resolve
// @name references, first-column values resolve @Row references, and every
// reference reads the raw value part of its cell. A header's trailing
// constraint (`qty >=1`) is not part of the column's name.
//
// `outer` (optional) is the scope of the line the table is filed under —
// the Concept (or Example) whose line-form attributes ride along with the
// grid, so tables and free text work as one: a cell's derivation may
// reference the parent's own `tax rate: 0.2` by name, an empty cell
// inherits the parent's default, a column also ranges over the parent's
// line-form Examples, and a line-form sibling Example can be named in a
// cell's reference.
// The grid always wins a shared name (the local reading first, as ever).
function tableCtx(rows, row, header, registry, outer) {
  return tableReader(rows, header, registry, outer)(row);
}

// The same, built once for a table and handed each of its rows: what the rows
// share (the names they answer to) is worked out one time, however many cells
// of them hold a formula.
function tableReader(rows, header, registry, outer) {
  const names = headerNameCands(header);
  const rowNames = rows.map((r) => ({ key: splitCell(r.cells[0] || "").value.toLowerCase(), id: r }));
  const numCols = rows.reduce((n, r) => Math.max(n, r.cells.length), header ? header.length : 0);
  const raw = (r, c) => {
    if (c < 1 || c > numCols) throw new Error(`there is no column @${c}`);
    return readValue(splitCell(r.cells[c - 1] || "").value);
  };
  const gridName = (r) => splitCell((r.cells && r.cells[0]) || "").value;
  // the outer key of a grid column (else a key passed through), null when
  // the parent does not know the name
  const outerCol = (c) => {
    if (typeof c === "string") return c;
    if (!outer) return null;
    const name = columnTerm((header || [])[c - 1] || "");
    const m = name ? outer.matchColumn(name) : null;
    return m && m.length === name.length ? m.id : null;
  };
  // the parent's row index of an Example name, exact matches only
  const outerRowOf = (name) => {
    const m = outer && name ? outer.matchRow(name) : null;
    return m && m.length === name.length ? m.id : null;
  };
  // the parent's stated default for a column, else the default of the
  // Concept that types it (`Currency: EUR` for a `currency` column) — what an
  // Example silent on the attribute reads
  const inheritedOf = (key) => {
    const own = outer.self ? outer.self(key) : undefined;
    if (own !== undefined) return own;
    return outer.typeDefault ? outer.typeDefault(key) : undefined;
  };
  // the unit a column's numbers are in: the alias its header writes, else what
  // the Concept declares for that name. Worked out once per column.
  const units = new Map();
  const unitAt = (c) => {
    if (units.has(c)) return units.get(c);
    const cell = (header || [])[c - 1];
    const alias = cell ? columnAlias(cell) : null;
    let unit = null;
    if (alias) unit = outer && outer.unitNamed ? outer.unitNamed(alias) : (isUnit(alias) ? alias : null);
    if (!unit && outer && outer.unitOf && cell) unit = outer.unitOf(columnTerm(cell).toLowerCase()) || null;
    units.set(c, unit);
    return unit;
  };
  // read through the parent: the Example's own value, else the parent's
  // stated default, else empty
  const throughOuter = (key, exampleName) => {
    const at = outerRowOf(exampleName);
    if (at !== null) return outer.cellAt(key, at);
    const own = inheritedOf(key);
    return own === undefined ? "" : own;
  };
  // a grid cell, an empty one inheriting the parent's default (exactly what
  // an Example silent on an attribute means in the line form)
  const read = (r, c) => {
    const v = raw(r, c);
    if (String(v).trim() !== "") return withUnit(v, unitAt(c));
    if (!outer) return v;
    const key = outerCol(c);
    const own = key !== null ? inheritedOf(key) : undefined;
    return own === undefined ? v : own;
  };
  return (row) => ({
    // the longest name wins, the grid's on a tie: `@discount cap` is the default
    // beside a `discount` column, and `@discount` is the column
    matchColumn: (rest) => {
      const local = longestMatch(rest, names);
      const far = outer ? outer.matchColumn(rest) : null;
      return far && (!local || far.length > local.length) ? far : local;
    },
    matchRow: (rest) => {
      const local = longestMatch(rest, rowNames);
      if (local || !outer) return local;
      const m = outer.matchRow(rest);
      return m ? { id: { outerRow: m.id }, length: m.length } : null;
    },
    cell: (c) => (typeof c === "number" ? read(row, c) : throughOuter(c, gridName(row))),
    cellAt: (c, r) => {
      const gridRow = Boolean(r && r.cells !== undefined);
      if (typeof c === "number" && gridRow) return read(r, c);
      const key = outerCol(c);
      if (key === null) throw new Error("unknown column or Example after '@'");
      return gridRow ? throughOuter(key, gridName(r)) : outer.cellAt(key, r.outerRow);
    },
    column: (c) => {
      const grid = typeof c === "number" ? rows.filter((r) => r !== row).map((r) => read(r, c)) : null;
      const key = outer ? outerCol(c) : null;
      if (key === null) {
        if (grid) return grid;
        throw new Error("unknown column or Example after '@'");
      }
      if (!grid) {
        // an outer-only name: the parent's other Examples carry it
        const mine = outerRowOf(gridName(row));
        return (outer.rows || []).map((_, k) => k).filter((k) => k !== mine)
          .map((k) => outer.cellAt(key, k));
      }
      // the parent's line-form Examples ride along with the grid's rows
      const held = new Set(rows.map((r) => gridName(r).toLowerCase()));
      const extras = (outer.rows || [])
        .map((name, k) => ({ name: String(name).toLowerCase(), k }))
        .filter((e) => !held.has(e.name))
        .map((e) => outer.cellAt(key, e.k));
      return [...grid, ...extras];
    },
    // Every row's value in row order, this row included — what a lookup
    // ranges over, where column() answers the other rows the aggregates
    // mean. The parent's line-form Examples ride along exactly as they do
    // there, and a column the parent does not know contributes an empty
    // value for them rather than dropping out, so any two columns of the
    // one table line up row for row.
    columnAll: (c) => {
      const numbered = typeof c === "number";
      const grid = rows.map((r) => (numbered ? read(r, c) : throughOuter(c, gridName(r))));
      if (!outer) return grid;
      const key = numbered ? outerCol(c) : c;
      const held = new Set(rows.map((r) => gridName(r).toLowerCase()));
      const extras = (outer.rows || [])
        .map((name, k) => ({ name: String(name).toLowerCase(), k }))
        .filter((e) => !held.has(e.name))
        .map((e) => (key === null ? "" : outer.cellAt(key, e.k)));
      return [...grid, ...extras];
    },
    matchTable: registry ? (rest) => longestMatch(rest, registry.cands) : undefined,
    table: registry ? (id) => registry.scopes.get(id) : undefined,
  });
}

// The Concept a table block itself names: its header's first cell, minus
// its (alias) — "" when the block has no header or the cell is empty. This is the name the table declares (or fills in) since 1.9.
function ownName(block) {
  const head = headerIndex(block);
  if (head === -1) return "";
  return cleanName(block.rows[head].cells[0] || "");
}

// The registry scope of the Concept the table describes: the one its first
// header cell names — the same node whether the table declared it or fills
// in a same-named line above (the merge form), so line-form defaults and
// '- ' Examples ride along either way. When the first cell resolves to
// nothing (an old-format 'name' label, a header still being typed), the
// nearest shallower non-blank line answers as it always did — the root
// name at top level. This is the `outer` scope tableCtx reads the
// Concept's line-form attributes and defaults through.
function enclosingScope(lines, block, registry, rootName) {
  if (!registry) return undefined;
  const own = ownName(block);
  if (own) {
    const scope = registry.scopes.get(numberless(own).toLowerCase())
      || registry.scopes.get(own.toLowerCase());
    if (scope) return scope;
  }
  let name = rootName;
  for (let j = block.start - 1; j >= 0; j--) {
    if (!lines[j].trim()) continue;
    if (lines[j].match(/^ */)[0].length < block.indent.length) {
      name = cleanName(lines[j].trim());
      break;
    }
  }
  return name ? registry.scopes.get(String(name).toLowerCase()) : undefined;
}

// --- the CSV mirror ---------------------------------------------------------
// Every table is mirrored to a CSV file named after its parent Concept and
// kept in sync both ways. The functions here are the pure halves: find the
// tables in a text, serialise a grid to CSV and back, and work out the
// exact line edit that folds a CSV grid back into its .aot table.

// The name a table is filed under: its parent line's term, stripped of an
// Example marker, a derivation (`Sales =by_month(@raw)` files as `Sales`),
// an inline value and a parenthetical alias.
const cleanName = (t) => {
  const d = lineDerivation(String(t).trim());
  const term = (d ? d.head : t).replace(/^[-|]\s+/, "").split(":")[0].trim();
  const open = aliasOpen(term);
  return open === -1 ? term : term.slice(0, open).trim();
};

// Every complete table in the text (a header and its rows): its parent
// name — the nearest shallower line, or the root name — with its grid and
// location. A lone header is skipped, as one still being typed, unless
// `headerOnly` asks for it: the table of a Concept with no Examples yet is
// one, and the flip writes it back as the Concept's lines.
//
// `parentCol` is the parent column's index in the header (-1 for none), and
// `breaks` the data-row indices a divider stands before (rows.length for one
// after the last row).
function tablesOf(lines, rootName, { headerOnly = false } = {}) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const block = blockAt(lines, i);
    if (!block) continue;
    i = block.end;
    if (headerIndex(block) === -1 || (!headerOnly && !dataRowsOf(block).length)) continue;
    // the table names the Concept it describes in its first header cell; a
    // cell that reads as no Concept (an error the linter reports) takes its
    // name from the nearest shallower line.
    let name, nameLine;
    const own = cleanName(block.rows[0].cells[0] || "");
    if (own && !startsLower(own)) {
      name = own;
      nameLine = block.start + 1;
    } else {
      name = rootName; nameLine = null;
      for (let j = block.start - 1; j >= 0; j--) {
        if (!lines[j].trim()) continue;
        if (lines[j].match(/^ */)[0].length < block.indent.length) {
          name = cleanName(lines[j].trim());
          nameLine = j + 1;
          break;
        }
      }
    }
    if (!name) continue;
    const head = headerIndex(block);
    const header = block.rows[head].cells;
    // each data row with its 1-based line — every row is pinned to its own
    const rows = [], rowLines = [], breaks = [], notes = [];
    block.rows.forEach((r, j) => {
      if (j <= head) return;
      if (r.note !== undefined) {
        notes.push({ before: rows.length, text: r.note });
        return;
      }
      if (r.sep) {
        if (breaks[breaks.length - 1] !== rows.length) breaks.push(rows.length);
        return;
      }
      rows.push(header.map((_, k) => r.cells[k] || ""));
      rowLines.push(block.start + j + 1);
    });
    out.push({
      name, nameLine, start: block.start, end: block.end, indent: block.indent,
      header, rows, rowLines, breaks, notes, parentCol: parentColumnOf(header),
    });
  }
  return out;
}

// One row of a table is one line of the file, so a line break inside a cell —
// Alt+Enter in Excel — is held as this character, and is a real line break again
// in the CSV. Nothing is lost on the way round, and no row is split.
const LINE_BREAK = "↵";

// A grid as RFC 4180 CSV: cells holding a comma, quote or newline are
// quoted, quotes doubled; rows end in '\n'.
function toCsv(grid) {
  const cell = (c) => {
    const t = String(c).split(LINE_BREAK).join("\n");
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  return grid.map((row) => row.map(cell).join(",")).join("\n") + "\n";
}

// The character separating the cells of a CSV. The mirror always writes
// commas, but Excel writes the list separator of its locale, which is a
// semicolon wherever the comma is the decimal mark — a file the mirror can
// still be handed back. The test is deliberately narrow, so a comma file
// whose cells merely hold semicolons is never misread: only a first line
// with no comma at all and at least one semicolon is semicolon-delimited.
function delimiterOf(text) {
  const first = String(text).split(/\r?\n/, 1)[0] || "";
  return !first.includes(",") && first.includes(";") ? ";" : ",";
}

// CSV text back to a grid. Quoted cells may hold commas, doubled quotes
// and newlines; unquoted cells are trimmed. A pipe cannot survive inside a
// pipe table, so it is bent to a broken bar, and a line break inside a cell is
// held as LINE_BREAK, since one row is one line. A leading byte-order mark is
// dropped: Excel's 'CSV UTF-8' writes one, and it would otherwise ride into
// the header's first cell — the very cell that names the Concept.
function fromCsv(text) {
  text = String(text).replace(/^\uFEFF/, "");
  const sep = delimiterOf(text);
  const grid = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else if (ch !== undefined) cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === "") { quoted = true; cell = ""; continue; }
    if (ch === sep) { row.push(cell.trim()); cell = ""; continue; }
    if (ch === "\n" || ch === "\r" || ch === undefined) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (cell !== "" || row.length) { row.push(cell.trim()); grid.push(row); }
      row = []; cell = "";
      continue;
    }
    cell += ch;
  }
  // a tab in a cell becomes a space: a value holds none (linter noTabs)
  return grid.map((r) => r.map((c) => c.replace(/\r\n|\r|\n/g, LINE_BREAK).replace(/\|/g, "¦").replace(/\t/g, " ")));
}

// A name that must not read as code or as anything but a name: its operators
// made full-width, and any colon too, since one in a header cell would state a
// default and one before a row's first pipe make the line a value.
function inertName(s) {
  const t = String(s);
  const code = splitConstraint(t).eq !== -1 || splitCell(t).eq !== -1;
  const plain = code ? t.replace(/[<>=]/g, (c) => ({ "<": "＜", ">": "＞", "=": "＝" })[c]) : t;
  return plain.replace(/:/g, "：");
}

// A new row's name as the first cell of a row must hold it, so a spreadsheet's
// text stays one row with that name: left as it is when it reads back as itself
// under its header (`10:30 Standup`, `standup: 10:30`), and made inert only when
// it would not — `=x()` opening a line is a bare formula, `... rest` a Map.
function rowName(name) {
  let t = String(name == null ? "" : name).trim();
  if (!t) return t;
  if (t.startsWith("...")) t = "…" + t.slice(3);
  if (isSeparator(`${t}|`) || isSeparator(`${t}+`)) t = t.replace(/-/g, "–");
  const row = `${t}|x`;
  const reads = isRowAt(["Name|x", row], 1) && splitCell(t).eq === -1 && (cells(row)[0] || {}).text === t;
  return reads ? t : inertName(t);
}

// The line edit that folds a CSV grid back into its table: replace the
// Concept's existing table block, or insert one directly beneath the
// Concept when it has none yet. Returns { changed, from, to, block } —
// lines from..to (inclusive) become the block; to < from is a pure insert
// before `from`. null when no line defines the named Concept. The block's
// dividers are kept before the same data rows, unless `breaks` (data-row
// indices, as tablesOf hands them out) says where they go.
function updateTable(lines, name, header, rows, rootName, registry, breaks) {
  const low = name.toLowerCase();
  let from, to, indent;
  // 1) a table the Concept names in its own first header cell (1.9) —
  //    standalone, or merged beneath a same-named line, and including an
  //    assumed lone header still being typed (no separator yet), which this
  //    completes. Its block is replaced where it stands.
  let selfBlock = null;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] || "").trim();
    if (!isRowAt(lines, i) || isSeparator(t)) continue;
    const b = blockAt(lines, i);
    i = b.end;
    if (headerIndex(b) === -1) continue;
    const cell0 = cleanName(b.rows[headerIndex(b)].cells[0] || "");
    if (cell0 && cell0.toLowerCase() === low) { selfBlock = b; break; }
  }
  if (selfBlock) {
    from = selfBlock.start;
    to = selfBlock.end;
    indent = selfBlock.indent;
  } else {
    // 2) the Concept's own line and the table beneath it, or a line-form
    //    Concept gaining its first grid — inserted under its
    //    line as a merge-form table that repeats the Concept's name).
    let conceptLine = -1, conceptIndent = -1;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || isRowAt(lines, i)) continue;
      if (cleanName(t).toLowerCase() === low) {
        conceptLine = i;
        conceptIndent = lines[i].match(/^ */)[0].length;
        break;
      }
    }
    if (conceptLine === -1 && name !== rootName) return null;
    indent = " ".repeat(conceptLine === -1 ? 0 : conceptIndent + 4);
    from = conceptLine + 1;
    to = from - 1;
    for (let i = conceptLine + 1; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t) continue;
      const ind = lines[i].match(/^ */)[0].length;
      if (conceptLine !== -1 && ind <= conceptIndent) break;
      if (isRowText(t) && ind === indent.length) {
        const found = blockAt(lines, i);
        from = found.start;
        to = found.end;
        selfBlock = found;
        break;
      }
    }
  }
  // the table's dividers stay where they stood, before the same data rows
  // — a grid from a CSV has no way to say where they were
  const keep = rows.length ? breaks || (selfBlock ? breaksOf(selfBlock) : []) : [];
  const body = rowsBetween(rows, keep, selfBlock ? notesOf(selfBlock) : []);
  const block = render({ indent, rows: [{ sep: false, cells: header }, ...body] });
  const changed = lines.slice(from, to + 1).join("\n") !== block.join("\n");
  return { changed, from, to, block };
}

// The data-row indices a block's dividers stand before (tablesOf's breaks).
function breaksOf(block) {
  const out = [];
  const head = headerIndex(block);
  let n = 0;
  block.rows.forEach((r, j) => {
    if (j <= head) return;
    if (!r.sep) { n++; return; }
    if (r.note !== undefined) return;
    if (out[out.length - 1] !== n) out.push(n);
  });
  return out;
}

// The `...` lines a block holds, each with the data row it stands before
// (tablesOf's notes).
function notesOf(block) {
  const out = [];
  const head = headerIndex(block);
  let n = 0;
  block.rows.forEach((r, j) => {
    if (j <= head) return;
    if (!r.sep) n++;
    else if (r.note !== undefined) out.push({ before: n, text: r.note });
  });
  return out;
}

// A table's data rows as a block holds them, with what stands between them put
// back before the same rows: its dividers and its `...` lines. Every redraw
// from a grid goes through here, so neither is lost by a CSV arriving, a
// reconcile or a value moving up.
function rowsBetween(rows, breaks, notes) {
  const keep = new Set(breaks || []);
  const body = [];
  const before = (k) => {
    if (keep.has(k)) body.push({ sep: true, cells: [] });
    for (const n of notes || []) if (n.before === k) body.push({ sep: true, note: n.text, cells: [] });
  };
  rows.forEach((cells, k) => {
    before(k);
    body.push({ sep: false, cells });
  });
  before(rows.length);
  return body;
}

// Re-align every table in the text so the pipes line up. A table is an
// unbroken run of rows containing a separator row; a rule with no rows
// around it is not one, and is left exactly as written.
// Returns the changed lines as { line, text } with 1-based line numbers.
function align(text, registry, rootName) {
  const lines = text.split(/\r?\n/);
  const edits = [];
  for (let i = 0; i < lines.length; i++) {
    const block = blockAt(lines, i);
    if (!block) continue;
    i = block.end; // one visit per block
    // a rule with no rows around it is not a table to draw
    if (headerIndex(block) === -1) continue; // a leftover rule alone is no table
    const extent = block.end - block.start + 1;
    const drawn = render(block);
    if (drawn.length !== extent) {
      // wrapping changed the block's line count: one whole-block edit
      // ({ line, to } inclusive, text the block's lines joined with '\n')
      edits.push({ line: block.start + 1, to: block.start + extent, text: drawn.join("\n") });
      continue;
    }
    drawn.forEach((aligned, k) => {
      if (aligned !== lines[block.start + k]) edits.push({ line: block.start + k + 1, text: aligned });
    });
  }
  return edits;
}

module.exports = {
  startsLower, startsUpper, aliasOpen,
  cells, dividers, isSeparator, isRowText, isRowAt, pipeBehindColon, align, blockAt, widthsOf, render, cellStart, colAt, padRows, dataRow,
  nextCell, prevCell, nextRow, moveColumn, moveRow, insertColumn, deleteColumn,
  insertRow, deleteRow, sortRows, sortOrder, sortOrderBy, fromRegion, fromCells, dataCell,
  moveRows, moveColumns, insertRows, deleteRows, insertColumns, deleteColumns, shiftCells, copyFormulaDown, copyFormulaAcross, columnDefinition, defineColumn,
  demoteRow, promoteRow, parentsOf, branchOf, breaksOf, notesOf, rowsBetween,
  headerTerm, isParentColumn, parentColumnOf, parentHeader, PARENT_TERM,
  copyCell, moveCell, copyRow, copyColumn, carried,
  jumpCell, cornerCell, fill, fillDown, fillRight, copyFormulaFromAbove, copyValueFromAbove,
  columnTerm, columnAlias, defaultColon, withUnit, writtenForm,
  padCell, headerIndex,
  cleanName, tablesOf, toCsv, fromCsv, updateTable, LINE_BREAK, inertName, rowName,
  splitCell, splitConstraint, STORED_OPS, formatValue, formatNumberText, shortNumber,
  longestMatch, numericValue, tableCtx, tableReader,
  readValue, writtenValue,
  valueType, isDateValue, referenceNames, referenceNamesFrom, dataRowsOf,
  mergeRegistries, enclosingScope,
  numberless, lineDerivation,
};
