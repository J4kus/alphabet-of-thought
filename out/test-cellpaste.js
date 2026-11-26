// Unit tests for cells pasted from a spreadsheet (src/cellpaste.js, and
// table.fromCells that draws them): what of the clipboard is cells, how its text
// reads, and the table written where the caret stands. The editor's side of it is in
// out/test-extension.js.
//
// Plain Node script, no framework — run with: node out/test-cellpaste.js
const cellpaste = require("../src/cellpaste");
const table = require("../src/table");
const { lint, KIND } = require("../src/linter");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures++;
}
const is = (name, got, expected) => check(name, JSON.stringify(got) === JSON.stringify(expected), { got, expected });

const EXCEL = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet></head><body><table><tr><td>x</td></tr></table></body></html>';
const SHEETS = '<meta charset="utf-8"><google-sheets-html-origin><style></style><table><tbody><tr><td>x</td></tr></tbody></table>';
const CALC = '<html><head><meta name="generator" content="LibreOffice 24.2 (Windows)"/></head><body><table><tr><td>x</td></tr></table></body></html>';
const WEB = "<table><tr><td>x</td></tr></table>";
const EDITOR = '<meta charset="utf-8"><div style="color: #ccc"><div><span>x</span></div></div>';

// --- the clipboard's text ------------------------------------------------------------
{
  const { rowsOf } = cellpaste;
  is("text: a row a line, a tab between cells, and the line break at the end is no row", rowsOf("Order\tprice\r\nAcme\t100\r\n"), [["Order", "price"], ["Acme", "100"]]);
  is("text: an empty cell holds its place, the first too", rowsOf("\tjan\r\nSales\t\r\n"), [["", "jan"], ["Sales", ""]]);
  is("text: a line break in a cell is the cell's", rowsOf('Acme\t"Line 1\nLine 2"\r\nBolt\tx'), [["Acme", `Line 1${table.LINE_BREAK}Line 2`], ["Bolt", "x"]]);
  is("text: and the quotes beside one are doubled", rowsOf('"say ""hi""\nthere"'), [[`say "hi"${table.LINE_BREAK}there`]]);
  is("text: a tab in a cell is a space", rowsOf('"a\tb"\tc'), [["a b", "c"]]);
  is("text: a quote that opens anything else is a character", rowsOf('"Ollie" the otter\t5" pipe\t"whole"'), [['"Ollie" the otter', '5" pipe', '"whole"']]);
  is("text: one quote never closed", rowsOf('"open\tb\nc'), [['"open', "b"], ["c"]]);
  is("text: no text is one empty cell", rowsOf(""), [[""]]);
}

// --- what counts as cells --------------------------------------------------------------
{
  const of = (text, html) => cellpaste.cellsOf({ text, html });
  for (const [who, html] of [["Excel", EXCEL], ["Google Sheets", SHEETS], ["LibreOffice Calc", CALC]]) {
    check(`cells: ${who}'s, in one column, in one row, and one alone`,
      of("Ann\r\nBob\r\n", html).length === 2 && of("a\tb", html)[0].length === 2 && of("100\r\n", html)[0][0] === "100");
  }
  check("cells: a table on a web page is a grid on its face", !!of("Order\tprice\nAcme\t100", WEB));
  check("cells: and so are tabbed lines copied in the editor", !!of("Order\tprice\nAcme\t100", EDITOR));
  check("cells: a blank corner is still one", !!of("\tjan\nSales\t1", WEB));
  check("cells: text is text", of("Hello there\nand more", EDITOR) === null && of("Paris", EDITOR) === null);
  check("cells: code indented with tabs is text", of("\tone()\n\ttwo()", EDITOR) === null && of("if x:\n\tone()", EDITOR) === null);
  check("cells: lines of different widths are text", of("Order\tprice\nAcme", WEB) === null);
  check("cells: one tabbed line that no spreadsheet wrote is text", of("a\tb", WEB) === null);
  check("cells: a document written in Word with a table in it is text, unless it is a grid", of("A heading\nOrder\tprice\nAcme\t100", '<html xmlns:w="urn:schemas-microsoft-com:office:word"><table></table>') === null);
  check("cells: empty cells are nothing", of("\t\r\n", EXCEL) === null && of("", EXCEL) === null);
}

// --- the table drawn ---------------------------------------------------------------------
{
  const { fromCells } = table;
  is("table: the first row is the header, its first cell the Concept, capitalised, the rest lowercased",
    fromCells([["order", "Country", "Basket Size"], ["Acme", "France", "$1,200"]]), ["Order|country|basket size", "Acme |France |$1,200"]);
  is("table: a pipe is bent, in the header too", fromCells([["Order", "a|b"], ["x|y", "1|2"]]), ["Order|a¦b", "x¦y  |1¦2"]);
  is("table: rows and columns with nothing in them are left out", fromCells([["Order", "", "price"], ["", "", ""], ["Acme", "", "5"], ["", "", ""]]), ["Order|price", "Acme |5"]);
  is("table: a column with values and no name is kept", fromCells([["Order", ""], ["Acme", "5"]]), ["Order|", "Acme |5"]);
  is("table: one column closes with its pipe", fromCells([["Person"], ["Ann"]]), ["Person|", "Ann   |"]);
  is("table: one row is a header", fromCells([["Order", "Price"]]), ["Order|price"]);
  is("table: a line break in a heading is a space", fromCells([["Order", `Basket${table.LINE_BREAK}Size`], ["Acme", "1"]]), ["Order|basket size", "Acme |1"]);
  check("table: nothing is no table", fromCells([["", ""]]) === null && fromCells([]) === null);

  // nothing that arrives is read as a derivation, a bound or a default
  const { nodes, generators } = lint(fromCells([["Order =x()", "total =sum()", "age >=18", "tax: 5"], ["=y()", "=z()", "1", "2"]]).join("\n"), "Zoo");
  check("table: cells are data, the header's and the names' too",
    !generators.length && nodes.every((n) => n.formula === undefined && !(n.constraints || []).length)
    && !nodes.some((n) => n.kind === KIND.DEFAULT && n.parent && n.parent.kind === KIND.CONCEPT), nodes.map((n) => [n.kind, n.name, n.value, n.formula]));
  check("table: and the same cells written as they came would have been", lint("Order =x()|total =sum()|age >=18\nAcme|=z()|1", "Zoo").nodes.some((n) => n.formula !== undefined || (n.constraints || []).length));
  const clean = lint(fromCells([["task", "Room"], ["10:30 Standup", "A"], ["note: x", "B"], ["- dash", "C"], ["... rest", "D"], ["1. First", "E"]]).join("\n"), "Zoo");
  check("table: every name is a row's", clean.errors.length === 0 && clean.nodes.filter((n) => n.kind === KIND.INDIVIDUAL).length === 5, clean.errors);
}

// --- where it is written -------------------------------------------------------------------
{
  const rows = [["Order", "price"], ["Acme", "100"]];
  const at = (where) => cellpaste.place(rows, where);
  const T = "Order|price\nAcme |100";
  is("place: an empty line takes the table", at({}), T);
  is("place: so does an indented one, whose indent the lines share", at({ before: "    " }), T);
  is("place: text in front keeps its line", at({ before: "Shop" }), `\n${T}`);
  is("place: text behind goes on under it", at({ after: "Shop" }), `${T}\n`);
  is("place: a table above and one below are kept apart from it", at({ under: true, over: true }), `\n${T}\n`);
  is("place: a row behind the caret is kept apart too", at({ after: "Bolt|2", over: true }), `${T}\n\n`);
  check("place: nothing writes nothing", cellpaste.place([[""]], {}) === null);

  // read back with a table on either side, it is a table of its own
  const text = ["Trip|city", "Rome|x", ...at({ under: true, over: true }).split("\n"), "Person|age", "Ann|3"].join("\n");
  const concepts = lint(text, "Zoo").nodes.filter((n) => n.kind === KIND.CONCEPT).map((n) => n.name);
  is("place: between two tables there are three", concepts.filter((n) => n !== "Zoo"), ["Trip", "Order", "Person"]);
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
