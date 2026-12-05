# 1.16: tables that keep up, units as Concepts, totals

What changed is in the [change log](../CHANGELOG.md). This page says why, and where the result is not as clean as it could be.

## Why the editor froze

VS Code's own log showed the extension host "unresponsive" for 2 to 16 seconds several times a session. It never died, so what you saw was a frozen editor. Three causes:

| Cause | Now |
|---|---|
| A range of cells was one cursor for each cell, up to 10,000 | One selection, the active cell, and a highlight over the rest |
| Every table key replaced the whole table's text | The smallest edits that turn the table as it stood into the table as drawn |
| A keystroke re-read the file several times: the checks, the formulas, the previous text | Each is read once for a version of the text. The cursor never starts a check |

A keystroke in a 5,000-row table cost about 300 ms before. The *Alphabet of Thought* output channel now records anything that throws, and anything over half a second, so the next slow thing has a name.

## One name, one Example

An Example's Concept is the nearest Concept above it. An Example of a Concept is an Example of every Concept above that one. So a name written twice under one Concept, or under a Concept and one above it, is two things answering to one name. Under Concepts neither of which is above the other, a shared name is two different things, as `- Mercury` the planet and `- Mercury` the element are, and nothing is said.

- The file's top level is a Concept, above every other. An Example there shares its name with no Example anywhere in the file.
- An Example listed under an attribute is that attribute's vocabulary, and is left out.
- Checked within a file. The same Concept in two files listing one Example is still one Example.

## Tidy Data

Three errors, each wanting evidence before it speaks:

| # | Rule | Evidence it wants |
|---|---|---|
| 28 | A column is a variable | Two columns named after values. One attribute sharing a name with an Example is often chance |
| 29 | One variable per column | A name joined with `and`, `&` or `/`, or five filled cells that every one split into a word and a number, both varying |
| 30 | One value per cell | Every part of the value is a listed Example of the column's Concept |

- **Wide tables and rule 28.** `jan|feb|mar` is an error once a Concept lists those months as Examples, and stays quiet while none does. Ranges and defined rows are most useful on exactly such tables.
- **One column fixing another is not checked.** Tidy Data's fourth rule, one kind of thing per table, is what `verify.js --fd` lists, and nothing in the editor says it. The `aot.dependencyFindings` setting that showed it as a warning is gone.

## Units

The rules are in [Units are Concepts](formulas.md#units-are-concepts), with the list of what to know before relying on them. The short version of what is not elegant:

- `exponent` has no default of 1: unstated means linear.
- `factor` scales the value in a linear unit and the result of the exponential in a log one.
- A base-10 scale needs ln(10) written out.
- A named unit made of others (hectare, kWh, mph) can't be tied to its parts.
- `format`, `factor`, `offset` and `exponent` are reserved words on every Concept.

## Totals, and what they don't do yet

- **Ranges are a table's.** `@jan:@mar` reads cells of a row of a table. Line form has no range.
- **Rename doesn't follow names inside a row's formula or a grouped table's header formulas.** `F2` follows every other reference.
- **A row's formula isn't coloured as a formula** in its name cell.
- **A defined row needs its cells' dividers written.** `Margin =@Revenue-@Cost|||` fills three cells; with no dividers there are no cells to fill.
- **A kind isn't offered in the filter's list.** A kind is worked out when the file calculates, and the filter reads the text.
- **A group with no key is named `(blank)`**, since a row's name can't be empty.
- **The saved filter is one per file**: the first `... showing` line, and the table above it.

## Where the cursor goes

VS Code moves a cursor by the edits around it. Text an extension writes right where a cursor stands counts as typed there, and the cursor ends up behind it. The redraw that keeps a table aligned wrote its padding exactly there, whenever the cell's text was as wide as its column, the row stopped short of the table's columns, or the cursor stood in an empty cell's padding. So the second character landed a few spaces away, or in the next column, and `Backspace` stuck.

The typed line is now edited on either side of the cursor, and an insertion right at it takes the character behind it along, which VS Code reads as a replacement in front of which nothing moves. No second step puts the cursor back, so a fast key cannot come in between. `out/caret-model.js` is VS Code's rule, and the tests check every key against it. A row typed by hand keeps the dividers it has until a table key draws the rest.

In free text, VS Code's own indent leaves a cursor in the leading spaces at its column. Only there `Tab` is the extension's, a round trip slower than VS Code's own.

## A pasted file

- **The file outlives its link.** `Ctrl+Z` takes back the link and leaves the file in `aot.files`, where another file may link to it by then.
- **A picture's name can meet a formula's.** A pasted picture is named after its place, as a formula's picture is. A formula written later into that same cell writes its picture under the same name, over it.
- **No size limit**, and nothing is asked: a large file goes into the repository as it is.
- **Pasted only.** A file dragged into the editor is VS Code's own.
- **On an empty line** the link needs a name to be a value, so `picture` or `file` is written for it.

## Cells pasted from a spreadsheet

- **The first row is always the header.** Excel's clipboard does not say whether it is, so rows copied without their headings lose the first to the header.
- **An empty line is a new table**, under a table too, where Excel would extend it.
- **Every copy that holds HTML goes through the extension**, text copied in VS Code among it, since the clipboard's types are all VS Code asks by. A key typed before the answer cancels the paste, which is VS Code's rule for any extension that takes pastes.
- **Formulas stay in Excel.** The clipboard holds what the cells show.
- **A row with no name but dashes** (`|-|-`, an accounting zero under a blank label) reads as a divider.

## Every character but a lowercase letter

One rule, where there were four that disagreed: a header stating a default needed a capital or a number, the table keys read `2nd phase: x` as a value where the language read a Concept, a column took any first character, and a script with no capitals went by the line's shape. The price:

- No attribute can be named in Japanese, Arabic or Hebrew alone.
- A formula or a paste that brings a column called `2026` writes an error into the file.
- Columns named after numbers are two errors now, this one and [rule 28](checks.md#errors--red-squiggle-counted-in-v-the-file-does-not-verify), and renaming them to `year 2026` quiets both, though the tidy table has one column of years.

## Copy and paste, not a CSV mirror

The mirror kept every table twice, in its `.aot` and as `aot.files/<Concept>.csv`, and whichever was saved last overrode the other. The rule was simple to state and hard to live with: a stale CSV saved by mistake, or one a fresh clone wrote last, overwrote cells and deleted rows with nothing asked, and every Concept wrote a file into the repository whether anyone opened it or not. A copy and a paste does what the mirror was for, and touches only what you point at.

- **A copy made here pastes back as written only from memory.** VS Code lets an extension put text on the clipboard and nothing else, so the clipboard holds the values Excel wants, and the lines as written stay in the editor beside it, for the last copy made in that window. Pasted in another window, or after a restart, the same copy is tab-separated values.
- **Plain text pasted into a `.aot` waits for the extension** while such a copy is held, since only the extension can tell its own copy from any other. Before, only a paste with HTML beside it did.
- **A table copied here pastes into a document or a chat as tab-separated text**, not as the pipes you see. `Esc` first, and `Ctrl+C` is VS Code's own, which copies the text as written.
- **Excel gets no formulas.** A formula here is Python, and Excel's are not, so each cell gives its value, as Excel's own *Paste Values* would.
- **The CSVs a repository already has stay**, and nothing says they are no longer read.

## Esc, and the header's cells

- **Plain text is held to the table's lines**, moved with each edit above them and grown or shrunk by each edit in them. An edit across the table's first line ends it, and the table keys are back.
- **`Esc` no longer puts a cell back.** Excel's `Esc` cancels an edit; here it hands the table to the editor, and `Ctrl+Z` is how a cell goes back.
- **A highlighted header cell is typed over**, so a stray key replaces a column's name, as it replaces a value. That was why header cells stayed carets. `Ctrl+Z` takes it back, and a name typed over still offers to update the uses it leaves behind, so nothing is renamed elsewhere unasked.

## Not done

- The picture `docs/edit-loop.png` still shows the target-less measurement warning, which no longer exists.
- The README's "An agent edits it" example and its model have drifted apart (the diff adds a row to a table the model no longer has), which six checks in `out/test-readme.js` report.
