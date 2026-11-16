// A table stays aligned while it is typed in.
//
// The table keys redraw a table when one of them is pressed, so between two
// of them the row being typed in ran out of line: every character pushed its
// dividers one to the right. Here the row is drawn again after each character,
// so the dividers stand still while the cell fills, as a spreadsheet's do.
//
// Two things are kept exactly as typed. The spaces at the end of the cell the
// caret stands in, up to the caret: drawn away, a space typed between two
// words would be gone before the second word began. And the caret's place in
// its cell: the line is never drawn shorter than that.
//
// A table is drawn again whole (retype) while it is short enough for that to
// cost nothing a hand can feel. A long one has only the typed row drawn, to the
// columns as its header draws them (retypeRow): a cell that outgrows its
// column then stands out of line until the cursor leaves it, when the whole
// table is drawn once.
//
// Pure: no vscode, no I/O.

const table = require("./table");

// The text of the caret's cell with the spaces typed at its end kept, up to the
// caret: { text, start } — start being where the cell's text begins on its
// line — or null for a cell with nothing in it.
function typedCell(text, col, caret) {
  const cell = table.cells(text)[col];
  if (!cell || !cell.text) return null;
  const ds = table.dividers(text);
  const segEnd = col < ds.length ? ds[col] : text.length;
  const end = cell.col + cell.text.length;
  const keep = Math.min(Math.max(end, caret), segEnd);
  return { text: text.slice(cell.col, keep), start: cell.col };
}

// The block around `line`, drawn again after text was typed on that line with
// the caret now at column `caret`: { block, drawn, caret } — the block as it
// stood (its start and end are the lines it took up), its lines as they should
// read, and where the caret then stands. null when the line is no row of a
// table.
function retype(lines, line, caret) {
  const block = table.blockAt(lines, line);
  if (!block || table.headerIndex(block) === -1) return null;
  const r = line - block.start;
  const row = block.rows[r];
  if (!row || row.sep) return null;
  const text = lines[line];
  const col = table.colAt(text, caret);
  const typed = typedCell(text, col, caret);
  let inCell = 0;
  if (typed) {
    while (row.cells.length <= col) row.cells.push("");
    row.cells[col] = typed.text;
    inCell = Math.max(0, caret - typed.start);
  }
  const drawn = table.render(block);
  const at = table.cellStart(block, col) + inCell;
  if (drawn[r].length < at) drawn[r] += " ".repeat(at - drawn[r].length);
  return { block, drawn, caret: at };
}

// One row of a long table, drawn to the columns its header draws:
// { drawn, caret, overflow }. `overflow` says a cell is now wider than its
// column, so the row stands out of line until the table is drawn whole. null
// when the header gives no columns to draw to.
function retypeRow(headerText, text, caret) {
  const head = String(headerText || "");
  const hd = table.dividers(head);
  if (!hd.length) return null;
  const indent = head.length - head.trimStart().length;
  // the width of each column but the last, which no divider closes
  const widths = hd.map((d, k) => d - (k === 0 ? indent : hd[k - 1] + 1));
  const cs = table.cells(text);
  if (!cs.length) return null;
  const col = table.colAt(text, caret);
  const typed = typedCell(text, col, caret);
  let overflow = false;
  let at = indent;
  let caretAt = null;
  const parts = cs.map((c, k) => {
    const said = k === col && typed ? typed.text : c.text;
    if (k === col) caretAt = at + (typed ? Math.max(0, caret - typed.start) : 0);
    const w = widths[k];
    let cell = said;
    if (w !== undefined) {
      if (said.length > w) overflow = true;
      else cell = said + " ".repeat(w - said.length);
    }
    at += cell.length + 1;
    return cell;
  });
  let drawn = (" ".repeat(indent) + parts.join("|")).replace(/\s+$/, "");
  if (caretAt !== null && drawn.length < caretAt) drawn += " ".repeat(caretAt - drawn.length);
  return { drawn, caret: caretAt === null ? caret : caretAt, overflow };
}

module.exports = { retype, retypeRow, typedCell };
