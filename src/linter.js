// Arithmetic linting of .aot files, after Leibniz (1679).
//
// Every node receives a unique prime. A node's characteristic number is
// its prime multiplied by its parent's characteristic number, so the
// whole ancestry of an idea is encoded in one integer:
//
//     is-a        X is under Y         <=>  chi(Y) divides chi(X)
//     genus       nearest common kind   =   gcd(chi(X), chi(Y))
//     differentia what sets X apart     =   chi(X) / chi(genus)
//
// The file is valid if and only if the violation count V = 0.
//
// On top of the arithmetic, a subsumption reasoner (subsumption.js) derives
// the hierarchy a second time from each Concept's declared facts and holds
// the written tree to it: a misfiled Concept (its attributes are another
// Concept's), two kinds under one name, a shared definition or a cycle are
// errors that count toward V. The single-inheritance check that primes once
// only restated is now proved by the reasoner.
//
// Used by the VS Code extension (extension.js).

const pluralize = require("pluralize");
const { writtenForm, cells: tableCells, isSeparator, isRowText, pipeBehindColon, splitCell, splitConstraint, numberless, lineDerivation, defaultColon, isParentColumn, startsLower, startsUpper, aliasOpen } = require("./table");
const { bigPrimes } = require("./primes");
const { isUnit, parseFormat, ONE_WORD } = require("./units");
const { readsAsExpression } = require("./pyshape");

const INDENT = 4;

// Node types as Said-of / Present-in bits: t = 2*S + P
const INDIVIDUAL = 0, DEFAULT = 1, CONCEPT = 2, ATTRIBUTE = 3, MAP = 4;


// One home for every finding. parse and verify both report through this,
// so no check has to know whether it produces an error or a warning until
// it calls error() or warn(). A finding may carry { startCol, endCol } to
// pin the squiggle to a span (a table cell); without it the editor
// underlines the whole line. It may also carry related:
// [{ file?, line, startCol?, endCol?, message }] — the finding's partner
// locations (the other half of a duplicate), which the editor renders as
// clickable related information. A finding the reasoner or the row audit
// makes also carries why, of the same shape: the lines its verdict rests on,
// which verify.js and check.js print under it (and which are its related
// lines too, so the editor shows them).
//
// A message says what is wrong, then what to do, in a sentence or two that
// quote the file's own words: `'one⇥two' contains a tab. Replace it with a
// space.` No theory: the reasons behind a rule are in docs/checks.md
// (out/test-messages.js holds every message to this).
function makeReport() {
  const errors = [], warnings = [];
  return {
    errors, warnings,
    error: (line, message, extra) => errors.push({ line, message, ...extra }),
    warn: (line, message, extra) => warnings.push({ line, message, ...extra }),
  };
}

// A node's children that carry real content. Maps describe a node rather
// than divide it, so the structural checks skip them.
const realChildren = (node) => node.children.filter((c) => c.kind !== MAP);

// Every prime in order, as BigInts — from the sieve primes.js keeps for the
// life of the process, so a lint no longer re-derives them one by one.
function* primes() {
  yield* bigPrimes();
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Group items by a key. keyOf returning null drops the item from every group.
function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// Walk the groups that hold a duplicate. For each, fn is called once per
// member with that member, the shared "lines a, b" string, the whole group,
// and the member's partners — every occurrence of a conflict reports, each
// finding pointing back at the others (rendered as related locations).
function eachDuplicate(groups, fn) {
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const where = group.map((d) => d.line).join(", ");
    for (const dup of group) fn(dup, where, group, group.filter((o) => o !== dup));
  }
}

// Return { kind, name, value } for one stripped line of content.
//
// A colon gives the term on its left a single inline value. What that value
// is depends on the term: a lowercase term is an attribute, so its value is
// an Attribute Value (a Default); a capitalised term is a Concept, so its
// value is the Concept's default — `Currency: EUR` says what any attribute
// typed by Currency reads where nothing values it (crosslinks.typeDefault).
// A default is not an Example: it is no row, no member of the
// Concept's extension. value is null when there is no colon, and "" when the
// colon has nothing after it (an empty value, caught in parse).
function classify(text) {
  if (text.startsWith("...")) return { kind: MAP, name: text.slice(3).trim(), value: null };
  // '- ' opens an Example. A table row is the other way of writing one,
  // and parse handles it before ever reaching here.
  if (text.startsWith("- ")) return { kind: INDIVIDUAL, name: text.slice(2).trim(), value: null };
  let value = null;
  const colon = text.indexOf(":");
  if (colon !== -1) {
    value = text.slice(colon + 1).trim();
    text = text.slice(0, colon).trim();
  }
  // trailing (alias) does not change identity, but it names the same idea,
  // so it is kept for crosslinking: `type (category)` links its alias to the
  // `Category` Concept just as the bare attribute `category` would.
  let alias = null;
  const open = aliasOpen(text);
  if (open !== -1) {
    alias = text.slice(open + 1, -1).trim() || null;
    text = text.slice(0, open).trim();
  }
  if (startsLower(text)) {
    return value !== null ? { kind: DEFAULT, name: text, value, alias } : { kind: ATTRIBUTE, name: text, value: null, alias };
  }
  return { kind: CONCEPT, name: text, value, alias };
}


// A table's column names an attribute, so its name starts with a lowercase
// letter, as an attribute's line does. A capital is no finding: the editor
// lowercases a column's name as it is typed (table.caseHeader), and the column
// is the attribute either way. A name that opens with no letter at all (`2026`,
// `% margin`) has no lowercase to take, so it is the one finding here: what to
// do about it, or null.
function columnCase(name) {
  if (startsLower(name) || startsUpper(name)) return null;
  return `Column '${name}' must start with a lowercase letter. Put a word in front, as in 'year 2026'.`;
}

// Parse text into a tree, reporting indentation and shape problems to the
// report. The file's name means nothing: the tree's top has no name and no
// line, and it is no idea of the model. It is only where the top-level lines
// hang, so the checks can read them as siblings of one another.
function parse(text, report) {
  const root = {
    line: 0, depth: -1, kind: CONCEPT, name: "",
    value: null, parent: null, children: [],
  };
  const nodes = [];
  // the bare `=` lines (Python that writes Concepts): no nodes of the model,
  // so they ride beside it — on the result, and on the nodes array itself,
  // so every reader already handed a parse's nodes holds them too
  const generators = [];
  const stack = [root]; // stack[d + 1] is the last node seen at depth d
  let prevDepth = -1;
  // The active table, set by a header row: { depth, attrs } where attrs[c]
  // is the ATTRIBUTE node column c + 1 was declared as (null for an empty
  // header cell). Only an unbroken run of rows at the header's depth or
  // deeper shares columns — a blank line, a line carrying no pipe, or a
  // line shallower than the header ends it.
  // rows are the table's Examples in the order written, filed under the rows
  // their parent cells name once the table is complete (refile).
  let table = null;
  // A table names its Concept in its first header cell, so one level under the
  // table is one level under the Concept: what stands there is the Concept's,
  // never the last row's. A row that needs a line of its own is written in
  // line form, where it has a line to hang one under.
  const closeTable = () => {
    if (!table) return;
    refile(table, report);
    stack.length = table.depth + 1;
    stack.push(table.owner);
    table = null;
  };
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = i + 1;
    let content = raw;
    if (!content.trim()) {
      closeTable(); // a blank line ends a table, as in org
      return;
    }
    // A tab in the indentation is the indent's business; one further along is
    // a value's or a name's, and a value or an Example's name holds none
    // (noTabs, once the line has its nodes)
    const leading = /^[ \t]*/.exec(content)[0];
    if (leading.includes("\t")) {
      report.error(line, `Tab used to indent. Use ${INDENT} spaces per level instead.`);
      content = leading.replace(/\t/g, " ".repeat(INDENT)) + content.slice(leading.length);
    }
    const spaces = content.length - content.replace(/^ +/, "").length;
    // Under a row of an open table, at that row's own indent, a line whose
    // first pipe stands behind a colon is one more row — an Example's name may
    // hold a colon (`re: other|b|2`). Read alone it would be a value holding a
    // pipe, and that is what it stays anywhere else, one level deeper included
    // (table.isRowAt reads the same way).
    const colonRow = !!table && table.lead === spaces && pipeBehindColon(content);
    // A row of an open table stands at its table's depth, however far it is
    // indented: a row never nests by its indent, and a parent cell says where
    // it is filed. A row whose name cell is empty — one still being filled —
    // is padded to its name column like every other row, so its leading spaces
    // ARE that empty cell and not an indent at all. The two indent laws below
    // have nothing to say about either.
    const rowText = !isSeparator(content.trim()) && (isRowText(content) || colonRow);
    const padded = rowText && (!((tableCells(content)[0] || {}).text)
      || (!!table && Math.floor(spaces / INDENT) >= table.depth));
    if (!padded && spaces % INDENT) {
      const under = spaces - (spaces % INDENT);
      report.error(line, `Indented ${spaces} spaces. Use a multiple of ${INDENT}: ${under} or ${under + INDENT}.`);
    }
    let depth = !padded ? Math.floor(spaces / INDENT)
      : table ? table.depth
      : Math.min(Math.floor(spaces / INDENT), prevDepth + 1);
    if (!padded && depth - prevDepth > 1) {
      report.error(line, `Indented ${depth - prevDepth} levels deeper than the line above. Indent one level (${INDENT} spaces) more at most.`);
      depth = prevDepth + 1;
    }
    let trimmed = content.trim();
    // a '----|----' divider groups a table's rows, as a blank line groups an
    // outline's: it is presentation, so it is skipped without ending the table
    if (isSeparator(trimmed)) return;
    const marker = trimmed[0];
    // a row carries a '|' between its cells, and only a shallower line ends
    // the table
    const isRow = isRowText(trimmed) || colonRow;
    // A '...' Map under a table is the Concept's like every other line there
    // (closeTable), and it is where a reader already reads it: '... 4 more in
    // other.aot:12' says what the grid is missing, never what its last row is
    // missing. It alone leaves the table open, so more rows may follow it.
    //
    // One level with the rows it is the same: the line Ctrl+/ makes of a row
    // (`... Rail|20`). It is out of the model and the table goes on past it,
    // as it does past a divider.
    const tableMap = !!table && !isRow && depth >= table.depth && trimmed.startsWith("...");
    if (table && !tableMap && (!isRow || depth < table.depth)) closeTable();
    // A derivation with nothing before its '=' — `=load_all()` on a line of
    // its own — writes Concepts: its Python returns tables by name, and each
    // lands as a Concept (python.js writeGenerated). The line itself is no
    // idea of the model's, so it is no node: it is recorded apart, with the
    // node it is filed under, and the tree goes on as though it were not
    // there. Whatever follows the `=` is the formula's own, a second `=`
    // included: one that is no Python fails when the file calculates.
    if (trimmed.startsWith("=")) {
      const formula = trimmed.slice(1).trim();
      if (!formula) {
        report.error(line, "Nothing after '='. Write a formula, or delete the line.",
          { startCol: spaces, endCol: spaces + trimmed.length });
      }
      generators.push({
        line, depth, formula, col: spaces, end: spaces + trimmed.length,
        parent: stack[Math.min(depth, stack.length - 1)],
      });
      return;
    }
    // a dash Example needs its space ('- '); rows carry no gutter
    // spaces, so a cell may start right after its '|'
    if (!isRow && marker === "-" && !trimmed.startsWith("- ")) {
      report.error(line, `Missing space after '-'. Write '- ${trimmed.slice(1).trim()}'.`);
      trimmed = "- " + trimmed.slice(1);
    }
    if (isRow) {
      const row = tableCells(content);
      const parent = stack[Math.min(depth, stack.length - 1)];
      // The header is the row that opens the table: no rule declares it,
      // standing first does. Every row under it is an Example, and a row with
      // no table open is a header with its rows still to come.
      if (!table) {
        // header row: the FIRST cell names the Concept the table describes
        // — the table stands where the Concept's line would stand — and the
        // cells after it declare the columns as attributes of that Concept,
        // exactly as bare lowercase lines would. When the line the table is
        // filed under already bears the same name, the table fills that
        // node in rather than declaring a twin, so a Concept can carry
        // line-form defaults and '- ' Examples beside its grid.
        // `lead`: the indent of the last row with a name, where a row whose
        // name holds a colon must stand to be read as one
        table = { depth, attrs: [], rows: [], lead: spaces };
        // the header names the Concept the whole table describes, so it is
        // the table's own line: its indent IS the table's
        let cName = row.length ? row[0].text : "", cAlias = null, cAliasCol;
        // the Concept's own derivation rides in its first cell once its
        // Python has written the table — `Quarter =quarters()|units|…` —
        // exactly as it rode on the Concept's line before: off the name
        let headDerivation = null;
        {
          const d = lineDerivation(cName);
          if (d) {
            headDerivation = { formula: d.formula, col: row[0].col + d.eq, end: row[0].col + row[0].text.length };
            cName = d.head;
          }
        }
        // the first cell may state the Concept's default, as the Concept's
        // own line would: `Currency: EUR|symbol` (table.isRowText lets a
        // capitalised colon through)
        let cDefault = null, cDefaultCol;
        {
          const colon = cName.indexOf(":");
          if (colon !== -1 && row.length) {
            const after = cName.slice(colon + 1);
            const written = after.trim();
            const split = splitCell(written);
            cDefaultCol = row[0].col + colon + 1 + (after.length - after.trimStart().length);
            if (!written) {
              report.error(line, `Nothing after '${cName}'. Write the default, or delete the colon.`,
                { startCol: row[0].col, endCol: row[0].col + row[0].text.length });
            } else if (split.eq !== -1) {
              report.error(line, "A Concept's default can't be a formula. Write a plain value.",
                { startCol: cDefaultCol + split.eq, endCol: cDefaultCol + written.length });
            }
            cDefault = written ? (split.eq !== -1 ? split.value : written) || null : null;
            cName = cName.slice(0, colon).trim();
          }
        }
        if (aliasOpen(cName) !== -1) {
          const open = aliasOpen(cName);
          const inner = cName.slice(open + 1, -1);
          cAlias = inner.trim() || null;
          if (cAlias && row.length) cAliasCol = row[0].col + open + 1 + (inner.length - inner.trimStart().length);
          cName = cName.slice(0, open).trim();
        }
        const sameAsParent = cName && parent.name
          && numberless(cName).toLowerCase() === numberless(parent.name).toLowerCase();
        let owner = parent;
        if (!cName) {
          report.error(line, "First header cell is empty. Write the Concept the table lists, as in 'Person|age'.",
            row.length ? { startCol: row[0].col, endCol: row[0].col + Math.max(row[0].text.length, 1) } : undefined);
        } else if (sameAsParent) {
          owner = parent; // the table fills in the line it is filed under
          // its default with it — one Concept, one default
          if (cDefault !== null) {
            if (parent.value && String(parent.value).toLowerCase() !== String(cDefault).toLowerCase()) {
              report.error(line, `'${cName}' has two defaults: '${parent.value}' (line ${parent.line}) and '${cDefault}' (header). Keep one.`,
                { startCol: row[0].col, endCol: row[0].col + row[0].text.length, related: [{ line: parent.line, message: `'${cName}' says '${parent.value}' here` }] });
            } else if (!parent.value) {
              parent.value = cDefault;
              parent.valueCol = cDefaultCol;
            }
          }
        } else {
          // the first cell names the Concept whatever its case: the editor
          // capitalises it as it is typed (table.caseHeader), and a name reads
          // the same in either case
          const concept = {
            line, depth, kind: CONCEPT, name: cName, value: cDefault,
            alias: cAlias, aliasCol: cAliasCol, parent, children: [], nameCol: row[0].col, cell: true,
          };
          if (cDefault !== null) concept.valueCol = cDefaultCol;
          parent.children.push(concept);
          nodes.push(concept);
          owner = concept;
        }
        if (headDerivation && owner && owner.kind === CONCEPT && owner.formula === undefined) {
          owner.formula = headDerivation.formula;
          owner.op = "=";
          owner.formulaCol = headDerivation.col;
          owner.formulaEnd = headDerivation.end;
          if (!headDerivation.formula) {
            report.error(line, `Nothing after '${cName} ='. Write a formula, or delete the '='.`,
              { startCol: headDerivation.col, endCol: headDerivation.end });
          }
        }
        table.owner = owner;
        let last = null;
        // `parent (thing)` is no attribute but the table's own structure:
        // each row's cell under it names the row that row sits under. The
        // first such column is that one; a second is a column like any other,
        // as `parent` naming another Concept is
        const owners = [owner.name, owner.alias];
        const nests = (name, alias) => isParentColumn(name, alias, owners) && !table.attrs.some((a) => a && a.structural && !a.open);
        const structural = (cell, alias, aliasCol) => {
          const col = { structural: true, line, nameCol: cell.col, alias, aliasCol };
          (owner.parentColumns || (owner.parentColumns = [])).push(col);
          table.attrs.push(col);
        };
        for (const cell of row.slice(1)) {
          // `...` heads no attribute but the table's own structure, as the
          // parent column does: a row's cell under it is a `...` under that
          // row's Example — the Example says it leaves something out — which
          // is what lets a row carry one at all
          if (cell.text === "...") {
            if (table.attrs.some((a) => a && a.open)) {
              report.error(line, "Second '...' column. A table has only one: delete this one.",
                { startCol: cell.col, endCol: cell.col + cell.text.length });
              table.attrs.push(null);
              continue;
            }
            table.attrs.push({ structural: true, open: true, line, nameCol: cell.col });
            continue;
          }
          // a cell with a colon states the column's default, exactly the line
          // that would state it under the Concept — `tax rate: 0.2` — so an
          // empty cell below inherits it as a silent Example does. It is the
          // Concept's own value, as that line is (not a cell's: no grid row
          // holds it), and a default is stated, not derived, in a header.
          const colon = defaultColon(cell.text);
          if (colon !== -1) {
            let dName = cell.text.slice(0, colon).trim(), dAlias = null, dAliasCol;
            const after = cell.text.slice(colon + 1);
            const written = after.trim();
            const split = splitCell(written);
            const valueCol = cell.col + colon + 1 + (after.length - after.trimStart().length);
            if (aliasOpen(dName) !== -1) {
              const open = aliasOpen(dName);
              const inner = dName.slice(open + 1, -1);
              dAlias = inner.trim() || null;
              if (dAlias) dAliasCol = cell.col + open + 1 + (inner.length - inner.trimStart().length);
              dName = dName.slice(0, open).trim();
            }
            if (!dName) { table.attrs.push(null); continue; }
            if (nests(dName, dAlias)) {
              report.error(line, `The parent column can't have a default. Delete '${cell.text.slice(colon).trim()}'.`,
                { startCol: cell.col + colon, endCol: cell.col + cell.text.length });
              structural(cell, dAlias, dAliasCol);
              continue;
            }
            if (columnCase(dName)) {
              report.error(line, columnCase(dName), { startCol: cell.col, endCol: cell.col + cell.text.length });
            }
            if (!written) {
              report.error(line, `Nothing after '${cell.text}'. Write a default, or delete the colon.`,
                { startCol: cell.col, endCol: cell.col + cell.text.length });
            } else if (split.eq !== -1) {
              report.error(line, `A default in a header can't be a formula. Write a plain value, or move '${dName}: =…' to its own line under the Concept.`,
                { startCol: valueCol + split.eq, endCol: valueCol + written.length });
            }
            const def = {
              line, depth, kind: DEFAULT, name: dName, value: split.eq !== -1 ? split.value : written,
              alias: dAlias, aliasCol: dAliasCol, parent: owner, children: [], nameCol: cell.col, valueCol, header: true,
            };
            owner.children.push(def);
            nodes.push(def);
            table.attrs.push(def);
            last = def;
            continue;
          }
          // a header cell is an attribute term, so it may carry a trailing
          // (alias) and trailing constraints (`qty >=1`, chained as
          // `age >=18 <=65`, or the column's definition `vat =@price*0.2`)
          // exactly as the bare line form does — each constraint bounds the
          // whole column
          let name = cell.text, alias = null, aliasCol, constraints = null;
          const con = splitConstraint(name);
          if (con.eq !== -1) {
            constraints = con.constraints.map((b) => ({ op: b.op, opText: b.opText, formula: b.formula, opCol: cell.col + b.eq }));
            name = con.value;
          }
          if (aliasOpen(name) !== -1) {
            const open = aliasOpen(name);
            const inner = name.slice(open + 1, -1);
            alias = inner.trim() || null;
            if (alias) aliasCol = cell.col + open + 1 + (inner.length - inner.trimStart().length);
            name = name.slice(0, open).trim();
          }
          if (!name) {
            table.attrs.push(null);
            continue;
          }
          if (nests(name, alias)) {
            if (constraints) {
              report.error(line, `The parent column can't have a formula. Delete '${cell.text.slice(constraints[0].opCol - cell.col).trim()}'.`,
                { startCol: constraints[0].opCol, endCol: cell.col + cell.text.length });
            }
            structural(cell, alias, aliasCol);
            continue;
          }
          if (columnCase(name)) {
            report.error(line, columnCase(name), { startCol: cell.col, endCol: cell.col + cell.text.length });
          }
          const attr = {
            line, depth, kind: ATTRIBUTE, name, value: null,
            alias, aliasCol, parent: owner, children: [], nameCol: cell.col, cell: true,
          };
          if (constraints) attr.constraints = constraints;
          owner.children.push(attr);
          nodes.push(attr);
          table.attrs.push(attr);
          last = attr;
        }
        stack.length = depth + 1;
        stack.push(last || owner);
        prevDepth = depth;
        return;
      }
      if (table) {
        // data row: one Example named by the first cell, one Attribute
        // Value per further cell — an empty cell asserts nothing
        if (!row[0].text) {
          report.error(line, "This row has no name. Write it in the first cell.",
            { startCol: row[0].col, endCol: row[0].col + 1 });
        } else {
          table.lead = spaces;
        }
        if (row.length - 1 > table.attrs.length) {
          const first = row[table.attrs.length + 1];
          const lastCell = row[row.length - 1];
          const extra = row.length - 1 - table.attrs.length;
          report.error(line, `Row has ${row.length} cells; the header has ${table.attrs.length + 1}. Delete the extra ${extra === 1 ? "cell" : "cells"}, or add ${extra === 1 ? "a column" : "columns"} to the header.`,
            { startCol: first.col, endCol: lastCell.col + Math.max(lastCell.text.length, 1) });
        }
        // A table never nests by indentation: a row that sits under another
        // names it in the `parent (thing)` column, and is filed there once the
        // table is complete (refile).
        // A formula in the name cell defines every cell of the row, as one in
        // a header cell defines its column: `Margin =@Revenue-@Cost`. Believed
        // when what follows the '=' reads as an expression, so a name that
        // merely holds one (`E =mc squared`) stays a name.
        const named = splitCell(row[0].text);
        const rowFormula = named.eq > 0 && named.value.trim() ? row[0].text.slice(named.eq + 1).trim() : "";
        const defines = rowFormula !== "" && readsAsExpression(rowFormula);
        const example = {
          line, depth, kind: INDIVIDUAL, name: defines ? named.value.trim() : row[0].text, value: null,
          alias: null, parent: table.owner, children: [], nameCol: row[0].col,
        };
        if (defines) {
          example.rowFormula = rowFormula;
          example.rowFormulaCol = row[0].col + named.eq;
          example.rowFormulaEnd = row[0].col + row[0].text.length;
        }
        table.owner.children.push(example);
        nodes.push(example);
        table.rows.push(example);
        for (let c = 1; c < row.length && c <= table.attrs.length; c++) {
          const attr = table.attrs[c - 1];
          // the parent cell is structure: it names a row, and holds no value;
          // a cell under `...` is the row's own `...`, its text the note
          if (attr && attr.structural) {
            if (attr.open && row[c].text) {
              const map = {
                line, depth: depth + 1, kind: MAP, name: row[c].text.replace(/^\.\.\.\s*/, ""), value: null,
                alias: null, parent: example, children: [], nameCol: row[c].col, cell: true,
              };
              example.children.push(map);
              nodes.push(map);
            } else if (!attr.open && row[c].text) example.parentCell = { text: row[c].text, col: row[c].col };
            continue;
          }
          // a formula ('10 =$1+10') derives the value: only the value part
          // is the Attribute Value; the formula itself is presentation,
          // audited and coloured by the editor, invisible to the model
          const { value, eq } = splitCell(row[c].text);
          if (!attr || !value) continue;
          // the column's (alias) types every value in it, exactly as it does
          // in the line form: a cell of `beneficiary (person)` is written out
          // `beneficiary (person): Socrates`, so it must be typed by `Person`
          // too — without the alias the cell would resolve nothing and its
          // value would not crosslink. Only the alias travels, not aliasCol:
          // the alias text is on the header line, not this one.
          const cellValue = {
            line, depth: depth + 1, kind: DEFAULT, name: attr.name,
            value, alias: attr.alias, parent: example, children: [],
            valueCol: row[c].col, cell: true,
          };
          // a value its own derivation computed: a fact of this row's, never
          // one to lift onto the Concept (godel.hoists)
          if (eq !== -1) cellValue.derived = true;
          example.children.push(cellValue);
          nodes.push(cellValue);
        }
        stack.length = depth + 1;
        stack.push(example);
        prevDepth = depth;
        return;
      }
    }
    // a bare attribute may carry a rule after an `=`: a formula, `vat
    // =@price*0.2` being what every value of vat is, or the values it may take,
    // `status =("draft", "sent")`. Whatever follows the `=` is the rule's, and
    // one that is no Python fails when the file calculates. The head must be a
    // colon-less lowercase term, so `total: 30 =sum(@x)` (a value's formula) and
    // Concepts are left whole.
    let constraints = null;
    {
      const con = splitConstraint(trimmed);
      const head = con.eq === -1 ? "" : con.value;
      if (head && !head.includes(":") && startsLower(head)) {
        constraints = con.constraints.map((b) => ({ op: b.op, opText: b.opText, formula: b.formula, opCol: spaces + b.eq }));
        trimmed = head;
      }
    }
    // A derivation on a line that carries no value. On a Concept it is the
    // Python that writes the Concept's table — `Sales =by_month(@raw)` — and
    // it comes off the line before the line is classified, so the Concept is
    // named `Sales` everywhere it is read (and a colon inside the Python,
    // `Sales =df[:10]`, never becomes an inline Example). On a bare
    // attribute the `=` was its rule above, unless nothing follows it.
    let derivation = null;
    if (!constraints) {
      const d = lineDerivation(trimmed);
      if (d) {
        derivation = { formula: d.formula, col: spaces + d.eq, end: spaces + trimmed.length };
        trimmed = d.head;
      }
    }
    const { kind, name, value, alias } = classify(trimmed);
    if (derivation && kind !== CONCEPT && !derivation.formula) {
      report.error(line, `Nothing after '${name} ='. Write a formula, or delete the '='.`,
        { startCol: derivation.col, endCol: derivation.end });
    } else if (derivation && kind === CONCEPT && !derivation.formula) {
      report.error(line, `Nothing after '${name} ='. Write a formula, or delete the '='.`,
        { startCol: derivation.col, endCol: derivation.end });
    }
    if (value === "") {
      report.error(line, `Nothing after '${name}:'. Add a value after the colon, or delete the colon.`);
    }
    const parent = tableMap ? table.owner : stack[Math.min(depth, stack.length - 1)];
    const node = { line, depth, kind, name, value, alias: alias || null, parent, children: [] };
    if (constraints && kind === ATTRIBUTE) node.constraints = constraints;
    // the Concept's derivation, kept off its name: the model never sees it,
    // exactly as it never sees a value's formula
    if (derivation && kind === CONCEPT) {
      node.formula = derivation.formula;
      node.op = "=";
      node.formulaCol = derivation.col;
      node.formulaEnd = derivation.end;
    }
    // a line-form value may carry an '=' formula exactly as a table cell
    // does: `total: 30 =sum($price)` computes. Only the value part enters
    // the model; the formula is presentation, audited and coloured by the
    // editor (derive.js), invisible to the arithmetic. An `=` after a space
    // always opens it: `note: a = b` is the value 'a' and the formula 'b'.
    if (kind === DEFAULT && value) {
      const split = splitCell(value);
      if (split.eq !== -1) {
        node.formula = value.slice(split.eq + split.op.length).trim();
        node.op = split.op;
      }
      node.value = split.value;
    }
    // A capitalised line with a colon states the Concept's default, read as
    // any value is. A default is stated, not calculated, so far: an '=' that
    // would open a formula here is an error rather than a guess, which leaves
    // the spelling free for a later release.
    if (kind === CONCEPT && value) {
      const split = splitCell(value);
      if (split.eq !== -1) {
        const at = raw.indexOf(value, raw.indexOf(":") + 1);
        report.error(line, "A Concept's default can't be a formula. Write a plain value.",
          at === -1 ? undefined : { startCol: at + split.eq, endCol: at + value.length });
      }
      node.value = split.eq !== -1 ? split.value : value;
    }
    parent.children.push(node);
    nodes.push(node);
    stack.length = depth + 1;
    stack.push(node);
    prevDepth = depth;
  });
  closeTable(); // the last table ends with the file
  noTabs(lines, nodes, report);
  Object.defineProperty(nodes, "generators", { value: generators, enumerable: false });
  return { root, nodes, generators };
}

// A value or a name holds no tab — an Example's, a Concept's, an attribute's.
// One shows as blank space, so two that look alike are not, and it splits the
// text in two the moment it is pasted into a spreadsheet, where a tab divides
// cells. A tab arrives with a paste (the Tab key indents, or moves between
// cells), and the editor's Quick Fix replaces it with a space, or turns pasted
// tab-separated lines into the table they are. A formula is Python, and its
// text is its own business.
const shownTabs = (text) => String(text).replace(/\t/g, "⇥");
function noTabs(lines, nodes, report) {
  for (const node of nodes) {
    let what = null, inValue = false;
    if (node.kind !== MAP && String(node.name || "").includes("\t")) {
      what = shownTabs(node.name);
    } else if ((node.kind === DEFAULT || node.kind === CONCEPT) && node.value != null && String(node.value).includes("\t")) {
      what = shownTabs(node.value);
      inValue = true;
    }
    if (what === null) continue;
    const raw = lines[node.line - 1] || "";
    const lead = raw.length - raw.replace(/^[ \t]*/, "").length;
    const from = !inValue ? (node.nameCol !== undefined ? node.nameCol : lead)
      : node.valueCol !== undefined ? node.valueCol : Math.max(lead, raw.indexOf(":") + 1);
    const at = raw.indexOf("\t", from);
    const span = at === -1 ? {} : { startCol: at, endCol: raw.slice(at).match(/^\t+/)[0].length + at };
    report.error(node.line, `'${what}' contains a tab. Replace it with a space.`,
      { ...span, tabs: true });
  }
}

// A complete table's rows, filed under the rows their parent cells name.
// A cell names the nearest row ABOVE it of that name (numbering and case
// aside), else the first one below — a parent may be written after its
// child, as a sort leaves it — and never the row itself, so a child named
// like its parent is still filed under it and meets the whole-and-part rule
// as it would in line form. A name no row carries, a row naming itself and a
// chain of parents that comes back round are errors; each such row stays a
// row of the table's own Concept. The tree that comes out is the one the
// same Examples written as nested '- ' lines parse to.
function refile(table, report) {
  const rows = table.rows;
  if (!rows.some((r) => r.parentCell)) return;
  const keyOf = (name) => numberless(name).trim().toLowerCase();
  const spanOf = (row) => ({ startCol: row.parentCell.col, endCol: row.parentCell.col + row.parentCell.text.length });
  const want = new Map(); // row -> the row its cell names
  rows.forEach((row, i) => {
    const cell = row.parentCell;
    if (!cell) return;
    const key = keyOf(cell.text);
    let target = null;
    for (let j = i - 1; j >= 0 && !target; j--) if (keyOf(rows[j].name) === key) target = rows[j];
    for (let j = i + 1; j < rows.length && !target; j++) if (keyOf(rows[j].name) === key) target = rows[j];
    if (target) { want.set(row, target); return; }
    report.error(row.line, keyOf(row.name) === key
      ? `'${row.name}' is its own parent. Name a different row, or empty the cell.`
      : `No row is called '${cell.text}'. Name an existing row, or empty the cell.`,
    spanOf(row));
  });
  // a circle of parents has no top, so no row in it has a place in the tree
  const cyclic = new Set();
  for (const start of want.keys()) {
    const path = [], onPath = new Set();
    let p = start;
    while (want.has(p) && !onPath.has(p) && !cyclic.has(p)) { onPath.add(p); path.push(p); p = want.get(p); }
    if (!onPath.has(p)) continue;
    const loop = path.slice(path.indexOf(p));
    const round = [...loop, p].map((r) => `'${r.name}'`).join(" → ");
    for (const r of loop) {
      cyclic.add(r);
      report.error(r.line, `Parents go in a circle: ${round}. Empty one of these parent cells.`,
        { ...spanOf(r), related: loop.filter((o) => o !== r).map((o) => ({ line: o.line, message: `'${o.name}' names '${o.parentCell.text}'` })) });
    }
  }
  for (const r of cyclic) want.delete(r);
  for (const [row, target] of want) {
    const from = row.parent.children;
    from.splice(from.indexOf(row), 1);
    target.children.push(row);
    row.parent = target;
    row.parentCell.row = target;
  }
}

// Assign primes and characteristic numbers: chi = prime * chi(parent). The
// primes go out in the order the file is written; a row filed under a parent
// written below it (refile) takes its chi once its parent has one. The top of
// the tree is no idea, so it takes no prime: its number is 1, which divides
// every other and names nothing, and two top-level lines share no kind.
function number(root, nodes) {
  const gen = primes();
  root.chi = 1n;
  for (const node of nodes) node.prime = gen.next().value;
  const done = new Set([root]);
  const chiOf = (n) => {
    if (!done.has(n)) { n.chi = n.prime * chiOf(n.parent); done.add(n); }
    return n.chi;
  };
  for (const node of nodes) chiOf(node);
}

// Run the arithmetic checks, reporting errors and warnings to the report.
// accepted is an optional Set of lowercased words the user has accepted: a
// Concept whose last word is one of them is not read as plural (pluralize
// guesses, and the editor's Quick Fix feeds this set via aot.acceptedWords).
function verify(root, nodes, report, accepted) {
  const all = [root, ...nodes];
  // where a node's children stand, said in a finding: the top of the tree has
  // no name to quote
  const under = (n) => (n === root ? "at the file's top level" : `under '${n.name}'`);

  // Maps mark omitted information; they explain a node, so under a Map
  // only further Maps may appear, never real content
  for (const node of nodes) {
    if (node.kind === MAP) {
      const content = realChildren(node);
      if (content.length) {
        report.error(node.line, `Nothing can go under a '...' line. Move ${content.length === 1 ? "the line" : `the ${content.length} lines`} under it out, or delete the '...'.`);
      }
    }
  }

  // A Concept names one kind; 'and' joins two
  for (const node of nodes) {
    if (node.kind === CONCEPT && /\band\b/i.test(node.name)) {
      report.error(node.line, `'${node.name}' names two things. Split it into two Concepts.`);
    }
  }

  // Univocity: one Concept name, one prime. References resolve
  // case-insensitively and numbering prefixes are presentation, so 'Foo',
  // 'FOO' and '2. Foo' are all one name here.
  const concepts = nodes.filter((n) => n.kind === CONCEPT);
  eachDuplicate(groupBy(concepts, (n) => numberless(n.name).toLowerCase()), (dup, where, defs, others) => {
    const spellings = [...new Set(defs.map((d) => numberless(d.name)))];
    const caseNote = spellings.length > 1 ? ` (${spellings.map((n) => `'${n}'`).join(" and ")} count as one name)` : "";
    const times = defs.length === 2 ? "twice" : `${defs.length} times`;
    report.error(dup.line, `'${dup.name}' is defined ${times}${caseNote}. Merge them, or rename ${defs.length === 2 ? "one" : "all but one"}.`,
      { related: others.map((o) => ({ line: o.line, message: `'${o.name}' also defined here` })) });
  });

  // An identifier resolves to exactly one target. A Concept's alias must be
  // a genuinely new name: repeating its own name renames nothing, sharing an
  // alias with another Concept is ambiguous, and naming *another* Concept
  // makes the two a single duplicated identity — all errors. (A Concept that
  // is a kind of another belongs *under* it in the tree, not aliased to it.)
  const conceptByName = new Map();
  for (const n of concepts) if (!conceptByName.has(n.name.toLowerCase())) conceptByName.set(n.name.toLowerCase(), n);
  const aliased = concepts.filter((n) => n.alias);
  for (const node of aliased) {
    const low = node.alias.toLowerCase();
    if (low === node.name.toLowerCase()) {
      report.error(node.line, `The alias '(${node.alias})' is the same as the name. Delete it, or use a different word.`);
      continue;
    }
    const other = conceptByName.get(low);
    if (other && other !== node) {
      report.error(node.line, `'${node.alias}' is already a Concept (line ${other.line}), so it can't be an alias of '${node.name}'. If '${node.name}' is a kind of '${node.alias}', move it under '${node.alias}'; if they're the same, merge them.`,
        { related: [{ line: other.line, message: `'${other.name}' is the Concept the alias names` }] });
    }
  }
  eachDuplicate(groupBy(aliased, (n) => n.alias.toLowerCase()), (dup, where, group, others) => {
    report.error(dup.line, `'${dup.name}' and '${others[0].name}' both use the alias '(${dup.alias})'. Change one.`,
      { related: others.map((o) => ({ line: o.line, message: `alias '(${o.alias})' on '${o.name}'` })) });
  });

  // One name is one Example of a Concept. An Example's Concept is the nearest
  // Concept above it — a sub-Example is an Example of the Concept its parent
  // is, and one with no Concept above it stands under the file's top level,
  // which is above everything in the file — and an Example of a Concept is an
  // Example of every Concept above that one. So a name written
  // twice under one Concept, or under a Concept and one above it, is two things
  // answering to one name there, and nothing can say which is meant. Under
  // Concepts neither of which is above the other the two are different things
  // that happen to share a name, as two people do: `- Mercury` the planet and
  // `- Mercury` the element. Case and numbering are presentation, as they are
  // to every reference. An Example listed under an attribute is that
  // attribute's vocabulary, not an Example of the Concept, and is left out; a
  // sub-Example named as the Example it sits under has its own finding below.
  {
    const conceptOf = (ex) => {
      let p = ex.parent;
      while (p && p.kind === INDIVIDUAL) p = p.parent;
      return p && p.kind === CONCEPT ? p : null;
    };
    const above = (a, b) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };
    const examples = nodes.filter((n) => n.kind === INDIVIDUAL && n.name && n.name.trim() !== "..." && conceptOf(n));
    for (const group of groupBy(examples, (n) => numberless(n.name).trim().toLowerCase()).values()) {
      if (group.length < 2) continue;
      for (const dup of group) {
        const mine = conceptOf(dup);
        const others = group.filter((o) => {
          if (o === dup || above(o, dup) || above(dup, o)) return false; // the whole and its part: said below
          const theirs = conceptOf(o);
          return theirs === mine || above(theirs, mine) || above(mine, theirs);
        });
        if (!others.length) continue;
        const first = others[0], theirs = conceptOf(first);
        // the file's top level is no Concept, but it is above everything in the file
        const top = "at the file's top level";
        const where = theirs === mine ? (mine === root ? `twice ${top}` : `twice under '${mine.name}'`)
          : theirs === root ? `under '${mine.name}' and again ${top}, which is above it`
          : mine === root ? `${top} and again under '${theirs.name}'`
          : above(theirs, mine) ? `under '${mine.name}' and again under '${theirs.name}', which is above it`
          : `under '${mine.name}' and again under '${theirs.name}', a kind of '${mine.name}'`;
        const spelled = first.name !== dup.name ? ` (written '- ${first.name}' there)` : "";
        const cell = dup.nameCol !== undefined ? { startCol: dup.nameCol, endCol: dup.nameCol + dup.name.length } : {};
        report.error(dup.line, `'- ${dup.name}' is listed ${where}${spelled}. Delete one, or rename one.`,
          { ...cell, related: others.slice(0, 10).map((o) => ({ line: o.line, message: `'- ${o.name}' is also written here, ${under(conceptOf(o))}` })) });
      }
    }
  }

  // Ambiguity: identical siblings (same name AND same value) collapse meaning.
  // A differing alias sets them apart: `type (category)` and `type (Tag)` name
  // the same attribute but type it by different Concepts, so they are distinct.
  // (Examples are held to their names by the rule above.)
  for (const node of all) {
    const byContent = groupBy(realChildren(node).filter((c) => c.kind !== INDIVIDUAL), (c) =>
      `${c.kind} ${c.name.toLowerCase()} ${String(c.value).toLowerCase()} ${(c.alias || "").toLowerCase()}`);
    eachDuplicate(byContent, (d, where, group, others) => {
      const said = d.value != null && String(d.value) !== "" ? `${d.name}: ${d.value}` : d.name;
      report.error(d.line, `'${said}' is written ${group.length === 2 ? "twice" : `${group.length} times`} ${under(node)}. Delete ${group.length === 2 ? "one" : "all but one"}.`,
        { related: others.map((o) => ({ line: o.line, message: `'${o.name}' repeated here` })) });
    });
  }

  identicalRows(all, report);
  unitDefinitions(nodes, report);

  // One attribute may hold several texts (`tag: a`, `tag: b`), but a number is one
  // number: `discount: 10%` and `discount: 15%` on one Example contradict each
  // other. A value counts when it reads as a plain number, or one with a unit Alpha
  // knows, so `film: 12 Monkeys` and `film: 3 Idiots` are two texts.
  for (const node of all) {
    const byName = groupBy(realChildren(node).filter((c) => c.kind === DEFAULT && !c.header && c.value), (c) => c.name.toLowerCase());
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      const numbers = group.filter((c) => {
        const form = writtenForm(c.value);
        return form.number && (!form.unit || isUnit(form.unit));
      });
      const said = new Set(numbers.map((c) => String(c.value).trim().toLowerCase()));
      if (numbers.length < 2 || said.size < 2) continue;
      const shown = [...new Set(numbers.map((c) => `'${c.value}'`))].join(" and ");
      for (const c of numbers) {
        const who = node === root ? `'${c.name}' at the file's top level` : `'${c.name}' on '${node.name}'`;
        report.error(c.line, `${who} is both ${shown}. Keep the right one.`,
          { related: numbers.filter((o) => o !== c).map((o) => ({ line: o.line, message: `'${o.name}' is '${o.value}' here` })) });
      }
    }
  }

  // A sub-Example is a part, or a finer instance, of the Example it sits
  // under — so it cannot carry that Example's own name: one name would be
  // both the whole and its part, and every path through the tree that names
  // it (`@Order@total@X@X`, a table's `parent` column naming its own row)
  // would say nothing. Checked against every Example up the chain, in
  // `- ` lines and nested table rows alike; numbering is presentation.
  for (const node of nodes) {
    if (node.kind !== INDIVIDUAL || !node.name) continue;
    const key = numberless(node.name).trim().toLowerCase();
    for (let p = node.parent; p && p.kind === INDIVIDUAL; p = p.parent) {
      if (numberless(p.name).trim().toLowerCase() !== key) continue;
      const cell = node.nameCol !== undefined ? { startCol: node.nameCol, endCol: node.nameCol + node.name.length } : {};
      report.error(node.line, `'- ${node.name}' sits under another '- ${p.name}' (line ${p.line}). Rename one.`,
        { ...cell, related: [{ line: p.line, message: `'- ${p.name}' is the Example it sits under` }] });
      break;
    }
  }

  // Single inheritance used to be checked here as gcd(chi(A), chi(B)) ==
  // chi(parent) for siblings. With a fresh unique prime per node that holds
  // by construction — it never fired. The subsumption reasoner now verifies
  // single inheritance for real (one most-specific genus per Concept), so
  // the tautology is gone.

  // Always singular form: 'Person' not 'People'. The last word carries the
  // number ('Bank Accounts'), so pluralize judges that word — it knows
  // irregulars ('People', 'Categories') a suffix test would miss. Still a
  // warning: pluralize guesses.
  //
  // A plural is a word with a singular to use instead. One that is the same
  // either way ('Series', 'Information') has none, and pluralize calls it both
  // plural and singular; so it does every word ending outside ASCII ('名前',
  // 'Цена', 'Café'), which its rules, being English, leave as it stands.
  //
  // A possessive is not a number: the 's' of `Aristotle's` marks whose the
  // idea is, not how many there are, so the possessive comes off before the
  // word is judged — `Aristotle's Ethics` is one kind, and `Farmers' Market`
  // is judged on 'Farmers' (plural) rather than on 'Farmers'' (which
  // pluralize does not recognise as a word at all). Straight and curly
  // apostrophes alike; a name is prose, and editors substitute one for the
  // other freely.
  const possessive = (word) => word.replace(/['’]s$/i, "").replace(/s['’]$/i, "s");
  const looksPlural = (name) => {
    const written = name.split(/\s+/).pop();
    const last = possessive(written);
    // the Quick Fix accepts the word as written, so either spelling counts
    if (accepted && (accepted.has(written.toLowerCase()) || accepted.has(last.toLowerCase()))) return false;
    return pluralize.isPlural(last) && !pluralize.isSingular(last);
  };
  // the name with its last word singular, as the finding suggests it
  const singularOf = (name) => {
    const words = name.split(/\s+/);
    const last = possessive(words.pop());
    return [...words, pluralize.singular(last)].join(" ");
  };
  for (const node of nodes) {
    if (node.kind === CONCEPT && looksPlural(node.name)) {
      report.warn(node.line, `'${node.name}' looks plural. Concept names are singular: write '${singularOf(node.name)}'.`);
    }
  }

  // Child counts: more than one child of the same kind, and no more
  // than eight sub-Concepts. Sub-Concepts partition the parent, and a
  // division into more than eight kinds is not graspable at a glance;
  // Examples and attributes may come in any quantity.
  // A lone child of the same kind divides nothing: a Concept with exactly
  // one sub-Concept, or an Example with exactly one sub-Example, is
  // that child. Children of other kinds describe the parent and don't count.
  // A Map child marks the node intentionally incomplete, so a lone child
  // under it is accepted: the missing siblings are declared, not forgotten.
  for (const node of nodes) {
    const kids = realChildren(node);
    // a Concept a formula defines (`Big Order =@price > 1000`) is a reading of
    // the rows already there, not a division of the kind: it is no subtype here
    const subConcepts = kids.filter((c) => c.kind === CONCEPT && c.formula === undefined).length;
    if (subConcepts > 8) {
      report.warn(node.line, `'${node.name}' has ${subConcepts} sub-Concepts; the limit is 8. Group related ones under a new in-between Concept.`);
    }
    if (node.children.some((c) => c.kind === MAP && !/^showing\b/i.test(c.name))) continue;
    // a repository's own kind of unit has the built-in kinds (Length, Mass …)
    // a unit with one unit under it divides into two: itself, the first, and that one (units.js)
    if (node.kind === CONCEPT && subConcepts === 1 && !require("./crosslinks").isUnitConcept(node)) {
      // `loneSubtype` lets the repo pass drop it when another file's copy of
      // the Concept writes a different subtype (repo.loneSubtypeExcused)
      const sub = kids.find((c) => c.kind === CONCEPT && c.formula === undefined);
      report.warn(node.line, `'${node.name}' has only one sub-Concept, '${sub.name}'. Add a second one, or merge '${sub.name}' into '${node.name}'.`,
        { loneSubtype: { concept: node.name, sub: sub.name } });
    }
    if (node.kind === INDIVIDUAL && kids.filter((c) => c.kind === INDIVIDUAL).length === 1) {
      report.warn(node.line, `'${node.name}' has only one Example under it. Add another, or merge the two.`);
    }
  }

  // Differentia: sub-Concepts that divide one genus must each be told apart
  // by an asserted slot, not by the prime their position happened to assign.
  // Children inherit the genus's slots silently, so a sub-Concept's own
  // attributes and default values are its differentia. Two sibling
  // sub-Concepts with the same slot signature differ in the data by position
  // alone — the arithmetic differentia chi/genus is never empty, so the
  // numbers can't catch this; the slots must. A lone sub-Concept divides
  // nothing and is left to the child-count check; a sub-Concept whose slots
  // differ from its siblings is already set apart. A Map under the genus
  // declares the division intentionally incomplete, so it excuses the group.
  // A sub-Concept's inline Example is asserted data too, so it counts as a
  // differentia just as a default value does: `Reload: Ctrl+...` and
  // `Run: code ...` are told apart by their inline Examples, not position.
  // A sub-Concept that asserts no slot at all has an implied `...`: with no
  // attributes there is nothing yet to tell it apart, so its differentia is
  // still to come, exactly as a Map would declare — it is excused.
  const slotSignature = (c) => {
    const slots = c.children
      .filter((k) => k.kind === ATTRIBUTE || k.kind === DEFAULT)
      .map((k) => (k.kind === DEFAULT
        ? `${k.name.toLowerCase()}:${String(k.value).toLowerCase()}`
        : k.name.toLowerCase()));
    if (c.value) slots.push(`:${String(c.value).toLowerCase()}`);
    return slots.sort().join("\0");
  };
  for (const node of all) {
    if (node.children.some((c) => c.kind === MAP && !/^showing\b/i.test(c.name))) continue;
    const subConcepts = realChildren(node).filter((c) => c.kind === CONCEPT && c.formula === undefined);
    if (subConcepts.length < 2) continue;
    // no attributes (empty signature): the `...` is implied, differentia still to come
    const bySlots = groupBy(subConcepts, (c) => slotSignature(c) || null);
    eachDuplicate(bySlots, (c, where, group, others) => {
      const more = others.length > 1 ? ` (and ${others.length - 1} more)` : "";
      const add = node === root ? "add '...' at the file's top level" : `add '...' under '${node.name}'`;
      report.warn(c.line, `'${c.name}' and '${others[0].name}'${more} have the same attributes, so nothing tells them apart. Give one an attribute the other lacks, or ${add} if that's still to come.`,
        { related: others.map((o) => ({ line: o.line, message: `'${o.name}' shares the same slots` })) });
    });
  }
}

// Two Examples of one parent, differently named, carrying the same data: a row
// written twice under two names, or two rows the file has not yet told apart.
// Only what each states of itself counts — never a value it inherits — and
// only what it states by hand: a value a formula computed, its own or its
// column's (`net =@price*0.7`), follows from the others and says nothing new.
// Three such values at least, every one the same, and nothing else stated.
//
// Matching by chance is common where the columns hold a few values each — three
// yes/no columns over twenty rows match about 24 pairs — so at least one of the
// shared values must be uncommon in its column, held by no more than √rows of
// the rows. A duplicated payment shares an amount or a date few other rows
// have; two rows that only agree on Yes, No and North do not.
//
// A `...` says the rows differ in something the file does not say: one on
// either row, or under their parent, excuses them. The maintained `... N more
// in` note does not. A warning: two rows may be meant to be identical.
// a note the editor keeps: the count of rows written elsewhere, and a saved
// filter's view of the rows (`... showing region = EU`). Neither says a row is missing.
const MAINTAINED_NOTE = /^(?:\d+ more in |showing\b)/i;
function identicalRows(all, report) {
  for (const parent of all) {
    const rows = parent.children.filter((c) => c.kind === INDIVIDUAL);
    if (rows.length < 2) continue;
    if (parent.children.some((c) => c.kind === MAP && !MAINTAINED_NOTE.test(c.name))) continue;
    // the attributes a definition computes, declared here or on a kind above
    const defined = new Set();
    for (let k = parent; k; k = k.parent) {
      for (const c of k.children) {
        if (c.kind === ATTRIBUTE && (c.constraints || []).some((b) => b.op === "==")) defined.add(c.name.toLowerCase());
      }
    }
    const stated = (r) => r.children.filter((c) => c.kind === DEFAULT && c.value != null && String(c.value).trim() !== ""
      && !c.derived && c.formula === undefined && !c.header && !defined.has(c.name.toLowerCase()));
    // each attribute's values over the rows, to tell an uncommon value
    const counts = new Map(); // "name\0value" -> rows stating it
    const facts = new Map(); // row -> its stated facts
    for (const r of rows) {
      const own = stated(r).map((c) => ({ name: c.name, value: String(c.value).trim(), key: `${c.name.toLowerCase()}\0${String(c.value).trim().toLowerCase()}` }));
      facts.set(r, own);
      for (const f of new Set(own.map((x) => x.key))) counts.set(f, (counts.get(f) || 0) + 1);
    }
    const common = Math.max(2, Math.floor(Math.sqrt(rows.length)));
    // the Concept's columns: what it declares and what any of its rows states.
    // One the Concept gives a default for is never blank, and one a formula
    // fills is not a row's to state.
    const defaults = new Set(parent.children.filter((c) => c.kind === DEFAULT).map((c) => c.name.toLowerCase()));
    const columns = new Set();
    for (const c of parent.children) {
      if (c.kind === ATTRIBUTE && !defined.has(c.name.toLowerCase())) columns.add(c.name.toLowerCase());
    }
    for (const own of facts.values()) for (const f of own) if (!defaults.has(f.name.toLowerCase())) columns.add(f.name.toLowerCase());
    const groups = new Map();
    for (const r of rows) {
      // a row that says it leaves something out, or that has rows of its own,
      // is more than the values it states here
      if (r.children.some((c) => c.kind === MAP || c.kind === INDIVIDUAL || c.kind === CONCEPT)) continue;
      const own = facts.get(r);
      // a blank is something not yet said, and what is not yet said may be what
      // tells the row apart: a row leaving any column blank is not called a copy
      const has = new Set(own.map((f) => f.name.toLowerCase()));
      let blank = false;
      for (const col of columns) if (!has.has(col)) { blank = true; break; }
      if (blank) continue;
      const keys = [...new Set(own.map((f) => f.key))].sort();
      if (keys.length < 3 || keys.length !== own.length) continue;
      const sig = keys.join("\u0001");
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push(r);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const shared = facts.get(group[0]);
      if (!shared.some((f) => counts.get(f.key) <= common)) continue;
      const said = shared.map((f) => `${f.name} ${f.value}`);
      const listed = said.length > 4 ? `${said.slice(0, 4).join(", ")}, …` : said.join(", ");
      for (const r of group) {
        const others = group.filter((o) => o !== r);
        const where = r.nameCol !== undefined ? { startCol: r.nameCol, endCol: r.nameCol + r.name.length } : {};
        report.warn(r.line, `'${r.name}' and '${others[0].name}'${others.length > 1 ? ` (and ${others.length - 1} more)` : ""} have the same values (${listed}). If one is a copy, delete it. If not, change a value, or add '...' to one.`,
          { ...where, identicalRows: true, related: others.slice(0, 5).map((o) => ({ line: o.line, message: `'${o.name}' carries the same values` })) });
      }
    }
  }
}

// A unit is a Concept that states how it is written or what it is worth
// (units.js). Its `factor`, `offset` and `exponent` are plain numbers
// (`1000`, `0.0254`, `5/9`, `-160/9`), since they are calculated with; its
// `format` shows where the number goes with a `#` (`CHF #`, `# km`). Either
// written any other way would leave every value in that unit read wrongly. A
// value's unit is the one word after its number, so a unit answers to one word:
// its name, its alias, or the mark its format writes — `5 FTE day` is text.
// And a word is one unit's: two units answering to one word, case aside, leave
// a value in that word with two readings.
const oneWordLike = (text, fallback) => String(text).replace(/[^\p{L}\p{Sc}°%]/gu, "") || fallback;
const UNIT_NUMBER = /^-?(?:\d+(?:\.\d+)?|\d+(?:\.\d+)?\/\d+(?:\.\d+)?)$/;
function unitDefinitions(nodes, report) {
  const { isUnitConcept, unitsFromTree } = require("./crosslinks");
  const said = new Map(); // a word, case aside -> the unit Concept that answers to it
  for (const c of nodes) {
    if (!isUnitConcept(c)) continue;
    const own = (key) => c.children.find((k) => k.kind === DEFAULT && !k.cell && k.name.toLowerCase() === key && k.value != null && String(k.value).trim() !== "");
    const at = (v) => (v.valueCol !== undefined ? { startCol: v.valueCol, endCol: v.valueCol + String(v.value).trim().length } : {});
    const law = ["factor", "offset", "exponent"].map(own);
    const [factor, offset, exponent] = law;
    for (const v of law) {
      if (!v) continue;
      const value = String(v.value).trim().replace(/,/g, "");
      const key = v.name.toLowerCase();
      if (!UNIT_NUMBER.test(value)) {
        report.error(v.line, `'${key}' must be a number, not '${v.value}'. Write e.g. '${key}: ${key === "factor" ? "1000" : key === "offset" ? "-32" : "2"}' or '${key}: 5/9'.`, at(v));
      } else if (key !== "offset" && /^-?0+(?:\.0+)?(?:\/|$)/.test(value)) {
        report.error(v.line, key === "factor"
          ? `'factor: 0' makes every '${c.name}' value zero. Write what one '${c.name}' is worth, or delete the line.`
          : `'exponent: 0' makes every '${c.name}' value the same. Write the scale's rate, or delete the line.`, at(v));
      }
    }
    const format = own("format");
    let mark = "";
    if (format) {
      const value = String(format.value).trim();
      if (!value.includes("#")) {
        // a unit by what it is worth: its format must say where the number goes
        if (factor || offset || exponent) {
          report.error(format.line, `The format '${value}' has no '#'. Add '#' where the number goes, as in 'CHF #' or '# km'.`, at(format));
        }
      } else {
        const { prefix, suffix } = parseFormat(value, c.name);
        if (suffix && !ONE_WORD.test(suffix)) {
          report.error(format.line, `The unit after the number must be one word, and '${suffix}' isn't. Write e.g. '# ${oneWordLike(suffix, c.name)}'.`, at(format));
        }
        mark = suffix || prefix;
      }
    }
    // the words it answers to
    const name = numberless(c.name).trim();
    const words = [name, c.alias || "", mark].filter((w) => w && ONE_WORD.test(w));
    if (!words.length && (factor || offset || exponent)) {
      report.error(c.line, `A unit must be one word after the number, and '${name}' isn't. Add a one-word alias, as in '${name} (${oneWordLike(name.split(/\s+/).map((w) => w[0]).join("").toLowerCase(), "km")})'.`);
    }
    for (const w of new Set(words.map((x) => x.toLowerCase()))) {
      const other = said.get(w);
      if (other && other !== c) {
        report.error(c.line, `'${c.name}' and '${other.name}' both answer to '${w}', so '5 ${w}' is unclear. Rename one, or change its alias.`,
          { related: [{ line: other.line, message: `'${other.name}' answers to '${w}' too` }] });
      } else if (!other) said.set(w, c);
    }
  }
  void unitsFromTree;
}

// The tree alone: parsed and numbered, with nothing judged. What the editor
// reads on a keystroke — colours, the cell under the cursor, the formulas a
// line holds — needs the tree and none of the findings, and the full pass
// below costs four times as much on a long table.
const QUIET = { error() {}, warn() {} };
function tree(text) {
  const { root, nodes, generators } = parse(text, QUIET);
  number(root, nodes);
  return { root, nodes, generators };
}

// Full lint pass over a document's text. Returns the numbered tree along
// with errors and warnings as { line, message } (lines are 1-based).
// accepted (optional) is the user's accepted-words Set, see verify.
//
// repo (optional) is { file, others, autoReconcile } — this file's path and
// every *other* .aot in the workspace as [{ file, text, root, nodes }]. Given
// it, a Concept this file shares with another is held to one meaning and the
// disagreements that no tool may settle — one attribute carrying two values,
// one Concept filed under two kinds — are errors counted in V. Without it
// nothing cross-file is checked and V is the file's own number, exactly as
// before: a lone file, or a smoke test, is judged on its own terms.
function lint(text, accepted, repo) {
  const report = makeReport();
  const { root, nodes, generators } = parse(text, report);
  number(root, nodes);
  verify(root, nodes, report, accepted);
  // Required lazily: subsumption.js reads KIND from this module, so a
  // top-level require would be circular (as it is for crosslinks.js). The
  // reasoner is authoritative: a Concept the definitions place elsewhere is
  // an error, counted in V, so primes only cache a hierarchy it has cleared.
  const { subsume } = require("./subsumption");
  const sub = subsume(root, nodes);
  for (const { line, message, related, why } of sub.findings) report.error(line, message, { related, why });
  // Armstrong's axioms over the declared dependency graph (also a lazy
  // require — armstrong.js reads KIND from this module too). Structural like
  // the subsumption pass, so not gated on V = 0: a dependency cycle is an
  // error counted in V, a transitively implied direct edge a warning.
  const { axioms } = require("./armstrong");
  const ax = axioms(root, nodes);
  for (const { line, message, related } of ax.errors) report.error(line, message, { related });
  for (const { line, message, related } of ax.warnings) report.warn(line, message, { related });
  // The repo pass, when the caller supplied one (lazy for the same reason).
  // This file's own occurrences come from the tree just parsed, never from
  // the caller's index, so an unsaved edit is judged as it stands.
  if (repo && repo.file) {
    const { occurrences, findings } = require("./repo");
    const all = occurrences([
      ...(repo.others || []),
      { file: repo.file, text, root, nodes },
    ]);
    const found = findings(repo.file, all, { autoReconcile: repo.autoReconcile !== false });
    for (const f of found.errors) report.error(f.line, f.message, { related: f.related });
    for (const f of found.warnings) report.warn(f.line, f.message, { related: f.related });
    // a lone subtype here is no lone subtype when another file's copy of the
    // Concept writes a different one: the division goes on there
    const { dropExcusedLoneSubtypes } = require("./repo");
    dropExcusedLoneSubtypes(report.warnings, repo.file, all);
  }
  const byLine = (a, b) => a.line - b.line;
  return {
    root, nodes, generators,
    errors: report.errors.sort(byLine),
    warnings: report.warnings.sort(byLine),
    subsumption: { edges: sub.edges, consistent: sub.findings.length === 0 },
  };
}

module.exports = {
  lint, tree, parse, number, verify, gcd, primes, INDENT,
  KIND: { INDIVIDUAL, DEFAULT, CONCEPT, ATTRIBUTE, MAP },
};
