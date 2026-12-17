// Unit tests for a table drawn again as it is typed in (src/livealign.js): the
// row keeps its dividers in line, a column widens with its widest cell, and
// what was just typed — a space at the end of a cell, the caret's place — is
// never drawn away. The caret is followed key by key, by the rule VS Code moves
// one by (caret-model.js): what is typed next goes right behind what was typed.
//
// Plain Node script, no framework — run with: node out/test-livealign.js
const livealign = require("../src/livealign");
const recalc = require("../src/recalc");
const table = require("../src/table");
const { selectionAfter, textAfter } = require("./caret-model");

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

// --- the caret, key by key ------------------------------------------------------
// `▮` is the caret and `[text]` what is highlighted, on the last line given that
// has one. A key is a character, "Backspace" or "Delete"; a divider typed is the
// one key no redraw follows. Answers the line after each key, caret and all.
function keys(lines, ...pressed) {
  const L = lines.slice();
  let at = -1, from = 0, to = 0;
  L.forEach((l, i) => { if (/▮|\[/.test(l)) at = i; });
  if (L[at].includes("▮")) { from = to = L[at].indexOf("▮"); L[at] = L[at].replace("▮", ""); }
  else { from = L[at].indexOf("["); to = L[at].indexOf("]") - 1; L[at] = L[at].replace("[", "").replace("]", ""); }
  const said = [];
  for (const key of pressed) {
    const text = L[at];
    const typed = key.length === 1 ? key : "";
    const [a, b] = from !== to ? [from, to] : key === "Backspace" ? [from - 1, from] : key === "Delete" ? [from, from + 1] : [from, from];
    L[at] = text.slice(0, a) + typed + text.slice(b);
    from = to = a + typed.length;
    const got = typed === "|" ? null : livealign.retype(L, at, from);
    if (got) {
      const edits = livealign.retypeEdits(L, at, from, got);
      const of = (i) => edits.filter((e) => e.fromLine === i).map((e) => ({ from: e.fromCh, to: e.toCh, text: e.text }));
      [from, to] = selectionAfter([from, to], of(at));
      for (let i = 0; i < L.length; i++) L[i] = textAfter(L[i], of(i));
    }
    said.push(L[at].slice(0, from) + "▮" + L[at].slice(from));
  }
  return { said, lines: L };
}
const T = ["Order|price|region"];
const is = (name, got, ...want) => check(name, got.said.join(" / ") === want.join(" / "), got.said);

is("caret: typed over a highlighted value, the widest of its column",
  keys([...T, "Acme |[1000000]|North", "Bolt |40     |South"], ..."275"),
  "Acme |2▮    |North", "Acme |27▮   |North", "Acme |275▮  |North");
is("caret: typed over a highlighted name",
  keys([...T, "[Acme]|100  |North", "K   |40   |South"], ..."Bo"), "B▮    |100  |North", "Bo▮   |100  |North");
is("caret: typed over the last cell", keys([...T, "Acme |100  |[North]"], ..."EU"), "Acme |100  |E▮", "Acme |100  |EU▮");
is("caret: a row typed by hand, a divider and all",
  keys([...T, "Acme |100  |North", "▮"], ..."Bolt|42|South"),
  "B▮", "Bo▮", "Bol▮", "Bolt▮", "Bolt|▮", "Bolt |4▮", "Bolt |42▮", "Bolt |42|▮", "Bolt |42   |S▮", "Bolt |42   |So▮", "Bolt |42   |Sou▮", "Bolt |42   |Sout▮", "Bolt |42   |South▮");
is("caret: Backspace at the end of a cell that fills its column",
  keys(["Order|cost|region", "Acme |1000▮|North", "Bolt |2500|South"], "Backspace", "Backspace", "Backspace", "Backspace", "7"),
  "Acme |100▮ |North", "Acme |10▮  |North", "Acme |1▮   |North", "Acme |▮    |North", "Acme |7▮   |North");
is("caret: Delete inside such a cell", keys(["Order|cost|region", "Acme |1▮000|North", "Bolt |2500|South"], "Delete", "Delete"), "Acme |1▮00 |North", "Acme |1▮0  |North");
is("caret: Delete over a highlighted cell, then typing", keys([...T, "Acme |[1000000]|North", "Bolt |40     |South"], "Delete", ..."12"),
  "Acme |▮     |North", "Acme |1▮    |North", "Acme |12▮   |North");
is("caret: in an empty cell, past its start, the first character goes to the left and the next to its right",
  keys([...T, "Acme |  ▮   |North"], ..."57"), "Acme |5▮    |North", "Acme |57▮   |North");
is("caret: in an empty cell, at its start", keys([...T, "Acme |▮     |North"], ..."1 000 000"),
  "Acme |1▮    |North", "Acme |1 ▮   |North", "Acme |1 0▮  |North", "Acme |1 00▮ |North", "Acme |1 000▮|North",
  "Acme |1 000 ▮|North", "Acme |1 000 0▮|North", "Acme |1 000 00▮|North", "Acme |1 000 000▮|North");
is("caret: a header emptied and typed again", keys(["Order|[price]|region", "Acme |100  |North"], "Delete", ..."cost"),
  "Order|▮   |region", "Order|c▮  |region", "Order|co▮ |region", "Order|cos▮|region", "Order|cost▮|region");
is("caret: a new column's name, on its empty header", keys(["Order|price|▮|region", "Acme |100  | |North"], ..."qty"),
  "Order|price|q▮|region", "Order|price|qt▮|region", "Order|price|qty▮|region");
is("caret: a new last column's name", keys(["Order|price|▮", "Acme |100  |"], ..."qt"), "Order|price|q▮", "Order|price|qt▮");
is("caret: a name in an indented table's new row", keys(["Shop", "    Pet|age|city", "    Rex|1  |Rome", "    ▮   |   |"], ..."Tom"),
  "    T▮  |   |", "    To▮ |   |", "    Tom▮|   |");
is("caret: a name that outgrows its column", keys(["Pet|age", "Rex▮|1", "Tom|3"], ..."ie"), "Rexi▮|1", "Rexie▮|1");
is("caret: in the middle of a cell", keys([...T, "Acme |1▮00  |North"], ..."23"), "Acme |12▮00 |North", "Acme |123▮00|North");
is("caret: two words", keys([...T, "Acme |100  |New▮"], ..." Yo"), "Acme |100  |New ▮", "Acme |100  |New Y▮", "Acme |100  |New Yo▮");
is("caret: behind a wider name in a row that was out of line", keys(["Order|price", "A|▮", "Bolt |40"], ..."12"), "A    |1▮", "A    |12▮");
is("caret: a formula typed over one", keys(["Order|price|vat", "Acme |100  |20 [=@price*0.2]", "Bolt |40   |8 =@price*0.2"], ..."=@p"),
  "Acme |100  |20 =▮", "Acme |100  |20 =@▮", "Acme |100  |20 =@p▮");
{
  const row = keys([...T, "Acme |100  |North", "▮"], ..."Bolt|42").lines;
  check("a row typed by hand is drawn with the cells it has, and the table around it stands", row.join("/") === "Order|price|region/Acme |100  |North/Bolt |42", row);
  const next = table.blockAt(row, 2);
  table.nextCell(next, 2, 1);
  check("...and a table key completes it", table.render(next)[2] === "Bolt |42   |", table.render(next));
}

// a long table's typed row, drawn to its header's columns, by the same rule
{
  const header = "Order|price|region";
  const one = (line, want) => {
    const at = line.indexOf("▮"), text = line.replace("▮", "");
    const got = livealign.retypeRow(header, text, at);
    const edits = livealign.typedEdits(text, got.drawn, 0, at, got.caret).map((e) => ({ from: e.fromCh, to: e.toCh, text: e.text }));
    const [c] = selectionAfter([at, at], edits);
    const now = textAfter(text, edits);
    return check(`caret, long table: ${line}`, now.slice(0, c) + "▮" + now.slice(c) === want, now.slice(0, c) + "▮" + now.slice(c));
  };
  one("Acme |2▮|North", "Acme |2▮    |North");
  one("Acme |100▮|North", "Acme |100▮  |North");
  one("Acme |  5▮   |North", "Acme |5▮    |North");
  one("Acme |4050000▮|North", "Acme |4050000▮|North");
  one("Bolt|4▮", "Bolt |4▮");
}

// every place and key in random tables: the text lands as drawn, the caret as
// retype says, and no two edits overlap
{
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const word = () => ["", "a", "bb", "North", "1,000", "New York", "20 =@a*2", "x y", "😀"][rnd(9)];
  let runs = 0, caretWrong = 0, textWrong = 0, overlaps = 0;
  for (let k = 0; k < 8000; k++) {
    const cols = 2 + rnd(3), rows = 1 + rnd(3), indent = " ".repeat(4 * rnd(2));
    const block = { indent, rows: [{ sep: false, cells: ["Order", ...Array.from({ length: cols - 1 }, () => ["price", "region", "q", ""][rnd(4)])] }] };
    for (let i = 0; i < rows; i++) block.rows.push({ sep: false, cells: [["Acme", "Bolt", "K"][i % 3], ...Array.from({ length: cols - 1 }, word)] });
    if (rnd(5) === 0) block.rows.splice(1 + rnd(rows), 0, { sep: true, cells: [] });
    const lines = table.render(block);
    const r = rnd(lines.length);
    let t = lines[r];
    if (table.isSeparator(t.trim())) continue;
    if (rnd(5) === 0) { const ds = table.dividers(t); if (ds.length > 1) t = t.slice(0, ds[1]).replace(/\s+$/, ""); } // a row that stops short
    let c = indent.length + rnd(t.length - indent.length + 1);
    const cell = table.cells(t)[table.colAt(t, c)];
    const how = rnd(4);
    let typed;
    if (how === 0 && c > indent.length && t[c - 1] !== "|") { typed = t.slice(0, c - 1) + t.slice(c); c--; }
    else if (how === 1 && cell && cell.text) { typed = t.slice(0, cell.col) + "7" + t.slice(cell.col + cell.text.length); c = cell.col + 1; }
    else if (how === 2 && cell && cell.text) { typed = t.slice(0, cell.col) + t.slice(cell.col + cell.text.length); c = cell.col; }
    else { typed = t.slice(0, c) + "7" + t.slice(c); c++; }
    const L = lines.slice();
    L[r] = typed;
    if (!table.isRowText(typed)) continue;
    const got = livealign.retype(L, r, c);
    if (!got) continue;
    runs++;
    const all = livealign.retypeEdits(L, r, c, got);
    const of = (i) => all.filter((e) => e.fromLine === i).map((e) => ({ from: e.fromCh, to: e.toCh, text: e.text })).sort((x, y) => x.from - y.from || x.to - y.to);
    got.drawn.forEach((want, i) => {
      const es = of(got.block.start + i);
      if (textAfter(L[got.block.start + i], es) !== want) textWrong++;
      for (let j = 1; j < es.length; j++) if (es[j].from < es[j - 1].to) overlaps++;
    });
    if (selectionAfter([c, c], of(r))[0] !== got.caret) caretWrong++;
  }
  check(`random tables: ${runs} keys, each leaving the text drawn and the caret behind what was typed`,
    runs > 6000 && !caretWrong && !textWrong && !overlaps, { runs, caretWrong, textWrong, overlaps });
}

// --- a redraw nobody typed for, around a caret or a highlighted cell ---------------
{
  const before = ["Order|price|region", "Acme |100|North", "Bolt |40 |South"];
  const after = ["Order|price|region", "Acme |100  |North", "Bolt |40   |South"];
  const land = (line, sel) => {
    const edits = recalc.steady(recalc.minimalEdits(before, after), sel.map((ch) => ({ line, ch })), (l) => before[l])
      .filter((e) => e.fromLine === line).map((e) => ({ from: e.fromCh, to: e.toCh, text: e.text }));
    return { sel: selectionAfter([sel[0], sel[sel.length - 1]], edits), text: textAfter(before[line], edits) };
  };
  const caret = land(1, [9]), ready = land(1, [6, 9]), inside = land(1, [7]), after2 = land(1, [12]);
  check("steady: a column that widens leaves a caret at the end of its cell", caret.text === after[1] && caret.sel.join() === "9,9", caret);
  check("steady: and a highlighted cell highlighted as it was", ready.text === after[1] && ready.sel.join() === "6,9", ready);
  check("steady: a caret inside a cell, or in the one behind, keeps its place in the text",
    inside.sel.join() === "7,7" && after2.sel.join() === "14,14", { inside, after2 });
  const plain = { fromLine: 0, fromCh: 3, toLine: 0, toCh: 3, text: "x" };
  check("steady: an insertion where no caret stands, one at a line's end, and whole lines are left as they are",
    recalc.steady([plain], [{ line: 0, ch: 2 }], () => "abcdef")[0] === plain
    && recalc.steady([plain], [{ line: 0, ch: 3 }], () => "abc")[0] === plain
    && recalc.steady([{ ...plain, fromCh: 0, toCh: 0, text: "new\n" }], [{ line: 0, ch: 0 }], () => "abc")[0].text === "new\n");
  const wide = recalc.steady([plain], [{ line: 0, ch: 3 }], () => "abc😀d")[0];
  check("steady: the character taken along is a whole one", wide.text === "x😀" && wide.toCh === 5, wide);
}

// the header is drawn as the editor writes it, as it is typed: a capital typed
// in a column's name is lowercase at once, and the first cell's first letter a
// capital, the caret staying where it was
{
  const header = ["person|age", "Ann   |30"];
  const capital = drawnAfter(header, 0, 10, "X");
  check("case: a capital typed in a column's name is drawn lowercase, the caret after it",
    capital && capital.lines[0] === "Person|agex" && capital.caret === 11, capital);
  const first = drawnAfter(["otter|size", "Ollie|5"], 0, 5, "s");
  check("case: a key typed in the first cell gives the Concept its capital",
    first && first.lines[0] === "Otters|size" && first.caret === 6, first);
  const kept = drawnAfter(["Order|price: EUR|vat =@Price*0.2", "Acme |10        |"], 0, 5, "s");
  check("case: a default, a formula and what they hold stay as typed",
    kept && kept.lines[0].startsWith("Orders|price: EUR|vat =@Price*0.2"), kept);
  const row = drawnAfter(["Person|age", "Ann   |30"], 1, 3, "e");
  check("case: a row typed in leaves the header as it was, and its own name as typed",
    row && row.lines[0] === "Person|age" && row.lines[1] === "Anne  |30", row);
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
