# Alphabet of Thought

**Digitise what your enterprise knows, so that AI works.**

Alphabet of Thought is an ontology language in plain text. An AI agent works from what it's given, and most of what an enterprise knows sits in documents, spreadsheets and people's heads. Write your kinds of thing, their definitions, rules and assumptions once, in files that people and agents both edit. Every edit is checked against the rest, and shows up in `git diff`.

<!-- The opening animation goes here once it is recorded. -->

```text
code --install-extension Jakus.alphabet-of-thought
```

You need VS Code, and Python with pandas for formulas. [Try it in five minutes](#try-it-in-five-minutes). If your ontology is straightforward, [you don't need it](#when-you-dont-need-it).

## Your knowledge is a text file

Save this as `Company.aot`. It passes every check.

```aot
Segment
    - Enterprise
    - Retail

Customer
    - Acme
        segment: Enterprise
    - Kite
        segment: Retail

Contract |customer|annual value|discount <=@max discount|net =@annual value*(1-@discount)
Acme 2026|Acme    |$100,000    |30%                     |$70,000
Kite 2026|Kite    |$100,000    |15%                     |$85,000
    max discount: 35%
```

There are four kinds of line. A capitalised line is a **Concept**, a kind of thing. A lowercase line is an **attribute**. `- Acme` is an **Example**, one real customer, and so is each table row. `segment: Enterprise` is a **value**.

- **A definition is written once.** `net` and the discount rule sit on `Contract`, and its two sub-kinds follow them.
- **A relation is a name.** `customer` is named after `Customer`, so its values are that Concept's Examples.
- **A rule says what a value may be.** `segment` is one of two words, and a discount stays under its limit.
- **An assumption is set once.** Each kind of contract has its own `max discount`, and every row under it reads it. A row can override it, and `verify.js --overrides` lists every row that does.
- **It stays open.** It's text that git can diff and merge, and every table is mirrored to a CSV that Excel opens.

## An agent edits it

Ask an agent to add a contract, and you might get this back. The mistakes are planted, so you can see each one.

```diff
     Kite 2026        |Kite    |$20,000     |15%     |$17,000
+    Wren 2026        |Wren    |$50,000     |30%     |$99,999
```

```text
$ node check.js Company.aot
Company.aot:18: error: add it as an Example of 'Customer', or use one already listed — 'Wren' is not an Example of Concept 'Customer': its Examples are Acme, Kite
check.js runs the formulas in these files and any Python they name, with your permissions.
Company.aot:18: error: change the value, or the formula — '$99,999' is written here, and its formula gives '$35,000'
Company.aot:18: error: change the value, or the bound — '30%' breaks 'discount <=@max discount': it is not <= 0.2

1 file: violations V = 0, 0 contradictions between files, 1 value naming no row
formulas: 5 calculated, 0 failed, 1 differ from what is written, 0 not written yet
rules: 8 values checked, 1 broken, 0 could not be checked
3 problems
```

That's a customer nobody listed, a net figure that isn't what its definition gives, and a discount above that kind's limit. It exits with code `1`. In the editor the same findings appear as you go.

If the agent writes `max discount: 25%` for Standard Contract in a file of its own, both files go red, each naming the other, until you choose.

## What `0 problems` means

`0 problems` means every file agrees with itself, its rules, its formulas and the other files. It can't tell you a typed value is true, and it checks only what you've stated.

| It catches | It can't catch |
|---|---|
| A Concept defined twice, an Example listed twice | An invented contract that obeys every rule |
| A value naming an Example its own file doesn't list | A name missing from a list kept in another file; that's a warning |
| A broken rule, a formula that fails | A wrong annual value |
| A value that differs from its formula | A rule or formula someone edited; `git diff` shows it |
| One assumption with two values across files | Rows in another file; a rule governs the file it's written in |

## When you don't need it

If your ontology is straightforward, Alphabet of Thought is unnecessary. A handful of kinds with no sub-kinds, one team's definitions, no rules to hold and nothing to calculate fit in a glossary, a JSON schema or a page of the agent's prompt, and an agent works well from those.

It earns its place when the knowledge stops being straightforward: kinds have sub-kinds that inherit, rules and assumptions have to hold as the files change, one Concept is written in several files, or agents edit the knowledge as well as read it.

## Give it to your agent

A claim in chat can't be checked. A claim in the file can.

1. **Give it the files, and have it answer in them.** They're plain text. Every fact goes in as an Example or a value, and a claim is a value with a formula behind it, or a row held by a rule.
2. **Have it edit the model itself.** A rule governs the file it's written in, so rows the agent puts in a file of its own aren't held to it.
3. **Keep your assumptions in their own file.** Write the values in `assumptions.aot`, tell the agent not to edit it, and repeat them in the model. If one changes in the model, both files go red.
4. **Let it loop on the check, then read the diff.** `node check.js` exits `1` on any problem. It runs the code in the files, so it's for files you trust. An edited rule or formula still passes, so `git diff` is where you see it.

[The LLM guide](docs/llm.md) has the rules to paste into `AGENTS.md`, `CLAUDE.md` or your editor's rules file.

## Try it in five minutes

1. Install the extension and save the model above as `Company.aot`, in a folder of its own.
2. Click **Enable** when it offers to calculate. The status bar says `0 problems`.
3. Change the discount of `Kite 2026` to `18%` and leave the cell. `net` updates.
4. Add Wren's row from the diff above and leave the cell. `$99,999` becomes `$35,000` and says so, `30%` gets a warning, and the status bar counts them. `Wren` gets a hint, and its lightbulb lists Wren as a customer.
5. Saving writes each table to `aot.files/` as a CSV. Open one in Excel, change a cell and save, and the change comes back.

To run the same check in a terminal (an npm package isn't out yet):

```text
git clone https://github.com/J4kus/alphabet-of-thought
cd alphabet-of-thought
npm install
node check.js "path/to/Company.aot"
```

## Start from what you already have

- **A document or a policy:** give it to your agent with [the rules](docs/llm.md), and have it write the Concepts, rules and Examples. You read the diff.
- **A data file:** `Sale =pd.read_csv("/path/to/sales.csv")` writes the rows into the file, and each run replaces them. For a big one, `raw: =pd.read_csv("/path/to/big.csv")` holds a live frame, and the file only says how big it is.

## Four questions about any subject

Each [rationale](docs/why.md#the-four-rationales) answers one question about a subject:

| | Ends | Means |
|---|---|---|
| **Extrinsic:** from outside | Motivation: why, and for whom | Factor: who acts, in what order |
| **Intrinsic:** in itself | Function: what it does | Graph: what it's made of |

Motivation and Factor inform Function and Graph. So there are two ways to capture a subject:

- **Go deep.** Expand one rationale until you reach what you don't know, and mark it `...`.
- **Go across.** Write one Concept in all four. The one you can't write is what you've been assuming.

## It calculates too

A value can carry a formula, and a file calculates the way a spreadsheet does: change a number, leave the cell, and whatever reads it updates.

- **Totals roll up.** `total net: $87,000 =@Contract@net.sum()` reaches every kind under `Contract`.
- **Numbers read as you write them.** `30%`, `$100,000`, `(1,000)` and `120 km` are numbers. `$100 + €200` is an error, not a total.
- **Your own Python:** any `.py` file in the repository is there by name, as in `=finance.revenue(@Contract)`.
- **Tables work like Excel.** `Tab`, `Enter`, `Ctrl+D`, `Ctrl+R` and `F9` do what your hands expect. [Formulas](docs/formulas.md#coming-from-excel-notebooks-or-dbt) has the translations from Excel.

## Coming from OWL, RDF or a data catalogue

A class is a Concept, an individual is an Example, an object property is an attribute named after a Concept, and a SHACL constraint is a rule. [The language](docs/language.md#coming-from-owl-rdf-or-a-data-catalogue) has the whole mapping.

It isn't a standards format. It doesn't read or write RDF or OWL, it has no IRIs, and a Concept has one parent. If you exchange ontologies with other tools or query a triple store, keep those.

## Questions asked first

- **What does it cost in tokens?** Less than prose where there's structure, and more under about five rows. [The measurements](docs/why.md#what-it-costs-to-think-in-alphabet-of-thought) can be rerun.
- **How big can it get?** In a test run, `check.js` calculated a 50,000-row table with a formula column in 8.5 seconds. Derivable columns are only looked for up to 5,000 rows.
- **Does our knowledge leave the machine?** There's no telemetry. Hovering a URL makes one request (`aot.urlMetadata` turns that off). A formula runs with your permissions, so it can do what your Python can, and your LLM is your own choice.
- **Is it safe to open someone's file?** Formulas are off until you enable them, and code from elsewhere asks first. A file with formulas is a program: read [Trust](docs/trust.md).
- **What if this project dies?** You keep text, CSV and an MIT license.
- **What's the catch?** The file saved last wins. A CSV saved after its `.aot` overwrites cells and deletes rows it no longer lists, with nothing asked. Keep the folder in git.

## Working as a team

A model is reviewed as a diff, line by line. In CI, `node verify.js` runs no code, so it's safe on a pull request nobody has read, and `node check.js` runs the code in the files, so it's for trusted branches. Colleagues in Excel edit the CSV, and saving brings the change back into the model. More in [Working in a team](docs/team.md).

## Everything else

| Read | For |
|---|---|
| [The language](docs/language.md) | The notation in sixty seconds, the four kinds of line, inheritance, Concepts across files, crosslinks, starting a model, coming from OWL, style rules |
| [Tables](docs/tables.md) | Pipe tables, the table editor and its keys, sums, sorting and filters, the CSV mirror, flipping between a table and free text |
| [Formulas](docs/formulas.md) | Where a formula goes, `@` references, numbers and units, rules, your own Python, when a file calculates, libraries, parking formulas, coming from Excel |
| [Trust](docs/trust.md) | What may run, what's asked first, what a formula is held to, what it may write |
| [The checks](docs/checks.md) | Every rule, errors and warnings, two names for one idea, Gödel numbering, dependency inference |
| [Settings](docs/settings.md) | Every setting |
| [The command line](docs/cli.md) | `verify.js` and its queries, `check.js`, [merging with git](docs/cli.md#merging-with-git) |
| [Using an LLM](docs/llm.md) | The workflow, assumptions in their own file, the rules to paste |
| [Working in a team](docs/team.md) | Review, governance, the conformance examples |
| [Why](docs/why.md) | The idea behind it, when you don't need it, a KPI-tree case study, incompleteness, the four rationales, design principles from Aristotle and Leibniz, what it costs in tokens |
| [Repository layout](docs/repository.md) | Every file, and how to build from source |
| [Changelog](CHANGELOG.md), [feature notes](docs/features-1.15.md) | What changed, release by release |

## License

MIT, see [License.md](License.md). Made by Jakus van Rooyen. [Issues and questions](https://github.com/J4kus/alphabet-of-thought/issues) are welcome.
