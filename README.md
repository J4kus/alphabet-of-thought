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
- **It stays open.** It's text that git can diff and merge, and a table copies into Excel and back.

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

If your ontology is straightforward, Alphabet of Thought is unnecessary. A handful of kinds with no sub-kinds, one team's definitions, no rules to hold and nothing to calculate fit in a glossary, a JSON schema or a page of the agent's prompt, and an agent works well from those. Size counts too: below about five Examples, it costs more tokens than prose.

It earns its place when the knowledge stops being straightforward:

- **Kinds have sub-kinds.** A definition, a rule or an assumption written on a kind has to reach everything under it, and an exception has to show as one.
- **Rules and assumptions have to hold as the files change.** A value that breaks one is found by the check, not by a reader.
- **One Concept is written in several files.** Two teams, or a person and an agent, each write what they know, and a value they disagree on turns both files red.
- **Agents edit the knowledge as well as read it.** What an agent writes is held to what was already there.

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
5. Click a cell, press `Ctrl+A` and `Ctrl+C`, and paste into Excel: the table arrives cell for cell. Cells copied in Excel paste back as a table.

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

Alphabet of Thought has four [rationales](#the-four-rationales), each answering one question about a subject:

| | Ends | Means |
|---|---|---|
| **Extrinsic:** from outside | Motivation: why, and for whom | Factor: who acts, in what order |
| **Intrinsic:** in itself | Function: what it does, and on which types | Graph: what it's made of |

Motivation and Factor inform Function and Graph, which gives [two ways to work](#two-ways-to-work): deep into one rationale, or across all four. They also [balance each other](#balancing-the-rationales).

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

- **How big can it get?** In a test run, `check.js` calculated a 50,000-row table with a formula column in 8.5 seconds.
- **Does our knowledge leave the machine?** There's no telemetry. Hovering a URL makes one request (`aot.urlMetadata` turns that off). A formula runs with your permissions, so it can do what your Python can, and your LLM is your own choice.
- **Is it safe to open someone's file?** Formulas are off until you enable them, and code from elsewhere asks first. A file with formulas is a program: read [Trust](docs/trust.md).
- **What if this project dies?** You keep plain text and an MIT license.
- **What's the catch?** Excel gets the values, not the formulas, and an edit made there comes back only when you paste it back.

## Working as a team

A model is reviewed as a diff, line by line. In CI, `node verify.js` runs no code, so it's safe on a pull request nobody has read, and `node check.js` runs the code in the files, so it's for trusted branches. A colleague in Excel gets a table by copy and paste, and their cells paste back as a table. More in [Working in a team](docs/team.md).

## Everything else

| Read | For |
|---|---|
| [The language](docs/language.md) | The notation in sixty seconds, the four kinds of line, inheritance, Concepts across files, crosslinks, starting a model, coming from OWL, style rules |
| [Tables](docs/tables.md) | Pipe tables, the table editor and its keys, sums, sorting and filters, copying to and from Excel, flipping between a table and free text |
| [Formulas](docs/formulas.md) | Where a formula goes, `@` references, numbers and units, rules, your own Python, when a file calculates, libraries, parking formulas, coming from Excel |
| [Trust](docs/trust.md) | What may run, what's asked first, what a formula is held to, what it may write |
| [The checks](docs/checks.md) | Every rule, errors and warnings, two names for one idea, Gödel numbering, dependency inference |
| [Settings](docs/settings.md) | Every setting |
| [The command line](docs/cli.md) | `verify.js` and its queries, `check.js`, [merging with git](docs/cli.md#merging-with-git) |
| [Using an LLM](docs/llm.md) | The workflow, assumptions in their own file, the rules to paste |
| [Working in a team](docs/team.md) | Review, governance, the conformance examples |
| [Why](#why-alphabet-of-thought), below | The idea behind it, a KPI-tree case study, incompleteness, the four rationales, design principles from Aristotle and Leibniz |
| [Repository layout](docs/repository.md) | Every file, and how to build from source |
| [Features](docs/features.md) | Every feature, how to write it, and what each release brought |
| [Changelog](CHANGELOG.md) | What changed, release by release |

## Why Alphabet of Thought

Alphabet of Thought is an ontology language in plain text: an indented tree with four kinds of line. A VS Code extension checks every `.aot` file as you type, using ideas from the history of logic: Aristotle's categories, Leibniz's arithmetic of concepts, Description Logic subsumption, Formal Concept Analysis, Gödel numbering, and Armstrong's dependency axioms. A file **verifies** when its violation total `V` reaches 0.

It is for digitising what an enterprise knows, so that AI works. An agent works from what it is given, and most of what an organisation knows — what counts as a customer, which discount needs whose approval, how a figure is defined — sits in documents, spreadsheets and people's heads. Written as Alphabet of Thought, that knowledge is something anyone, an agent included, can read and extend without breaking it.

Knowledge work keeps producing the same artefacts — goal trees, domain models, capability maps, process diagrams — and keeps losing them in slides, prose, and diagrams that no tool can check and no two readers interpret the same way. Alphabet of Thought replaces those with one plain-text format that people can read, tools can check and LLMs can write.

- **An LLM can work on it, and you can check what it did.** Plain text is what language models consume, and the checks don't depend on the LLM: ask it to extend or critique your model, let the checks find what disagrees, and read the diff yourself. The tree gives it your actual ontology rather than letting it guess from prose.
- **Arguments become checkable.** This is the Leibniz point: once "Socrates is an example of Human" is encoded as the divisibility of two integers, an is-example-of claim is a computation the linter confirms or refutes against what the file says. `V = 0` means the file contains no structural contradictions.
- **Two readers build the same mental model.** A `.aot` file is a shared definition a team can extend. Nobody maintains a private version in their head.
- **Disagreements become locatable.** When a dispute arises, it is about a specific line — a wrong parent, a missing differentia — not about a vibe in a paragraph.
- **The numbers come along.** A value can carry a formula, and a table copies into Excel and back, so the same knowledge is at once a checked model and a spreadsheet's table.

Compared with the alternatives: prose hides structure, diagrams don't scale or diff, and formal ontology languages (OWL, UML) demand tooling and training that most teams never adopt. Alphabet of Thought starts from four kinds of line and an indent rule, and you can version it in git. [The language](docs/language.md#coming-from-owl-rdf-or-a-data-catalogue) maps one onto the other.

### Case study: a quarterly business review

Here is the artefact knowledge work produces most often — a status slide:

> **Q2 Sales: Growth and Retention.** Revenue growth on track (11%). New-client pipeline healthy. Basket size up. Churn improving. Owner: Mike.

Fifteen minutes of Alphabet of Thought later, the same claim is `Sales.aot`, written with the [Motivation rationale](#motivation):

```aot
- Motivation
    measurement interval: quarterly
    Mike
        role: Head of Sales
        - revenue growth
            actual: 11%
            target: 15%
            influence: Amber
            - new client count
                actual: 46
                target: 60
                influence: Red
            - average basket size
                actual: $2,510
                target: $2,400
                influence: Green
            - churn
                actual: 3.1%
                influence: Amber
```

What the notation caught before the meeting could:

1. **"Growth and Retention" is two kinds.** The first draft filed the measurements under a `Growth and Retention` Concept, and it squiggled red on the spot (error 8, no "and" in a Concept). Growth and retention have different levers and different measurements; the model forces the split the slide fudged.
2. **"Churn improving" had no definition of good.** `churn` carries an `actual:` but no `target:`, where its three siblings carry both. Side by side the gap is plain, and once the status is stated as a formula (point 3) it is a finding: the formula reads `@target`, and on `churn` that names nothing. The question *"improving relative to what?"* is asked mechanically, before anyone has to ask it out loud.
3. **"On track" contradicted its own children.** 11% against a target of 15%, with the leading driver Red — visible at a glance once every measurement carries `actual`, `target`, and `influence` side by side. No rule fired here, because nothing stated how the status follows from the numbers. State it, with `influence ="Green" if @actual>=@target else "Red"` on the attribute, and a status that contradicts its numbers reads `'Green' is written here, and its formula gives 'Red'`.

The file ends in the honest state: structure verified, one finding left on `churn` — an open question the team must answer, not a formatting task. And the review doesn't die in a deck: next quarter extends the same tree, and git shows exactly which line changed and who changed it.

### Incompleteness is a feature

No model is ever finished, and Alphabet of Thought is built so that an unfinished one still **verifies**. `V = 0` is not a claim that everything is written down — it is the claim that **nothing written down contradicts the model's structure**, and `0 problems` from [`check.js`](docs/cli.md#the-calculating-check) says the same of its formulas and rules. Consistency is the property a machine can check; completeness is not, and a notation that demanded both would be unusable on the first day of any real subject.

That is a deliberate choice. Alphabet of Thought keeps consistency and hands completeness back to you as something you *declare* rather than something you are *caught* lacking. There is an echo of Gödel's 1931 incompleteness theorems here, but only an echo: they concern what a formal system can prove, not whether a model's data is finished. The [Gödel numbers](docs/checks.md#gödel-numbering) make the choice concrete: exponent **0** means the attribute is simply absent. Silence is representable. A half-described idea is a well-formed number, not an error.

Four places in the language make this concrete:

| Where | What it means |
|---|---|
| **The `...` Map** | The one line whose whole job is to say *there is more here*. It marks what is intentionally omitted, still a todo, or held at low confidence — and it **excuses its parent** from the completeness checks: a lone sub-Concept, a Concept that would otherwise look like it had drifted from its kind. Missing is not the same as forgotten, and the `...` is how you tell the difference. |
| **Extension is a partial sample** | A Concept's Examples are never claimed to be all of them. Two files listing different Examples of one Concept are both right, the repo-wide truth is the [union](docs/language.md#concepts-across-files), and the `... N more in bank recon.aot:14` line is maintained for you rather than reported against you. |
| **Advisory findings never count in `V`** | Spelling hints, Example hints, FCA suggestions, dependency findings — everything that says *you might be missing something* is a hint or a warning, never an error. Only the file's own contradictions reach `V`. |
| **Attributes are optional by default** | An attribute declared on a Concept and left unvalued on an Example is `present but unvalued`, a first-class state (exponent 1), not a hole to be filled before the file will pass. |

What incompleteness never excuses is **contradiction**. One attribute carrying two numbers on one Example, or two values across files, one Concept filed under two kinds, an `and` in a Concept name, a dependency cycle — those are errors wherever they appear, `...` or no `...`, because they are not gaps. A gap is a place you have not been yet; a contradiction is a place that cannot exist.

The practical consequence is the working style Alphabet of Thought is built for: **write the part you know, mark the part you don't, and keep the file green the whole way**. A model that had to be finished before it was correct would never be started.

### The four rationales

Alphabet of Thought is for anyone who has to put what an organisation knows into a form others can work from, an AI agent included. You can use it purely for your own thoughts, but Alphabet of Thought ships four rationales for the four kinds of model knowledge work keeps producing anyway, usually scattered across slides and spreadsheets. They are built on Aristotle's four causes — his complete answer to *why a thing is and how it comes to be* (*Physics* II.3, 194b17–20) — combined with the *Categories*, the *Prior Analytics*, and Kipling's six serving-men. **The four causes complete every explanation**: final (motivation), material (graph), formal (function), efficient (factor).

| Cause | Aristotle's phrase | Native question | Rationale | Said of | Not said of |
|-------|--------------------|-----------------|-----------|---------|-------------|
| **Final** | for the sake of which | Why, and for whom | **Motivation** | Party (Who) | Measurement (How much) |
| **Material** | that out of which | made of What | **Graph** | Entity (Where: the boundary that fixes where the record resides in reality) | Record (What) |
| **Formal** | the form, the arrangement of parts | What it is, How it is achieved | **Function** | Objective (How) | Class (Which) |
| **Efficient** | the agent and the means | by Whom, in what order | **Factor** | Worker (Agent) | Time (When) |

Each rationale's names are always modelled as Examples (not said of, not present in). The "Said of" column names the only Concepts allowed inside that rationale — Stakeholders, Entities, Objectives, and Worker Pools can never be Examples or Attribute Values, while measurements, records, classes, and times can only be Examples or Attribute Values. A table is the exception: it can keep the stakeholder or the agent in a column, as `End Condition|stakeholder` and `Agent State|agent` do, so that every end condition, or every state, stands in one place.

The rationales can — and are encouraged to — link to one another: a Factor's states may name a Motivation's end condition, a Graph's entity may type a Function's argument, and every such crosslink makes the model more connected and more checkable. What no rationale may do is *terminate* in another: each remains a complete tree of its own, its cause fully answered in its own terms, never reduced to a pointer into its neighbour. A complete explanation holds all four in balance — linked freely, each still standing on its own.

See [`examples/thought.aot`](examples/thought.aot) for one subject — thinking itself — modelled through all four rationales, and [`examples/rationale balance.aot`](examples/rationale%20balance.aot) for one whose rationales [link](#balancing-the-rationales).

#### The model is unbalanced until all four are used

The four causes are Aristotle's *complete* answer to why a thing is: drop one and the explanation is not merely shorter, it is **lopsided**. The missing cause's work does not disappear — it is smuggled into the rationales that remain, where it reads as noise, and the model quietly starts answering a question nobody asked.

| Missing rationale | How the imbalance shows |
|---|---|
| **Motivation** | Objectives with no *why* above them and measurements with no one who benefits. The tree grows detail nobody can prioritise, because nothing says what it is worth. |
| **Graph** | Records masquerading as Concepts. Attributes multiply on ideas that should have been Examples of an entity, and the same fact ends up written in three places with nothing to reconcile it. |
| **Function** | The *how* hides inside factor steps: the order of work stands in for the arrangement of work, so you cannot tell which capability a step realises, or what would break if it were removed. |
| **Factor** | Everything reads as simultaneous and unowned. No agent, no order, no contention — so no bottleneck is visible and no schedule can be derived. |

A file using one rationale can still reach `V = 0`. That is not a loophole: consistency is what the linter checks, and coverage is [something you declare, not something you are caught lacking](#incompleteness-is-a-feature). **Balance is the reader's check, not the linter's** — and it is the one worth making a habit. If you cannot produce all four for a subject, you do not yet understand it; the rationale you cannot write is exactly the part you have been assuming.

The counsel of perfection is not "finish all four before you write anything". It is: start where the knowledge is, and treat each rationale you have not reached yet as a `...` — a declared gap, in the model and in your understanding of the subject alike.

#### Two ways to work

The four causes fall into two pairs. Matter and form are **intrinsic**: they are in the thing, and make it what it is. The agent and the end are **extrinsic**: they act on it from outside (*Metaphysics* Λ.4, 1070b22–23, where some causes are "present in" the thing and others, like the mover, "outside" it). Cross that with the oldest question about anything done, the end it serves or the means it takes, and each rationale has a square of its own:

| | Ends | Means |
|---|---|---|
| **Extrinsic:** what acts on the subject from outside | **Motivation** (final cause): why, and for whom | **Factor** (efficient cause): who acts, in what order |
| **Intrinsic:** what the subject is in itself | **Function** (formal cause): what it does, and on which types | **Graph** (material cause): what it is made of |

The extrinsic pair informs the intrinsic one. What a subject is for, and who works on it, shape what it does and what it is made of. That is why a Function tree with no Motivation above it cannot say what any capability is worth, and a Graph that no Factor ever touches cannot say which records matter. So there are two ways into a subject, and a good model uses both.

**Go deep: one rationale, as far as it goes.** Take the rationale your question lives in and expand it, level by level, until you reach what you don't know, and write `...` there. A KPI tree that has to add up is a Motivation question; a schema to settle before anything is built is a Graph one. Depth is where the checks bite hardest: every level adds siblings that need a differentia, Examples that must be filed under the right kind, and columns that might be derivable. Expanding Motivation from *Grow Revenue* through *Win Enterprise Deals* to *Shorten Legal Review*, you reach a measure nobody owns, and that is the `...`: the file now says where your knowledge stops, and the checks hold everything above it.

**Go across: one Concept, in all four.** Take one Concept and write it in each rationale in turn. For an invoice:

| Rationale | The question | For an invoice |
|---|---|---|
| Motivation | Why does it exist, and for whom? | To be paid within 30 days, for Finance |
| Function | What does it do, and on which types? | Requests a payment and records what is owed, on one-off and monthly invoices |
| Graph | What is it made of? | Lines, a customer and a due date, kept in the ledger |
| Factor | Who acts on it, in what order? | A biller raises it, an approver passes it, a payer pays it |

The row you can't fill in is the part you've been assuming. A team that writes the first three easily and stalls on Factor has never said who approves an invoice, or what waits on whom, and that is usually where the 30 days go. Going across suits a subject you are about to decide on; going deep suits one you are about to build.

#### Balancing the rationales

Each rationale is checked against its two neighbours. The four links between them are balances, numbered in the order to follow them: go out along each one, then come back and check.

![The four rationales in a square. On the extrinsic row, Motivation holds a stakeholder's end condition, the telos, and Factor holds the states of an agent, a role. On the intrinsic row, Function holds functions and the types they act on, and Graph holds locations and their records. Four numbered double arrows run along the sides, and neither diagonal is joined.](docs/rationales.png)

1. **Motivation and Factor.** Start from a stakeholder's end condition: the *telos*, what everything else is for. Then list the agents, and the states each can be in. An agent is a role, not the stakeholder: the customer wants a correct bill, and the payer, a role the customer fills, pays it. Coming back, all the states together, once optimised, should bring the end condition about. If they don't, a state is missing or the end condition is out of reach.
2. **Motivation and Function.** Ask what has to be executed to reach the end condition, and on which types. It usually takes several levels of functions. Coming back, the functions show what is achievable, and an end condition that isn't has to change.
3. **Function and Graph.** A function's inputs and outputs are normally in the Graph, and asking where each one is kept brings the locations to light. Name them on the lowest functions, since the ones under a function inherit what it states.
4. **Graph and Factor.** Each state lines up with particular locations and records, so the records waiting in a location show which state to optimise.

Across the diagonals, Motivation and Graph generally don't link, and neither do Function and Factor.

In the file, write each link once and in one direction. The states name their end condition, and so do the functions:

```aot
- Motivation
    End Condition (Telos)  |stakeholder|target
    Paid Within Thirty Days|Finance    |30

- Factor
    Agent State|agent (role)|days
    Approving  |Approver    |10
        end condition: Paid Within Thirty Days

- Function
    Approve Bill|fewest days
    Large Bill  |2
    Small Bill  |1
        end condition: Paid Within Thirty Days
```

The rows of `Approve Bill` are the types it acts on, each with what is achievable. `Shift+F12` on the end condition leads back to both links. Written in both directions, a link is a [dependency cycle](docs/checks.md#armstrongs-axioms-dependency-inference), which is an error.

Aristotle describes the first three balances, here in Hardie and Gaye's translation. Motivation and Factor: "Some things cause each other reciprocally", as hard work causes fitness and fitness hard work, "but the one as end, the other as the origin of change" (*Physics* II.3, 195a8–11). His word for that end is *telos*. Motivation and Function: "the 'what' and 'that for the sake of which' are one" (*Physics* II.7, 198a24–26). Function and Graph: "we make the material with a view to the function", and "to each form there corresponds a special matter" (*Physics* II.2, 194b7–9).

[`examples/rationale balance.aot`](examples/rationale%20balance.aot) follows all four balances through getting a bill paid. The target is 30 days. The functions can achieve 27, and the states take 47 now and 29 once optimised. One rule fails the check if the target is beyond what the functions can achieve, and another if the optimised states miss it.

#### Motivation

Focus: **what is measured, why, and who benefits from it.**

The Motivation rationale describes what you are trying to achieve and who owns it: goals and KPIs with a beneficiary, an `actual`, a `target`, and a Red/Amber/Green `influence` at each level of the tree. This is an OKR tree or a metrics dashboard as text — exactly what a quarterly business review tries to communicate — with every measurement recording its owner.

Every measurement carries both a `target` value and an `actual` value, because a measurement only means something when you can compare the actual against the target. No check knows these words: they are the rationale's own, as any attribute's name is the writer's. To hold a file to the pair, state how the status follows from them, `influence ="Green" if @actual>=@target else "Red"`, and a measurement missing either one has a formula that reads nothing there.

#### Graph

Focus: **what the system is made of.**

Data modelling: which entities exist, where records reside, and what depends on what. The Graph rationale even encodes normalisation reasoning (Armstrong's axioms) as tree shapes, so you can use it to design a schema before touching a database — the linter's [dependency inference](docs/checks.md#armstrongs-axioms-dependency-inference) tells you when a column is derivable.

#### Function

Focus: **what the system does, and on which types**, decomposed as a tree of capabilities.

Capability decomposition: what the system achieves, as a tree of verb-phrase objectives where each parent is achieved exactly by all its children together. A value-chain model is an organisation's capability map; the naming rules below force each node to be one testable claim.

The questions in a Function tree run in different directions. Ask **How** downward: a parent objective is achieved exclusively through all of its children together — no single child is the how; the complete set is, and that arrangement is the parent's form (*Metaphysics* Z: the form of a house is the arrangement of its bricks, not the bricks). Ask **Why** upward: the answer to a child objective's why is its parent, and the root's why is the end condition it serves. Ask **Which** of an objective to reach a Class: the types it acts on. Alphabet of Thought follows Aristotle in taking the form of a working thing to be its function: an axe that cannot chop is an axe in name only (*De Anima* II.1). The Function tree *is the form of the Motivation* — the arrangement that realises it.

**Naming rules**

- **Objective**: verb + qualified object → `Calculate Payment`. One verb per objective, named objectively.
- **Types**: nouns only, expressed as Examples → `- Payment Type`.

**Forbidden in Function names**

- Vague service verbs: "manage", "ensure"
- Performance terms: "good", "acceptable"
- Information-management words: "information", "data", "content", "info"
- Political words: "Business", "IT", "Management", "Support", "Execution"
- Flow words: "then", "next"

**Decomposition rules**

- 3 to 7 sub-objectives per parent objective.
- Test each split with the **Why**, **How**, and **Which** questions above.
- Attributes may be attached to objectives to describe their arguments and results.

#### Factor

Focus: **who acts, in what order.**

Who works on what, in what order: the agents, each of them a role, and the states they can be in. That includes concurrency: locks, queues, race conditions, and where the bottleneck is. [`examples/rationale factor.aot`](examples/rationale%20factor.aot) lists ways to optimise a state, with how each one works and what it costs.

### Design principles

The following principles govern how Alphabet of Thought handles inheritance, incomplete models, and the tension between structure and data.

#### Aristotelian

- You never think from nothing. Every new thought extends structures you already know (*Posterior Analytics* I.1).
- You place an idea by naming its nearest kind — the most general accurate term (the *genus*, its parent) — together with the qualifier that sets it apart from its siblings (the *differentia*).
- **Essence and accident.** Attributes defined on a **Concept** are *essential*: they are part of what the idea is, so every child Concept and Example inherits them necessarily (attributes are inherited; Examples never are). Attributes an **Example** introduces on its own are *accidental*: true of that Example but not of its kind. A Concept therefore introduces essence; an Example may add only accidents, never a new essential attribute — adding essential attributes is the child Concept's prerogative, not the Example's. Concepts and Concept attributes are the form of your ideas; everything else in Alphabet of Thought is accident (*Metaphysics* Z).
- **Assimilate facts.** Convert raw data into Example–attribute–value relationships under a Concept.

#### Leibniz's alphabet of human thought

- A universal vocabulary: every idea reducible to primitive elements, and every complex idea expressible as a combination of those elements.
- A new way forward for AI: argument made verifiable, like arithmetic. *"Let us calculate."*

#### Pragmatic

- **Plain text holds its shape**: prose hides structure, and diagrams don't scale.
- **Truth shows in consequences**: a definition is good when it lets two actors work on with the same meaning and verify it.
- **Content over structure**: prefer Examples, attributes, and values over new Concepts. Keep the Concept tree lean.
- **[Incompleteness is a feature](#incompleteness-is-a-feature)**: the referee checks for contradiction, never for coverage. Write the part you know, mark the part you don't with a `...`, and the file stays green the whole way.

## License

MIT, see [License.md](License.md). Made by Jakus van Rooyen. [Issues and questions](https://github.com/J4kus/alphabet-of-thought/issues) are welcome.
