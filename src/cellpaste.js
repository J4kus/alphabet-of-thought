// Cells copied from a spreadsheet, pasted into a model: a table, at once.
//
// A spreadsheet puts its cells on the clipboard as text, a row a line and a tab
// between cells, and as HTML that names the program. What counts as cells, how
// that text reads, and what is written where the caret stands are decided here;
// the extension reads the clipboard and makes the edit.
//
// Pure: no vscode, no I/O.

const table = require("./table");

// --- what the clipboard holds ---------------------------------------------------

// The rows of a spreadsheet's clipboard text. A cell holding a line break or a
// tab is quoted, its own quotes doubled, and no other cell is, so a quote that
// opens anything else is the cell's own character: `"Ollie" the otter`. One row is
// one line of a table, so a line break is held as table.LINE_BREAK.
function rowsOf(text) {
  const t = String(text || "").replace(/(?:\r\n|\r|\n)+$/, "");
  const quoted = /"((?:[^"]|"")*)"(?=[\t\r\n]|$)/y;
  const plain = /[^\t\r\n]*/y;
  const rows = [[]];
  for (let i = 0; ;) {
    quoted.lastIndex = plain.lastIndex = i;
    const q = t[i] === '"' ? quoted.exec(t) : null;
    const held = q && /[\t\r\n]/.test(q[1]) ? q[1].replace(/""/g, '"') : null;
    const cell = held !== null ? held : plain.exec(t)[0];
    i = held !== null ? quoted.lastIndex : plain.lastIndex;
    rows[rows.length - 1].push(cell.replace(/\t/g, " ").trim().replace(/\r\n|\r|\n/g, table.LINE_BREAK));
    if (i >= t.length) return rows;
    if (t[i] === "\t") { i++; continue; }
    i += t.startsWith("\r\n", i) ? 2 : 1;
    rows.push([]);
  }
}

// Whether the clipboard's HTML is a spreadsheet's own: Excel, Google Sheets or
// LibreOffice Calc.
const isSheet = (html) => /<table/i.test(html)
  && /urn:schemas-microsoft-com:office:excel|Excel\.Sheet|google-sheets-html-origin|<meta[^>]+generator[^>]+LibreOffice/i.test(html);

// The cells a paste brings, as rows of text, or null when it brings none. A
// spreadsheet's word is enough. Without it (a table on a web page, a .tsv open in
// the editor) the text has to be a grid on its face: two rows or more, as wide as
// each other, and something in the first cell of each under the header.
function cellsOf({ text = "", html = "" }) {
  if (!String(text).trim()) return null;
  const rows = rowsOf(text);
  if (!isSheet(String(html))) {
    const wide = rows[0].length;
    if (rows.length < 2 || wide < 2 || rows.some((r, k) => r.length !== wide || (k > 0 && !r[0]))) return null;
  }
  return rows;
}

// --- what is written ----------------------------------------------------------------

// What pasting these rows writes between `before` and `after`, the text of the line
// on either side of the caret (of what is highlighted): the table, on lines of its
// own. The lines after the first are without their indent, which is the line's own.
// `under` and `over` say that a table's row is right above and right below, which a
// blank line keeps apart: the rows would be read as that table's.
function place(rows, { before = "", after = "", under = false, over = false }) {
  const drawn = table.fromCells(rows);
  if (!drawn) return null;
  const apart = (text, row) => (text.trim() ? "\n" : "") + (row ? "\n" : "");
  return apart(before, under) + drawn.join("\n") + apart(after, over);
}

module.exports = { rowsOf, isSheet, cellsOf, place };
