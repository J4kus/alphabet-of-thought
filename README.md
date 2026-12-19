# Alphabet of Thought

**Digitise what your enterprise knows, so that AI works.**

Alphabet of Thought is an ontology language in plain text. An AI agent works from what it's given, and most of what an enterprise knows sits in documents, spreadsheets and people's heads. Write your kinds of thing, their definitions, rules and assumptions once, in files that people and agents both edit. Every edit is checked against the rest, and shows up in `git diff`.

<!-- The opening animation goes here once it is recorded. -->

```text
code --install-extension Jakus.alphabet-of-thought
```

You need VS Code, and Python with pandas for formulas. [Try it in five minutes](#try-it-in-five-minutes).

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

Contract
    discount =(10%, 15%, @max discount)
    net =@annual value*(1-@discount)

    Enterprise Contract|customer|annual value|discount|net
    Acme 2026          |Acme    |$100,000    |30%     |$70,000
        max discount: 30%
    
    Standard Contract|customer|annual value|discount|net
    Kite 2026        |Kite    |$20,000     |15%     |$17,000
        max discount: 20%
```

There are four kinds of line. A capitalised line is a **Concept**, a kind of thing. A lowercase line is an **attribute**. `- Acme` is an **Example**, one real customer, and so is each table row. `segment: Enterprise` is a **value**.

- **A definition is written once.** `net` and the discount rule sit on `Contract`, and its two sub-kinds follow them.
- **A relation is a name.** `customer` is named after `Customer`, so its values are that Concept's Examples.
- **A rule says what a value may be.** `segment` is one of two words, and a discount is 10%, 15% or its kind's own limit.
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
Company.aot:19: error: 'Wren' is not listed under 'Customer' (Acme, Kite). Pick one of those, or add 'Wren' to 'Customer'.
check.js runs the formulas in these files and any Python they name, with your permissions.
Company.aot:19: error: '$99,999' is written here, but its formula gives '$35,000'. Change the value, or the formula.
Company.aot:19: error: '30%' breaks the rule 'discount =(10%, 15%, @max discount)': it is not one of 0.1, 0.15, 0.2. Change the value, or the rule.

1 file: violations V = 0, 0 contradictions between files, 1 value naming no row
formulas: 3 calculated, 0 failed, 1 differ from what is written, 0 not written yet
rules: 6 values checked, 1 broken, 0 could not be checked
3 problems
```

That's a customer nobody listed, a net figure that isn't what its definition gives, and a discount that kind doesn't give. It exits with code `1`. In the editor the same findings appear as you go.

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

## Give it to your agent

A claim in chat can't be checked. A claim in the file can.

1. **Give it the files, and have it answer in them.** They're plain text. Every fact goes in as an Example or a value, and a claim is a value with a formula behind it, or a row held by a rule.
2. **Have it edit the model itself.** A rule governs the file it's written in, so rows the agent puts in a file of its own aren't held to it.
3. **Keep your assumptions in their own file.** Write the values in `assumptions.aot`, tell the agent not to edit it, and repeat them in the model. If one changes in the model, both files go red.
4. **Let it loop on the check, then read the diff.** `node check.js` exits `1` on any problem. It runs the code in the files, so it's for files you trust. An edited rule or formula still passes, so `git diff` is where you see it.

Give it [the language](docs/language.md) to read first.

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

- **A document or a policy:** give it to your agent, and have it write the Concepts, rules and Examples. You read the diff.
- **A data file:** `Sale =pd.read_csv("/path/to/sales.csv")` writes the rows into the file, and each run replaces them. For a big one, `raw: =pd.read_csv("/path/to/big.csv")` holds a live frame, and the file only says how big it is.

## One square, for an idea and for a subject

The four kinds of line and the four [rationales](#the-four-rationales) fill the same square. Locally, in one idea, it holds the kinds of line. Globally, across a subject, it holds the rationales.

| | Ends | Means |
|---|---|---|
| **External** | **Example** `Acme 2026` · **Motivation**: why, and for whom | **Concept** `Contract` · **Factor**: who acts, in what order |
| **Internal** | **value** `30%` · **Function**: what it does, and on which types | **attribute** `discount` · **Graph**: what it's made of |

Internal and external are Aristotle's *present in*, and ends and means his *said of* ([why](#two-ways-to-work)). Both are worked in the same two ways. Go deep: start with the Examples, or with Motivation, and stay there as long as you can. Go across: step to a neighbour, the values or the Concepts, or Function or Factor, and back again, each way its own check. Or go on to the attributes, or Graph, and from there come back, or stop.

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

Alphabet of Thought is for anyone who has to put what an organisation knows into a form others can work from, an AI agent included. You can use it purely for your own thoughts, but Alphabet of Thought ships four rationales for the four kinds of model knowledge work keeps producing anyway, usually scattered across slides and spreadsheets. They are built on Aristotle's four causes — his complete answer to *why a thing is and how it comes to be* (*Physics* II.3, 194b17–20) — combined with the *Categories*, the *Prior Analytics*, and Kipling's six serving-men. **The four causes complete every explanation**: final (motivation), efficient (factor), formal (function), material (graph).

| Cause | Aristotle's phrase | Native question | Rationale | Said of | Not said of |
|-------|--------------------|-----------------|-----------|---------|-------------|
| **Final** | for the sake of which | Why, and for whom | **Motivation** | Party (Who) | Measurement (How much) |
| **Efficient** | the agent and the means | by Whom, in what order | **Factor** | Worker (Agent) | Time (When) |
| **Formal** | the form, the arrangement of parts | What it is, How it is achieved | **Function** | Objective (How) | Class (Which) |
| **Material** | that out of which | made of What | **Graph** | Entity (Where: the boundary that fixes where the record resides in reality) | Record (What) |

Each rationale's names are always modelled as Examples (not said of, not present in). The "Said of" column names the only Concepts allowed inside that rationale — Stakeholders, Entities, Objectives, and Worker Pools can never be Examples or Attribute Values, while measurements, records, classes, and times can only be Examples or Attribute Values. A table is the exception: it can keep the stakeholder or the agent in a column, as `End Condition|stakeholder` and `Agent State|agent` do, so that every end condition, or every state, stands in one place.

The rationales can — and are encouraged to — link to one another: a Factor's states may name a Motivation's end condition, a Graph's entity may type a Function's argument, and every such crosslink makes the model more connected and more checkable. What no rationale may do is *terminate* in another: each remains a complete tree of its own, its cause fully answered in its own terms, never reduced to a pointer into its neighbour. A complete explanation holds all four in balance — linked freely, each still standing on its own.

See [`examples/thought.aot`](examples/thought.aot) for one subject — thinking itself — modelled through all four rationales, and [`examples/rationale balance.aot`](examples/rationale%20balance.aot) for one whose rationales [link](#go-across-each-way-along-each-side).

#### The model is unbalanced until all four are used

The four causes are Aristotle's *complete* answer to why a thing is: drop one and the explanation is not merely shorter, it is **lopsided**. The missing cause's work does not disappear — it is smuggled into the rationales that remain, where it reads as noise, and the model quietly starts answering a question nobody asked.

| Missing rationale | How the imbalance shows |
|---|---|
| **Motivation** | Objectives with no *why* above them and measurements with no one who benefits. The tree grows detail nobody can prioritise, because nothing says what it is worth. |
| **Factor** | Everything reads as simultaneous and unowned. No agent, no order, no contention — so no bottleneck is visible and no schedule can be derived. |
| **Function** | The *how* hides inside factor steps: the order of work stands in for the arrangement of work, so you cannot tell which capability a step realises, or what would break if it were removed. |
| **Graph** | Records masquerading as Concepts. Attributes multiply on ideas that should have been Examples of an entity, and the same fact ends up written in three places with nothing to reconcile it. |

A file using one rationale can still reach `V = 0`. That is not a loophole: consistency is what the linter checks, and coverage is [something you declare, not something you are caught lacking](#incompleteness-is-a-feature). **Balance is the reader's check, not the linter's** — and it is the one worth making a habit. If you cannot produce all four for a subject, you do not yet understand it; the rationale you cannot write is exactly the part you have been assuming.

The counsel of perfection is not "finish all four before you write anything". It is: start where the knowledge is, and treat each rationale you have not reached yet as a `...` — a declared gap, in the model and in your understanding of the subject alike.

#### Two ways to work

**Internal** and **external** are Aristotle's *present in* (*Categories* 2, 1a24–25): what is in something, not as a part, and cannot exist apart from it, as a colour is in a body. A value and an attribute are present in what they describe, so they are internal. A Concept and an Example are present in nothing, so they are external. **Means** and **ends** are his *said of* (1a20–22). A Concept is said of its Examples, and an attribute of its values: they are the means. An Example and a value are said of nothing: they are the ends, the individuals the means are said of. The rationales take the same places through their pairs: Motivation with the Example, Factor with the Concept, Function with the value, and Graph with the attribute.

| | Ends: not said of | Means: said of |
|---|---|---|
| **External:** not present in | **Example**: one real thing · **Motivation** (final cause): why, and for whom | **Concept**: a kind of thing · **Factor** (efficient cause): who acts, in what order |
| **Internal:** present in | **value**: what is true of one · **Function** (formal cause): what it does, and on which types | **attribute**: what a kind has · **Graph** (material cause): what it is made of |

Each side of the square is a link the file already writes, and a table shows all four at once: its first cell is the Concept, its columns are attributes, its rows Examples and its cells values. In the Contract model above, `Contract` is said of `Acme 2026`, and `discount` of `30%`: those are the rows of the square. `30%` is present in `Acme 2026`, and `discount` in `Contract`: those are its columns.

The external pair informs the internal one. What a subject is for, and who works on it, shape what it does and what it is made of. That is why a Function tree with no Motivation above it cannot say what any capability is worth, and a Graph that no Factor ever touches cannot say which records matter.

So an idea and a subject are worked in the same two ways, from the same corner. **Go deep** there: write the Examples, or the Motivation, as long as you can. Then **go across**, along the arrows: to the values or Function, or to the Concepts or Factor, and back. Or go on to the attributes or Graph, and from there come back, or stop.

![One square, mapped twice. In each corner the kind of line sits above the rationale: Example and Motivation in ends and external, where the walk starts; Concept and Factor in means and external; value and Function in ends and internal; attribute and Graph in means and internal. Each side carries two numbered arrows, one each way, eight in all, and neither diagonal is joined.](docs/rationales.png)

##### Go deep: one corner, as far as it goes

Start in the corner both start in, and expand it, level by level, until you reach what you don't know, and write `...` there. In an idea, that is every customer and contract you can name, before you sort them into kinds or say what is true of them. In a subject, it is Motivation: a KPI tree that has to add up. Depth is where the checks bite hardest: every level adds siblings that need a differentia, Examples that must be filed under the right kind, and links that must not lead back to where they began. Expanding Motivation from *Grow Revenue* through *Win Enterprise Deals* to *Shorten Legal Review*, you reach a measure nobody owns, and that is the `...`: the file now says where your knowledge stops, and the checks hold everything above it. Each corner the walk reaches goes deep the same way: a schema to settle before anything is built is deep in Graph.

##### Go across: each way along each side

Going deep fills a corner; going across checks it against its neighbours. Each side of the square is a balance, and it carries two arrows, one each way, each a check of its own: go along it, ask its question, and if the two corners disagree, change one of them. The eight are numbered in the order to follow them, side by side. Each odd arrow leads away from the corner you started in, and the even one after it comes back along the same side. An idea's examples come from the Contract model above, and a subject's from getting a bill paid, in [`examples/rationale balance.aot`](examples/rationale%20balance.aot).

1. **External, from ends to means: Example to Concept, Motivation to Factor.** *In an idea,* sort the Examples into kinds: `Acme 2026` is an Enterprise Contract, and `Kite 2026` a Standard one. *In a subject,* go out from a stakeholder's end condition, the *telos*, what everything else is for, to the agents and the states each can be in. An agent is a role, not the stakeholder: the customer wants a correct bill, and the payer, a role the customer fills, pays it.
2. **External, from means to ends: Concept to Example, Factor to Motivation.** *In an idea,* give each kind its Examples, and move any that isn't of that kind. *In a subject,* add the states up: all together, once optimised, they should bring the end condition about. If they don't, optimise a state, add one that is missing, or change an end condition that is out of reach. The bill's states take 47 days against a target of 30, and 29 once optimised.
3. **Ends, from external to internal: Example to value, Motivation to Function.** *In an idea,* state what is true of each Example: `Acme 2026` is worth `$100,000`, at a `30%` discount. *In a subject,* ask what has to be executed to reach the end condition, and on which types. It usually takes several levels of functions.
4. **Ends, from internal to external: value to Example, Function to Motivation.** *In an idea,* see that a value naming a thing names an Example: `Wren` names no customer, so list Wren or correct the value. *In a subject,* come back with what the functions can achieve, and change an end condition they can't reach. They can collect a bill in 27 days, so a target of 30 stands, and one of 20 would have to change.
5. **Internal, from ends to means: value to attribute, Function to Graph.** *In an idea,* name what each value answers: `30%` is a `discount`. A column named after a value, or a cell holding two, is an [error](docs/checks.md#errors--red-squiggle-counted-in-v-the-file-does-not-verify). *In a subject,* ask where each function's inputs and outputs are kept, which brings the locations to light, and add the location one lacks. Name them on the lowest functions, since the ones under a function inherit what it states. `Release Approved Bill` has an output, so the Graph needs a `Payer Inbox` to keep it in.
6. **Internal, from means to ends: attribute to value, Graph to Function.** *In an idea,* hold each value to its attribute's rule and formula: Wren's `30%` breaks `discount =(10%, 15%, @max discount)`, where a Standard Contract's limit is 20%, and its `$99,999` isn't the `net` its formula gives. *In a subject,* ask which functions use each location, and add the function a location lacks.
7. **Means, from external to internal: Concept to attribute, Factor to Graph.** *In an idea,* write on each kind what every one of its Examples has: `discount`, with its rule, sits on `Contract`, and every contract inherits it. *In a subject,* ask where each state's records wait, and add the location a state lacks.
8. **Means, from internal to external: attribute to Concept, Graph to Factor.** *In an idea,* name an attribute after the kind its values come from: `customer` after `Customer`, so every value of it must be one of Customer's Examples. *In a subject,* count the records waiting on each state, and optimise the state most are waiting on. Three bills wait in the `Approval Queue`, more than anywhere else, so *Approving* is the state to optimise.

Restoring one balance can upset another. Optimising *Approving* saves 8 days but lets through one more mistake in every 100 bills, which arrow 2 has to absorb. So go round again, until a whole round changes nothing.

Neither diagonal links directly. `Acme 2026` has a `discount` through its Concept, or through the value it states, as "colour is in body and therefore also in an individual body" (*Categories* 5, 2a34–b6, in Ackrill's translation). In a subject, Motivation and Graph generally don't link, and neither do Function and Factor.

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

Aristotle describes three of the four sides, here in Hardie and Gaye's translation. Motivation and Factor: "Some things cause each other reciprocally", as hard work causes fitness and fitness hard work, "but the one as end, the other as the origin of change" (*Physics* II.3, 195a8–11). His word for that end is *telos*. Motivation and Function: "the 'what' and 'that for the sake of which' are one" (*Physics* II.7, 198a24–26). Function and Graph: "we make the material with a view to the function", and "to each form there corresponds a special matter" (*Physics* II.2, 194b7–9).

Arrows 2 and 4 can check themselves. In [`examples/rationale balance.aot`](examples/rationale%20balance.aot), one rule fails the check if the target is beyond what the functions can achieve, and another if the optimised states miss it.

#### Motivation

Focus: **what is measured, why, and who benefits from it.**

The Motivation rationale describes what you are trying to achieve and who owns it: goals and KPIs with a beneficiary, an `actual`, a `target`, and a Red/Amber/Green `influence` at each level of the tree. This is an OKR tree or a metrics dashboard as text — exactly what a quarterly business review tries to communicate — with every measurement recording its owner.

Every measurement carries both a `target` value and an `actual` value, because a measurement only means something when you can compare the actual against the target. No check knows these words: they are the rationale's own, as any attribute's name is the writer's. To hold a file to the pair, state how the status follows from them, `influence ="Green" if @actual>=@target else "Red"`, and a measurement missing either one has a formula that reads nothing there.

#### Factor

Focus: **who acts, in what order.**

Who works on what, in what order: the agents, each of them a role, and the states they can be in. That includes concurrency: locks, queues, race conditions, and where the bottleneck is. [`examples/rationale factor.aot`](examples/rationale%20factor.aot) lists ways to optimise a state, with how each one works and what it costs.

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

#### Graph

Focus: **what the system is made of.**

Data modelling: which entities exist, where records reside, and what depends on what, so you can design a schema before touching a database. An attribute named after a Concept, such as `customer` on `Order`, links to it, and the linter follows the links through one another (Transitivity, one of Armstrong's axioms). A chain that leads back to where it began is an [error](docs/checks.md#armstrongs-axioms-dependency-inference), so two Concepts can't link to each other. A direct link that a chain already makes is a warning. The linter doesn't look for columns that another column fixes, which normalisation would derive instead of storing: `node verify.js --fd` lists those when you ask.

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
- **Content over structure**: start with Examples, as [the walk](#two-ways-to-work) does, and prefer Examples, attributes, and values over new Concepts. Keep the Concept tree lean.
- **[Incompleteness is a feature](#incompleteness-is-a-feature)**: the referee checks for contradiction, never for coverage. Write the part you know, mark the part you don't with a `...`, and the file stays green the whole way.

## License

MIT, see [License.md](License.md). Made by Jakus van Rooyen. [Issues and questions](https://github.com/J4kus/alphabet-of-thought/issues) are welcome.
