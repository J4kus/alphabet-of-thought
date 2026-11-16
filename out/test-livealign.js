// Unit tests for a table drawn again as it is typed in (src/livealign.js): the
// row keeps its dividers in line, a column widens with its widest cell, and
// what was just typed — a space at the end of a cell, the caret's place — is
// never drawn away.
//
// Plain Node script, no framework — run with: node out/test-livealign.js
const livealign = require("../src/livealign");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures++;
}

// the lines after a character was typed at `at` on `line`, and the caret then
const type = (lines, line, at, text) => {
  const out = lines.slice();
  out[line] = out[line].slice(0, at) + text + out[line].slice(at);
  return { lines: out, caret: at + text.length };
};
const drawnAfter = (lines, line, at, text) => {
  const typed = type(lines, line, at, text);
  const got = livealign.retype(typed.lines, line, typed.caret);
  if (!got) return null;
  const out = typed.lines.slice();
  out.splice(got.block.start, got.block.end - got.block.start + 1, ...got.drawn);
  return { lines: out, caret: got.caret, changed: out.filter((l, i) => l !== typed.lines[i]).length };
};

const ORDERS = [
  "Order|price|region",
  "Acme |100  |North",
  "Bolt |40   |South",
];

// --- a short table, drawn whole ---------------------------------------------
{
  // a character typed into a cell that has room: its padding gives way, and
  // nothing else moves
  const a = drawnAfter(ORDERS, 2, 8, "5"); // Bolt's 40 -> 405
  check("retype: a character typed where there is room takes a space of padding, and no divider moves",
    a && a.lines.join("/") === "Order|price|region/Acme |100  |North/Bolt |405  |South" && a.changed === 1 && a.caret === 9, a);

  // typed into the widest cell: the column widens, every row with it
  const b = drawnAfter(ORDERS, 0, 11, "s"); // 'price' -> 'prices'
  check("retype: a character typed into the widest cell widens its column in every row",
    b && b.lines.join("/") === "Order|prices|region/Acme |100   |North/Bolt |40    |South" && b.caret === 12, b);

  // a space typed at the end of a cell is kept, up to the caret
  const c = drawnAfter(ORDERS, 1, 9, " "); // '100 ' with the caret after the space
  check("retype: a space typed at the end of a cell stays, up to the caret",
    c && c.lines[1] === "Acme |100  |North" && c.caret === 10, c);
  const c2 = drawnAfter(["Order|note", "Acme |New"], 1, 9, " ");
  check("retype: in the last cell too, where a line otherwise ends at its last written character",
    c2 && c2.lines[1] === "Acme |New " && c2.caret === 10, c2);
  const c3 = drawnAfter(c2.lines, 1, 10, "Y");
  check("retype: so the next word follows it", c3 && c3.lines[1] === "Acme |New Y" && c3.caret === 11, c3);

  // deleting from the widest cell narrows the column again
  const wide = ["Order|price |region", "Acme |100000|North", "Bolt |40    |South"];
  const cut = wide.slice();
  cut[1] = "Acme |10000|North"; // a character deleted, the caret at 10
  const d = livealign.retype(cut, 1, 10);
  check("retype: a character deleted from the widest cell narrows its column in every row",
    d && d.drawn.join("/") === "Order|price|region/Acme |10000|North/Bolt |40   |South", d && d.drawn);

  // a row waiting for its name: the name typed at the table's indent
  const fresh = ["Shop", "    Deal|price", "    Acme|100", "        |"];
  const e = drawnAfter(fresh, 3, 4, "B");
  check("retype: a name typed into a new row of an indented table keeps the table one table",
    e && e.lines[3] === "    B   |" && e.caret === 5 && e.lines[1] === "    Deal|price", e);

  // the name's own column: a longer name widens it
  const f = drawnAfter(["Pet|age", "Rex|1", "Tom|3"], 1, 3, "y");
  check("retype: a name that outgrows the name column widens it",
    f && f.lines.join("/") === "Pet |age/Rexy|1/Tom |3" && f.caret === 4, f);

  check("retype: a line that is no row of a table is left alone",
    livealign.retype(["Order", "    price: 100"], 1, 14) === null
    && livealign.retype(["Order|price", "-----+-----", "Acme |1"], 1, 3) === null);
}

// --- a long table, one row at a time ------------------------------------------
{
  const header = "    Order|price|region";
  const a = livealign.retypeRow(header, "    Bolt |405   |South", 12);
  check("retypeRow: the typed row is drawn to the columns its header draws",
    a && a.drawn === "    Bolt |405  |South" && !a.overflow && a.caret === 12, a);
  const b = livealign.retypeRow(header, "    Bolt |4050000|South", 16);
  check("retypeRow: a cell wider than its column is left as typed, and said to be out of line",
    b && b.drawn === "    Bolt |4050000|South" && b.overflow === true, b);
  const c = livealign.retypeRow(header, "    Bolt |40 |South", 12);
  check("retypeRow: the space before the caret stays", c && c.drawn === "    Bolt |40   |South" && c.caret === 12, c);
  const d = livealign.retypeRow(header, "    Bolt |40   |South ", 22);
  check("retypeRow: and in the last cell the line is kept as long as the caret needs",
    d && d.drawn === "    Bolt |40   |South " && d.caret === 22, d);
  check("retypeRow: a header with no divider gives no columns to draw to", livealign.retypeRow("Order", "Bolt|1", 3) === null);
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
