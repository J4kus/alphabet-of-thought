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

## Not done

- The picture `docs/edit-loop.png` still shows the target-less measurement warning, which no longer exists.
- The README's "An agent edits it" example and its model have drifted apart (the diff adds a row to a table the model no longer has), which six checks in `out/test-readme.js` report.
