# Features

[Back to the README](../README.md)

Every feature of Alphabet of Thought, as it works in 1.16. [`examples/features.aot`](../examples/features.aot) holds the same features as a model, under the same names, with the moment each acts and the source file it lives in.

This page replaces the notes for each release from 1.1 to 1.16. What each release brought is under [Release by release](#release-by-release), and what a later one changed or removed is under [What changed or went](#what-changed-or-went).

Some words you need throughout:

- A **Concept** (`Human`) is a kind of thing, an **Example** (`- Socrates`) one of them, and an **attribute** (`is alive`) a property a Concept has, with or without a **value** (`is alive: No`).
- **`V`** is how many errors a file has. A file **verifies** when `V = 0`. Warnings and hints never count.
- In a sample, what follows `<-` is a comment, never part of the file.

## Outline

1. **[Write the notation](#write-the-notation)**: [lines and names](#lines-and-names) · [tables](#tables) · [aliases](#aliases) · [values](#values) · [inheritance and defaults](#inheritance-and-defaults) · [units](#units) · [colours](#colours)
2. **[Check the model](#check-the-model)**: [how a finding shows](#how-a-finding-shows) · [lines](#lines) · [names](#names) · [kinds](#kinds) · [examples](#examples) · [tables and tidy data](#tables-and-tidy-data) · [dependencies](#dependencies)
3. **[Calculate](#calculate)**: [where a formula goes](#where-a-formula-goes) · [references](#references) · [totals](#totals) · [rules](#rules) · [unit arithmetic](#unit-arithmetic) · [when a file calculates](#when-a-file-calculates) · [what a result writes](#what-a-result-writes) · [how a result shows](#how-a-result-shows) · [the repository's Python](#the-repositorys-python) · [the environment](#the-environment-uv) · [guards](#guards) · [parking](#parking)
4. **[Edit](#edit)**: [moving between cells](#moving-between-cells) · [selecting cells](#selecting-cells) · [copying and pasting](#copying-and-pasting) · [reshaping a table](#reshaping-a-table) · [sorting, folding and filtering](#sorting-folding-and-filtering) · [adding up](#adding-up) · [drawing and flipping](#drawing-and-flipping) · [editing lines](#editing-lines)
5. **[Find your way](#find-your-way)**: [links](#links) · [hover](#hover) · [rename](#rename) · [completion](#completion) · [where you are](#where-you-are)
6. **[Keep a repository in step](#keep-a-repository-in-step)**: [reading every file](#reading-every-file) · [one Concept in several files](#one-concept-in-several-files) · [stable Gödel numbers](#stable-gödel-numbers) · [merging with git](#merging-with-git) · [files you cite or paste](#files-you-cite-or-paste)
7. **[From the command line](#from-the-command-line)**: [verify.js](#verifyjs) · [queries](#queries) · [check.js](#checkjs)
8. **[Reference](#reference)**: [commands and keys](#commands-and-keys) · [settings](#settings) · [files it writes](#files-it-writes) · [parts of the extension](#parts-of-the-extension) · [speed](#speed)
9. **[Release by release](#release-by-release)** · **[What changed or went](#what-changed-or-went)** · **[How it is tested](#how-it-is-tested)** · **[Known gaps](#known-gaps)**

## Write the notation

*In the model: Read Plain Text Notation.* How a line becomes an idea. [The language](language.md) teaches it; this lists every rule.

### Lines and names

*In the model: Read Indented Line, Notation Element.*

| Written | Is |
|---|---|
| `Human` | A **Concept**: a kind of thing |
| `is alive` | An **attribute**: a property its parent has |
| `- Socrates` | An **Example**: one concrete individual |
| `is alive: No` | An attribute and its **value** |
| `Currency: EUR` | A Concept and its **default**: what an attribute typed by it reads where nothing values it. No Example |
| `... still to do` | A **Map**: what is left out, still to do or uncertain. It excuses its parent from the completeness checks |
| `... 4 more in bank recon.aot:14` | A **maintained note**: how many of a Concept's Examples other files list, and where. [The editor keeps it](#one-concept-in-several-files) |
| `Human (Natural Person)` | An **alias**: a second name for the same idea. On an attribute, the Concept that types it |
| `20 =@price*0.2` | A **formula** behind the value it computes |
| `status =("draft", "sent")` | A **rule** every value of the attribute is held to |
| `=load_all()` | A **bare formula**: several Concepts written at once. No node of the model |

- **Four Space Level.** Each level is exactly four spaces. A tab in the indentation, a name or a value is an error; a tab inside a formula is the formula's own.
- **Nearest Parent.** A line's parent is the nearest line above it, one level less indented.
- **Top Level.** A top-level line has no parent. The file's name means nothing: no link, formula or check reads it, so `Human.aot` may start with a `Human` line.
- **First Character.** A lowercase letter of any alphabet opens an attribute. Any other character opens a Concept, on a line and in a table's first cell: `2026`, `3D Print`, `% Margin`, `€ Price`, `(Draft)`, `名前`. The marks `- `, `...` and `=` are no names. Write a column as `year 2026`, since a column is an attribute.
- **Unicode Case.** Upper and lower case come from Unicode: `Éclair` is a Concept, and `één: 1` an attribute and its value.
- **Caseless Script.** A script with no capitals (Japanese, Arabic, Hebrew) names Concepts alone: `名前: 太郎` is a Concept and its default.
- **Number Prefix.** `1. ` or `1.1 ` in front of a name is presentation, and the name reads without it everywhere. **Number Kept Whole:** `- 35` and `3 Body Problem` keep their names, since a number without its dot is no prefix.
- **Comment Mark.** `...` is the comment mark, so `Ctrl+/` takes a line out of the model as a Map, and puts it back.
- **Equals Opens Formula.** An `=` at the start of a value or after a space opens its formula. One inside a word (`a=b`) is text. **Backtick Text:** so is one between a pair of backticks, so `` `20 =@price*0.2` `` shows the syntax as it is written. **Inert Equals:** data the editor writes, a paste or a formula's result, has each such `=` written `≡`, as a pipe is written `¦`.
- **Any Language.** Names and values work in any language. The extension's messages and dictionaries stay English: `Ctrl+.` turns the spelling checks off.

### Tables

*In the model: Read Table Grid.* A table is shorthand for `- Example` lines: the tree is the same, so every check, link and formula reads both alike.

```aot
Thing  |parent (thing)|age|...
Parent |              |40 |
Child 1|Parent        |10 |
Child 2|Parent        |12 |... birthday unknown
-------+--------------+---+--------------------
Other  |              |7  |
    max age: 90
```

Here `max age: 90` is `Thing`'s, and the divider groups rows.

- **Dividing Pipe.** One pipe between each pair of cells, none at either end, so a table is as wide as its content.
- **Header Row.** The first row: its first cell names the Concept, and the rest are its attributes. **Header Case:** as you type in it, the first cell's first letter becomes a capital and each column's name lowercase, as their lines are written. Only the name changes: a default, a rule and an alias stay as typed. **Data Row:** every later row is an Example named by its first cell, and each further cell is its value for that column. **Empty Cell:** an empty cell asserts nothing.
- **Closing Pipe.** A table with no attributes closes its rows instead: `Alice|`. Otherwise it would read as plain lines.
- **Typed Header.** One row on its own is a header whose rows are still to come, never an error.
- **Header Default.** `Currency: EUR|symbol` gives the Concept its default, and `Order|tax rate: 0.2` gives the column one. Stated, never calculated.
- **Parent Column.** A column `parent (thing)`, its alias the table's own Concept, names the row each row sits under: the nearest above of that name, else the first below. It is structure, not an attribute, so it has no value and no Gödel prime. A row inherits nothing from its parent. A parent cell naming no row, its own row, or a circle of rows is an error ([rule 25](#tables-and-tidy-data)).
- **Indent Ignored.** A row's indent means nothing. Only the parent column nests.
- **Note Column.** A header cell `...` says which rows leave something out: a cell with anything in it is a Map under that row. **Note Row:** a `...` line among the rows is a note, kept where it stands by every redraw.
- **Row Divider.** `---+---` groups rows, as a blank line groups lines. A one-column table's ends in `+`. The older `---|---` still reads as one, and any redraw writes `+`. Keys step over it, and a sort stays within its group.
- **Colon In Row Name.** A line at the rows' indent with a pipe is a row, whatever colons it holds: `re: invoice 12|sent`. **Pipe In A Value:** outside a table, a lowercase or `- ` line whose first pipe comes after a colon is a value holding a pipe: `rule: a | b`. **Broken Bar:** in a cell, a literal pipe is written `¦`.
- **Line Under Table.** A line one level under a table is the Concept's own, never the last row's.
- **Concept Beside Grid.** A table whose first cell repeats its Concept's own line fills that Concept in, rather than declaring a twin.
- **Table End.** A blank line, a line with no pipe, or a row shallower than the header ends the table. Two tables need a blank line between them, or the second's header reads as data.

Tests: `out/test-linter.js` (*parent column, under a table, colon rows, the `...` column*), `out/test-table.js` (*nesting, dividers, rowName*).

### Aliases

*In the model: Read Alias Name.*

- **Concept Alias.** `Human (Natural Person)` is a second name for the idea, and links the Concepts its words name (`Person`). A real name always outranks an alias. An alias that *is* another Concept's name is an error ([rule 11](#names)).
- **Attribute Alias.** `duration (time)` types the attribute by `Time`, and is its only link.
- **Trailing Word Alias.** The last words of an attribute's name that name a Concept are its alias with no brackets: `length mm` reads as `length (mm)`, coloured as one. So `seen in: 5` is 5 inches where a Concept writes `Inch (in)`. A format's mark or a plural names no Concept, so it is no alias.
- **Header Alias.** A header cell's `(alias)` strips, colours and links as on a line. In the first cell it is the Concept's.
- **Unit Alias.** `distance (km)` puts the attribute's plain numbers in kilometres.
- **Plain Alias.** An alias naming no Concept is only another name. One naming a Concept that is no unit leaves a number as it is: `age (integer)` stays a plain number.

### Values

*In the model: Read Typed Value.* The whole text has to be a number to be one.

| Feature | Written | Reads as |
|---|---|---|
| **Percent** | `30%` | 0.3, and a cell that says `%` shows its result as a percent |
| **Currency Sign** | `$1,204`, `€5`, `₹5` | A number in that currency, for any currency sign. `R1,204` is text until a Concept writes `R`: `Rand (R)` with `format: R#` |
| **Bracketed Negative** | `(1,000)`, `($1,000)` | Negative, as an accountant writes it, and kept bracketed |
| **Thousands Comma** | `1,204` | 1204 |
| **Unit After Number** | `120 km`, `46 clients`, `$10/kg`, `40 km/h` | A number with a unit. Any one word after a number is a unit |
| **Glued Unit** | `120km` | The same, for a unit a Concept writes. `3D`, `12A` and `2nd` stay text |
| **Text Number** | `1.2M`, `450k`, `1.204,50`, `15/01/2026`, `n/a` | Text, so arithmetic on it is a visible error |
| **Calendar Date**, **Date Time** | `2026-09-22`, `2026-09-22 14:30` | A date, a datetime |
| **Year And Month** | `2026-01` | Text, since it is no whole number |
| **Truth Value** | `Yes`, `No` | True and false |
| **Empty Value** | an empty cell | Nothing, and held to no rule |
| **Line Break** | `↵` | A line break inside one cell, as Excel's `Alt+Enter` writes it |
| **Date Shift** | `@start + 30 days` | Seconds, minutes, hours, days and weeks move a date |

Tests: `out/test-units.js`, `out/test-mistakes.js` (every wrong number that used to pass silently).

### Inheritance and defaults

*In the model: Read Inherited Fact.*

```aot
Currency: EUR
Invoice|currency|price|tax rate: 0.2
A      |        |100  |
B      |USD     |40   |0.1
```

Row A reads `EUR` and `0.2`. Row B states its own.

- **Essential Attribute.** An attribute on a Concept passes to every kind and Example beneath it. **Override:** an Example's own value wins. **Accidental Attribute:** one an Example adds is its own, never its kind's.
- **Part Inherits Nothing.** An Example under an Example inherits nothing: `- Wheel` under `- Bicycle` does not weigh what the bicycle weighs.
- **Type Default.** A Concept's default reaches every attribute it types, through its last words (`home currency`) or its alias. A value equal to it links, dotted, to its line, and completion offers it first. It is no Example and no row of the Concept. A derived one (`Currency: EUR =pick()`) is an error.
- **Column Default.** A header's default reaches every empty cell of its column.
- **Extension Union.** A Concept's Examples across files are one partial sample. The repository's union is the whole.
- **Present Unvalued.** An attribute declared with no value is present but unvalued, a state of its own.

### Units

*In the model: Read Unit Concept.* A unit is a Concept your repository writes, and none is built in. [Formulas](formulas.md#units-are-concepts) has the full rules.

```aot
Length
    format: # m
    Kilometre (km)
        factor: 1000
    Foot (ft)
        factor: 0.3048
Money
    format: CHF #
    Rappen (Rp)
        factor: 0.01
```

With this anywhere in the repository, `5 km + 500 m` is `5.5 km`, and `CHF 10 + 50 Rp` is `CHF 10.5`.

- **Unit Concept.** Any Concept stating a `format` with `#`, a `factor`, an `offset` or an `exponent`, or with a sub-Concept directly under it stating one.
- **First Unit.** The topmost unit of a chain: factor 1, offset 0, no exponent. Every unit under it says how it differs. Units under different firsts never convert.
- **Linear Unit.** With no exponent: the first = value × factor + offset. **Log Scale Unit:** with one: the first = factor × e^(exponent × value) + offset. **Inherited Exponent:** a sub-Concept takes its parent's exponent, so a linear unit goes beside a log one, never under it.
- **Unit Format.** How a value is written, `#` for the number: `# m`, `CHF #`, `R#`, `CHF #.00`. **Format Mark:** the mark names the unit too, so `120 m` is a Length. **Unit Word:** the Concept's name or one-word alias, singular or plural, case aside. A name of several words needs a one-word alias.
- **Repository Units.** Units in any file of the repository are read by the editor, `verify.js`, `check.js` and the formulas. **No Built In Unit:** a word no Concept writes is a unit of its own, converting to nothing. **Notation Units:** `%`, a currency sign, and seconds to weeks moving a date need no Concept.
- **Reserved Words.** `format`, `factor`, `offset` and `exponent` are reserved on every Concept. A `Document` with `format: PDF` is safe, since it has no `#`; a `Scaling` with `factor: 2` becomes a unit.

Worth knowing:
- `exponent` has no default: unstated means linear, and a stated 1 is a natural log. A base-10 scale needs ln(10) written out (`0.2302585093` for a decibel of power).
- `factor` scales the value in a linear unit, and the exponential's result in a log one.
- A unit with an offset or exponent doesn't convert inside a compound: `3 dB / 2 km` stays `1.5 dB/km`. Zero has no place on a log scale.
- A unit made of others (hectare, kWh, mph) can't be tied to its parts: write areas in `m²`, or give it a first of its own.
- Two units answering to one word is an error, and case doesn't tell them apart: `mW` and `MW` can't both be aliases. Two firsts stating only `factor: 1000` need a differentia, such as a `format` each.

Tests: `out/test-units.js` (hierarchy, conversion, formats, the repository's units, and the errors of rule 27).

### Colours

*In the model: Colour Model Line.* Scopes in `syntaxes/aot.tmLanguage.json`, plus semantic tokens for cells.

| Feature | Scope | Paints |
|---|---|---|
| **Concept Colour** | `entity.name.type.concept` | A Concept's line, and a table's first header cell |
| **Attribute Colour** | `variable.other.property` | A lowercase line, and a header cell |
| **Example Colour** | `constant.language.individual` | A `- ` line, and a row's first cell |
| **Value Colour** | `string.unquoted.value` | A value after its colon, and a row's other cells |
| **Alias Colour** | `entity.other.attribute-name.alias` | An `(alias)` and the trailing words acting as one, quieter |
| **Formula Colour** | `meta.embedded.inline.python` | A formula or a bound, from its operator to its end |
| **Map Colour** | `comment.line.map` | A `...` line, quieter |
| **Escape Colour** | `constant.character.escape` | A doubled `=` in a value |
| **Literal Colour** | `markup.inline.raw.literal` | Text in backticks |
| **Struck Colour** | `invalid.deprecated` | Text from a `~` on, struck through |
| **Table Chrome** | `punctuation.definition.table` | Pipes, dividers and their `+`, in one upright colour |

- **Cell Colour.** Each cell is painted as its line form is. The token types fall back on the grammar's own, so no theme overrides a cell.
- **Screen First Colour.** The lines on screen are painted first, and a file over 2,000 lines in slices.

## Check the model

*In the model: Check Model Consistency.* Every contradiction found, shown where it stands, saying what is wrong and what to do. The editor, `verify.js` and `check.js` run the same checks. [The checks](checks.md) explains each rule at length, under the same numbers. Errors and warnings are numbered separately.

### How a finding shows

*In the model: Report Finding.*

| Finding | Drawn as | Counts in `V` |
|---|---|---|
| **Error Squiggle** | A red squiggle, in the Problems panel | Yes |
| **Warning Squiggle** | A yellow squiggle, in the Problems panel | No |
| **Hint Dots** | Faint dots on its span, and on hover (spelling, unlisted Examples) | No |
| **Formula Findings** | Under the source `formula`: failures, broken rules, replaced values | No |
| **Flip Findings** | Why a flip stopped, on the exact line. Gone at the next edit | No |

- **Problem First.** Every message says what is wrong, then what to do, in a sentence or two of plain words: `'one⇥two' contains a tab. Replace it with a space.` The reasons behind a rule are in [the checks](checks.md), not in its message. A formula's own error is shown as Python wrote it, with nothing in front.
- **Both Places.** A finding that names two places squiggles at both, each pointing at the other. **Related Link:** the other Concept, the rest of a loop, the broken rule or the failed formula is under Related, and the first is also a link on the finding's own line.
- **Every Error At Once.** Every check runs on a file with errors, so fixing one never uncovers another.
- **Cell Pinned.** A table finding squiggles on its cell, not the whole line.
- **Twenty Alike.** Twenty or more findings sharing a rule and a fix show as one (`… and 24 more like it`), ten under Related. The counts stay true.
- **Problems Count.** The status bar says `0 problems` or `3 problems`, violations and calculation together, the breakdown in its tooltip. A click opens the Problems panel. **Not Calculated Notice:** it adds `formulas not calculated` while formulas are off, paused or out of date.
- **Waiting Findings.** From the first edit, a new finding that isn't on a line you edited waits until the cursor leaves the family of what you edited (its parent and everything under it), you save, or you switch editors. One that goes away goes at once; your own lines speak. **Waiting Count:** the status bar says `2 waiting — leave 'Parent' to see them`; a click shows them. `verify.js` never waits.
- **Reading Pause.** The file is read again after a pause in typing, twice as long as its last reading, from 300 ms to 2 s. **Read Once:** each version of the text is read once for the checks, the formulas and the colours, so moving the cursor checks nothing. **Settings Relint:** changing a setting reads every open file again.
- **Peer Refresh.** When another file changes, every open `.aot` is checked again, so a settled disagreement clears on both sides.
- **Extension Log.** The *Alphabet of Thought* output channel keeps anything that throws, once, and anything slower than half a second (a slow reading is logged as `refresh took … ms`). **Guarded Provider:** a provider that throws answers nothing and is logged, rather than breaking the editor.

### Lines

*In the model: Check Line Notation.* All errors.

| # | Rule | What triggers it |
|---|---|---|
| 1 | **No Tab** | A tab in the indentation, a name or a value. The lightbulb writes a space, and for tab-separated lines pasted outside a table offers **Create Table**. A tab inside a formula is the formula's own |
| 2 | **Indent Of Four** | Leading spaces not a multiple of four |
| 3 | **No Depth Jump** | A line more than one level deeper than the line above |
| 4 | **Well Formed Example** | `-Apple`: a dash with no space after it |
| 5 | **No Empty Value** | `weight:` with nothing after the colon, on a line, a Concept's default or a header's. `weight` alone is fine |
| 7 | **Map Holds Maps** | A `...` line with any child that isn't one |
| 8 | **No And In Concept** | The word `and` in a Concept's name: two kinds under one name. `Andrew` is fine |
| 12 | **Well Placed Formula** | A derived default, an empty `=` on a Concept or attribute, or a lone `=`. A definition that is no Python (`note = some words`) fails when the file calculates |
| 26 | **Number Has One Value** | Two different numbers on one attribute of one node: `discount: 10%` and `discount: 15%`. Several texts stay allowed |
| 27 | **Unit Readable** | A factor, offset or exponent that is no plain number, a factor or exponent of 0, a unit's format with no `#`, a mark of more than one word, no one word to answer to, or two units answering to one word |
| | **Header Concept Named** | A table's first header cell empty. A lowercase one names the Concept, and the editor capitalises it as you type |
| | **Column Lowercase** | A column that starts with no letter at all: write `year 2026`, `margin %`. A capital is no error, since the editor lowercases a column's name as you type. A formula or a paste that brings a column called `2026` writes this error into the file |
| | **Row Name Written** | A row whose first cell is empty |
| | **Row Fits Header** | A row with more cells than the header names |
| | **One Default Per Concept** | A default on the Concept's line and another in its table's header |

### Names

*In the model: Check Name Meaning.*

| # | Rule | Severity | What triggers it |
|---|---|---|---|
| 9 | **Univocity** | Error | One Concept name defined twice, case and numbering aside, squiggled at every definition. A second one needs a qualifier (`Farm Animal`) |
| 10 | **Identical Siblings** | Error | Two attributes or values of one parent with the same name and value |
| 10 | **One Name One Example** | Error | One name twice under a Concept, or under a Concept and one above it. A file's top level is above everything. Under Concepts neither above the other, a name may repeat: `- Mercury` the planet, and the element. An Example listed under an attribute is that attribute's vocabulary, and is left out. Checked within a file: one Example listed by two files is one Example |
| 11 | **One Alias One Target** | Error | Two Concepts sharing an alias, an alias repeating its own Concept's name, or an alias that is another Concept's name |
| 24 | **Part Not Its Whole** | Error | A sub-Example named like an Example it sits under |
| 1 | **Singular Concept** | Warning | A Concept whose last word is plural, irregulars included (`People`, `Categories`). A word with no other singular (`Information`, `名前`) never is. Off with the spelling checks |
| 14 | **Two Names One Idea** | Warning | Two Concepts matching word for word through synonyms (`Sales Client` / `Sales Customer`) or a six-letter stem (`Governance` / `Government`), repo-wide and on both sides. **Rename** one into the other, or **Keep apart** (kept in `aot.distinctConcepts`). An alias between them settles it. Off with `aot.synonymWarnings` |
| 17 | **One Content Two Names** | Warning | Two Concepts in different files with the same attributes and values under unrelated names (`Kettle` here, `Boiler` there). The same two lightbulbs |
| | **Spelling Hint** | Hint | A word over four letters neither British nor American English knows, with up to three suggestions. Names, code, paths and URLs are skipped. Off with `aot.spellingHints` |
| | **Accepted Word** | Hint | A word in `aot.acceptedWords` passes, case aside, and so does a lowercase word whose capitalised form is known (`december`) |

- **Spelling Fix.** Each suggestion is a **Replace with** fix, a lone one preferred, so `Ctrl+.` `Enter` applies it. **Accept** adds the word to your own list, and silences the plural warning too.
- **Spelling Switch.** `Ctrl+.` anywhere in a `.aot` turns the spelling checks off or on, for writing in another language.

### Kinds

*In the model: Check Kind Hierarchy.* A reasoner derives the tree a second time, from what each Concept states rather than where it is written, and holds the written tree to it.

| # | Rule | Severity | What triggers it |
|---|---|---|---|
| 13 | **Misfiling** | Error | A Concept's facts say it is a kind of one it isn't filed under |
| 14 | **Multiple Kinds** | Error | A Concept's facts satisfy two kinds, neither under the other. Split it, or crosslink one. This is the real single-parent check |
| 15 | **Equivalence** | Error | Two Concepts, neither above the other, with identical definitions |
| 16 | **Is A Cycle** | Error | A loop of mutual is-a in the derived order |
| 4 | **Eight Sub Concepts** | Warning | More than eight sub-Concepts under one node. Examples and attributes may be any number |
| 5 | **Lone Sub Concept** | Warning | Exactly one sub-Concept: a kind with one kind under it is that kind. Excused by a Map, by being a unit, by a formula's kind, or by another file's subtype |
| 6 | **Lone Sub Example** | Warning | Exactly one sub-Example |
| 7 | **Differentia** | Warning | Sibling sub-Concepts with identical slots, told apart by position alone. One with no slots is excused |

- **Open Concept.** A Concept with a Map child is open, and excused from these checks. Delete the Map and they return.
- **Two Attribute Genus.** A derived kind rests on at least two declared attributes, since one shared word is coincidence.
- **Prime Ancestry.** Each line gets a prime, and a number: its prime times its parent's number. So asking whether one idea is a kind of another is a division, and their nearest common kind a greatest common divisor ([queries](#queries)).
- **Move Under Kind.** The lightbulb on a misfiling moves the Concept under the kind its facts name: last under it, above the `...` lines that end it and never inside its table, with everything under it, re-indented. One edit, one undo.
- **File Under Kinds.** **AOT: File Every Concept Under Its Kind** moves every misfiled Concept, reading the file again after each move, so a flat list of Concepts becomes the tree their facts describe. `verify.js --refile` does the same and writes the file. A Concept whose facts satisfy two kinds stays where it is, and a moved Concept keeps the lines it now inherits.
- **Justification.** Each of these errors, and drift (rule 17), says what it rests on, under Related with the kind first: the kind's definition, each fact with the line that gives it to the Concept. A fact is stated there, inherited from a kind above, the Concept an attribute is typed by, the kind a value's Example is filed under, or a word of the Concept's name. Drift lists what the kind's Examples all carry, each on the drifting Example's own line or cell. `verify.js`, `check.js` and `--where` print the same lines under the finding. A rule on a fact's line is said to be no part of the definition, since the reasoner reads no rule: two kinds told apart only by their rules read as one.

### Examples

*In the model: Check Example Placement.* The errors need Examples to compare, and run on a file of any length.

| # | Rule | Severity | What triggers it |
|---|---|---|---|
| 17 | **Drift** | Error | An Example carrying every attribute another Concept's Examples share, filed elsewhere |
| 18 | **Overlap** | Error | Two sibling sub-Concepts whose Examples carry identical attributes |
| 19 | **Gap** | Error | A parent's Examples matching none of its sub-Concepts by attributes |
| 20 | **Clash** | Error | Two unrelated Concepts with identical attributes and values. Examples are told apart by their names, and never clash |
| 15 | **State A Fact Once** | Warning | Every child setting one attribute to one value: two kinds, or three Examples. The lightbulb **moves it up**, and drops the column in a table |
| 16 | **Default Nothing Keeps** | Warning | A value every child overrides. The lightbulb keeps just the attribute |
| 18 | **Identical Examples** | Warning | Sibling Examples stating the same three or more values, one of them uncommon (held by two rows, or by no more than the square root of their number). Blanks, inherited values, formula results, and the parent and `...` columns don't count. A Map excuses them, and the lightbulb writes it |
| | **Unlisted Example** | Hint | A value naming no Example of the Concept that types its attribute. **Add 'X' as an Example** lists it where the Concept is written. Off with `aot.exampleHints` |

- **Drift** needs both sides to assert something of their own: inherited attributes don't count, and a home that declares nothing reports none. A Map on either side (`...`, or `- ...`) excuses it. Deleting the Map brings it back.
- **Open Vocabulary.** A Concept listing no Examples holds no value to a list. A number never misses a list of names (`maximum pool: 1`), and a truth value never nominates (`present in: False`).
- **Any Length.** The row checks run on a file of any length, each row hashed once.
- **Move To Its Concept.** The lightbulb on drift moves the Example in the form its new Concept is written in: a row of its table, which gains a column for a value it lacks, or a `- ` line after the last Example, with a line for each value. An Example with parts, a row under another row, and a row one formula defines are not moved from one form to the other, and nothing moves onto a name the Concept already lists.

```aot
Mammal
    feeds milk
    - Dog
    - Cat
Bird
    has wings
    - Sparrow
    - Bat
        feeds milk      <- error 17: move the bat under Mammal, or give Mammal a fact that excludes it
```

### Tables and tidy data

*In the model: Check Table Shape.* All errors. The last three are Hadley Wickham's Tidy Data rules, and want evidence before they speak.

| # | Rule | What triggers it |
|---|---|---|
| 25 | **Parent Cell Names A Row** | A `parent` cell naming no row, its own row, or a circle of rows |
| 25 | **One Parent Column** | A parent column with a default or a formula. A second one is an ordinary column |
| 25 | **One Note Column** | A second `...` column |
| 28 | **Column Is A Variable** | Two or more columns named after values: numbers, dates, or Examples of one Concept (`jan\|feb` where `Month` lists them). One such column is often chance. The values belong in one column |
| 29 | **One Variable Per Column** | A name joining two with `and`, `&` or `/` (`height and weight`), or five filled cells each joining a word and a number that both vary (`m_14`, `f_25`). A ratio holding numbers (`cost/unit`) is one variable |
| 30 | **One Value Per Cell** | A value that names no Example of its column's Concept while each of its parts does: `EU, US` |

### Dependencies

*In the model: Check Dependency Graph.* An attribute typed by a Concept makes its Concept depend on that one.

| # | Rule | Severity | What triggers it |
|---|---|---|---|
| 21 | **Dependency Cycle** | Error | A Concept resting on itself through other Concepts, one error on each attribute of the loop. Two Concepts naming each other are a loop: `department` on `Employee` and `head employee` on `Department`. A value an Example states is followed to the Example it names, so a loop counts only where it comes back to the Example it began at: a step of one Concept may follow a step of another that follows an earlier step of the first. A head of Sales who works in Sales is a loop: `Ann ─department→ Sales ─head employee→ Ann`. A `...` doesn't excuse it |
| 11 | **Redundant Dependency** | Warning | A direct dependency that a chain through another Concept already implies. It goes by type: `delivery address` on `Order` is flagged when `Order ─customer→ Customer ─address→ Address`, though it may hold a different address. Two attributes of one type (`from node`, `to node`) never imply each other |

- **Own Kind Recursion.** An attribute of a Concept's own kind (`parent measurement` on `Measurement`) is fine, never flagged. Examples of one Concept may name each other round, as a status workflow does.
- **Attribute Edges Only.** Only an attribute typed by a Concept is a dependency, or a value of such an attribute naming one of that Concept's Examples (`department: Sales`). The value of an attribute no Concept types (`works in: Sales`) links nothing. A name that contains or aliases another Concept names a kind.
- **Inferred Dependency.** Where the Examples fix one column by another, `verify.js --fd` lists it, with at least three Examples behind it, confirmed at two repeated values and tagged otherwise. It reads every row. Neither the editor nor `check.js` reports it, and it never counts in `V`.
- **One Attribute Per Side.** A dependency runs from one attribute to one. A column that only two others fix together, as country and postcode fix a city, is never found.
- **Two Axioms.** Of Armstrong's axioms, Reflexivity leaves a link to a Concept's own kind out of the graph, and Transitivity builds the chains, finds the cycles and the redundant links, and prunes `--fd` to a minimal cover. Augmentation is not used, nor are the rules derived from the axioms (Union, Decomposition, Pseudotransitivity): each needs a set of attributes on one side.

Tests: `out/test-linter.js`, `out/test-fca.js`, `out/test-godel.js`, `out/test-armstrong.js`, `out/test-tidy.js`, `out/test-synonyms.js`, `out/test-hold.js`, `out/test-messages.js`. `examples/lint.aot` and `examples/warning.aot` break these rules on purpose.

## Calculate

*In the model: Calculate Derived Value, with Write Formula Text, Write Formula Result and Run Repository Python under it.* A value may be derived instead of typed, by Python behind an `=`. [Formulas](formulas.md) is the full reference.

### Where a formula goes

*In the model: Place Formula.*

| Feature | Written | Computes |
|---|---|---|
| **On A Value** | `total: =load()` | The value in front of it |
| **In A Cell** | `20 =@price*0.2` in a cell | The cell's value. Several in a row stand side by side, and a pipe inside brackets or strings is Python's |
| **On A Concept Line** | `Sales =by_month(@raw)` | The Concept's table, from a DataFrame, a list of dicts or `aot.grid(header, rows)`. Its line becomes the header |
| **On A Bare Line** | `=load_all()` | Several Concepts at once, from a dict of tables or a list of grids |
| **On An Attribute** | `vat =@price*0.2` | Every value of the attribute that has no formula of its own |
| **On A Header** | `Order\|price\|vat =@price*0.2` | Every cell of the column, each holding its value alone |
| **In A Row Name** | `Margin =@Revenue-@Cost` | Every cell of the row. A row's name stands for its cell in the same column |
| **Kind By Formula** | `Big Order =@price > $1,000` under `Order` | Those rows of `Order`, read where they stand, its line saying `1 of 2 rows`. It never counts as a lone subtype |
| **Grouped Table** | `By Region =@Order by @region\|total =sum(@price)` | One row per value, in the order first seen. Each header formula works over its group's rows |

```aot
Order|region|price |vat =@price*@tax rate
A    |EU    |$1,200|$240
B    |US    |$900  |$180
    tax rate: 20%
    Big Order =@price > $1,000

By Region =@Order by @region|total =sum(@price)|orders =count()
EU                          |$1,200             |1
US                          |$900               |1
```

`Big Order` is row A alone, `1 of 2 rows`, and `By Region`'s rows were written by its formula.

- **One Expression.** One line, one expression. Loops and `def`s live in a Python file.
- **In A Row Name**, the row's dividers have to be written, since a row with none has no cells to fill: `Margin =@Revenue-@Cost|||`. The formula isn't coloured as one yet.
- **Pipe In Concept Formula.** A pipe outside every bracket divides the header, so wrap it: `Flags =(a() | b())`.
- **Formula On Its Own Line.** A formula a header cell can't hold, such as `Sales =frame() # it's`, keeps its line with the table beneath it.
- **Old Formula Text.** A formula of the spreadsheet language removed in 1.12 stays text until it runs, and then Python says on its line what it makes of it. Write `sum(@price)` for `SUM`, `"text"` for backticks, `("draft", "sent")` for `or(...)`.

Tests: `out/test-python.js`, `out/test-totals.js`, `out/test-extension.js` (*two derivations*, *bare =*).

### References

*In the model: Resolve Reference Path.* `@` names things by name, and each arrives in the formula as a typed value.

| Feature | Reference | Arrives as |
|---|---|---|
| **Same Row** | `@price`, `@basket size` | The same Example's or row's value, the longest name matching, case aside, an alias too |
| **Named Sibling** | `@price@Acme`, `@Acme@price` | A sibling's value, or a sub-Example's, in either order |
| **Other Concept Cell** | `@Order@price@Acme` | Another Concept's cell, in any `.aot` of the workspace. This file's own names win |
| **Concept Own Value** | `@Measurement@alias` | The value a Concept, or a kind above it, states on a line of its own |
| **Whole Concept** | `@Order` | A DataFrame of its Examples: sub-Examples depth-first, and rows of kinds beneath it, with `parent` and `kind` columns where needed |
| **Concept Column** | `@Order@price` | A Series. `@Order["price"]` is the column even where the Concept states a value of its own |
| **Sibling Record** | `@Acme` | A dict of its values |
| **Live Result** | `@raw`, `@Sales` | Another formula's result, run first when stale |
| **Row Range** | `@jan:@mar` | This row's cells from one column to another, the formula's own cell left out |
| **Column Range** | `@Revenue:@Cost` | This column's cells from one row to another. Ranges are a table's; line form has none |
| **Owner Line Column** | `total price: =sum(@price)` under a table | The whole column, on a line the Concept owns |

- **Computed Read.** A reference to a computed cell reads every digit the formula computed, never the cell's text, so three `=1/3` cells add up to 1.
- **Kind Above.** A name the Example leaves out is read from the nearest kind above that states it, and the longest name wins: `@discount cap` beats a `discount` column.
- **Local First.** A name is read locally first. A Concept gets its turn when that fails, or when it goes further:

  ```aot
  Person  |nationality|alias
  Socrates|RSA        |Paul
  Measurement
      person: Socrates
      alias: Paul =@Person@alias@Socrates     <- past the local 'person'
      mine: Socrates =@person                 <- the local one still wins
  ```

- **Number Name.** `@35` is the Example named `35`, never a column position.
- **Text At Sign.** `@` in a string or a comment is text, and right after an operand it is Python's matrix operator.

Tests: `out/test-derive.js`, `out/test-table.js`, `out/test-totals.js`, `out/test-python.js`.

### Totals

*In the model: Total Table Column.*

- **Six Totals.** `sum`, `average`, `count`, `min`, `max` and `median` take columns, ranges and values, keep the unit, and skip blanks. **Text Among Numbers** is an error; `count` counts it.
- **Python Own Total.** With a list, a generator or a named argument (`sum([1, 2])`, `max(xs, key=len)`), `sum`, `min` and `max` are Python's own.
- **Group Count.** `count()` in a grouped header is how many rows the group has. **Group Share:** `sum(@price)/sum(@Order@price)` is a group's part of the whole. **Blank Group:** a key with no value is named `(blank)`.
- **Nearest Formula Wins.** Where a cell's own, its row's and its column's formula could all fill it, the nearest does.

### Rules

*In the model: Hold Value To Rule.* A rule stands once, on the attribute, and holds every value it takes.

```aot
Order|price|vat =@price*0.2|discount =(5%, 10%, @max discount)|status =("draft", "sent")
A    |100  |20             |5%                                |draft
B    |40   |8              |10%                               |sent
    max discount: 15%
```

| Feature | Declared as | Holds |
|---|---|---|
| **Attribute Rule** | `status =("draft", "sent")` | Every value of the attribute: its Concept's Examples, its table's cells, the whole subtree. A nearer declaration shadows an outer one |
| **Header Rule** | `Order\|qty =(1, 2, 3)` | Every cell of the column |
| **Python Rule** | `discount =(5%, 10%, @max discount)` | Anything Python can say. References resolve per value, so each row reads its own |
| **Allowed Values** | `status =("draft", "sent")` | Membership. A tuple, list or set fills nothing in |
| **Definition** | `vat =@price*0.2` | The one value it computes, written into every value with no formula of its own |
| **Unit In Rule** | `discount (%) =10` | One plain number is in the column's unit. A list writes its units: `distance (km) =(100 km, 500 km)` |

- **Breach Warning.** A breach is a warning on the value, naming the rule, never in `V`. It stands until the value is edited or calculates again. **Broken Bound:** a rule that can't compute is one error, on its clause.
- **Empty Value Free.** An empty value is held to nothing.
- **Comparison Is Name.** `>=`, `<=`, `>` and `<` make no rule: `age >=18` is an attribute named `age >=18`, and `age: 25 >=18` the value `25 >=18`. A limit is a list of the values allowed, or a column that calculates whether each row keeps it, `within limit =@discount <= @max discount`.
- **Whatever Follows The Equals.** The rule is everything after the `=`, Python or not. One that is no Python fails when the file calculates, and its error says why.
- **File Rule.** A rule holds the rows of its own file only. The same Concept's rows elsewhere aren't held to it.
- **Checked On Calculation.** A file's rules are checked together when it calculates, and only where a value or an input changed.

### Unit arithmetic

*In the model: Compute Unit Quantity.* Units multiply and divide with anything, and add and compare only with what they convert to.

| Feature | Formula | Gives |
|---|---|---|
| **Unit Product**, **Unit Quotient** | `5 m * 3 m`, `120 km / 2 h` | `15 m²`, `60 km/h` |
| **Price Times Weight** | `$10/kg * 3 kg` | `$30` |
| **Converted Sum** | `5 km + 500 m` | `5.5 km`, once a Concept says a kilometre is 1,000 metres. Until then an error |
| **Cancelling Unit** | `10 km / 1000 m` | `10`, a plain number |
| **Percent Of Money** | `$100,000 * (1 - 30%)` | `$70,000` |
| **Missing Unit**, **Percent Minus Money** | `$100 + 5`, `$100,000 - 30%` | An error saying to write the unit. Only `0` needs none |
| **Unconvertible** | `$5 + €5`, `3 kg + 2 km` | An error: they don't convert |
| **Log Scale Sum**, **Zero On Log Scale** | `3 Np + 2 Np`, `3 Np + 5 W` | `5 Np`, and an error saying to convert one first. Comparisons convert by themselves; a zero can't be converted to a log scale |
| **Log Compound** | `3 dB / 2 km` | `1.5 dB/km` as written, converting to nothing |
| **Spaced Unit** | `5 km / rate` | 5 km divided by a rate. `7 % 3`, spaced, stays the remainder |
| **Unit Literal** | `@price + $5,000`, `@price*30%` | Written as anywhere else |
| **Compound Unit** | `m²`, `m^2`, `kg·m`, `km/h` | Powers, products and quotients, read as written |
| **Plain Float** | `float(@a)`, `math.sqrt(@a)` | An error asking for `.value` |

- **Unit Kept.** `.sum()`, `.mean()`, `.median()`, `.min()`, `.max()`, `.std()`, `.cumsum()`, sorting, filtering, `merge` and `groupby(...).sum()` keep the unit. **Group Spread:** `groupby(...).std()` is an error.
- **Result In Attribute Unit.** On a line, a result lands in the unit its attribute names, else the one its value is in: `length mm: 1 m =@length` becomes `1,000 mm`. **Result By Format:** it is written by the unit's format (`CHF 1,200`).
- **Result In Cell Unit.** A cell that says `150 mi` under `twice (km)` stays in miles, and a plain number takes the cell's unit. A cell holds the number alone, so Excel sums it. A result of the wrong kind is an error.

### When a file calculates

*In the model: Schedule Calculation.* As a spreadsheet does: change a number, move on, and every total is right. There is no timer. Set `aot.calculation` to `manual` for a file whose formulas write files or call services.

| Moment | What happens |
|---|---|
| **Typing Waits** | Typing on one line runs nothing. The results it will change fade |
| **Leave Cell Calculates** | `Enter`, `Tab`, an arrow or a click out of a cell you typed in |
| **Edit Calculates** | A paste, a fill, a deleted row: straight away |
| **Save Calculates**, **Switch Calculates**, **Blur Calculates** | A save, another editor, or another program taking the window |
| **Open Calculates** | Opening a file, and nothing starts if nothing is out of date |
| **Calculate Now** (`F9`) | Everything out of date, whatever reads nothing in the file (a date, a random number), and anything that failed |
| **Recalculate Everything** (`Ctrl+Alt+F9`) | A new session, then every formula |
| **Manual Calculation** | Only those two keys. An out-of-date formula says so |

- **Out Of Date Only.** A formula runs when its text, what it reads, or a Python file it names changed. **Right First Time:** after everything it reads, a defined column one calculation per row, and rules last. **Circular Reference:** a cycle runs nothing and names its members.
- **Several At Once.** Formulas that take a while run at the same time, each in a Python process of its own, up to eight (`aot.python.processes`) and never more than the machine has processors for. Each starts as soon as what it reads is there. A file of quick formulas uses one process. See [Several formulas at once](formulas.md#several-formulas-at-once).
- **Stop At Edit.** After a new edit, what is running finishes, nothing more starts, and the pass is planned again. **Session Stop:** a formula past `aot.python.timeoutMs` (15 s) stops its session, and the rest go on in a fresh one.
- **Calculating Status.** The status bar says `Calculating 3/12`, and a click stops it. Results land as they come, and what it didn't reach stays out of date.
- **Cursor Safe.** A result touches only the characters that change. A cell a cursor stands in waits. **Found By Address:** a line added meanwhile moves a result along; a formula changed meanwhile runs again. **Undo Joins:** one `Ctrl+Z` takes back a change and what it calculated where they are one undo step, as after `Tab` in a table. After a paste, a deleted line or an arrow key in free text the result goes first, and the change on the next press. What an undo or a redo put back stands until the next edit or `F9`.
- **Failure Waits.** A failure keeps the old value, says why on its line, and stops what reads it, until it or its inputs change, or `F9`.
- **One Session.** Each document has one Python session, kept with its live results. Helpers join it for a minute while its formulas are slow. **Session End:** it ends after five idle minutes off screen, on closing, or when a Python setting changes.
- **Copied Formula.** A copied formula arrives without a value, and fills when the file next calculates. **Volatile Formula:** `date.today()` updates when what it reads changes, or on `F9`.
- **Module Fade.** A changed Python file fades every formula naming it. **Peer Update:** on save, other open files reading this one update; closed ones when opened. **Settings Catch Up:** turning formulas on, or calculation to automatic, catches up at once.
- **First Formula Offer.** The first formula offers **Turn on formulas**, once a session. **No Python Notice:** with no Python, one notice offers **Get Python** or **Set Up with uv**. **Untrusted Notice:** an untrusted workspace says why nothing runs, with **Manage Workspace Trust**. **Extension Stop:** the sessions stop with the extension.

Worth knowing about several at once:
- A formula knows what another did only through `@`. A variable one sets in the sidecar, or a file it writes, can't be counted on by another: they may run in either order, in different processes.
- A Python file loads in each process that uses it, so keep slow or lasting work, such as opening a connection, inside a function.
- A result that can't be sent (a generator, a lambda, a table over 2 MB) stays in the process that made it, and what reads it runs there too.
- Every limit, `aot.python.maxMemoryMb` included, is for each process.

Tests: `out/test-recalc.js`, `out/test-pool.js`, `out/test-python.js`, `out/test-extension.js`.

### What a result writes

*In the model: Write Result Value.*

| A formula returns | Writes |
|---|---|
| **Number Result** | `3,628,800`: separated, every digit, no scientific notation, in its cell's or attribute's unit |
| **Date Result** | `2026-09-22`, or `2026-09-22 14:30` |
| **Truth Result**, **Missing Result** | `Yes` / `No`, and nothing for `None` or NaN |
| **Short Text** | The text, a pipe bent to `¦` |
| **Table Cell Text** | The cell, a pipe bent to `¦` and a line break written `↵` |
| **Long Text** | Text over 120 characters (`aot.python.maxInlineText`) or with a line break: a file `aot.files/<address>.md`, its path the value |
| **Picture** | A Figure, an Axes, a PIL image or image bytes: `aot.files/<address>.png`, and hover shows it |
| **Frame Summary** | A DataFrame on an attribute: `<DataFrame 1,204 rows × 4 cols>`, kept live for references |
| **Object Summary** | Anything else: `<list 3 items>`, `<dict 2 keys>` |
| **Written Table** | A frame, records or a grid on a Concept: its table, rows numbered unless a column named after the Concept names them. The formula owns the rows: each calculation replaces them |
| **Bare Line Tables** | A dict or a list of grids: each its Concept's table, names read with `_` as a space and a capital first. A new one goes under the line, an existing one is replaced, one with its own formula is left to it, and none is deleted |

- **Typed Number Untouched.** A number you typed is never reformatted: a typed `1815` stays. A computed year reads `2,026`, so return text or a date.
- **Header Kept.** A table written again keeps its header's aliases, units, rules and formulas, and the lines under it. One it finds indented under its Concept turns flush.
- **Safe File Name.** A file is named by the value's address in safe characters, never by Python's choice.
- **Data Never Code.** An `=` that would open a formula is doubled, and an operator in a name made full width, so a downloaded `x =os.system(…)` stays text.
- **Credential Refused.** A private key, or an AWS, GitHub, Slack, Anthropic, OpenAI-style or Google key, isn't written. **Result Size Cap:** a result over 8 MB stops its session.

### How a result shows

*In the model: Show Formula State.*

| Feature | Shows as |
|---|---|
| **Silent Success** | Nothing, as a spreadsheet's cell says nothing |
| **Failure Note** | `✗ 'units' isn't a known name · 16:04`, with Python's message and traceback in the tooltip. **Plain Error:** common errors read plainly |
| **Calculating Note** | Past a quarter of a second, the formula is underlined and its line ends in `⟳ calculating · 3 s`, with the column's name in a table. One waiting its turn says `waiting to calculate` |
| **Not Calculated Note** | `– did not calculate · 16:04` |
| **Left Alone Note** | `ⓘ 'Plan' left to its own formula`, or `'Old' no longer written` |
| **Row Note** | One note for a row of formulas, naming the first in trouble, a line for each in its tooltip |
| **Run Hover** | `Calculated 2026-09-23 16:04:11 in 12 ms · python 3.13.0 · pandas 2.2.2`, kept across restarts |
| **Stale Fade** | A value older than its formula is faded until it calculates |
| **Written Table Tint** | A table a formula wrote is tinted |
| **Replaced Value** | A warning on a number a formula replaced: `The cell said '99,999', but its formula gives '35,000'`, until it is edited or the file closes |
| **Two Writers** | A warning on a bare line returning a Concept another place writes |

**Short Number.** The file keeps every digit, and the screen shows the first useful ones. With the cursor in the cell, on hover and in a copy, you see them all. `aot.shortNumbers` turns it off.

| Feature | Stored | Shown |
|---|---|---|
| A whole number | `1,180,591,620,717,411,303,424` | Every digit |
| **Fifteen Digits**: round to 15 significant, drop zeros | `0.30000000000000004` | `0.3` |
| Three decimals or fewer show in full | `13.225` | `13.225` |
| **Repeating Overline**: a block of 1 to 3 digits (not all 0s or 9s) that comes at least 3 times and runs through the last 5 digits | `0.3333333333333333` | `0.3̅` |
| **Cut Number**: anything else, the leading decimal zeros and 3 digits, cut rather than rounded | `0.363466035246486` | `0.363...` |

- **Aligned Short Form.** A sign or currency stays in front, a unit behind, brackets around, and in a table the padding goes at the end, so the pipes stay lined up.

### The repository's Python

*In the model: Load Python Module.* Any Python file of the repository serves a formula, with no `import`.

| Feature | In a formula | Reaches |
|---|---|---|
| **Sidecar** | A public name of `aot.files/<file>.py` | In scope for that file's formulas, ordinary Python with ordinary tools |
| **Module By Name** | `finance.revenue(@Sales)` | `finance.py` in `aot.files`, else at the root, else the one file of that name anywhere |
| **Dotted Module** | `tools.finance.revenue(@Sales)` | `tools/finance.py`. A folder of Python is a package |
| **Module By Path** | `aot.use("tools/my helpers.py")` | A file whose name is no identifier |

- **Library First.** The standard library and installed packages come before the repository, so an `os.py` in it shadows nothing. Submodules import as they are reached.
- **Two Files One Name.** Two `finance.py` files are an error naming both, and the dotted path to write instead. **Skipped Folders:** virtual environments, `node_modules`, `__pycache__` and hidden folders are never searched.
- **Changed Module.** A module changed on disk is imported again on the next calculation. **Nested Import:** one it imports isn't followed; `Ctrl+Alt+F9` takes it in.
- **Always There.** `math`, `statistics`, `re`, `json`, `random`, `itertools`, `functools`, `Path`, `date`, `datetime`, `timedelta`, `Decimal`, `Counter`, `defaultdict`. **Background Libraries:** `pd` and `np`, once formulas are on. **Lazy Libraries:** `plt` (no window opens), `sns`, `stats`, `Image`, `requests` and `relativedelta`, the first time they're used.
- **Missing Library.** A missing library fails on its line alone, naming what installs it. **Without Pandas:** `@Order` is a list of dicts, and a column a list with `sum`, `mean`, `min`, `max` and `count`.
- **Formula Api.** `aot.concept(name)`, `aot.examples(name)`, `aot.frame(name)`, `aot.image(value)`, `aot.text(value)`, `aot.quantity(5, "km")`, `aot.grid(header, rows)`, `aot.use(path)`, `aot.tree`, `aot.file`, `aot.files`; and on a quantity `.value`, `.unit`, `.to("mi")`.
- **No Input**, **No Exit.** `input()` and `exit()` are refused.
- **Function Link.** A function a Python file here defines is underlined, and `Ctrl`+click opens it. **Function Hover:** its signature, docstring and file. **Function Stub:** a lightbulb writes one the sidecar lacks. **Move To Sidecar:** a lightbulb moves a formula there as a function, each reference a parameter. **Calculate Lightbulb:** Calculate now.
- **Own Write Allowed.** What the editor wrote for you (a stub, a moved formula) runs without asking. **Environment Report:** *Show Python Environment* lists the interpreter, its libraries and its guards.

### The environment (uv)

*In the model: Set Up Python Environment.* **AOT: Set Up Python Environment (uv)** gives a repository its own libraries, the same for everyone.

1. **Project**, **Offered Libraries.** Pick from pandas, numpy and matplotlib (those three ticked), seaborn, scipy, pillow, requests, python-dateutil, openpyxl and pyarrow. They go into `aot.files/pyproject.toml`. A repository already a uv project is used as it is.
2. **Lock.** `uv lock` resolves them into `uv.lock`, built wheels only.
3. **Review.** It shows every package it would install, and any from outside PyPI. Nothing installs without **Install**.
4. **Install.** Exactly the lock, into `aot.files/.venv`, compiled to bytecode.

- **Per System Environment.** `.venv-linux` and `.venv-darwin` elsewhere, so Windows and WSL keep one each. **Unchanged Project:** an unchanged project installs without asking; one changed since is reviewed again. **Run Never Installs:** a run says once that the project moved on, and uses what's installed.
- **Interpreter Choice.** `aot.python.manager`: `auto` (`aot.python.path`, else the environment, else Python on PATH), `uv`, or `python`. **Python Three First:** off Windows, `python3` before `python`. **Isolated Start:** an environment starts with `-I`.
- **Interpreter Hash.** The environment's Python runs only while it is the one the setup made. **Foreign Environment:** a `.venv` the setup didn't make is replaced, never used. **Uv Location:** `aot.uv.path`, else PATH. **Uv Limit:** ten minutes.

### Guards

*In the model: Guard Python Process.* A `.aot` with formulas is a program. [Trust](trust.md) says what these stop and what they don't.

**What may run at all**
- **Formulas Off.** Nothing runs until you turn formulas on. **Untrusted Workspace:** and never in a workspace VS Code doesn't trust.
- **User Settings Only.** The switch, the interpreter, uv and every guard are your settings, which no repository can set.
- **Programs From Path.** `python` and `uv` are found on PATH alone, never in the folder a run starts in.

**What is asked first**
- **Formula Consent.** A formula or rule written here runs. One from outside waits, the status bar saying `Formulas paused`, with **Enable** and **Show Them**. **Brought In Code:** a store coming home or a reconciled peer waits too. **Save Counts As Yours:** what you save here is yours.
- **Python File Consent.** Each Python file is asked about once, by a hash of its content, and again when it changes outside the editor. **Show Changes** opens the version you allowed beside it.
- **Install Review.** An install lists what it would install before anything happens. **Answers Kept Locally:** every answer is kept by VS Code, never in the repository. **No Import Path:** no repository folder is on Python's path, so nothing in it can stand in for a library.

**What the process is held to**
- **Memory Cap.** 4,096 MB for each process, by the operating system (`aot.python.maxMemoryMb`). **Blas Threads:** numpy's math library uses four threads.
- **No Subprocess.** It can't start another program (`aot.python.allowSubprocess`). **Network Switch:** nor reach beyond this machine, when you turn that off (`aot.python.allowNetwork`).
- **Credential Places.** It can't read `~/.ssh`, `~/.aws`, the browsers' profiles and other places credentials are kept. **Withheld Secrets:** nor see the secrets in the editor's environment, such as `GITHUB_TOKEN`.
- **Guards Never Lifted.** All of these are set before any repository code runs. **Audit Hook Limit:** Python's own refusals stop ordinary code, not code written to escape; only the operating system's limits hold against that.

### Parking

*In the model: Park Formula Store.*

```aot
Invoice|price|vat =@price*0.2     Invoice|price|vat
INV-1  |100  |20               ⇄  INV-1  |100  |20
```

- **Park Key.** `` Ctrl+Shift+` `` takes every formula and rule out of the data, and the same key puts them back. **Fresh Run First:** everything calculates first, so what parks is current. **Narrowed Grid:** the tables align to their data.
- **Formulas Store File.** They go to `aot.files/<file>.formulas`, with the versions that computed them. **Store Is State:** the file is parked while its store exists. Commit it, and review it like code.
- **Addresses.** **Example Address** `@Invoice@vat@INV-1`. **Concept Address** `@Invoice@tax rate`, or `@Sales` for a Concept's own formula. **Nested Address** adds a segment per Example. **Constraint Address** `@Order@status: ==("draft", "sent")`, in the store's own spelling. **Bare Line Address** `@=Sales@Region: =load_all()`, coming home above the first Concept beneath it, `^` marking one it didn't write. **Bare Line Stays:** one with no Concept beneath it stays in the file.
- **Parked Rule Checked.** A parked rule still holds its values, in the editor and `check.js`, not in `verify.js`. A parked definition still defines. **Value Only Cell:** a cell holding only a formula parks, leaving its value.
- **Nothing Invented.** A parked formula that names nothing any more is deleted with the store when the rest come home. The status bar says how many, and which.
- **Parked Tint.** Parked values and attributes are tinted (`aot.parkedValueMarks`), so a computed number never looks typed. **Parked Hover:** the formula, its address, and a click to put them back.
- **Store Watched.** A store pulled, edited or deleted changes the marks at once. **Unpark Runs Nothing.** **Parse First:** a file that doesn't parse neither parks nor unparks.

Tests: `out/test-park.js`, `out/test-uv.js` (the real uv), `out/test-python.js` (the real Python).

## Edit

*In the model: Edit Model Text.* A table edits as a spreadsheet does, and a Concept written as `- Example` lines edits like a table too. [Tables](tables.md) is the full reference.

### Moving between cells

*In the model: Travel Table Cell.*

| Feature | Key | Goes to |
|---|---|---|
| **Next Cell** | `Tab` | The next cell, highlighted. Past the last, a new row at the table's indent |
| **Previous Cell** | `Shift+Tab` | The previous cell, wrapping to the row above |
| **Next Row** | `Enter` | The same column of the next row, adding one at the bottom. `Shift+Enter` leaves the table with a new line |
| **Cell Up**, **Cell Down** | `↑`, `↓` | The cell above or below, highlighted |
| **Cell Left**, **Cell Right** | `←`, `→` on a highlighted cell | The cell beside it |
| **Row Start** | `Home` on a highlighted cell | The row's first cell |
| **Cell Start** | `Home` while editing a cell | Its first character. In a formula, its `=`, then the value in front of it |
| **Edge Of Data** | `Ctrl+`arrow | The last filled cell before a gap, the next filled cell from an empty one, or the table's edge. `←`/`→` only from a highlighted cell; with a caret they step a word |
| **Table Corner** | `Ctrl+Home`, `Ctrl+End` | The Concept's name, or the last row's last cell. Again, the file's top or bottom. `Shift` selects |

- **Several Cursors.** `Tab`, `Shift+Tab` and `Enter` move each cursor in its own row, bottom up. If one stands off a table, the key is VS Code's own.
- **Divider Stepped Over.** Keys pass a divider, which holds no cells. **Own Key Elsewhere:** off a table each key is VS Code's own. **Suggestion Keeps Tab:** an open suggestion list or snippet keeps `Tab` and `Enter`.

### Selecting cells

*In the model: Select Table Cell.* A highlighted cell is **Ready**, as in Excel: typing replaces it. A caret in its text is **Edit**.

| Feature | Key | Selects |
|---|---|---|
| **Ready Cell** | A click on a value, a name or a header cell | The whole of it, so typing replaces it. The caret stands after its last character |
| **Edit Caret** | A second click in it | A caret where you clicked |
| **Formula Highlight** | A click on a cell with a formula | The formula alone. Typing writes a new one; `Delete` leaves the value as typed |
| **Plain Caret** | A click on a `...` line | Just a caret |
| **Edit Cell** | `F2` | From Ready to Edit, the caret at the end. With a caret already there, `F2` renames |
| **Plain Text Table** | `Esc` | The table as plain text until the cursor leaves it, or an edit crosses its first line: every key is VS Code's own, a click is only a click, and rows aren't redrawn. What you typed stays. It also takes off a copy's dashed border |
| **Select Table** | `Ctrl+A` | The cell you're editing; again, the table; again, the file. From a highlighted or empty cell, the table at once |
| **Grow Range** | `Shift+`arrow | A row or column more, or less |
| **Range To Edge** | `Ctrl+Shift+`arrow | To the edge of the data. From the header or a name, the values below or beside |
| **Select To Corner** | `Ctrl+Shift+Home`, `Ctrl+Shift+End` | To the table's corner |
| **Type Into Active** | Typing with a range | The active cell alone |
| **Fill Range** | `Ctrl+Enter` | Every cell gets what the active cell holds |
| **Empty Range** | `Delete` | Every cell emptied |

- **One Selection Range.** A range is one selection and a highlight, however many cells: fifty thousand rows select at once.
- **Free Text Click.** In free text a click is only a click, as anywhere in VS Code. A drag or a double-click selects as usual, in a table too.

Tests: `out/test-cells.js`, `out/test-extension.js` (*cells*).

### Copying and pasting

*In the model: Select Table Cell, Exchange Spreadsheet Table.* A table goes to Excel and back by copy and paste; nothing is written beside your `.aot`. See [Copying to and from Excel](tables.md#copying-to-and-from-excel).

- **Copy Cells.** `Ctrl+C` copies a cell or a range as tab-separated values Excel pastes as cells. For a paste back here, the cells as written, formulas included, are kept beside it. **Cut Cells:** `Ctrl+X` empties them too. **Copy Border:** a dashed border marks what was copied, until the next edit or `Esc`.
- **Copy Table.** `Ctrl+A` until the table is selected, then `Ctrl+C`, copies it as cells: the header names each column as its attribute is named, and each cell gives its value without its formula. A divider and a `...` line hold no cells. A line break goes as a space. **Cut Table:** `Ctrl+X` takes the lines out too. **Copy Whole Rows:** rows selected by their line numbers copy and cut the same way, without the header, and rows a filter hides go too.
- **Paste Across.** `Ctrl+V` in a table spreads tabbed or multi-line text over the cells from the cursor's, adding rows but never columns. It arrives as data: a leading `=` stays text, and a pipe becomes `¦`. **Fill Paste:** one cell fills a range, and a block that fits a whole number of times is tiled. **Own Formula Paste:** formulas from your own copy are carried as a fill carries them.
- **Paste Own Table.** A table you copied here pastes back as it was written, formulas, dividers and `...` lines included, on lines of its own; over cells, it fills them. Only the last copy made in this window is known as yours: after a restart it's tab-separated values.
- **Paste Spreadsheet Table.** Cells copied from Excel, Google Sheets or LibreOffice Calc are a table as soon as they are pasted outside one, and so is any text that is plainly a grid (two rows or more, as many tabs on each, a name starting each). The first row is the header: its first cell capitalised, the rest lowercased. Nothing in it reads as a formula, a bound or a default, and a blank corner is an error to fill in. On an empty line, even one right under a table, it is a new table.
- **Paste As Text.** *Paste As…* or *Insert Plain Text* gives the text instead. Tab-separated lines from Notepad aren't recognised: the lightbulb on them offers **Create Table**.

Worth knowing:
- Pasting cells as a table, and [pasting files](#files-you-cite-or-paste), needs VS Code 1.97 or later. While a copy made here is held, text pasted into a `.aot` waits for the extension first. A key typed before the answer cancels the paste, which is VS Code's rule.
- A table copied here pastes into a document as tab-separated text. Press `Esc` first to copy it as written.
- A row with no name but dashes (`|-|-`, an accountant's zero under a blank label) reads as a divider.

Tests: `out/test-cellpaste.js`, `out/test-extension.js` (*copy and paste*).

### Reshaping a table

*In the model: Reshape Table Grid.*

| Feature | Key | Does |
|---|---|---|
| **Move Column** | `Alt+←` / `Alt+→` | Moves the column, header and all, or every column the selection touches |
| **Trade Name Column** | `Alt+←` on the second column, `Alt+→` on the first | The two trade places: the other column names the Concept and the rows, and the names become a column, each header cell cased for what it now is. Not with a parent column, or a formula in either column |
| **Move Row** | `Alt+↑` / `Alt+↓` | Moves the row, or every selected row, over a divider into the next group. The selection follows |
| **Insert Column** | `Alt+Shift+→` | An empty column to the right of the cursor's, as many as the selection spans |
| **Delete Column** | `Alt+Shift+←` | The cursor's column. The name column is never copied or deleted by a column key |
| **Insert Row Below** | `Alt+Shift+↓` | An empty row below, as many as the selection spans |
| **Delete Row** | `Alt+Shift+↑` | The row, and every row whose parents lead back to it |
| **Copy Row**, **Copy Column** | `Ctrl+Alt+`arrow | Copies the whole row above or below itself, its parent cell kept, or the whole column beside itself |
| **Copy Cell** | `Ctrl+Alt+Shift+`arrow | The cell into its neighbour, following it. Down past the last row adds one; sideways never grows the table |
| **Cut Cell** | Cut Cell Up, Down, Left, Right (no key) | The cell into its neighbour, emptying it |
| **Insert Cells** | `Ctrl+Shift+=`, `Ctrl+`numpad `+` | Whole rows selected: rows above. Whole columns: columns to the left. Otherwise a list asks |
| **Delete Cells** | `Ctrl+-`, `Ctrl+`numpad `-` | The same, shifting back. A shift that would push a value past the last column does nothing, and says why |
| **Fill Down**, **Fill Right** | `Ctrl+D`, `Ctrl+R` | The cell above or to the left into the cursor's, or the first selected row or column into the rest |
| **Formula From Above** | `Ctrl+'` | The formula of the cell above, without a value until the file calculates |
| **Value From Above** | `Ctrl+Shift+'` | The value of the cell above, its formula left behind |
| **Indent Whole Table** | `Ctrl+A` until the table is selected, then `Tab` | The table and the lines under it one level in, or with `Shift+Tab` out, kept selected |
| **Nest Row**, **Lift Row** | Palette commands | The row above's name in the parent cell, or its parent's parent. Adds the column when there is none |

- **Formula Down Column**, **Formula Across Row.** Copy a cell's formula along its column or row, from the lightbulb or the palette. **Define Column:** a formula every row shares moves onto the header, each cell keeping its value.
- **Fill Carries Text.** A fill or copy carries text as written, a formula arriving alone. The header and the name column are never its source.
- **Refile Table.** VS Code's own `Ctrl+]` and `Ctrl+[` file the whole table under another parent. **Tab Never Moves Row:** in a table `Tab` only travels cells, since a table nests only through its parent column.

Keyboard layouts where the right `Alt` is AltGr lose some of these keys. [Tables](tables.md#the-table-editor) says which, and what to do.

### Sorting, folding and filtering

*In the model: Arrange Table View.*

| Feature | Key | Does |
|---|---|---|
| **Sort Rows** | `Ctrl+Alt+S` | Sorts the cursor's group of rows by its column, or by name on the name column |
| **Sort Every Group** | `Ctrl+Alt+S` on the header | Every group of the table, each within itself |
| **Several Column Sort** | `Ctrl+Alt+S` with columns selected | By each column, left to right, ties by the next |
| **Reverse Sort** | `Ctrl+Alt+S` again | The other way, every column of it |
| **Sort Free Text** | `Ctrl+Alt+S` in line form | The Examples under the Concept, by the attribute on the cursor's line |
| **Fold Table**, **Fold Group**, **Fold Tree** | The arrow beside a header, a divider, or a Concept or Example | Folds the table, the group or that branch to its line |
| **Filter Column** | `Ctrl+Shift+L` | Lists the column's values with how many rows hold each, the cell's ticked. `Enter` shows only the rows holding what is ticked |
| **Filter Condition** | Typed in that list | `>1000`, `<=5`, `!= Acme`, `contains acme`, `blank`, `not blank`. Numbers and dates compare as such |
| **Narrow By Column** | `Ctrl+Shift+L` on a second column | Rows passing every column's condition |
| **Show Every Row** | `Ctrl+Shift+L` on the header, or a click on the count | Every row again |

- **Number Order.** Numbers sort as numbers when every filled cell reads as one, currency, `%`, units and commas aside. Otherwise as text, `Item 2` before `Item 10`. **Blanks Last:** whichever way. **Sort Report:** the status bar says `sorted by region, price`. **Sort Keeps Parents:** a child sorted above its parent still names it.
- **Filter Count.** The status bar says `12 of 5,000 rows`. **Filter Is A View:** hidden rows are folds. Formulas read every row, no check is excused, and selections, sums and profiles leave them out. **Edit Keeps Filter:** a changed row stays in view until the next filter.
- **Saved Filter.** A filter is saved as one line under its table, followed when edited by hand or pulled: `... showing region = EU, US; price > 1000`. Deleting it shows every row. **One Filter Per File:** the first such line, and the table above it.
- A row's kind (`Big Order`) isn't in a filter's list, since it's worked out when the file calculates and the filter reads the text.

### Adding up

*In the model: Summarise Table Column.*

- **Selection Sum.** Selecting cells puts `Sum $1,350 · Average $450 · Count 3` in the status bar, read from the text. **Mixed Units:** cells in different units show their count and `mixed units`. **Hidden Rows Out:** rows a filter hides are left out.
- **Auto Sum.** `Alt+=` writes the column's total under the table as a formula, `total price: =sum(@price)`: a line for each column selected, or the cursor to one already there. **Free Text Sum:** in line form, under the Concept.
- **Summarise Column.** From the palette or a click on the sum: Sum, Average, Count, Min, Max or Median, written the same way.
- **Column Profile.** Hover a header, or an attribute's declaration line: cells, blanks, distinct values and the commonest, and for numbers the minimum, maximum, sum and average.

### Drawing and flipping

*In the model: Draw Table Grid.*

- **Format Document** (`Shift+Alt+F`) aligns every table and renews `N. ` numbering. It computes nothing.
- **Left Aligned.** Each value is padded on its right to its column's width, with no spaces around the pipes. **One Row One Line:** a long cell is never broken, so a column is as wide as its widest cell. **Last Cell Ends Row:** a row ends at its last written cell. **Closing Pipe Kept:** a table with no attributes keeps its closing pipe. **Divider Plus:** a divider is drawn with `+`, an older `---|---` rewritten.
- **Align While Typing.** Each character draws the row again, in the same undo step, and the cursor stays right behind what you type. A table over 2,000 rows re-pads only the row being typed. `aot.alignWhileTyping` turns it off. **Smallest Edit:** a table key edits only what changes, so `Tab` in an aligned table edits nothing.
- **Table Scaffold.** A `|` on an empty line grows a header and an empty row, the Concept's name and inherited attributes filled in, undone by one `Ctrl+Z`. **Table From Selection:** *Create Table from Selected Lines* turns CSV, TSV or space-aligned lines into a table. **Table From Tab Lines:** the lightbulb does it for tab-separated lines pasted outside one.
- **Flip Concept.** `Ctrl+Alt+T`, `Ctrl+K T` or the right-click menu writes the Concept at the cursor as free text, and back as a table. The cursor stays on the same idea.

```aot
Person                                  Person   |first name|age
    first name                          Aristotle|A         |10
    age                        <-->     Socrates |Sokrates  |20 =10+10
    - Aristotle
        first name: A
        age: 10
    - Socrates
        first name: Sokrates
        age: 20 =10+10
```

- **Flip Keeps All.** Every Example, value and formula as typed, an alias and rules riding on the header. It computes nothing. **Flip Defaults:** a default a row needs goes in the header (`Invoice: EUR|…`). **Flip Nests:** a sub-Example becomes a row naming its parent, and back. **Flip Dividers:** a blank line above an Example becomes a divider, and back. **Flip Notes:** a `...` becomes a `...` column or line, and back.
- **Flip Lines Under.** What no row says (a value, a formula, a Map, a sub-Concept) goes one level under the table, and comes back first, the maintained note staying last. **Flip Back Declares:** a header cell comes back as an attribute line. **Flip Empty Concept:** a Concept with no Examples becomes its header alone. **Unnamed Row:** a row with no name becomes a `- ` waiting for one. **Tables Kept Apart:** a blank line keeps two tables from merging.
- **Flip Widens.** An attribute one Example only declares becomes a column for all, and the flip says so. **Flip Stops:** two values for one attribute, allowed values written as lines, or a row defined by a formula stop it, with an error on the exact line, and nothing changes. **No Flip Bulb:** the flip isn't on the lightbulb, which it would light on every line.

Tests: `out/test-derive.js` (*flipForm*), `out/test-livealign.js`, `out/test-table.js`.

### Editing lines

*In the model: Edit Example Line.* A Concept written as lines is a grid: each Example a row, each attribute a column, each value line a cell. **Line Grid:** every table key works there but `Tab` and `Enter`.

| Feature | Key | Does |
|---|---|---|
| **Tab Indents** | `Tab`, `Shift+Tab` | Indents the line four spaces, or outdents it, wherever the cursor stands, and the cursor keeps its place in the text. Several lines alike |
| **Copy Value** | `Ctrl+C` with nothing highlighted | The value the cursor is in, and its formula. In an attribute's name or on an Example's line, the line |
| **Move Example** | `Alt+↑` / `Alt+↓` | An Example over its neighbour, sub-Examples along, a blank line between them staying put |
| **Copy Example**, **Insert Example**, **Delete Example** | `Ctrl+Alt+↑`/`↓`, `Alt+Shift+↓`, `Alt+Shift+↑` | An Example and its lines copied, an empty `- ` below, or an Example and its sub-Examples deleted |
| **Swap Attribute**, **Delete Attribute**, **New Attribute**, **Copy Attribute** | `Alt+←`/`→`, `Alt+Shift+←`, `Alt+Shift+→`, `Ctrl+Alt+←`/`→` | The attribute's lines swapped with a neighbour's, deleted everywhere, an empty declaration opened, or duplicated |
| **Rows And Columns** | `Ctrl++`, `Ctrl+-` | Insert or delete an Example, or an attribute |
| **Toggle Map** | `Ctrl+/` | A line out of the model as a Map, and back |
| **Today**, **Now** | `Ctrl+;`, `Ctrl+Shift+;` | Today's date (`YYYY-MM-DD`), or the time, anywhere |
| **Formula To Siblings** | *Copy Formula to Sibling Examples* | A value's formula to the same attribute of every sibling Example |

- **Declaration Header.** The column keys work on the attribute's declaration line too. **Cell Becomes Line:** a value filled into an Example that lacks the attribute gets a line, in column order. **Empty Cell Removes Line:** an emptied value's line goes. **Only Its Lines:** a key edits only the lines it is about. **Vocabulary Untouched:** on allowed values listed under an attribute, the key is VS Code's own.
- **Number Examples.** An `N. ` in front of one Example numbers all its Concept's Examples, on save and Format Document, and references follow. **Number Concepts:** `1. ` on a Concept numbers its whole scope, `1.`, `1.1`, `1.1.1`. **Numbering Off:** deleting one number takes off the whole scope's, on the next save.

  ```aot
  Recipe
      - 1. Mix
      - Bake              <- becomes 2. on save
      - 4. Serve          <- becomes 3.
  Note
      recipe: 4. Serve    <- becomes 3. Serve
  ```

- **Auto Close**, **Surround.** Brackets and double quotes close as you type and surround a selection. An apostrophe is a letter of a name, never paired. **Editor Defaults:** a `.aot` opens with four-space tabs, VS Code's word list off and suggestions in values on.

Tests: `out/test-lineform.js`, `out/test-derive.js` (*renumber*), `out/test-extension.js` (*free text*).

## Find your way

*In the model: Navigate Model Link.* Every idea one click, or one hover, from what it names.

### Links

*In the model: Link Crosslink Target.* An underline marks a link: solid to a Concept, dotted to an Example or a default, each in its text's own colour.

| Feature | Underline | Links |
|---|---|---|
| **Attribute Is Concept** | Solid | An attribute's last words to the Concept they name, the longest run winning. With an `(alias)`, the alias alone |
| **Concept Contains Concept** | Solid | Each longest run of words in a Concept's name or alias naming another Concept, never the whole name |
| **Value Is Example** | Dotted | A value to the Example it names, case aside. A parent cell links its row |
| **Value Is Default** | Dotted | A value equal to its type's default, to the Concept's line |
| **Attribute Is Unit** | None | A unit's alias, said on hover |
| **Reference Path Links** | Underline | Each name of `@Order@price@Acme`, to its Concept, its column and its row, in this file or another. In a rule's bound too |
| **Url Link** | Underline | A URL, opened in the browser |
| **File Link** | Underline | A value that is a real file: absolute, beside the `.aot`, from the workspace root, or from home with `~/`. Spaces are fine; an extension must start with a letter |
| **Example File Link** | Underline | An Example or a row whose name is such a file |
| **Repository Copy** | Underline | A cited file outside `aot.files`, to the copy of its name held there |
| **Python Definition Link** | Underline | A function a formula calls, to its `def` |
| **Note Place Link** | Underline | Each `file.aot:12` of a maintained note, to the Concept's line now |

- **Colour Kept.** A link keeps its text's colour. The underline alone tells the kinds apart. **Repository Wide:** links reach every `.aot` of the workspace, this file's own winning ties.
- **Go To Definition** (`Ctrl+click`, `F12`) jumps to the defining line. **Find References** (`Shift+F12`) lists every place a Concept or Example is declared or used, and on a column, the formulas that read it.

### Hover

*In the model: Hover Model Node.*

| Feature | Hover | Says |
|---|---|---|
| **Example Details** | A linked Example, or its own line | Its owner, its line and every value. On its own line, up to eight places it is used |
| **Concept Chains** | A Concept, a link to one, or a header with typed columns | Every dependency chain, each Concept a link, on into other files. A chain that comes back on itself is marked a cycle |
| **Concept Content** | A Concept's or an Example's name | Its Gödel number (`2 · 13² · 19⁴`, or its size past thirty digits), each attribute and where an inherited one came from, what it overrides, and its nearest sibling and how they differ |
| **Unit Worth** | A unit's alias | `Length ▸ Kilometre (km)`, and what one is worth |
| **Url Metadata** | A URL | Its status, type and last change, from one cached HEAD request. Never to an internal address, nor in an untrusted workspace. Off with `aot.urlMetadata` |
| **Image Preview** | A picture: a URL, a file, a cell or an Example | The picture |
| **Reference Read** | An `@` reference | What it names, where, and what the whole of it reads |
| **Run Details** | A computed value | When it calculated, how long it took, and with which Python |
| **Function Signature** | A function a formula calls | Its signature, docstring and file |
| **Parked Formula** | A parked value or attribute | The formula or rule, its address, and a click to put them back |
| **Note Count**, **Note File**, **Note Line** | A maintained note: `N more`, a file, or anywhere else | Those Examples where they are written, that file's, or the whole extension, each a link |
| **Python Table**, **Cell Origin** | A table a formula wrote, or a cell | That every row is the formula's, or what computed the cell |

- **Plain Links Only.** A hover's links open files alone, so no value can become a command.

### Rename

*In the model: Rename Model Name.*

- **Rename Everywhere** (`F2`). A Concept, an Example or an attribute, on a line or in a table's header or first column: its declaration, every link to it, and every `@` reference. **Attribute Scope:** the copies its host's Examples carry, the rule that governs it, and an attribute wearing a renamed Concept's name follow too.
- **Case Kept.** A lowercase span stays lowercase, any other goes as typed, so Concepts stay capitalised. **Spelling Kept:** a span that resolves through an alias or a plural keeps its spelling.
- **Across Workspace.** The same Concept and every reference in other files, left unsaved for you to review.
- **Rename By Typing.** Type over a used name, and once the cursor leaves it (or you save, or switch editors), one notice offers to update its uses: *'Socrates' is now 'Sokrates' — 3 uses still say 'Socrates' — 2 here, 1 in bank.aot*. One edit, one undo. **Offer On Lightbulb:** it stays on the lightbulb until taken, dismissed or moot. **Merge Warning:** a new name that already names another says so. **Undo Starts Nothing:** undo and redo never start one.
- **Ghost Nudge.** In a used name, faint text says `2 uses elsewhere`. In a usage, `names 'Person' — typing changes just this one`.
- **Synonym Rename.** The synonym lightbulb folds one name into the other through the same rename.
- **Rename Gaps.** Names inside a row's formula, or a grouped table's header formulas, don't follow yet.

### Completion

*In the model: Complete Typed Value.*

| Feature | Typed | Offers |
|---|---|---|
| **Reference Completion** | `@` | The columns, then the Examples, then the repository's Concepts. A table inserts `Name@` and asks again |
| **Value Completion** | A value, or a pipe or space in a typed cell | The Examples of the Concept that types the attribute, other files' and its kinds' included |
| **Default First** | The same | The type's default first |
| **Whole Value Replaced** | A pick | The whole value, so `New York` after `New Y` is written once. **Pick Replaces:** picking `list price` after `@list p` writes `@list price` |
| **Formula Names**, **Module Members**, **Table Columns** | `=`, `finance.`, `@Sales.` | The sidecar's functions and the repository's modules, that module's functions, or the table's columns |

- **Word List Off.** Only Examples, a default and a formula's own lists pop up. VS Code's list of every word in the file is off.

### Where you are

*In the model: Show Model Position.*

- **Outline**, **Breadcrumbs.** The tree as symbols. **Sticky Header:** a table's header stays pinned while its rows scroll. **Go To Symbol** (`Ctrl+Shift+O`) finds any Example by name, rows included.
- **Cell Address.** The status bar says `Person ▸ Socrates ▸ occupation`. **Hidden Formula:** it shows a formula the cell doesn't, on its header or parked, and a click goes to the header.
- **Chain Inlay.** The dependency chain in small print at the end of an attribute's line, `→Person→Address`, up to three then `+N more`. Off with `aot.chainHints`.
- **Find In Column.** Select a column, and VS Code's Find in Selection (`Alt+L`) searches it alone.

Tests: `out/test-extension.js` (*8e, 8f: rename*, *completion*, *hover*), `out/test-urls.js`.

## Keep a repository in step

*In the model: Keep Repository In Step.* Every file and branch saying the same thing.

### Reading every file

*In the model: Index Workspace File.*

- **Activation.** A folder holding a `.aot` starts the extension. **Workspace Index:** every `.aot` is parsed once, so links and checks reach across files. `node_modules`, `.git` and `aot.files` are skipped, so a model in any other folder is found (**Any Folder**).
- **Disk Watch.** A `.aot` changed outside the editor is read again, and its peers checked. **Gone Files:** a deleted or renamed file, or folder, takes its Concepts with it, by the watcher, VS Code's own delete and rename, or a sweep when the window comes back.
- **Repository Root.** The nearest `.git` above a `.aot`, so a subfolder, several workspace folders and a lone file share one `aot.files`. A submodule keeps its own, and outside a repository it is the workspace root. **Root Watchers:** an `aot.files` above the open folder has watchers of its own, once.
- **Case Folding**, **Inside Check.** On Windows and macOS, one file is one entry whatever its path's case. A folder is inside another only by its real path, so a sibling sharing a prefix isn't.

### One Concept in several files

*In the model: Reconcile Shared Concept.* A name in two files is one idea, so its definition has to agree, and its Examples are one list split between them. [The language](language.md#concepts-across-files) has the full story.

```aot
monthly close.aot                          bank recon.aot
- Motivation                               - Motivation
    Jakus                                      Jakus
        role: controller                           role: controller
        - Do Monthly Processing                    - Reconcile Transactions
        ... 1 more in bank recon.aot:2             ... 1 more in monthly close.aot:2
```

Saving a file writes into it, and nothing else:

| Feature | When | On save |
|---|---|---|
| **Attribute Written In** | A peer states an attribute or value this file lacks | Written in, unless the peer only inherits it, since then it is in force here too |
| **Example Intension** | A same-named Example is given an attribute elsewhere | Written in |
| **Example Lists Differ** | Each file lists different Examples | One `... N more in file.aot:12` line, kept true. The Examples stay where they are, and a peer that adds none gets no line |
| **Contradicted Value** | One attribute with two values, a Concept's or an Example's | Left alone: error 22 on every side, with **Set 'attr' to 'value' everywhere** |
| **Contradicted Kind** | One Concept under two kinds | Left alone: error 23, comparing only the nearest named ancestor. A Concept at the top of a file contradicts nothing |

- **Every Peer.** No file owns a Concept. **Silence Is Agreement:** one side saying nothing is filled in, never a disagreement. **Additive Only:** nothing you wrote is deleted, and no other file touched. **Peers Converge:** as you save each.
- **Note Shape.** The total first, each Example once, then up to three `file:line` places, then `…`. **Table Note:** one level under the grid, for a Concept written as a table. **Own Note Kept:** a `...` you wrote is never touched. **Stale Note:** deleted once no other file lists the Concept, with one left at the top of a file whose Concept went.
- **Unlisted Elsewhere.** A value naming no Example of a list in another file is a warning. **Subtype Elsewhere:** a lone subtype another file completes isn't one, in the editor and `check.js`.
- **Reconcile By Hand.** *Reconcile Concepts Across Files* does the same for files that weren't open. **Reconcile Off:** with `aot.autoReconcile` off, the drift is a warning instead.

Tests: `out/test-repo.js`, `out/test-extension.js`.

### Stable Gödel numbers

*In the model: Keep Gödel Registry.* `aot.files/godel.tsv` keeps one prime for every attribute and one code for every value, in every file and branch. [How they are computed](godel-numbers.md).

- **Stable Primes.** `a⇥legs⇥2` gives an attribute its prime, `v⇥legs⇥3⇥4` a value its code. **Grows On Save:** a save adds what is new and renumbers nothing (`aot.godelRegistry`). **Same Everywhere:** so two files, or two sides of a merge, compare.
- **Union Merge.** git's union driver merges it. A prime claimed twice goes to the name sorting first. **Safe To Delete:** it is rebuilt, with new numbers. **Written From Terminal:** `node verify.js --workspace [dir] --primes`.
- **Exponent Vector.** A number is kept as its primes' exponents and built only when shown: a hover on a 2,000-row table takes 0.6 ms. **Cached Sieve:** one Sieve of Eratosthenes, sized by the Rosser–Schoenfeld bound. **Repository Pool:** the whole repository numbered as one, as `--godel` prints it.

### Merging with git

*In the model: Merge Model Version.* **AOT: Set Up Git Merge for .aot Files** makes git merge by meaning: two people editing one Concept rarely conflict. It needs Node.js on PATH.

| Feature | One side | The other | Merged |
|---|---|---|---|
| **Rename And Edit** | Renames `Dog` | Changes Dog's `sound` | Both |
| **Two Attributes** | Sets `sound` | Sets `colour` | Both |
| **Cell By Cell** | Changes one cell of a row | Changes another | Both |
| **Two Additions** | Adds `- Fish` | Adds `- Bird` | Both, each after the sibling it followed |
| **Same Attribute** | Sets `sound: woof` | Sets `sound: yap` | A conflict, on that line |
| **Remove And Change** | Removes `Cat` | Changes it | A conflict, on Cat's block |
| **Structure Edit** | Moves, reorders, edits a `...` | Anything | git's own merge |

- **Merge Setup.** `*.aot merge=aot` and `aot.files/godel.tsv merge=union` go in `.gitattributes`, committed, and `node "<extension>/verify.js" --merge %O %A %B %P` in the local git config, never committed. **Driver Repair:** a driver pointing at an older extension is pointed here when the extension starts.
- **Line Merge First.** git's own merge is kept when it's clean. Otherwise the driver replays each side's changes by name and content, and three checks have to pass: **Replay Check** (each side gives itself back exactly), **Arithmetic Check** (the Gödel numbers, prime by prime) and **New Error Check** (no error neither side had). **Never Worse:** failing any, it leaves git's own text. **Top Row:** a row added above every row is git's to place.
- **Merge By Hand.** `node verify.js --merge base.aot ours.aot theirs.aot path.aot` writes into `ours.aot`, and exits 0 when clean.

<details>
<summary>Try it: a walkthrough in a scratch repository</summary>

In bash:

```bash
AOT=/path/to/alphabet-of-thought        # this repository
cd "$(mktemp -d)" && git init -q -b main
git config core.autocrlf false
git config merge.aot.driver "node \"$AOT/verify.js\" --merge %O %A %B %P"
printf '*.aot merge=aot\naot.files/godel.tsv merge=union\n' > .gitattributes
printf 'Pet\n    legs: 4\n    Dog\n        sound: bark\n        colour: brown\n' > zoo.aot
git add . && git commit -qm base

git checkout -qb theirs
sed -i 's/sound: bark/sound: woof/' zoo.aot && git commit -qam "Dog woofs"
git checkout -q main
sed -i 's/    Dog/    Hound/' zoo.aot && git commit -qam "Dog is a Hound"

git merge --no-edit theirs      # clean: Hound woofs
cat zoo.aot

# a real conflict, marked on its one attribute
git checkout -qb left  && sed -i 's/colour: brown/colour: black/' zoo.aot && git commit -qam left
git checkout -q main   && sed -i 's/colour: brown/colour: white/' zoo.aot && git commit -qam right
git merge --no-edit left        # exits 1; zoo.aot has <<<<<<< ours around colour alone
```

In PowerShell, the first merge:

```powershell
$AOT = "C:\path\to\alphabet-of-thought"
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("aot-merge-" + (Get-Random)))
Set-Location $dir
git init -q -b main
git config core.autocrlf false
git config merge.aot.driver "node `"$($AOT -replace '\\','/')/verify.js`" --merge %O %A %B %P"
Set-Content .gitattributes "*.aot merge=aot`naot.files/godel.tsv merge=union" -Encoding utf8
Set-Content zoo.aot "Pet`n    legs: 4`n    Dog`n        sound: bark`n        colour: brown" -Encoding utf8
git add .; git commit -qm base

git checkout -qb theirs
(Get-Content zoo.aot) -replace 'sound: bark','sound: woof' | Set-Content zoo.aot -Encoding utf8; git commit -qam "Dog woofs"
git checkout -q main
(Get-Content zoo.aot) -replace '    Dog','    Hound' | Set-Content zoo.aot -Encoding utf8; git commit -qam "Dog is a Hound"

git merge --no-edit theirs      # clean: Hound woofs
Get-Content zoo.aot
```

A line merge would conflict on the first one, since the edits touch neighbouring lines.

</details>

Tests: `out/test-merge.js`, every case above through a real git, CRLF included.

### Files you cite or paste

*In the model: Bring Cited File In.* `aot.files` at the repository's root holds what a model needs beside it.

- **Copy In.** The lightbulb on a path outside `aot.files` copies the file in and rewrites the value to `aot.files/<name>`, so the model travels with its evidence. **Same Bytes:** a file already there is only linked. **Different Bytes:** asks first, and offers to keep both as `name (2).ext`. **Copy Opens:** a click on a cited file opens the copy held there.
- **Pasted File.** A file copied in your file manager or the Explorer pastes into `aot.files`, and its path is written where the cursor is: `photo: ▮` becomes `photo: aot.files/ollie.jpg`. Several take a line each, or a row each in a table. On an empty line it names itself `picture:` or `file:`.
- **Pasted Picture.** A screenshot, or a browser's *Copy Image*, is named after its place, as a formula's picture is: `aot.files/Otter.photo.Ollie.png`.
- **Paste Never Overwrites.** The same file again is linked to the copy already there, and a different file of its name becomes `name (2).ext`. Nothing is asked.
- **Text Wins.** Cells or text copied with a picture beside them paste as cells or text. A folder pastes as VS Code pastes it.

Worth knowing: `Ctrl+Z` takes back the link and leaves the file. A picture pasted into a cell whose formula later writes a picture is written over by it. There is no size limit. A file you drag in instead is VS Code's to handle. A `.aot` in `aot.files` is a file some value cites, never part of the repository's model.

Tests: `out/test-filepaste.js`, `out/test-extension.js` (*4c*).

## From the command line

*In the model: Run Headless Check.* The editor's checks and answers from a terminal, a git hook or CI. [The command line](cli.md) shows their output.

### verify.js

*In the model: Verify File Structure.* It runs no code, so it is safe on a pull request nobody has read.

- **Whole File.** `node verify.js file.aot` gives every finding with its line, a verdict on `V`, and exits 0 only when the file verifies. **Every Finding:** nothing waits here. **Units From Repository:** it reads the units the repository's other files write, as the editor does.
- **No Code Run.** Python never starts. **Uncalculated Count:** it says what it left, `8 formulas and 2 rules not calculated here — run check.js`. **What Is In Front:** a parked file is judged on the values it carries.
- **Workspace Check.** `--workspace [dir]` lists every Concept written in more than one file, and exits 1 on a contradiction. **Workspace Twins:** it prints one content under two names, which never changes the exit code. **Workspace Reconcile:** `--reconcile` writes the agreement in first. **Registry Write:** `--primes` writes `aot.files/godel.tsv`.
- **Refile.** `--refile` moves every misfiled Concept under its kind, as [File Under Kinds](#kinds) does, writes the file, then checks it. A second run changes nothing.

### Queries

*In the model: Query Model Arithmetic.*

| Feature | Flag | Answers |
|---|---|---|
| **Ask** | `--ask X Y` | Is X a Y? |
| **Genus** | `--genus X Y` | The nearest common kind |
| **Number** | `--number X` | X's characteristic number, with its ancestry |
| **Godel Number** | `--godel X` | Its Gödel factorisation, prime by prime, and the integer |
| **Find** | `--find "age: 5" "is alive"` | Every idea whose content fits. A bare name means *present, any value* |
| **Common** | `--common X Y` | Every attribute both carry at one value |
| **Near** | `--near X [k]` | The k nearest ideas, and what differs |
| **Clashes** | `--clashes` | Clashes of content, and the weaker ones the editor never shows |
| **Overrides** | `--overrides` | Every node overriding an inherited default |
| **Dependencies** | `--fd` | Every dependency between columns the Examples bear out, with its confidence |
| **Depends** | `--depends X` | Everything X depends on, and every chain, each hop with its attribute and line |
| **Where** | `--where X` | Where X belongs by its facts: its kind and why (the [justification](#kinds)), the Concepts that belong under it, and the Examples that fit it |
| **Where New** | `--where ["Name"] "fact" …` | The same for a Concept not written yet, read as if it were. Nothing is written |
| **Facts** | `--facts [X]` | Each Example's kinds, and every value in force, with where it came from and the formula and rules over it |
| **Suggest** | `--suggest` | The FCA audit: drift, gaps and overlaps, the groupings the data proposes, and the Concepts it confirms |
| **Diff** | `--diff old new` | What was added, removed, changed, renamed or moved. An unclear pairing counts as removed and added |
| **Diff Revision** | `--diff-rev HEAD~1 file.aot` | The same, against a git revision |

- **Errors First.** `--fd` and `--suggest` print the file's errors, then their report.

### check.js

*In the model: Calculate Every Formula.* It runs the code in your files, so only on your own files and branches you have read.

- **One Command.** `node check.js [file or folder]` checks every file, every agreement, every formula and every rule. **Whole Repository:** given one file, it still reads the rest, since a formula may reach any of it.
- **Exit One.** A violation, a contradiction between files, a value naming no Example of a list in its own file, a formula or rule that fails, a broken rule, or a value that differs from its formula to 15 significant digits. **Exit Two:** it couldn't look: no path, no `.aot`, no Python. **Summary:** the counts of each, and of problems.
- **Broken File Calculated.** A file with errors is calculated too. **Not Written Yet:** an empty cell before a formula is a note. **Run Only:** a chart, a long text and a bare line are checked for running alone. **Never Writes:** no file changes. **Parked Bounds:** checked. **Lone Subtype:** excused when another file completes it, as in the editor.
- **Python Choice.** `--python <path>`, else `python` on PATH, never one in the repository. **Same Guards:** started as the editor starts it. **Its One Consent:** running it is the consent.
- **Large Table.** 50,000 rows with a formula column take about 8.5 s.

Tests: `out/test-check.js`, `out/test-mistakes.js` (eighteen plausible mistakes: sixteen found, and two that need a formula to be caught).

## Reference

### Commands and keys

*In the model: Command.* Every command in the palette, under **AOT** or **AOT Table**. Keys work in a `.aot`; most table keys also work on [Example lines](#editing-lines).

| For | Commands |
|---|---|
| Moving | Next Cell `Tab`, Previous Cell `Shift+Tab`, Next Row `Enter`, Jump Up/Down/Left/Right to the Edge of the Data `Ctrl+`arrow, Go to the Table's First/Last Cell `Ctrl+Home`/`Ctrl+End` |
| Selecting | Edit the Highlighted Cell `F2`, Edit This Table as Plain Text `Esc`, Select to the Edge of the Data `Ctrl+Shift+`arrow, Select to the Table's First/Last Cell `Ctrl+Shift+Home`/`End`, Select the Table (`Ctrl+A` does it after the cell), Fill the Selected Cells with the Active Cell `Ctrl+Enter`, Empty the Selected Cells `Delete` |
| Reshaping | Move Column/Row `Alt+`arrow, Insert Column to the Right `Alt+Shift+→`, Insert Row Below `Alt+Shift+↓`, Delete Column/Row `Alt+Shift+←`/`↑`, Copy Row/Column `Ctrl+Alt+`arrow, Copy Cell `Ctrl+Alt+Shift+`arrow, Cut Cell (no key), Insert/Delete Cells, Rows or Columns `Ctrl+Shift+=`/`Ctrl+-`, Fill Down `Ctrl+D`, Fill Right `Ctrl+R`, Copy the Formula/Value from the Cell Above `Ctrl+'`/`Ctrl+Shift+'`, Nest Row Under the Row Above, Lift Row Out of Its Parent Row, Create Table from Selected Lines |
| Views | Sort Rows by Column at Cursor `Ctrl+Alt+S`, Filter the Table by This Column `Ctrl+Shift+L`, Show Every Row Again, Flip Concept Between Table and Free Text `Ctrl+Alt+T` or `Ctrl+K T` |
| Totals and formulas | AutoSum the Column `Alt+=`, Summarise Column, Copy Formula Down the Column, Copy Formula Across the Row, Copy Formula to Sibling Examples, Define the Column by Its Formula, Calculate Now `F9`, Recalculate Everything `Ctrl+Alt+F9`, Stop Calculating, Park / Unpark Formulas and Constraints `` Ctrl+Shift+` ``, Show Python Environment, Set Up Python Environment (uv) |
| The model | Add Example to Concept, Rename Concept, Keep Two Concept Names Apart, Move a Value Every Child States Up to Its Parent, File Every Concept Under Its Kind, Set Attribute Value Everywhere, Reconcile Concepts Across Files, Copy File at Cursor into aot.files, Set Up Git Merge for .aot Files |
| Anywhere | Insert Today's Date `Ctrl+;`, Insert the Current Time `Ctrl+Shift+;`, Turn Spelling Checks On or Off, Show Findings Waiting While You Write |

### Settings

*In the model: Extension Setting.* [Settings](settings.md) describes each. Those marked † can only be set in your own settings, never by a repository.

| Setting | Default | What it does |
|---|---|---|
| `aot.spellingHints` | on | Spelling hints and the plural warning |
| `aot.acceptedWords` | | Words you accept |
| `aot.exampleHints` | on | Hints for values naming no Example |
| `aot.synonymWarnings` | on | Two names for one idea |
| `aot.distinctConcepts` | | Name pairs you've said are different |
| `aot.autoReconcile` | on | Fill in what a shared Concept lacks, on save |
| `aot.godelRegistry` | on | Keep `aot.files/godel.tsv` |
| `aot.alignWhileTyping` | on | Redraw a table's row as you type |
| `aot.chainHints` | on | Dependency chains at a line's end |
| `aot.urlMetadata` | on | One request for a hovered URL's details |
| `aot.parkedValueMarks` | on | Tint parked values |
| `aot.shortNumbers` | on | Show a computed number's first digits |
| `aot.calculation` | `automatic` | When formulas calculate, or `manual` |
| `aot.python.enabled` † | off | Calculate formulas |
| `aot.python.manager` † | `auto` | Which Python runs: `auto`, `uv` or `python` |
| `aot.python.path` †, `aot.uv.path` † | | The interpreter, and uv |
| `aot.python.maxMemoryMb` † | `4096` | Memory for each Python process |
| `aot.python.processes` | `8` | How many formulas may calculate at once |
| `aot.python.allowSubprocess` † | off | Let Python start programs |
| `aot.python.allowNetwork` † | on | Let Python use the network |
| `aot.python.protectCredentials` † | on | Refuse Python your credentials |
| `aot.python.timeoutMs` | `15000` | How long one formula may take |
| `aot.python.idleTimeoutMs` | `300000` | How long an idle session is kept |
| `aot.python.maxResultBytes` | `8000000` | The largest result |
| `aot.python.maxInlineText` | `120` | Longer text goes to a file |

A `.aot` also opens with VS Code's word suggestions off, suggestions in values on, and four-space tabs.

### Files it writes

*In the model: Repository Side File.* In `aot.files`, at the repository's root:

| File | Holds |
|---|---|
| `<file>.formulas` | Parked formulas and rules. Commit it, and review it like code |
| `<file>.py` | The sidecar: functions a file's formulas can call |
| `<address>.md`, `<address>.png` | A long text or a picture a formula wrote, named after its place. A pasted picture is named the same way |
| Anything else | A file a value cites, copied in or pasted |
| `godel.tsv` | Stable Gödel numbers. Safe to delete |
| `pyproject.toml`, `uv.lock`, `.venv` | The uv environment. The `.venv` stays out of git |

Beside it: `.gitattributes` and the local git config (the merge driver), and, kept by VS Code, when each formula last ran and which code you allowed.

### Parts of the extension

*In the model: Editor Contribution, Editor Surface, Code Material.* [Repository layout](repository.md) maps each source file.

- **Status bar:** the problems count, findings waiting, and formulas calculating or paused on the left; the selection's sum, the rows a filter shows, and the cell's address on the right.
- **Colours and marks:** link underlines, short numbers, the parked tint, the fade of a stale value, a Python function's underline, a range's highlight, a copy's border and the rename ghost text.
- **Output channels:** *Alphabet of Thought* (the log) and *AOT Python* (what uv and Python print).
- **Providers:** definition, hover, references, rename, inlay hints, three completions, document links, code actions, formatting, two of semantic tokens, document symbols, folding ranges, and pasting of files and of cells.
- **Watchers:** `.aot` files, `.formulas` stores (with a second one for a repository whose root is above the open folder), Python files, and the editor's own deletes and renames.
- **Context keys** other extensions' keybindings can read: `aot.inTable`, `aot.inGrid`, `aot.inColumn`, `aot.inValue`, `aot.inIndent`, `aot.plainTable`, `aot.cellSelected`, `aot.cellRange`, `aot.copyMarks`.
- **Dependencies:** `nspell`, `dictionary-en` and `dictionary-en-gb` for spelling, `pluralize` for plurals. CommonJS, no bundler.
- **Language:** the `aot` language id, the grammar, `...` as the comment mark, brackets and quotes that close, limited support in untrusted workspaces, and VS Code 1.84 or later (1.97 for pasting files and cells).

### Speed

*In the model: Row Benchmark, Godel Benchmark.*

| Rows | A reading in the editor | `verify.js` | `check.js` |
|---|---|---|---|
| 5,000 | 0.15 s | 0.4 s | 1.4 s |
| 50,000 | 1.5 s | 2.5 s | 8.5 s |

Until 1.16 the editor could freeze for seconds. Three causes, each gone: a range was one cursor per cell, every table key replaced the whole table, and a keystroke read the file several times. Gödel numbers kept as exponents took a hover on a 2,000-row table from 6.7 s to 0.6 ms ([how](godel-numbers.md)).

`node out/bench-rows.js` and `node out/bench-godel.js` measure these. They aren't part of `npm test`.

## Release by release

The [change log](../CHANGELOG.md) has every detail.

| Version | Date | What it brought |
|---|---|---|
| 1.16 | Unreleased | Slow formulas calculate at once, and a formula that is calculating says so. Tables go to and from Excel by copy and paste, not a CSV mirror. Pasted files and pictures, and pasted cells as tables. `Esc` for plain text. No more freezing. Units as Concepts. Totals, kinds and grouped tables. Tidy Data. One name, one Example. Every error at once. Sort by several columns, a filter list and saved filters. Links in findings and references |
| 1.15 | 2026-11-08 | Excel's keys: selecting cells, copy and paste, `Ctrl++`, sorting, AutoSum, folding and filtering. `Tab` indents lines. Dividers as `---+---`. `...` columns. Identical Examples. No 200-row limit |
| 1.14 | 2026-11-05 | Numbers as an analyst writes them, and units of measure. Roll-ups. What no row says, under the table. `check.js`, and the status bar's count of problems |
| 1.13.x | 2026-11 | Formulas calculate as a spreadsheet does, with no key and no dialogs. Short numbers. `Ctrl+/` takes a line out of the model |
| 1.13 | 2026-11-01 | The parent column, dividers, and a flip that keeps your place. Rename by typing, and across the workspace. Findings that wait while you write. Concept defaults, and `=` for definitions. Gödel numbers as exponents |
| 1.12 | 2026-09-30 | Formulas in Python, with consent, guards and a uv environment. Parking. The flip. Tables that only divide with `\|`. Python that sees sub-Examples. Bare `=` lines. Stable Gödel numbers, and git merges by meaning. Python in WSL |
| 1.11 | 2026-07-30 | Parked formulas. Two names for one idea. A header that stays pinned, and the cell's address in the status bar. Copy, cut and move keys. Possessives aren't plurals |
| 1.10 | 2026-07-25 | One Concept across files: reconciled on save, with errors only for what a person must decide |
| 1.9 | 2026-07-24 | A table's first header cell names its Concept. A formula on an attribute defines it |
| 1.8 | 2026-07-23 | Both places of a finding. Numbering. Case never a second name. Example lists in cells. One-stroke spelling fixes |
| 1.7 | 2026-07-19 | Dependency cycles and redundant dependencies |
| 1.6 | 2026-07-18 | Tables and lines as one notation. Chained rules. Example files. Drift needs both sides |
| 1.5 | 2026-07-17 | A Concept's own value, and Concepts referenced like tables. Values held to their Concept's list. F2 everywhere. Files brought into the repository |
| 1.4 | 2026-07-15 | References across tables, and `@` completion |
| 1.3 | 2026-07-13 | `@` references. Linting across files. One `aot.files` folder. File links and pictures |
| 1.2 | 2026-07-12 | Rules on attributes. Formulas on any value. The `\|` scaffold. Dependency hints. URLs |
| 1.1.76 | 2026-07-06 | Spelling, accepted words, alias links, chains on hover |
| 1.1.68 | 2026-07-03 | Tables and the table editor. Formulas in cells |
| 1.1.43 | 2026-06-20 | Queries by content (`--find`, `--common`, `--near`), and dependencies (`--fd`, `--depends`) |
| 1.1.42 | 2026-06-20 | Gödel numbers |
| 1.1.18–1.1.22 | 2026-06-12 | The FCA audit, and `...` as incomplete |
| 1.1.14 | 2026-06-11 | Crosslinks |
| 1.1.0 | 2026-06-10 | The arithmetic linter, and `verify.js` |

## What changed or went

| What | When | Now |
|---|---|---|
| `$price` for a reference | until 1.3 | `@price` |
| `@2`, a column by position | until 1.6 | Names only. A number after `@` names an Example |
| The spreadsheet formula language: `SUM`-style functions, `if()`, `and()`, text functions, `^`, `ln()`, `xlookup()`, backtick text | until 1.12 | Python: `a if b else c`, `and`, `"text"`, `**`, `math.log()`. The six totals came back in 1.16 |
| Formulas recalculating at every keystroke, then (1.12) on `Ctrl+Enter` | until 1.13.x | They calculate when you leave the cell. `Ctrl+Enter` fills a range |
| Formulas one after another | until 1.16 | Those that take a while run at once |
| A formula writing its result again after an undo, which `Ctrl+Z` never got past | until 1.16 | It waits for the next edit or `F9` |
| `==` for a definition, and `\=` for a literal `=` | until 1.13 | `=` defines, and `==` in a value is a literal `=` |
| `==` for a literal `=` in a value | until 1.16 | No escape. A space then `=` opens a formula, and data the editor writes holds `≡` |
| Comparison rules: `age >=18`, `age >=18 <=65`, `cap <=@price*1.5` | until 1.16 | A list of the values allowed, or a column that calculates whether a limit is kept |
| Allowed values as `or(...)` | until 1.12 | `status =("draft", "sent")` |
| Type rules: `birth date is date` | until 1.6 | An ordinary attribute name |
| A broken rule as an error | until 1.6 | A warning |
| A measurement with no target as a warning | until 1.16 | Nothing. Hold it to its target with a formula |
| The 200-row limit on row checks | until 1.15 | None |
| Columns determined by another as a warning (`aot.dependencyFindings`), worked out in files of up to 5,000 rows | until 1.16 | `verify.js --fd`, over every row |
| Drift, gaps and overlaps as hints | until 1.2 | Errors |
| Two Examples with the same name and values as a clash | until 1.16 | One name names one Example (error 10). A clash is between Concepts |
| Lone-child warnings waiting 600 ms | until 1.13 | Every new finding elsewhere waits while you write |
| Tables indented under their Concept, with a `name` column | until 1.9 | The first header cell names the Concept |
| Tables bordered with `\|`, with a rule under the header and alignment marks | until 1.12 | The pipe only divides. `---+---` is a divider between rows |
| Column widths (`<24>`) and wrapped cells | 1.8–1.12 | One row, one line |
| Rows nested by indentation | 1.12 | The parent column |
| `Currency: EUR` as an Example | until 1.13 | The Concept's default |
| About 80 built-in units, and units as rows under `Unit` | 1.14–1.16 | Units are Concepts your repository writes |
| `30%` read as 30, and text joined in arithmetic | until 1.14 | `0.3`, and an error |
| A cross-file duplicate as a warning, and *Reconcile: keep this definition*, which deleted the other block | until 1.10 | Reconciled on save, nothing deleted. Contradictions are errors |
| The CSV mirror: every Concept's Examples in `aot.files/<Concept>.csv`, the file saved last winning, archived CSVs offered as completions | 1.1–1.16 | Copy and paste. The CSVs already there stay, and nothing reads them |
| `Alt+Shift+→` inserting on the left, `Alt+Shift+↓` above | until 1.16 | On the right, and below |
| A click in free text highlighting the value | 1.15–1.16 | Just a click |
| `Esc` putting a cell back, and header cells as plain carets | 1.15–1.16 | `Esc` makes the table plain text, and header cells highlight |
| Typing into every selected cell | 1.15–1.16 | Into the active one |
| `Tab` off a table walking an Example's values | 1.12–1.13 | `Tab` indents the line |
| A script without capitals read by the shape of its lines | 1.13.x–1.16 | Its lines name Concepts |
| A parked formula naming nothing kept in its store | 1.11–1.16 | Deleted when the rest come home |
| The file's name as the root Concept: linked to, typing attributes, reached by `@`, naming a top-level table, a top-level value's address and picture, `aot.root`, and error 6 for a top-level line repeating it | until 1.16 | It means nothing. A file may start with a line of its own name, a value at the top level is `@@count`, and a picture pasted there is `picture.png` |

## How it is tested

`npm test` runs thirty-one plain Node scripts. Each prints `PASS` or `FAIL`, and the run stops at the first file that fails. To see every failure, run the scripts one by one. Scripts that need Python, `uv` or `git` skip themselves when they're missing.

| Script | Holds |
|---|---|
| `out/test-linter.js` | Reading the notation, and rules 1–5, 7–12, 24–26 |
| `out/test-table.js`, `out/test-cells.js`, `out/test-livealign.js`, `out/test-lineform.js` | Tables, cell selection, drawing, and table keys on lines |
| `out/test-derive.js`, `out/test-park.js`, `out/test-recalc.js`, `out/test-pool.js`, `out/test-totals.js`, `out/test-units.js` | Formulas and rules, parking, calculating, several at once, totals, numbers and units |
| `out/test-python.js`, `out/test-uv.js` | The real Python and uv, when they are there |
| `out/test-extension.js` | The editor end to end, against a stand-in for VS Code |
| `out/test-filepaste.js`, `out/test-cellpaste.js`, `out/test-filters.js` | Pasting, and the filter |
| `out/test-fca.js`, `out/test-godel.js`, `out/test-armstrong.js`, `out/test-tidy.js`, `out/test-synonyms.js` | The FCA audit, Gödel numbers, dependencies, tidy data, and two names for one idea |
| `out/test-refile.js` | Moving a Concept or an Example where its facts say, the justification each finding of the reasoner and drift carries, `--where`, `--facts` and `--refile` |
| `out/test-repo.js`, `out/test-merge.js` | Reconciling across files, and merging through a real git |
| `out/test-hold.js`, `out/test-urls.js` | Findings that wait, and links |
| `out/test-messages.js`, `out/test-readme.js` | Every message's form, and the README and every link in the docs |
| `out/test-check.js`, `out/test-mistakes.js` | `check.js`, and eighteen plausible mistakes |

- **Two habits.** Assert the negative: re-run a fixture with the feature taken out, and check it fails. Test the property, not the example: assert both ways a condition can go.
- **Conformance files.** `examples/lint.aot` and `examples/warning.aot` break rules on purpose, and `examples/thought.aot` breaks none.
- **By hand.** What a script can't reach (a click, a list, a fold on screen) is tried by hand in the Extension Development Host (`F5`).

## Known gaps

- [`docs/edit-loop.png`](edit-loop.png), the picture in [The checks](checks.md), still shows the measurement warning that went in 1.16.
- Eight links point to example files deleted in 1.16: `examples/units.aot`, from [Formulas](formulas.md) and the CHANGELOG, and the two accounting files, from [Working in a team](team.md), [Repository layout](repository.md) and the CHANGELOG. `out/test-readme.js` fails on them.
