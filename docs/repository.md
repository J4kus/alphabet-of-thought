# Repository layout

[Back to the README](../README.md)

| Path | What it is |
|------|------------|
| [`verify.js`](../verify.js) | [The command line](cli.md): whole-file check with exit code, plus the query flags. Runs nothing |
| [`check.js`](../check.js) | [The calculating check](cli.md#the-calculating-check): every file, every agreement, every formula and every rule, with an exit code |
| [`src/gates.js`](../src/gates.js) | The gates a verdict on one file goes through, shared by both commands |
| [`src/units.js`](../src/units.js) | The [units](formulas.md#units-are-concepts) a repository writes as Concepts: none is built in. Read by the editor, and handed to the formula engine |
| [`src/tidy.js`](../src/tidy.js) | The Tidy Data checks (error rules 28–30) |
| [`src/filters.js`](../src/filters.js) | A table's filter: its conditions, and the `... showing` line it is saved as |
| [`src/livealign.js`](../src/livealign.js) | Redrawing the row being typed, so a table stays aligned, and keeping the cursor behind what was typed |
| [`src/filepaste.js`](../src/filepaste.js) | A file or a picture pasted: what counts as one, what it is called in `aot.files`, and what is written where |
| [`src/cellpaste.js`](../src/cellpaste.js) | A spreadsheet's cells pasted: what counts as cells, how their text reads, and the table written where the cursor is |
| [`src/linter.js`](../src/linter.js) | Syntactic and arithmetic checks (error rules 1–5, 7–12, 24 and 25) |
| [`src/primes.js`](../src/primes.js) | The primes every number is made of: one cached Sieve of Eratosthenes, sized by the Rosser–Schoenfeld bound |
| [`src/subsumption.js`](../src/subsumption.js) | Subsumption reasoner (error rules 13–16), with why each finding holds (its justification), and where one Concept belongs by its facts (`verify.js --where`) |
| [`src/fca.js`](../src/fca.js) | Formal Concept Analysis audit (error rules 17–19), a drift carrying why it holds |
| [`src/refile.js`](../src/refile.js) | Moving a misfiled Concept or a drifting Example where its facts say: the lightbulb on rules 13 and 17, **AOT: File Every Concept Under Its Kind** and `verify.js --refile` |
| [`src/facts.js`](../src/facts.js) | What holds for each Example, for `verify.js --facts`: its kinds, and every value in force with its source, formula and rules |
| [`src/godel.js`](../src/godel.js) | Gödel numbering: the content clash (error rule 20), values every child states and defaults no child keeps (warning rules 15–16), one content under two names across files (warning rule 17), the stable numbers of `aot.files/godel.tsv`, a node's content for the hover, and the rename-aware diff |
| [`src/merge.js`](../src/merge.js) | [Merging with git](cli.md#merging-with-git): the semantic three-way merge, its replay guard and its arithmetic check |
| [`src/git.js`](../src/git.js) | The two git calls the command line makes: a file at a revision, and git's own line merge |
| [`src/armstrong.js`](../src/armstrong.js) | Dependency inference (warning rules 12–13), the declared dependency graph, and the axiom checks (error rule 21, warning rule 11) |
| [`src/synonyms.js`](../src/synonyms.js) | Two names for one idea (warning rule 14): the synonym vocabulary, the stem rule, and the dismissal key |
| [`src/park.js`](../src/park.js) | Taking the `=` derivations out of the data and putting them back: the `@` addresses, the round trip, and the `.formulas` store |
| [`src/crosslinks.js`](../src/crosslinks.js) | Underlines, hover, references, and go-to-definition for crosslinks |
| [`src/table.js`](../src/table.js) | The table editor, the parent column and dividers, reading a cell's value and its derivation or bound apart, and a table as a grid |
| [`src/derive.js`](../src/derive.js) | Derivations on line-form values, the constraint that holds each value, the Example edits and the table/line flip |
| [`src/pyshape.js`](../src/pyshape.js) | Whether text reads as a Python expression, without running it — what tells a constraint's bound from prose (`speed > none noted`) |
| [`src/recalc.js`](../src/recalc.js) | [When a file calculates](formulas.md#running): a typed cell waiting for its cursor to leave, one pass at a time, and the smallest edits that land a result without moving a cursor |
| [`src/pool.js`](../src/pool.js) | [Several formulas at once](formulas.md#several-formulas-at-once): which formula runs in which process, when another process is worth starting, and how a result reaches the formulas that read it |
| [`src/python.js`](../src/python.js) | The Python derivations and constraint checks of a file, their `@` references resolved, the functions they call, the order they run in, the JSON-lines session, what a result may write back (never code, never a credential), and a program found on PATH alone |
| [`src/uvenv.js`](../src/uvenv.js) | The [uv environment](formulas.md#the-environment-uv): where the project is, what a lock would install and what in it comes from outside PyPI, and uv run as a child process |
| [`src/aot_runtime.py`](../src/aot_runtime.py) | The Python side: a document's process, and the ones that join it while its formulas are slow, the typed values in and out, the lazy libraries, the sidecar loaded by its path, the constraint checks, and the guards it is held to |
| [`src/urls.js`](../src/urls.js) | URL and file-path spans, their hover metadata, and image detection |
| [`src/hold.js`](../src/hold.js) | [Findings elsewhere wait while you write](checks.md#warnings--yellow-squiggle-in-the-problems-panel-but-not-counted-in-v): which wait, the edited lines followed through edits, and the family whose leaving ends the wait |
| [`src/repo.js`](../src/repo.js) | [Concepts across files](language.md#concepts-across-files): the save-time reconcile and the two contradictions (error rules 22–23) |
| [`examples/thought.aot`](../examples/thought.aot) | A worked model that verifies at `V = 0` (all four rationales; tables) |
| [`examples/rationale balance.aot`](../examples/rationale%20balance.aot) | Getting a bill paid, through four rationales that link as [the README](../README.md#go-across-each-way-along-each-side) describes. It verifies at `V = 0`, and `check.js` calculates its formulas |
| [`examples/features.aot`](../examples/features.aot) | Every feature in the code, through the four rationales: who each serves (Motivation), who acts and when (Factor), the parts the extension is made of (Graph), and 689 features grouped by what they do (Function), each linked to its moment and its source module. It verifies at `V = 0`, and `check.js` calculates its five counts |
| [`examples/lint.aot`](../examples/lint.aot), [`examples/warning.aot`](../examples/warning.aot) | The [conformance examples](team.md#the-conformance-examples) — one planted violation per rule |
| [`examples/numbering.aot`](../examples/numbering.aot) | A file to try [Numbering](language.md#numbering) on: save it and watch the Examples and Concepts number themselves |
| [`examples/accounting monthly close.aot`](../examples/accounting%20monthly%20close.aot), [`examples/accounting bank recon.aot`](../examples/accounting%20bank%20recon.aot) | One Concept written in two files: the same definition in both, the Examples split, a maintained `...` line in each |
| [`examples/godel.aot`](../examples/godel.aot), [`examples/godel twins.aot`](../examples/godel%20twins.aot) | The Gödel warnings to try by hand, in two files that verify |
| [`examples/python edge cases.aot`](../examples/python%20edge%20cases.aot) | The [Python](formulas.md) edge cases, each with what should happen — live where running it is harmless, escaped where it would break the file — with its sidecar in `aot.files` |
| [`out/test-*.js`](../out/) | Per-module smoke tests, plain Node scripts (`npm test` runs all thirty-one, `caret-model.js` beside them is the rule VS Code moves a cursor by, `test-merge.js` a real git merge when there is a `git`; `test-python.js` runs the real Python runtime when there is a `python` on PATH, and `test-uv.js` the real uv when there is a `uv`, and each skips it when there is not) |
| [`docs/features.md`](features.md) | Every feature, by what it does: how to write it, its edge cases and its tests, with what each release brought and took away. The same features as `examples/features.aot`, under the same names |
| [`docs/godel-numbers.md`](godel-numbers.md) | How the Gödel numbers are computed as exponent vectors: the method, the measurements, and the alternatives turned down |
| [`docs/`](./) | The reference docs, the page of every feature and their assets (`edit-loop.svg` is the editable source of the illustration in the checks, and `rationales.svg` of the one in the README) |
| [`docs/language.md`](language.md), [`docs/tables.md`](tables.md), [`docs/formulas.md`](formulas.md), [`docs/trust.md`](trust.md), [`docs/checks.md`](checks.md), [`docs/settings.md`](settings.md), [`docs/cli.md`](cli.md), [`docs/team.md`](team.md) | The reference, linked from the [README](../README.md) |
| [`out/test-readme.js`](../out/test-readme.js) | Holds the README to what the tools do: its word limit, its example, every message it quotes, and every link in the docs |
| [`install.py`](../install.py) | Build and install the extension locally (`python install.py`) |
