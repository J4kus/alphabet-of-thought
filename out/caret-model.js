// Where VS Code leaves a cursor when an extension edits the text around it: the
// rule the editor keeps a cursor's range by, for the tests to check an edit's
// cursor as well as its text. The rule, from the editor's own decorations (its
// interval tree's nodeAcceptEdit), read in VS Code 1.146:
//
//   - text inserted right where a cursor's range starts or ends joins the range,
//     and a cursor with nothing highlighted then stands at the end of it;
//   - text that replaces what stands after a cursor leaves it where it is;
//   - an insertion or a deletion that forces its markers (TextEditorEdit.insert
//     and .delete, not .replace) moves a cursor standing right at it along.
//
// Not a test itself: the tests require it.

// A selection's two offsets after the edits of one `editor.edit`, as offsets of
// the text before it: edits [{ from, to, text, force }], none overlapping.
function selectionAfter([start, end], edits) {
  const empty = start === end;
  let a = start, b = end;
  for (const e of [...edits].sort((x, y) => y.from - x.from || y.to - x.to)) {
    const gone = e.to - e.from, added = e.text.length, common = Math.min(gone, added);
    // whether a marker at `m` is done with at `at`: 1 forces it past, 2 holds it
    const stays = (m, sticks, at, how) => (m < at ? true : m > at || how === 1 ? false : how === 2 ? true : sticks);
    let na = a, nb = b;
    let doneA, doneB;
    const first = e.force ? 1 : gone > 0 ? 2 : 0;
    doneA = stays(a, true, e.from, first);
    doneB = stays(b, false, e.from, first);
    if (common > 0 && !e.force) {
      const how = gone > added ? 2 : 0;
      doneA = doneA || stays(a, true, e.from + common, how);
      doneB = doneB || stays(b, false, e.from + common, how);
    }
    const last = e.force ? 1 : 0;
    if (!doneA && stays(a, true, e.to, last)) { na = e.from + added; doneA = true; }
    if (!doneB && stays(b, false, e.to, last)) { nb = e.from + added; doneB = true; }
    if (!doneA) na = Math.max(0, a + added - gone);
    if (!doneB) nb = Math.max(0, b + added - gone);
    a = na;
    b = Math.max(na, nb);
  }
  return empty ? [b, b] : [a, b];
}

// The text after those edits.
function textAfter(text, edits) {
  let t = text;
  for (const e of [...edits].sort((x, y) => y.from - x.from || y.to - x.to)) t = t.slice(0, e.from) + e.text + t.slice(e.to);
  return t;
}

module.exports = { selectionAfter, textAfter };
