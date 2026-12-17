// Unit tests for the org table editor's pure logic (src/table.js): block
// discovery, rendering, cursor math, and every operation the extension's
// commands apply — navigation, row/column surgery, sorting, region import.
//
// Plain Node script, no framework — run with: node out/test-table.js
const {
  cells, isSeparator, align, blockAt, widthsOf, render, cellStart, colAt,
  padRows, dataRow, nextCell, prevCell, nextRow, moveColumn, moveRow,
  insertColumn, insertColumns, deleteColumn, insertRow, insertRows, deleteRow,
  sortRows, fromRegion, cleanName, tablesOf, updateTable,
  splitCell, splitConstraint, formatValue, tableCtx,
  valueType, copyFormulaDown, copyFormulaAcross, referenceNames,
  copyCell, moveCell, copyRow, copyColumn, headerIndex,
  demoteRow, promoteRow,
  mergeRegistries, writtenValue, INERT_EQUALS, inertName,
  caseHeader, casedHeaderLine, moveColumns,
  isRowText, jumpCell, cornerCell, fillDown, fillRight,
  copyFormulaFromAbove, copyValueFromAbove, columnTerm,
  columnDefinition, defineColumn, STORED_OPS,
} = require("../src/table");
const { lint } = require("../src/linter");
const { conceptRegistry } = require("../src/derive");

// The registry a text offers, exactly as the editor and the CLI build it:
// one scope kind over the parsed tree, tables and line form alike.
const regOf = (lines) => {
  const { root, nodes } = lint(lines.join("\n"));
  return mergeRegistries(conceptRegistry(root, nodes));
};

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failures++;
}

// --- an Example hierarchy: rows naming the row they sit under ------------------
// A table never nests by indentation (1.13): a sub-Example names its parent
// row in the `parent (thing)` column, and a row's indent means nothing.
{
  const nested = [
    "Thing       |parent (thing)|age",
    "Parent      |              |",
    "Child 1     |Parent        |10",
    "Child 2     |Parent        |12",
    "Other Parent|              |",
    "Child 3     |Other Parent  |7",
  ];
  check("nesting: the table re-renders byte for byte",
    render(blockAt(nested, 0)).join("\n") === nested.join("\n"));
  check("nesting: an indented row is only a row: its name reads whole, and a draw sets it flush",
    (() => {
      const x = blockAt(["Thing |age", "Parent|", "    Child|10"], 0);
      return x.rows[2].cells[0] === "Child" && render(x).join("\n") === ["Thing |age", "Parent|", "Child |10"].join("\n");
    })());
  check("nesting: a row opening with a pipe has an empty name cell, whatever closes it",
    blockAt(["|Otter |size|", "|Ollie |5   |"], 0).rows[0].cells.join(",") === ",Otter,size,");
  check("nesting: tablesOf hands out the grid and where its parent column is",
    (() => { const t = tablesOf(nested)[0]; return t.parentCol === 1 && t.header[1] === "parent (thing)" && t.rows[1][1] === "Parent" && t.rows[3][1] === ""; })());

  const treeOf = (lines) => {
    const { root } = lint(lines.join("\n"));
    const walk = (n) => n.children.filter((c) => c.kind === 0).map((c) => `${c.name}(${walk(c)})`).join(" ");
    return walk(root.children[0]);
  };
  check("nesting: the linter files each row under the row its parent cell names",
    treeOf(nested) === "Parent(Child 1() Child 2()) Other Parent(Child 3())");
  check("nesting: an indent files nothing",
    treeOf(["Thing |age", "Parent|", "    Child|10"]) === "Parent() Child()");
  check("nesting: a parent written below its child is still its parent",
    treeOf(["Thing  |parent (thing)", "Child 1|Parent", "Parent |"]) === "Parent(Child 1())");

  const flat = ["Otter |size", "Ollie |5", "Pebble|3"];
  check("nesting: a flat table is unchanged",
    render(blockAt(flat, 0)).join("\n") === flat.join("\n"));

  const op = (fn, row, col, lines) => {
    const block = blockAt(lines || nested, 0);
    return fn(block, row, col === undefined ? 0 : col) ? render(block) : null;
  };
  check("nesting: deleting a row takes its sub-Examples with it",
    op(deleteRow, 1).join("\n") === ["Thing       |parent (thing)|age", "Other Parent|              |", "Child 3     |Other Parent  |7"].join("\n"));
  check("nesting: deleting a parent written below its child takes the child too",
    op(deleteRow, 2, 0, ["T|parent (t)", "C|P", "P|", "Q|"]).join("\n") === ["T|parent (t)", "Q|"].join("\n"));
  check("nesting: a row moves alone, its place in the tree going with it",
    op((x, r, c) => moveRow(x, r, c, 1), 2).join("\n")
    === ["Thing       |parent (thing)|age", "Parent      |              |", "Child 2     |Parent        |12",
      "Child 1     |Parent        |10", "Other Parent|              |", "Child 3     |Other Parent  |7"].join("\n"));
  check("nesting: no row moves over the header", op((x, r, c) => moveRow(x, r, c, -1), 1) === null);
  check("nesting: a new row is the Concept's own until it names a parent",
    op(insertRow, 3)[4] === "            |              |");

  // Nest Row Under the Row Above, Lift Row Out: the parent cell, written
  check("nesting: lifting a row out of its parent empties its parent cell",
    op(promoteRow, 3).join("\n").includes("\nChild 2     |              |12"));
  check("nesting: nesting a row names the row above it",
    op(demoteRow, 3).join("\n").includes("\nChild 2     |Child 1       |12"));
  check("nesting: the first row has no row above it, and a row of the Concept nowhere further out",
    op(demoteRow, 1) === null && op(promoteRow, 1) === null);
  check("nesting: lifting names the parent's own parent",
    op(promoteRow, 3, 0, ["T|parent (t)", "A|", "B|A", "C|B"]).join("\n") === ["T|parent (t)", "A|", "B|A", "C|A"].join("\n"));
  check("nesting: a row never nests under a row that sits under it",
    op(demoteRow, 2, 0, ["T|parent (t)", "B|A", "A|"]) === null);
  check("nesting: nesting in a table with no parent column adds it second, and the cursor's column moves with it",
    (() => {
      const block = blockAt(flat, 0);
      const at = demoteRow(block, 2, 1);
      return at && at.col === 2 && render(block).join("\n")
        === ["Otter |parent (otter)|size", "Ollie |              |5", "Pebble|Ollie         |3"].join("\n");
    })());

  // sorting orders the rows as the flat list they are
  const unsorted = ["Thing|parent (thing)|age", "Zeta |              |3", "Yak  |Zeta          |9",
    "Ant  |Zeta          |1", "Alpha|              |5", "Owl  |Alpha         |2"];
  const sorted = (col) => {
    const block = blockAt(unsorted, 0);
    sortRows(block, 1, col);
    return render(block).map((l) => l.split("|")[0].trim()).slice(1).join(",");
  };
  check("nesting: sorting orders every row, each keeping the parent it names",
    sorted(0) === "Alpha,Ant,Owl,Yak,Zeta" && treeOf(unsorted) === "Zeta(Yak() Ant()) Alpha(Owl())");
  check("nesting: sorting by a value column sorts by each row's own cell", sorted(2) === "Ant,Owl,Zeta,Alpha,Yak");
  check("nesting: a flat table sorts exactly as it always did",
    (() => {
      const block = blockAt(["Thing|age", "Zeta |3", "Alpha|5", "Mid  |1"], 0);
      sortRows(block, 1, 0);
      return render(block).join("\n") === ["Thing|age", "Alpha|5", "Mid  |1", "Zeta |3"].join("\n");
    })());
}

// --- dividers: '-----+----' groups the rows ------------------------------------
{
  check("dividers: a divider is kept, drawn to its columns' widths",
    render(blockAt(["Thing|age", "---|---", "A|1", "------|-", "B|2"], 0)).join("\n")
    === ["Thing|age", "-----+---", "A    |1", "-----+---", "B    |2"].join("\n"));
  check("dividers: a one-column table's divider closes with its cross, as its rows close with their pipe",
    render(blockAt(["Org|", "-|", "A  |"], 0)).join("\n") === ["Org|", "---+", "A  |"].join("\n"));
  check("dividers: a '+' divider reads back as one, and draws the same",
    render(blockAt(["Thing|age", "-----+---", "A    |1"], 0)).join("\n") === ["Thing|age", "-----+---", "A    |1"].join("\n"));
  check("dividers: the linter reads past one without ending the table",
    lint(["Thing|age", "-----|---", "A    |1", "-----|---", "B    |2"].join("\n")).nodes
      .filter((n) => n.kind === 0 && n.parent.name === "Thing").map((n) => n.name).join(",") === "A,B");
  const grouped = ["Thing|age", "Zeta |3", "Alpha|5", "-----|---", "Mid  |1", "Beta |2"];
  check("dividers: a sort stays within the group the cursor stands in",
    (() => { const x = blockAt(grouped, 0); sortRows(x, 1, 0); return render(x).join("\n") === ["Thing|age", "Alpha|5", "Zeta |3", "-----+---", "Mid  |1", "Beta |2"].join("\n"); })());
  check("dividers: Tab steps over a divider to the next row",
    (() => { const x = blockAt(grouped, 0); const t = nextCell(x, 2, 1); return t.row === 4 && t.col === 0; })());
  check("dividers: deleting a divider takes only the divider",
    (() => { const x = blockAt(grouped, 0); deleteRow(x, 3, 0); return render(x).length === 5 && !render(x).some((l) => l.startsWith("-")); })());
  check("dividers: tablesOf says which rows a divider stands before",
    tablesOf(["Thing|age", "-----|---", "A    |1", "-----|---", "B    |2"])[0].breaks.join(",") === "0,1");
  check("dividers: updateTable keeps them before the same rows",
    (() => {
      const lines = ["Thing|age", "A    |1", "-----|---", "B    |2"];
      const u = updateTable(lines, "Thing", ["Thing", "age"], [["A", "1"], ["B", "2"], ["C", "3"]]);
      return u.block.join("\n") === ["Thing|age", "A    |1", "-----+---", "B    |2", "C    |3"].join("\n");
    })());
}

// --- blockAt agrees with the linter on where a table ends -----------------------
{
  const lines = ["    Thing|age", "    A    |1", "Other|x", "B    |2"];
  const first = blockAt(lines, 1), second = blockAt(lines, 2);
  check("blockAt: a row shallower than the header opens a table of its own, as the linter reads it",
    first.start === 0 && first.end === 1 && first.indent === "    "
    && second.start === 2 && second.end === 3 && second.indent === "");
}

const doc = [
  "Otter",                              // 0
  "    name   | size | colour",         // 1  the header: it stands first
  "    Ollie  | 5    | brown",          // 2
  "    Pebble | 3    | grey",           // 3
  "",                                   // 4
  "    | gegeg",                        // 5
];
const fresh = () => blockAt(doc, 2);

// ---------------------------------------------------------------------------
// blockAt, widthsOf, render, cellStart, colAt
// ---------------------------------------------------------------------------
{
  const block = fresh();
  check("blockAt: finds the run of pipe rows", block.start === 1 && block.end === 3);
  check("blockAt: keeps the indent", block.indent === "    ");
  check("blockAt: the header is the row that stands first", headerIndex(block) === 0);
  check("blockAt: reads the cells", block.rows[1].cells.join(",") === "Ollie,5,brown");
  check("blockAt: a non-pipe line is no block", blockAt(doc, 0) === null && blockAt(doc, 4) === null);
  const ruled = blockAt(["name|size", "----|----", "Ollie|5"], 0);
  check("blockAt: a divider is kept, and drawn to its columns",
    ruled.rows[1].sep === true && render(ruled).join("/") === "name |size/-----+----/Ollie|5");
  check("blockAt: a row with an empty name cell is a row like any other",
    blockAt(doc, 5).start === 5 && blockAt(doc, 5).end === 5
    && blockAt(doc, 5).rows[0].cells.join(",") === ",gegeg");

  // the pipe divides, so a row ends at its last written cell — and a row
  // with nothing in its name cell opens with that cell's own spaces, which
  // is what keeps the columns under it lined up
  const ragged = blockAt(["Otter |size|colour", "Ollie |5", "      |3   |grey"], 0);
  check("render: a row that stops short keeps the dividers it stops before",
    render(ragged)[1] === "Ollie|5   |");
  check("render: an empty name cell is drawn as the spaces of its column",
    render(ragged)[2] === "     |3   |grey");

  check("isSeparator: dashes crossed by '+', and the older pipe form; a lone dash, dashes alone and '- +' are no divider",
    isSeparator("---+---") && isSeparator("---+") && isSeparator("-+-") && isSeparator("--- + ---")
    && isSeparator("-----|---") && isSeparator("---|")
    && !isSeparator("-") && !isSeparator("---") && !isSeparator("- +") && !isSeparator("+"));

  check("widthsOf: widest cell per column", widthsOf(block).join(",") === "6,4,6");
  check("render: redraws aligned (no gutters)", render(block)[1] === "    Ollie |5   |brown");
  check("cellStart: column offsets on the aligned line", cellStart(block, 0) === 4 && cellStart(block, 1) === 11 && cellStart(block, 2) === 16);
  check("colAt: the cell under a character", colAt(doc[2], 7) === 0 && colAt(doc[2], 16) === 1 && colAt(doc[2], 2) === 0);
}

// ---------------------------------------------------------------------------
// navigation: nextCell / prevCell / nextRow
// ---------------------------------------------------------------------------
{
  let b = fresh();
  check("nextCell: moves along the row", JSON.stringify(nextCell(b, 1, 0)) === '{"row":1,"col":1}');
  check("nextCell: wraps to the next data row", JSON.stringify(nextCell(b, 1, 2)) === '{"row":2,"col":0}');
  check("nextCell: leaves the header for the first row", JSON.stringify(nextCell(b, 0, 2)) === '{"row":1,"col":0}');
  const t = nextCell(b, 2, 2);
  check("nextCell: at the last field a new row is appended", t.row === 3 && t.col === 0 && b.rows.length === 4 && b.rows[3].cells.length === 0);

  b = fresh();
  check("prevCell: moves back along the row", JSON.stringify(prevCell(b, 1, 2)) === '{"row":1,"col":1}');
  check("prevCell: wraps to the row above", JSON.stringify(prevCell(b, 1, 0)) === '{"row":0,"col":2}');
  check("prevCell: stops at the first field", JSON.stringify(prevCell(b, 0, 0)) === '{"row":0,"col":0}');

  b = fresh();
  check("nextRow: same column, next data row", JSON.stringify(nextRow(b, 1, 1)) === '{"row":2,"col":1}');
  const r = nextRow(b, 2, 1);
  check("nextRow: appends a row at the bottom", r.row === 3 && r.col === 1 && b.rows.length === 4);
}

// ---------------------------------------------------------------------------
// column surgery: move / insert / delete
// ---------------------------------------------------------------------------
{
  let b = fresh();
  const t = moveColumn(b, 1, 1, 1);
  check("moveColumn: swaps the column in every row, header included",
    t.col === 2 && b.rows[0].cells.join(",") === "name,colour,size" && b.rows[1].cells.join(",") === "Ollie,brown,5");
  check("moveColumn: refuses to fall off the edge", moveColumn(fresh(), 1, 2, 1) === null && moveColumn(fresh(), 1, 0, -1) === null);

  b = fresh();
  const right = insertColumn(b, 1, 1);
  check("insertColumn: an empty column to the right of the cursor's, where the cursor then waits",
    b.rows[0].cells.join(",") === "name,size,,colour" && b.rows[1].cells.join(",") === "Ollie,5,,brown"
    && right.row === 1 && right.col === 2);
  b = fresh();
  const last = insertColumn(b, 0, 2);
  check("insertColumn: on the last column, a new last column — and on the header, its name is what is typed next",
    b.rows[0].cells.join(",") === "name,size,colour," && last.row === 0 && last.col === 3);
  {
    const lines = ["Order|price|region", "Acme |100  |North", "-----+-----+------", "Bolt |40   |South"];
    const block = blockAt(lines, 1);
    insertColumn(block, 1, 1);
    check("insertColumn: drawn, the dividers are crossed for the new column too",
      render(block).join("/") === "Order|price| |region/Acme |100  | |North/-----+-----+-+------/Bolt |40   | |South");
    const end = blockAt(lines, 1);
    insertColumn(end, 1, 2);
    check("insertColumn: drawn, a new last column is the divider that opens it",
      render(end).join("/") === "Order|price|region|/Acme |100  |North |/-----+-----+------+/Bolt |40   |South |");
  }
  {
    const wide = () => blockAt(["Order|price|qty|region", "Acme|100|2|North", "Bolt|40|5|South"], 1);
    const span = { anchor: { row: 1, col: 1 }, active: { row: 1, col: 2 } };
    const one = wide(), two = wide();
    const after = insertColumns(one, span, true);
    check("insertColumns: to the right of a selection, as many as it covers",
      one.rows[0].cells.join(",") === "Order,price,qty,,,region" && one.rows[1].cells.join(",") === "Acme,100,2,,,North" && after.col === 3);
    const before = insertColumns(two, span);
    check("insertColumns: to its left, as a spreadsheet's insert",
      two.rows[0].cells.join(",") === "Order,,,price,qty,region" && before.col === 1);
    const named = wide();
    insertColumns(named, { anchor: { row: 1, col: 0 }, active: { row: 1, col: 0 } }, true);
    check("insertColumns: from the name column, just after it", named.rows[0].cells.join(",") === "Order,,price,qty,region");
  }

  b = fresh();
  deleteColumn(b, 1, 1);
  check("deleteColumn: kills the cursor's column",
    b.rows[0].cells.join(",") === "name,colour" && b.rows[2].cells.join(",") === "Pebble,grey");

  // the first column names the Concept and its Examples — no attribute to
  // delete or copy, and nothing is inserted in front of it. It moves only by
  // trading places with the second, which then names the Concept and the rows
  const same = (x) => x.rows.map((r) => r.cells.join(",")).join("/") === fresh().rows.map((r) => r.cells.join(",")).join("/");
  b = fresh();
  check("name column: deleteColumn refuses it and changes nothing", deleteColumn(b, 1, 0) === null && same(b));
  const grid = (x) => x.rows.map((r) => (r.sep ? "-" : r.cells.join(","))).join("/");
  const people = () => ({ indent: "", rows: [{ sep: false, cells: ["Person", "city", "age"] }, { sep: false, cells: ["Ann", "Rome", "30"] }, { sep: true, cells: [] }, { sep: false, cells: ["Bob", "Paris", "40"] }] });
  b = people();
  const toLeft = moveColumn(b, 1, 1, -1);
  check("name column: Alt+Left on the second column trades the two, each header cell cased for what it now is",
    toLeft && toLeft.col === 0 && toLeft.row === 1 && grid(b) === "City,person,age/Rome,Ann,30/-/Paris,Bob,40");
  b = people();
  const toRight = moveColumn(b, 2, 0, 1);
  check("name column: Alt+Right on the first column trades them too, and the cursor goes with it",
    toRight && toRight.col === 1 && grid(b) === "City,person,age/Rome,Ann,30/-/Paris,Bob,40");
  b = people();
  const spanned = moveColumns(b, { anchor: { row: 1, col: 1 }, active: { row: 1, col: 1 } }, -1);
  check("name column: a selected cell of the second column trades the same way, and stays selected",
    spanned && spanned.col === 0 && spanned.range.anchor.col === 0 && grid(b) === "City,person,age/Rome,Ann,30/-/Paris,Bob,40");
  b = people();
  check("name column: a selection of more than one column never takes the first along",
    moveColumns(b, { anchor: { row: 1, col: 1 }, active: { row: 1, col: 2 } }, -1) === null && grid(b) === grid(people()));
  const refused = (rows) => { const x = { indent: "", rows: rows.map((cells) => ({ sep: false, cells })) }; const r = moveColumn(x, 1, 0, 1); return r && r.refused ? r.refused : null; };
  check("name column: no trade with a parent column, a formula, or the '...' column — each says why",
    /parent column/.test(refused([["Place", "city", "parent (place)"], ["Rome", "x", ""]]))
    && /header cell has a formula/.test(refused([["Order", "vat =@price*0.2"], ["A", "2"]]))
    && /header cell has a formula/.test(refused([["Sales =rows()", "region"], ["A", "x"]]))
    && /a cell has a formula/.test(refused([["Order", "vat"], ["A", "2 =1+1"]]))
    && /a cell has a formula/.test(refused([["Order", "vat"], ["Margin =@a-@b", "2"]]))
    && /'\.\.\.' column/.test(refused([["Order", "..."], ["A", "later"]])));
  b = fresh();
  check("name column: copyColumn refuses it", copyColumn(b, 1, 0, 1) === null && same(b));
  b = fresh();
  const ins = insertColumn(b, 1, 0);
  check("name column: insertColumn puts the new column just after it",
    ins.col === 1 && b.rows[0].cells.join(",") === "name,,size,colour");
}

// ---------------------------------------------------------------------------
// row surgery: move / insert / delete
// ---------------------------------------------------------------------------
{
  let b = fresh();
  const t = moveRow(b, 2, 0, -1);
  check("moveRow: carries the row over its neighbour", t.row === 1 && b.rows[1].cells[0] === "Pebble" && b.rows[2].cells[0] === "Ollie");
  check("moveRow: refuses to leave the block", moveRow(fresh(), 0, 0, -1) === null);

  b = fresh();
  const below = insertRow(b, 1, 1);
  check("insertRow: an empty row below the cursor's, where the cursor then waits",
    b.rows.length === 4 && b.rows[1].cells[0] === "Ollie" && b.rows[2].cells.length === 0 && below.row === 2 && below.col === 0);
  b = fresh();
  const underHeader = insertRow(b, 0, 0);
  check("insertRow: on the header, the first row under it — the header stays first",
    headerIndex(b) === 0 && b.rows[0].cells[0] === "name" && b.rows[1].cells.length === 0 && underHeader.row === 1);
  // over a selection of rows: as many, below the last of them (Alt+Shift+↓),
  // or above the first (a spreadsheet's Ctrl+Plus)
  b = fresh();
  const span = { anchor: { row: 1, col: 0 }, active: { row: 2, col: 0 } };
  const under = insertRows(b, span, true);
  check("insertRows: below a selection, as many rows as it covers",
    b.rows.length === 5 && under.row === 3 && b.rows[3].cells.length === 0 && b.rows[4].cells.length === 0 && b.rows[2].cells[0] === "Pebble");
  b = fresh();
  const over = insertRows(b, span);
  check("insertRows: above it, as a spreadsheet's insert",
    b.rows.length === 5 && over.row === 1 && b.rows[1].cells.length === 0 && b.rows[3].cells[0] === "Ollie");

  b = fresh();
  deleteRow(b, 1, 0);
  check("deleteRow: kills the cursor's row", b.rows.length === 2 && b.rows[1].cells[0] === "Pebble");
}

// ---------------------------------------------------------------------------
// sortRows: the data rows around the cursor, the header standing first
// ---------------------------------------------------------------------------
{
  // several columns selected: by each, left to right
  const orders = ["Order|region|price", "A|US|30", "B|EU|20", "C|US|10", "D|EU|", "E|EU|5"];
  const span = { anchor: { row: 1, col: 1 }, active: { row: 1, col: 2 } };
  const names = (x) => x.rows.slice(1).map((r) => r.cells[0].trim()).join("");
  let m = blockAt(orders, 0);
  const first = sortRows(m, 1, 2, span);
  check("sortRows: several columns sort by each, left to right, numbers as numbers and a blank last in its group",
    names(m) === "EBDCA" && JSON.stringify(first.sorted) === JSON.stringify(["region", "price"]) && first.descending === false, [names(m), first]);
  const again = sortRows(m, 1, 2, span);
  check("sortRows: pressed again it turns every column round, blanks still last",
    names(m) === "ACBED" && again.descending === true, [names(m), again]);
  m = blockAt(orders, 0);
  check("sortRows: one column says which it sorted by", JSON.stringify(sortRows(m, 1, 2).sorted) === JSON.stringify(["price"]) && names(m) === "ECBAD", names(m));
  m = blockAt(orders, 0);
  check("sortRows: a selection inside one column is that column", names((sortRows(m, 1, 1, { anchor: { row: 1, col: 1 }, active: { row: 3, col: 1 } }), m)) === "BDEAC", names(m));
}
{
  const money = [
    "    name | basket size",
    "    Bolt | $3,100",
    "    Acme | $1,200",
    "    Kite | $780",
  ];
  let b = blockAt(money, 1);
  sortRows(b, 1, 1);
  check("sortRows: numeric when every key reads as a number ($ and , ignored)",
    b.rows.slice(1).map((r) => r.cells[0]).join(",") === "Kite,Acme,Bolt");
  check("sortRows: the header keeps its place", b.rows[0].cells[0] === "name");

  b = blockAt(money, 1);
  sortRows(b, 1, 0);
  check("sortRows: alphabetic otherwise", b.rows.slice(1).map((r) => r.cells[0]).join(",") === "Acme,Bolt,Kite");
  b = blockAt(money, 1);
  check("sortRows: pressed on the header it sorts the rows by that column, the header kept first",
    sortRows(b, 0, 0) !== null && b.rows[0].cells[0] === "name"
    && b.rows.slice(1).map((r) => r.cells[0]).join(",") === "Acme,Bolt,Kite");
  b = blockAt(money, 1);
  sortRows(b, 1, 0);
  sortRows(b, 1, 0);
  check("sortRows: pressed again on a sorted run it sorts the other way round",
    b.rows.slice(1).map((r) => r.cells[0]).join(",") === "Kite,Bolt,Acme");
  const gappy = blockAt(["T|n", "a|10", "b|", "c|9", "d|100"], 0);
  sortRows(gappy, 1, 1);
  check("sortRows: a blank cell goes last and the rest still sort as numbers",
    gappy.rows.slice(1).map((r) => r.cells[1] || "").join(",") === "9,10,100,");
}

// ---------------------------------------------------------------------------
// fromRegion: delimited lines become a table, header lowercased
// ---------------------------------------------------------------------------
{
  const csv = fromRegion(["    Name,Size", "    Ollie,5", "    Pebble,3"]);
  check("fromRegion: CSV becomes a table, the first cell (the Concept) kept, the rest lowercased",
    csv[0] === "    Name  |size" && csv[1] === "    Ollie |5" && csv[2] === "    Pebble|3");
  const tsv = fromRegion(["a\tb", "1\t2"]);
  check("fromRegion: tabs win over commas", tsv[0] === "a|b");
  const spaced = fromRegion(["name  size", "Ollie  5"]);
  check("fromRegion: multi-space columns as a last resort", spaced[1] === "Ollie|5");
  check("fromRegion: nothing from blank lines", fromRegion(["   ", ""]) === null);
}

// ---------------------------------------------------------------------------
// derivations: `10 =@price+10` — the value first, its Python after it
// ---------------------------------------------------------------------------
{
  check("splitCell: value and derivation part at the ' ='",
    JSON.stringify(splitCell("10 =@price+10")) === '{"value":"10","eq":3,"op":"="}'
    && splitCell("=@price*2").value === "" && splitCell("=@price*2").eq === 0
    && splitCell("plain text").eq === -1 && splitCell("plain text").op === null);
  check("splitCell: a comparison is text, so a value holding one is that value",
    splitCell("25 >=18").eq === -1 && splitCell("90 <=@price*1.5").eq === -1 && splitCell("a=b").eq === -1);
  check("splitCell: scans left to right, so an in-derivation '==' never splits",
    JSON.stringify(splitCell("10 =(1 if @price == 3 else 0)")) === '{"value":"10","eq":3,"op":"="}');
  check("splitConstraint: an attribute's rule opens at its '=', and holds everything after it",
    (() => { const c = splitConstraint('status ="active"'); return c.value === "status" && c.eq === 7 && c.op === "==" && c.formula === '"active"'; })()
    && splitConstraint("cap =@price*1.5").formula === "@price*1.5"
    && splitConstraint("plain term").op === null);
  check("splitConstraint: a comparison is no rule — it stays a plain term",
    splitConstraint("age >=18").eq === -1 && splitConstraint("cap <=@price*1.5").eq === -1
    && splitConstraint("wind speed > none noted").eq === -1 && splitConstraint("150 <= 200").eq === -1);
  check("splitConstraint: one rule, however much follows its '='",
    (() => {
      const c = splitConstraint("v =@price if @x >= 3 else 0");
      const d = splitConstraint('status =("a <= b", "sent")');
      return c.constraints.length === 1 && c.formula === "@price if @x >= 3 else 0"
        && d.constraints.length === 1 && d.formula === '("a <= b", "sent")';
    })());
  check("splitConstraint: whatever follows the '=' is the rule, Python or not — it fails when calculated",
    splitConstraint("note = some words").formula === "some words" && splitConstraint("v =@price*(2").formula === "@price*(2"
    && splitConstraint("status =`active`").formula === "`active`");
  check("splitConstraint: an '=' with nothing after it is no rule, and one inside a word none either",
    splitConstraint("vat =").eq === -1 && splitConstraint("vat = ").eq === -1 && splitConstraint("a=b").eq === -1);
  check("splitConstraint: '==' is no escape on a declaration — the rule opens at the first '='",
    splitConstraint("size ==4").formula === "=4" && splitConstraint("size ==4").value === "size");
  check("valueType: dates, numbers, text",
    valueType("2025-01-01") === "date" && valueType("$1,200") === "number" && valueType("hello") === "text");

  check("splitCell: a value's derivation opens at its '='", splitCell("4 =2*2").eq === 2);

  // there is no escape for an '=': one at the start or after a space opens the
  // formula, a second one included; one inside a word is itself
  check("splitCell: a doubled '=' opens a formula like any other",
    splitCell("a == b").eq === 2 && splitCell("a == b").value === "a" && splitCell("==x").eq === 0
    && splitCell("a==b").eq === -1);
  check("splitCell: an '=' between a pair of backticks is text, so syntax can be shown as it is written",
    splitCell("`20 =@price*0.2`").eq === -1 && splitCell("`vat =@price*0.2` on a header").eq === -1
    && splitCell("`a = b` =f()").eq === 8 && splitCell("`a = b` =f()").value === "`a = b`");
  check("splitCell: a backtick with none after it to close it keeps nothing as text",
    splitCell("it`s =1+1").eq === 5);
  check("splitConstraint: an '=' between backticks opens no rule either",
    splitConstraint("note `a = b`").eq === -1 && splitConstraint("vat `x` =@p").formula === "@p");
  check("writtenValue: an '=' between backticks needs nothing, so it is left as written",
    writtenValue("`a = b` and c = d") === "`a = b` and c ≡ d");
  check("writtenValue: each '=' that would open a formula is written '≡', and nothing else changes",
    INERT_EQUALS === "≡" && writtenValue("a = b") === "a ≡ b" && writtenValue("=evil()") === "≡evil()"
    && writtenValue("a == b") === "a ≡= b" && writtenValue("a=b") === "a=b" && writtenValue("a\tb") === "a b"
    && writtenValue("") === "" && writtenValue(null) === "");
  check("writtenValue: nothing it writes opens a formula, and writing it again changes nothing",
    ["a = b", "=x", "x ==y", "p = q = r", "a=b", "  =lead", "none", "= = ="].every((v) =>
      splitCell(writtenValue(v)).eq === -1 && writtenValue(writtenValue(v)) === writtenValue(v)));
  check("inertName: a name that would open a formula is written with '≡', and a colon full-width",
    inertName("=x()") === "≡x()" && inertName("vat =@price") === "vat ≡@price" && inertName("a: b") === "a： b"
    && inertName("age >=18") === "age >=18" && splitCell(inertName("n =evil()")).eq === -1);

  // '=' on a declaration defines; the store spells it '==', its own spelling
  check("splitConstraint: '=' on a declaration is the definition, meaning '==', written as typed",
    (() => {
      const c = splitConstraint("vat =@price*0.2");
      return c.value === "vat" && c.constraints.length === 1 && c.constraints[0].op === "=="
        && c.constraints[0].opText === "=" && c.constraints[0].formula === "@price*0.2";
    })());
  check("splitConstraint: the store's own spelling reads with the store's operator",
    (() => {
      const c = splitConstraint("_ ==@price*0.2", STORED_OPS);
      return c.constraints.map((k) => k.opText).join(" ") === "==" && c.constraints[0].formula === "@price*0.2";
    })());

  // the header as the editor writes it: the Concept's first letter a capital,
  // a column's name lowercase, and nothing else touched
  {
    const header = (cells) => { const b = { indent: "", rows: [{ sep: false, cells: [...cells] }, { sep: false, cells: ["A"] }] }; const changed = caseHeader(b); return { changed, cells: b.rows[0].cells.join("|") }; };
    check("caseHeader: the Concept's first letter capitalised, each column's name lowercased",
      header(["person", "Age", "Unit Price"]).cells === "Person|age|unit price" && header(["person", "Age"]).changed);
    check("caseHeader: only the name changes — a default, a rule, a formula and an alias stay as written",
      header(["currency: eur", "Tax Rate: 0.2", "VAT =@Price*0.2", "Owner (Person)", "parent (person)", "..."]).cells
        === "Currency: eur|tax rate: 0.2|vat =@Price*0.2|owner (Person)|parent (person)|...");
    check("caseHeader: a header already as written changes nothing, and a name with no letter first is left alone",
      !header(["Person", "age", "2026"]).changed && header(["1. trip", "2026", "% Margin"]).cells === "1. trip|2026|% margin");
    check("caseHeader: a letter whose other case is longer is left alone, so the cell never changes length",
      header(["ßtraße", "STRAẞE"]).cells.length === "ßtraße|STRAẞE".length);
    check("casedHeaderLine: the header's text cased where it stands, its spacing kept",
      casedHeaderLine("  person |Age  |Unit Price") === "  Person |age  |unit price"
      && casedHeaderLine("Person|age") === "Person|age");
  }
  {
    const block = blockAt(["Invoice|price|vat", "A      |100  |=@price*0.2", "B      |50   |=@price*0.2"], 0);
    const def = columnDefinition(block, 2);
    defineColumn(block, 1, 2);
    check("defineColumn: the shared derivation moves onto the header as '='",
      def && def.source === "@price*0.2" && block.rows[0].cells[2] === "vat =@price*0.2");
    const prose = blockAt(["Note|text", "A   |=two words", "B   |=two words"], 0);
    check("columnDefinition: a source that would not read as Python on a header is not offered",
      columnDefinition(prose, 1) === null);
  }

  check("formatValue: keeps the $ and thousands commas of the old value",
    formatValue(1500, "$1,000") === "$1,500" && formatValue(20, "") === "20" && formatValue(1.256, "") === "1.256");
  // every computed number carries thousands separators, whatever the old
  // value looked like
  check("formatValue: a computed number always carries thousands separators",
    formatValue(1215.6, "1215.6") === "1,215.6" && formatValue(184540, "") === "184,540"
    && formatValue(-3200.25, "") === "-3,200.25" && formatValue(3628800, "7") === "3,628,800"
    && formatValue(-0.001, "") === "-0.001" && formatValue(999, "") === "999" && formatValue(-0, "") === "0");
  check("formatValue: every digit, with nothing rounded and no scientific notation",
    formatValue(1 / 3, "") === "0.3333333333333333" && formatValue(0.1 + 0.2, "") === "0.30000000000000004"
    && formatValue(1e-7, "") === "0.0000001" && formatValue(1 / 250, "") === "0.004" && formatValue(1e21, "") === "1,000,000,000,000,000,000,000");
  const { formatNumberText, shortNumber } = require("../src/table");
  check("formatNumberText: a number's own text keeps every digit",
    formatNumberText("12345678901234567", "") === "12,345,678,901,234,567" && formatNumberText("0.30000000000000004", "$9") === "$0.30000000000000004"
    && formatNumberText("-1234.5", "") === "-1,234.5" && formatNumberText("-0", "") === "0" && formatNumberText("1".padEnd(5001, "0"), "").length === 5001 + 1666);
  // the rule for what a cell shows, in its order
  for (const [written, shown] of [
    // 1. a whole number: every digit
    ["1,180,591,620,717,411,303,424", null], ["40", null], ["0", null],
    // 2. 15 significant digits take off a double's noise
    ["0.30000000000000004", "0.3"], ["0.7999999999999999", "0.8"], ["13.224999999999998", "13.225"], ["2.9999999999999996", "3"],
    // 3. three decimals or fewer, not counting zeros straight after the point
    ["13.225", null], ["0.004", null], ["0.0000001", null], ["1.5", null], ["1,215.6", null], ["1.0000001", null],
    // 4. a repeating block, once, overlined
    ["0.3333333333333333", "0.3̅"], ["0.6666666666666666", "0.6̅"], ["0.8333333333333334", "0.83̅"],
    ["0.08333333333333333", "0.083̅"], ["0.09090909090909091", "0.0̅9̅"], ["0.037037037037037035", "0.0̅3̅7̅"],
    ["333.3333333333333", "333.3̅"], ["1,000,000.3333333333", "1,000,000.3̅"],
    // 5. anything else: the zeros, three digits, cut, then ...
    ["0.363466035246486", "0.363..."], ["1234.56789", "1,234.567..."], ["0.000123456", "0.000123..."], ["5.0004321", "5.000432..."],
    ["0.14285714285714285", "0.142..."], ["0.1111", "0.111..."], ["0.100000000000001", "0.100..."], ["0.199999999999999", "0.199..."], ["0.6789", "0.678..."],
    // a sign and a $ stay in front
    ["$0.363466", "$0.363..."], ["-0.3333333333333333", "-0.3̅"], ["-1234.56789", "-1,234.567..."],
    // and what is no number is none of its business
    ["abc", null], ["2026-01-31", null], ["0.5%", null], ["", null],
  ]) {
    check(`shortNumber: ${written || "(empty)"} shows ${shown === null ? "as written" : shown}`, shortNumber(written) === shown);
  }

  check("align: pads a derivation's cell like any other, computing nothing",
    (() => {
      const edits = align(["N | a | b", "X | 2 | =@a*2"].join("\n"));
      return edits.some((e) => e.text === "X|2|=@a*2") && !edits.some((e) => /\d =@a\*2/.test(e.text));
    })());

  // a header's rule is not part of its column's name
  const bound = {
    indent: "",
    rows: [
      { sep: false, cells: ["name", "age =(25, 15)", "cap"] },
      { sep: true, cells: [] },
      { sep: false, cells: ["A", "25", "90 <=99"] },
      { sep: false, cells: ["B", "15", ""] },
    ],
  };
  check("tableCtx: a header's rule is not part of the column's name",
    (() => {
      const rows = bound.rows.slice(2);
      const ctx = tableCtx(rows, rows[0], bound.rows[0].cells);
      return ctx.matchColumn("age)").id === 2 && ctx.cell(2) === "25";
    })());
}

// ---------------------------------------------------------------------------
// copyFormulaDown / copyFormulaAcross / referenceNames
// ---------------------------------------------------------------------------
{
  const grid = () => ({
    indent: "",
    rows: [
      { sep: false, cells: ["name", "a", "b", "c"] },
      { sep: true, cells: [] },
      { sep: false, cells: ["R1", "10", "20", "=@a*2"] },
      { sep: false, cells: ["R2", "5", "8", ""] },
    ],
  });
  let b = grid();
  b.rows[3].cells[3] = "7";
  copyFormulaDown(b, 2, 3);
  check("copyFormulaDown: the column's other rows gain the derivation, without a value until it runs",
    b.rows[2].cells[3] === "=@a*2" && b.rows[3].cells[3] === "=@a*2");

  b = grid();
  copyFormulaAcross(b, 2, 3);
  check("copyFormulaAcross: the row's other cells gain the derivation alone (name column spared)",
    b.rows[2].cells[0] === "R1" && b.rows[2].cells[1] === "=@a*2" && b.rows[2].cells[2] === "=@a*2" && b.rows[2].cells[3] === "=@a*2");
  check("copyFormulaAcross: a cell without a formula copies nothing",
    copyFormulaAcross(grid(), 3, 3) === null);

  const names = referenceNames(grid());
  check("referenceNames: columns (header, minus name) then rows (first column)",
    names.columns.join(",") === "a,b,c" && names.rows.join(",") === "R1,R2");
}

// ---------------------------------------------------------------------------
// no alignment: every column is drawn left
// ---------------------------------------------------------------------------
{
  const written = [
    "default|left|right|centre",
    "---|---|---|---",
    "1|1|1|1",
    "2|2|2|2",
  ];
  const b = blockAt(written, 0);
  const drawn = render(b);
  check("no alignment: every column is padded on its right",
    drawn[2] === "1      |1   |1    |1");
  check("no alignment: a divider is dashes alone, to its columns' widths",
    drawn.length === 4 && drawn[0] === "default|left|right|centre" && drawn[1] === "-------+----+-----+------");

  // the formatter must not churn: drawing an aligned table again changes
  // nothing, or every save would rewrite the file
  check("alignment: rendering is idempotent",
    render(blockAt(drawn, 0)).join("\n") === drawn.join("\n"));

  check("cellStart: a cell starts at its column's own edge",
    cellStart(b, 2) === "default|left|".length);

  // and the model cannot tell: every reader trims its cells
  check("alignment: the padding is presentation — the cells read the same",
    cells(drawn[2]).map((c) => c.text).join(",") === "1,1,1,1");
}

// ---------------------------------------------------------------------------
// the table with no attributes: nothing to divide, so the pipe closes the row
// ---------------------------------------------------------------------------
// A Concept with no attributes has one column of names and no pair of cells
// to put a divider between. Drawn as a pure divider it would carry no pipe
// at all, and the next reader would see plain outline lines — so there, and
// only there, the pipe closes the row.
{
  const tree = [
    "Org Structure|",
    "Department A|",
    "Team 1|",
    "Alice|",
    "Charlie|",
  ];
  const b = blockAt(tree, 0);
  check("one column: the closing pipe reads as the empty last cell it looks like",
    cells("Alice|").map((c) => c.text).join(",") === "Alice," && b.rows[3].cells[0] === "Alice");
  const drawn = render(b);
  check("one column: every row is drawn closed, so the table stays a table",
    drawn.every((l) => l.endsWith("|")) && blockAt(drawn, 0).rows.length === 5);
  check("one column: the closing pipes line up past the longest name",
    drawn[0] === "Org Structure|" && drawn[4] === "Charlie      |");
  check("one column: drawing it again changes nothing",
    render(blockAt(drawn, 0)).join("\n") === drawn.join("\n"));

  // a block built with one cell to the row — a one-column CSV folded back,
  // free text flipped over — is where the closing pipe is first written
  const built = render({ indent: "", rows: [{ sep: false, cells: ["Person"] }, { sep: false, cells: ["John"] }] });
  check("one column: a block built with a single cell per row draws closed",
    built.join("\n") === "Person|\nJohn  |");

  // with attributes there are dividers enough: a row ends at its last
  // written cell, and the padding past it is trailing whitespace
  const withAttr = render(blockAt(["Otter |size", "Ollie |5", "Pebble|"], 0));
  check("with attributes: a row ends at its last written cell",
    withAttr.join("\n") === "Otter |size\nOllie |5\nPebble|");
}

// ---------------------------------------------------------------------------
// copying and cutting the text itself: copyCell / moveCell / copyRow / copyColumn
// ---------------------------------------------------------------------------
{
  const grid = () => ({
    indent: "",
    rows: [
      { sep: false, cells: ["Order", "price", "note"] },
      { sep: true, cells: [] },
      { sep: false, cells: ["R1", "10 =@price", "keep"] },
      { sep: false, cells: ["R2", "5", ""] },
    ],
  });

  // the cell, in each of the four directions — formula and all
  let b = grid();
  let at = copyCell(b, 2, 1, 1, 0);
  check("copyCell: down writes the neighbour and takes the cursor with it",
    b.rows[3].cells[1] === "10 =@price" && b.rows[2].cells[1] === "10 =@price"
    && at.row === 3 && at.col === 1);
  b = grid();
  at = copyCell(b, 3, 1, -1, 0);
  check("copyCell: up copies the other way", b.rows[2].cells[1] === "5" && at.row === 2);
  b = grid();
  copyCell(b, 2, 1, 0, 1);
  check("copyCell: right copies across the row", b.rows[2].cells[2] === "10 =@price");
  b = grid();
  copyCell(b, 2, 2, 0, -1);
  check("copyCell: left copies back, name column included",
    b.rows[2].cells[1] === "keep");

  // the separator is skipped, as TAB and RET skip it
  b = grid();
  copyCell(b, 2, 0, -1, 0);
  check("copyCell: a vertical step skips the separator and lands on the header",
    b.rows[0].cells[0] === "R1");

  // down past the last row grows the table; up past the first does not
  b = grid();
  at = copyCell(b, 3, 1, 1, 0);
  check("copyCell: down past the last row appends one, as TAB does",
    b.rows.length === 5 && b.rows[4].cells[1] === "5" && at.row === 4);
  check("copyCell: up from the top row has nowhere to go",
    copyCell(grid(), 0, 1, -1, 0) === null);
  check("copyCell: sideways never grows the table — a column needs a name",
    copyCell(grid(), 2, 2, 0, 1) === null && copyCell(grid(), 2, 0, 0, -1) === null);

  // the cut leaves the cell empty behind it
  b = grid();
  at = moveCell(b, 2, 1, 0, 1);
  check("moveCell: the value arrives and the cell it left is empty",
    b.rows[2].cells[2] === "10 =@price" && b.rows[2].cells[1] === "" && at.col === 2);

  // the whole row
  b = grid();
  at = copyRow(b, 2, 1, 1);
  check("copyRow: down duplicates the row beneath it, cursor on the copy",
    b.rows.length === 5 && b.rows[3].cells.join("|") === "R1|10 =@price|keep"
    && b.rows[2].cells.join("|") === "R1|10 =@price|keep" && at.row === 3 && at.col === 1);
  b = grid();
  at = copyRow(b, 3, 0, -1);
  check("copyRow: up duplicates it above, and the original follows down",
    b.rows[3].cells[0] === "R2" && b.rows[4].cells[0] === "R2" && at.row === 3);
  check("copyRow: the header is not a row to duplicate",
    copyRow(grid(), 0, 0, 1) === null && copyRow(grid(), 1, 0, 1) === null);

  // the whole column, header and all
  b = grid();
  at = copyColumn(b, 2, 1, 1);
  check("copyColumn: right duplicates header and every value, cursor on the copy",
    b.rows[0].cells.join("|") === "Order|price|price|note"
    && b.rows[2].cells.join("|") === "R1|10 =@price|10 =@price|keep"
    && at.col === 2);
  b = grid();
  at = copyColumn(b, 2, 2, -1);
  check("copyColumn: left duplicates it before the original",
    b.rows[0].cells.join("|") === "Order|price|note|note" && at.col === 2);
}

// ---------------------------------------------------------------------------
// tablesOf / updateTable
// ---------------------------------------------------------------------------
{
  const sheet = [
    "Order|country",
    "Acme |France",
    "Bolt |Germany",
    "",
    "Refund (Return)|reason",
    "R1             |Damaged",
    "",
    "Organisation|full name",
  ];
  const ts = tablesOf(sheet);
  check("tablesOf: names each table by its first header cell (the Concept)",
    ts.length === 2 && ts[0].name === "Order" && ts[1].name === "Refund");
  check("tablesOf: grid is header plus data rows",
    ts[0].header.join(",") === "Order,country" && ts[0].rows[1].join(",") === "Bolt,Germany");
  check("tablesOf: an assumed lone header is skipped (still being typed)",
    !ts.some((t) => t.name === "Organisation"));
  // the file's name is no Concept, so it names no table either
  check("tablesOf: a top-level table whose first cell names no Concept has no name, and is left out",
    tablesOf(["name|size", "Solo|1"]).length === 0);
  check("tablesOf: one under a line takes that line's name",
    (tablesOf(["Shop", "    name|size", "    Solo|1"])[0] || {}).name === "Shop");

  check("cleanName: strips markers, values and aliases",
    cleanName("Refund (Return)") === "Refund" && cleanName("- Acme: x") === "Acme");

  const u = updateTable(sheet, "Order", ["Order", "country", "currency"], [["Acme", "France", "EUR"]]);
  check("updateTable: replaces the Concept's block in place",
    u.changed && u.from === 0 && u.to === 2
    && u.block[0] === "Order|country|currency"
    && u.block[1] === "Acme |France |EUR");
  const same = updateTable(sheet, "Refund", ["Refund (Return)", "reason"], [["R1", "Damaged"]]);
  check("updateTable: an identical grid changes nothing", same.changed === false);
  const folded = updateTable(sheet, "ORDER", ["Order", "country", "currency"], [["Acme", "France", "EUR"]]);
  check("updateTable: the Concept name matches in any case",
    folded !== null && folded.from === 0 && folded.to === 2);
  const lone = updateTable(sheet, "Organisation", ["Organisation", "full name"], [["1", "Acme Ltd"]]);
  check("updateTable: completes an assumed lone header",
    lone.changed && lone.from === 7 && lone.to === 7 && lone.block.length === 2);
  const ins = updateTable(["Person"], "Person", ["Person"], [["John"]]);
  check("updateTable: inserts a merge-form grid beneath a table-less Concept",
    ins.changed && ins.to < ins.from && ins.from === 1
    && ins.block.length === 2 && ins.block[0] === "    Person|" && ins.block[1] === "    John  |");
  check("updateTable: an unknown Concept is null",
    updateTable(["Order"], "Ghost", ["a"], []) === null);
}

// ---------------------------------------------------------------------------
// align: every table redrawn, 1-based lines
// ---------------------------------------------------------------------------
{
  const messy = ["Otter", "    name | size", "    Ollie | 5"].join("\n");
  const edits = align(messy);
  check("align: still pads, redraws, and reports 1-based lines",
    edits.length === 2 && edits[0].line === 2 && edits[0].text === "    name |size"
    && edits[1].text === "    Ollie|5");
  const ruled = ["Otter", "    name|size", "    ----|----", "    Ollie|5"].join("\n");
  const ruledEdits = align(ruled);
  check("align: a divider is redrawn to its columns, line for line",
    ruledEdits.length === 2 && ruledEdits[0].line === 2 && ruledEdits[0].text === "    name |size"
    && ruledEdits[1].line === 3 && ruledEdits[1].text === "    -----+----");
}

// ---------------------------------------------------------------------------
// no width cookie: a column is as wide as its widest cell, and one row of a
// table is one line of the file
// ---------------------------------------------------------------------------
// Between 1.8 and 1.12 a header cell could carry `<N>` to cap its column,
// and longer cells wrapped onto continuation rows. Both are gone: `<10>` is
// part of a column's name like any other characters, and nothing splits a
// cell across two lines. Since comparisons stopped being rules, `<24` is part
// of the name too.
{
  check("splitConstraint: 'desc <24' and 'desc <24>' are names, with no rule in them",
    splitConstraint("desc <24").eq === -1 && splitConstraint("desc <24>").eq === -1);

  const src = [
    "Note",
    "    name|d <10>|qty",
    "    A   |a rather long note|3",
    "    B   |short|4",
  ];
  const block = blockAt(src, 3);
  check("no cookie: '<10>' caps nothing — the column holds its widest cell whole",
    JSON.stringify(widthsOf(block)) === "[4,18,3]");
  const drawn = render(block);
  check("no wrapping: one row, one line, the long cell drawn whole",
    drawn.length === 3
    && drawn[1] === "    A   |a rather long note|3"
    && drawn[2] === "    B   |short             |4");
  check("no wrapping: drawing it again changes nothing",
    render(blockAt(drawn, 1)).join("\n") === drawn.join("\n"));

  const grids = tablesOf(["Note", ...drawn]);
  check("tablesOf: every row answers on its own line",
    grids.length === 1
    && JSON.stringify(grids[0].rows) === JSON.stringify([["A", "a rather long note", "3"], ["B", "short", "4"]])
    && JSON.stringify(grids[0].rowLines) === "[3,4]");

}

// ---------------------------------------------------------------------------
// a pipe in a value: a colon before the first pipe keeps a line a line
// ---------------------------------------------------------------------------
{
  check("isRowText: 'name: value' with a pipe in the value is not a row",
    !isRowText("    rule: a | b") && !isRowText("- Ann: x|y"));
  check("isRowText: behind a capitalised name the colon states the Concept's default, and the pipe divides — a header",
    isRowText("Reload: Ctrl+K|T") && isRowText("    Currency (Money): EUR|symbol"));
  check("isRowText: rows keep their colons after the first divider",
    isRowText("Otter|size") && isRowText("|12:30") && isRowText("Ollie|http://x.org|5"));
  const lines = ["Otter|size", "Ollie|5", "    note: a | b", "Pebble|3"];
  const block = blockAt(lines, 0);
  check("blockAt: a value line holding a pipe ends the table",
    block && block.start === 0 && block.end === 1 && blockAt(lines, 2) === null);
}

// ---------------------------------------------------------------------------
// a pipe inside a cell's Python is the Python's, in any cell — not only the
// first — while the Python is open in a bracket or a string
// ---------------------------------------------------------------------------
{
  const texts = (line) => cells(line).map((c) => c.text);
  check("cells: a pipe inside a later cell's string is the Python's",
    texts('A|=len("a|b")|=@x').join(" ¶ ") === 'A ¶ =len("a|b") ¶ =@x');
  check("cells: ... and inside its brackets, the value in front of it kept",
    texts("A|3 =(@a | @b)|x").join(" ¶ ") === "A ¶ 3 =(@a | @b) ¶ x");
  check("cells: a closed derivation running to the line's end keeps its pipes",
    texts('A|1|=",".join(["x|y"])').join(" ¶ ") === 'A ¶ 1 ¶ =",".join(["x|y"])');
  check("cells: an escaped quote does not close the string, so the pipe after it is still the Python's",
    texts('A|=len("a\\"|b")|=@x').join(" ¶ ") === 'A ¶ =len("a\\"|b") ¶ =@x');
  check("cells: a derivation still open reads every pipe as a divider (the row stays a row)",
    texts("A|=f(@a|b|c").join(" ¶ ") === "A ¶ =f(@a ¶ b ¶ c");
  check("cells: a pipe outside the brackets still divides, and a plain cell is untouched",
    texts("A|=a() | b()|it's|x").join(" ¶ ") === "A ¶ =a() ¶ b() ¶ it's ¶ x");
  const parsed = lint(["Box|n|label", 'A  |1|=",".join(["x|y"])'].join("\n"));
  check("lint: a row holding a pipe in its Python parses with no extra cell",
    parsed.errors.length === 0);
}

// ---------------------------------------------------------------------------
// a calculated column: one derivation shared by every row moves to the
// header as `=`, and each cell keeps its value alone
// ---------------------------------------------------------------------------
{
  const { columnDefinition, defineColumn } = require("../src/table");
  const grid = (...lines) => blockAt(lines, 0);
  const rowsOf = (b) => b.rows.map((r) => r.cells.join("|")).join(" / ");
  const b = grid("Invoice|price|vat           |net", "A      |100  |20 =@price*0.2|=@price-1", "B      |50   |=@price*0.2   |", "C      |10   |              |=@price-1");
  const def = columnDefinition(b, 2);
  check("define column: offered when every row derives the column alike (empty cells allowed)",
    def && def.source === "@price*0.2" && def.name === "vat" && columnDefinition(b, 3).source === "@price-1");
  defineColumn(b, 1, 2);
  check("define column: the derivation moves to the header as =, each cell keeps its value",
    rowsOf(b) === "Invoice|price|vat =@price*0.2|net / A|100|20|=@price-1 / B|50|| / C|10||=@price-1");
  check("define column: not once the header defines it already", columnDefinition(b, 2) === null);
  check("define column: not when two rows derive it differently, or a row typed its own value",
    columnDefinition(grid("T|a|b", "x|1 =f()|", "y|2 =g()|"), 1) === null
    && columnDefinition(grid("T|a", "x|=f()", "y|7"), 1) === null);
  check("define column: never the name column, nor a column with no derivation, nor an empty one",
    columnDefinition(grid("T|a", "=f()|1", "y|2"), 0) === null && columnDefinition(grid("T|a", "x|1"), 1) === null
    && columnDefinition(grid("T|a|b", "x||1", "y||2"), 1) === null);
  const plain = grid("T|a", "x|1");
  check("define column: with nothing to define, the edit changes nothing", defineColumn(plain, 1, 1) === null && rowsOf(plain) === "T|a / x|1");
  const other = grid("T|a (cost)|b", "x|=f()|1", "y|=f()|2");
  defineColumn(other, 1, 1);
  check("define column: a header's own alias stays, the definition after it",
    other.rows[0].cells[1] === "a (cost) =f()" && other.rows[1].cells[1] === "" && other.rows[2].cells[2] === "2");
}

// ---------------------------------------------------------------------------
// the spreadsheet keys: Ctrl+arrow, Ctrl+Home/End, fills, copies from above
// ---------------------------------------------------------------------------
{
  const lines = [
    "Otter |size|colour|note",
    "Ollie |5   |brown |",
    "Pebble|    |grey  |x",
    "Pup   |3   |      |",
    "Kit   |4   |red   |y",
  ];
  const b = () => blockAt(lines, 0);
  const at = (t) => t && `${t.row},${t.col}`;
  check("jumpCell: from a filled cell over a gap, to the next filled cell",
    at(jumpCell(b(), 1, 1, 1, 0)) === "3,1");
  check("jumpCell: from a filled cell with a filled neighbour, to the end of the run",
    at(jumpCell(b(), 3, 1, 1, 0)) === "4,1" && at(jumpCell(b(), 1, 0, 0, 1)) === "1,2");
  check("jumpCell: from an empty cell, to the next filled one",
    at(jumpCell(b(), 2, 1, 1, 0)) === "3,1" && at(jumpCell(b(), 2, 1, -1, 0)) === "1,1");
  check("jumpCell: the header is a row like any other",
    at(jumpCell(b(), 1, 1, -1, 0)) === "0,1");
  check("jumpCell: nothing filled that way reaches the table's edge",
    at(jumpCell(b(), 1, 2, 0, 1)) === "1,3" && at(jumpCell(b(), 4, 3, 1, 0)) === "4,3"
    && at(jumpCell(b(), 3, 2, 0, 1)) === "3,3");
  check("cornerCell: home is the header's first cell, end the last row's last column",
    at(cornerCell(b(), "home")) === "0,0" && at(cornerCell(b(), "end")) === "4,3");

  let x = b();
  check("fillDown: the cell above fills the cursor's cell",
    at(fillDown(x, 2, 1)) === "2,1" && x.rows[2].cells[1] === "5");
  check("fillDown: never from the header, never into a name",
    fillDown(b(), 1, 1) === null && fillDown(b(), 2, 0) === null);
  x = b();
  const down = fillDown(x, 4, 2, { anchor: { row: 1, col: 1 }, active: { row: 4, col: 2 } });
  check("fillDown: a selection's first row fills the rest, every selected column",
    down && down.anchor.row === 1 && down.row === 4
    && x.rows.slice(1).every((r) => r.cells[1] === "5" && r.cells[2] === "brown")
    && x.rows[2].cells[3] === "x");
  x = b();
  check("fillDown: a selection starting on the header fills from the first data row",
    fillDown(x, 3, 1, { anchor: { row: 0, col: 1 }, active: { row: 3, col: 1 } }) !== null
    && x.rows[3].cells[1] === "5" && x.rows[0].cells[1] === "size");
  x = b();
  check("fillRight: the cell to the left fills the cursor's cell",
    fillRight(x, 1, 2) !== null && x.rows[1].cells[2] === "5");
  check("fillRight: never from the name column",
    fillRight(b(), 1, 1) === null);
  x = b();
  check("fillRight: a selection's first column fills the rest of each row",
    fillRight(x, 4, 3, { anchor: { row: 3, col: 1 }, active: { row: 4, col: 3 } }) !== null
    && x.rows[3].cells.slice(1).join() === "3,3,3" && x.rows[4].cells.slice(1).join() === "4,4,4");

  const withFormula = ["Sheet|price|total", "A|2|4 =@price*2", "B|3|"];
  x = blockAt(withFormula, 0);
  check("copyFormulaFromAbove: the derivation alone, for the next run to value",
    copyFormulaFromAbove(x, 2, 2) !== null && x.rows[2].cells[2] === "=@price*2");
  x = blockAt(withFormula, 0);
  check("copyValueFromAbove: the value alone, its derivation left behind",
    copyValueFromAbove(x, 2, 2) !== null && x.rows[2].cells[2] === "4");
  check("copy from above: nothing from the header, no formula to copy is nothing",
    copyFormulaFromAbove(blockAt(withFormula, 0), 1, 2) === null
    && copyFormulaFromAbove(blockAt(withFormula, 0), 2, 1) === null);
  x = blockAt(withFormula, 0);
  fillDown(x, 2, 2);
  check("fillDown: a derivation copied down arrives alone — its value there is the next run's",
    x.rows[2].cells[2] === "=@price*2");
  check("columnTerm: a header cell's name without its alias or rule",
    columnTerm("price (cost) =(1, 2)") === "price" && columnTerm("tax rate") === "tax rate");
}

// ---------------------------------------------------------------------------
// a name in any alphabet, opening with a number, or holding a colon behind one
// ---------------------------------------------------------------------------
{
  const t = require("../src/table");
  check("row: a capital of any alphabet or a number holds a colon before the first pipe",
    t.isRowText("Éclair: EUR|x") && t.isRowText("Цена: EUR|x") && t.isRowText("10:30 Standup|room") && t.isRowText("1. Trip: EUR|x"));
  check("row: so does anything else but a lowercase letter",
    ["€ Price: EUR|x", "# Orders: 0|x", "日本語: EUR|x", "@Home: x|y", "(Old) Trip: x|y", "\"Quoted\": x|y", "_private: x|y", "½ share: x|y"].every((l) => t.isRowText(l)));
  check("row: a lowercase colon, and an Example's, still make a value line",
    !t.isRowText("rule: a | b") && !t.isRowText("ête: a | b") && !t.isRowText("- Ann: x|y") && !t.isRowText("-Ann: x|y"));
  check("aliasOpen: a term's trailing brackets, never the ones it opens with",
    t.aliasOpen("trip (cost)") === 5 && t.aliasOpen("(draft)") === -1 && t.aliasOpen("(a) (b)") === 4 && t.aliasOpen("trip") === -1
    && t.headerTerm("(draft)", true).name === "(draft)" && t.columnTerm("cost (zar) =@x*2") === "cost" && t.columnAlias("cost (zar)") === "zar"
    && t.cleanName("(draft)") === "(draft)" && t.cleanName("Trip (way): EUR") === "Trip");
  for (const name of ["1. Trip", "Éclair", "3D Print", "日本語"]) {
    const [found] = t.tablesOf([`${name}|cost`, "Bus|10"]);
    check(`tablesOf: '${name}' names its own table`, found && found.name === name && found.nameLine === 1);
  }
}

// ---------------------------------------------------------------------------
// a row's name: unchanged where it reads back as itself, inert where it would not
// ---------------------------------------------------------------------------
{
  const t = require("../src/table");
  for (const name of ["Rex", "10:30 Standup", "Éclair: x", "a=b", "3D Print", "- dash"]) {
    check(`rowName: '${name}' stays as it is`, t.rowName(name) === name);
  }
  check("rowName: a formula is inert", t.rowName("=x()") === "≡x()" && t.rowName("x =evil()") === "x ≡evil()");
  check("rowName: a lowercase colon stays, since under its header the line is a row", t.rowName("standup: late") === "standup: late");
  check("rowName: '...' would make a Map", t.rowName("... rest") === "… rest");
  check("rowName: all dashes would make a divider", !t.isSeparator(`${t.rowName("---")}|`));
  check("rowName: empty stays empty, and it reads back as itself", t.rowName("  ") === "" && t.rowName(t.rowName("=x()")) === "≡x()");
}

// ---------------------------------------------------------------------------
// a `...` line in a table: a row no more, the table one table, the line in its
// place through every redraw
// ---------------------------------------------------------------------------
{
  const t = require("../src/table");
  const lines = ["Trip|cost", "Bus |10", "... Rail|20", "Air |30"];
  check("'...': never a row, pipes and all", !t.isRowText("... Rail|20") && !t.isRowText("    ... Rail|20"));
  check("'...': on the line itself there is no table to act on", t.blockAt(lines, 2) === null);
  const block = t.blockAt(lines, 0);
  check("'...': between two rows the block goes on past it", block.start === 0 && block.end === 3 && t.blockAt(lines, 3).start === 0);
  check("'...': it holds no cells, and every data-row reader skips it",
    block.rows[2].sep && block.rows[2].note === "... Rail|20" && t.dataRowsOf(block).map((r) => r.cells[0]).join() === "Bus,Air");
  check("'...': drawn back exactly as written", t.render(block).join("\n") === lines.join("\n"));
  check("'...': re-aligning changes nothing", t.align(lines.join("\n")).length === 0);
  check("'...': not a divider", t.breaksOf(block).length === 0);
  const [found] = t.tablesOf(lines);
  check("'...': tablesOf holds the rows without it, and says where it stood",
    found.rows.map((r) => r[0]).join() === "Bus,Air" && found.rowLines.join() === "2,4" && found.notes[0].before === 1);
  const moved = t.blockAt(lines, 0);
  const target = t.nextRow(moved, 1, 0);
  check("'...': Enter steps over it", target.row === 3);
  const wide = t.blockAt(["Trip|cost", "Bus|10", "... Rail is a very long line of words|20", "Air|30"], 0);
  check("'...': it widens no column", t.widthsOf(wide).join() === "4,4");
  const edge = t.blockAt(["Trip|cost", "Bus|10", "    ... 2 more in b.aot:3"], 0);
  check("'...': one past the last row stands outside the block", edge.end === 1);
  const before = t.blockAt(["... note", "Trip|cost", "Bus|10"], 1);
  check("'...': one before the first row stands outside it", before.start === 1);
  const shallow = t.blockAt(["    Pet|age", "    Rex|3", "... rest", "    Other|x"], 1);
  check("'...': one shallower than the rows ends the table", shallow.end === 1);
  const up = t.updateTable(lines, "Trip", ["Trip", "cost"], [["Bus", "11"], ["Air", "31"]]);
  check("'...': a table rewritten from a grid keeps it between the same rows",
    up.block.join("\n") === ["Trip|cost", "Bus |11", "... Rail|20", "Air |31"].join("\n"));
}


console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
