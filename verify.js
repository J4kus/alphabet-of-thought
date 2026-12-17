#!/usr/bin/env node
// Command-line front end for the arithmetic linter in src/linter.js.
//
// Usage:
//     node verify.js "alphabet of thought.aot"
//     node verify.js file.aot --ask "Socrates" "Human"   (is-a by divisibility)
//     node verify.js file.aot --genus "X" "Y"            (genus by gcd)
//     node verify.js file.aot --number "X"               (characteristic number)
//     node verify.js file.aot --godel "X"                (Gödel number: the line's content)
//     node verify.js file.aot --clashes                  (nodes carrying the same attributes/values)
//     node verify.js file.aot --overrides                (nodes overriding an inherited default)
//     node verify.js file.aot --diff old.aot new.aot     (version diff as factorisation comparison, renames and moves recognised)
//     node verify.js --diff-rev REV file.aot             (the same, against the file as it stood at a git revision)
//     node verify.js --merge %O %A %B %P                  (git merge driver: merge by meaning, markers per attribute)
//     node verify.js file.aot --suggest                  (FCA: audit the tree against the concept lattice)
//     node verify.js file.aot --where "X"                (where a Concept belongs by its facts)
//     node verify.js file.aot --where ["Name"] "fact" …  (where a Concept with these facts would go, and what fits it)
//     node verify.js file.aot --facts [X]                (every Example's kinds and values in force, with sources, formulas and rules)
//     node verify.js file.aot --refile                   (every misfiled Concept moved under its kind, the file written, then checked)
//     node verify.js --workspace [dir]                   (repo: shared Concepts, contradictions; exit 1 if any)
//     node verify.js --workspace [dir] --reconcile       (repo: write the agreement in first, then check)
//     node verify.js --workspace [dir] --primes          (repo: extend and write the stable Gödel numbers, aot.files/godel.tsv)

const fs = require("fs");
const path = require("path");
const { lint, tree: parseTree, gcd, KIND } = require("./src/linter");
const { suggest } = require("./src/fca");
const godel = require("./src/godel");
const armstrong = require("./src/armstrong");
const table = require("./src/table");
const derive = require("./src/derive");
const repo = require("./src/repo");
const gates = require("./src/gates");
const refile = require("./src/refile");
const { whereOf, counted } = require("./src/subsumption");
const { factsOf, examplesOf } = require("./src/facts");
const { unlistedValues } = require("./src/crosslinks");
const { walkAot, repoRootOf } = gates;

// The top of the tree has no name, so no name finds it.
function find(root, nodes, name) {
  const match = nodes.find((n) => n.name === name);
  if (!match) {
    console.error(`no idea named '${name}' in the file`);
    process.exit(2);
  }
  return match;
}

// A finding, and under it the lines its verdict rests on when it carries them
// (the reasoner's and the row audit's justification), as the editor shows
// them under the error.
function said(file, level, f) {
  console.log(`${file}:${f.line}: ${level}: ${f.message}`);
  for (const w of f.why || []) console.log(`    line ${w.line}: ${w.message}`);
}

function pathOf(node) {
  const parts = [];
  for (; node && node.parent; node = node.parent) parts.push(node.name);
  return parts.join(" < ");
}

// The stable Gödel numbers the repository keeps (aot.files/godel.tsv at its
// root), so `--godel` and `--diff` print the numbers the editor shows. An
// empty registry where there is none: the numbers then come out as a fresh
// registry would give them.
function godelRegistryFile(near) {
  const root = repoRootOf(fs.existsSync(near) && fs.statSync(near).isDirectory() ? near : path.dirname(path.resolve(near))) || process.cwd();
  return path.join(root, "aot.files", "godel.tsv");
}
function godelRegistryFor(near) {
  try { return godel.parseRegistry(fs.readFileSync(godelRegistryFile(near), "utf8")); }
  catch { return godel.parseRegistry(""); }
}

// Read a file or exit with a message instead of a stack trace.
function readFile(f) {
  try {
    return fs.readFileSync(f, "utf-8");
  } catch (e) {
    if (e.code === "ENOENT") {
      console.error(`no such file: '${f}'`);
    } else if (e.code === "EISDIR") {
      console.error(`'${f}' is a folder — check a whole folder with: node verify.js --workspace "${f}"`);
    } else {
      console.error(`could not read '${f}' — ${e.message}`);
    }
    process.exit(2);
  }
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error("usage: node verify.js <file.aot> [--ask X Y | --genus X Y | --number X | --godel X | --clashes | --overrides | --find \"a: v\" | --common X Y | --near X | --fd | --depends X | --where X | --where [\"Name\"] \"fact\" … | --facts [X] | --refile | --diff old.aot new.aot | --suggest] | --diff-rev REV file.aot | --workspace [dir] [--reconcile] [--primes]");
    process.exit(2);
  }

  // --workspace [dir]: the repo-wide check. Every Concept written in more
  // than one .aot under dir (default: the current directory) is listed, and
  // the disagreements no tool may settle — one attribute carrying two values,
  // one Concept filed under two kinds — are reported as errors and exit 1, so
  // CI can gate on them. Add --reconcile to write the agreement in first:
  // missing attributes filled, the `...` line kept true, nothing deleted.
  let w;
  if ((w = args.indexOf("--workspace")) !== -1) {
    const root = args[w + 1] && !args[w + 1].startsWith("-") ? args[w + 1] : ".";
    const fix = args.includes("--reconcile");
    // a check of nothing must never read as a pass: a mistyped path in a CI job
    // would otherwise report 0 contradictions and exit 0 forever
    let isFolder = false;
    try { isFolder = fs.statSync(root).isDirectory(); } catch { /* answered just below */ }
    if (!isFolder) {
      console.error(`no such folder: '${root}'`);
      process.exit(2);
    }
    const files = walkAot(root);
    if (!files.length) {
      console.error(`no .aot files under '${root}', so nothing was checked`);
      process.exit(2);
    }
    const read = () => {
      const raw = files.map((f) => ({ file: f, text: readFile(f) }));
      // the repository's own units before any file is read, as in the editor
      gates.defineUnitsFrom(raw);
      return raw.map((e) => ({ ...e, ...lint(e.text) }));
    };

    let entries = read();
    if (fix) {
      const all = repo.occurrences(entries);
      const registry = table.mergeRegistries(
        ...entries.map((e) => derive.conceptRegistry(e.root, e.nodes)));
      let written = 0;
      for (const e of entries) {
        const ops = repo.reconcileFile(e.file, all, e.text.split(/\r?\n/), registry, e.root);
        if (!ops.length) continue;
        const eol = /\r\n/.test(e.text) ? "\r\n" : "\n";
        fs.writeFileSync(e.file, repo.applyOps(e.text.split(/\r?\n/), ops).join(eol));
        console.log(`reconciled ${e.file} (${ops.length} edit${ops.length === 1 ? "" : "s"})`);
        written++;
      }
      console.log(written ? `\n${written} file${written === 1 ? "" : "s"} reconciled\n`
        : "\nevery shared Concept was already in step\n");
      entries = read(); // judge what is now on disk, not what was
    }

    // --primes: the stable Gödel numbers extended by every file here, and
    // written back, as a save in the editor does
    if (args.includes("--primes")) {
      const file = godelRegistryFile(root);
      const pooled = godel.pool(entries, godelRegistryFor(root));
      if (pooled.grown) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, godel.formatRegistry(pooled.registry));
        console.log(`wrote ${file} (${pooled.registry.attrs.size} attribute${pooled.registry.attrs.size === 1 ? "" : "s"})\n`);
      } else {
        console.log(`${file} already numbers every attribute and value here\n`);
      }
    }

    const all = repo.occurrences(entries);
    let shared = 0;
    for (const [, list] of all) {
      if (new Set(list.map((o) => o.file)).size < 2) continue;
      shared++;
      console.log(`Concept '${list[0].node.name}' is written in ${list.length} places:`);
      for (const o of list) console.log(`  ${o.file}:${o.node.line}`);
    }
    // one content under two names in two files: warnings, not contradictions,
    // asked of every file as in the editor
    const registry = godelRegistryFor(root);
    for (const e of entries) {
      for (const t of godel.twins(entries, e.file, { registry })) {
        console.log(`\n${e.file}:${t.line}  warning: ${t.message}`);
      }
    }
    // without --reconcile nothing is going to close a stale `...` line, so it
    // is worth reporting; with it, the pass above has already made it true
    let bad = 0;
    for (const e of entries) {
      const found = repo.findings(e.file, all, { autoReconcile: fix });
      for (const f of found.errors) {
        console.log(`\n${e.file}:${f.line}  ${f.message}`);
        bad++;
      }
      for (const f of found.warnings) console.log(`\n${e.file}:${f.line}  ${f.message}`);
    }
    console.log(`\n${files.length} file${files.length === 1 ? "" : "s"} scanned, `
      + `${shared} name${shared === 1 ? "" : "s"} written in more than one, `
      + `${bad} contradiction${bad === 1 ? "" : "s"}`);
    if (bad) process.exit(1);
    return;
  }

  // --merge %O %A %B %P: git's merge driver (merge.aot.driver). %O the
  // ancestor, %A ours — where the result is written — %B theirs, %P the
  // path. git's own line merge first: when it is clean it is kept, and any
  // error the merge brought that neither side had is said. Otherwise the
  // semantic merge (src/merge.js): clean, it is written and git goes on;
  // with conflicts, marked attribute by attribute; when it cannot vouch for
  // itself, git's conflicted text is written instead. Never worse than git.
  let d;
  if ((d = args.indexOf("--merge")) !== -1) {
    const [basePath, oursPath, theirsPath, pathName] = args.slice(d + 1);
    if (!basePath || !oursPath || !theirsPath) {
      console.error("usage: node verify.js --merge %O %A %B %P   (git's merge driver)");
      process.exit(2);
    }
    const shown = pathName || oursPath;
    const oursText = readFile(oursPath), baseText = readFile(basePath), theirsText = readFile(theirsPath);
    const eol = /\r\n/.test(oursText) ? "\r\n" : "\n";
    const semantic = require("./src/merge");
    const line = require("./src/git").mergeFile(oursPath, basePath, theirsPath);
    if (!line.error && line.clean) {
      fs.writeFileSync(oursPath, line.text);
      // compared without their line numbers: an error a side had that the
      // merge only moved is still that side's
      const had = new Set([...lint(oursText).errors, ...lint(theirsText).errors].map(semantic.errorKind));
      for (const e of lint(line.text).errors) {
        if (!had.has(semantic.errorKind(e))) console.error(`${shown}:${e.line}: merging created a new error: ${e.message}`);
      }
      process.exit(0);
    }
    const result = semantic.merge(baseText, oursText, theirsText);
    if (!result.fallback) {
      fs.writeFileSync(oursPath, result.text.replace(/\n/g, eol));
      if (result.clean) {
        console.error(`${shown}: merged by meaning — git's line merge conflicted, the semantic merge did not`);
        process.exit(0);
      }
      for (const c of result.conflicts) console.error(`${shown}:${c.line}: conflict — ${c.message}`);
      process.exit(1);
    }
    console.error(`${shown}: the semantic merge fell back to git's line merge — ${result.fallback}`);
    if (!line.error && typeof line.text === "string") fs.writeFileSync(oursPath, line.text);
    process.exit(1);
  }
  const printDiff = (label, a, b, near) => {
    const report = godel.diff(a.root, a.nodes, b.root, b.nodes, godelRegistryFor(near));
    console.log(`diff ${label}`);
    for (const { message } of report.findings) console.log(`  ${message}`);
    console.log(`\n${report.findings.length} node${report.findings.length === 1 ? "" : "s"} changed`);
  };
  // --diff-rev REV file.aot: the file as it stood at a git revision, against
  // the file as it stands — renames and moves recognised
  if ((d = args.indexOf("--diff-rev")) !== -1) {
    const rev = args[d + 1];
    const file = args.slice(d + 2).filter((x) => !x.startsWith("--")).join(" ");
    if (!rev || !file) {
      console.error("usage: node verify.js --diff-rev REV file.aot");
      process.exit(2);
    }
    const root = repoRootOf(path.dirname(path.resolve(file)));
    if (!root) {
      console.error(`'${file}' is in no git repository`);
      process.exit(2);
    }
    const rel = path.relative(root, path.resolve(file)).split(path.sep).join("/");
    const old = require("./src/git").show(root, rev, rel);
    if (old.error) {
      console.error(`git could not show ${rev}:${rel} — ${old.error}`);
      process.exit(2);
    }
    printDiff(`${rev}:${rel} -> ${file}`, lint(old.text), lint(readFile(file)), file);
    return;
  }
  if ((d = args.indexOf("--diff")) !== -1) {
    if (!args[d + 1] || !args[d + 2]) {
      console.error("usage: node verify.js --diff old.aot new.aot");
      process.exit(2);
    }
    const lintFile = (f) => lint(readFile(f));
    printDiff(`${args[d + 1]} -> ${args[d + 2]}`, lintFile(args[d + 1]), lintFile(args[d + 2]), args[d + 2]);
    return;
  }

  // The file name is every leading argument up to the first --flag, joined:
  // a shell splits an unquoted name like `examples/clean code.aot` into two
  // arguments, and gluing them back beats a stack trace. A quoted name is a
  // single argument and passes through unchanged.
  let flagAt = args.findIndex((a) => a.startsWith("--"));
  if (flagAt === -1) flagAt = args.length;
  const file = args.slice(0, flagAt).join(" ");
  if (!file) {
    console.error("usage: node verify.js <file.aot> [flags] — the file name must come first");
    process.exit(2);
  }
  let text = readFile(file);
  // --refile: every misfiled Concept filed under the kind its facts name, the
  // file written, and then checked as it now stands (refile.fileEveryConcept)
  if (args.includes("--refile")) {
    const { text: filed, moves } = refile.fileEveryConcept(text);
    for (const m of moves) {
      console.log(`${file}: moved '${m.name}' under '${m.to}' (it was ${m.from ? `under '${m.from}'` : "at the file's top level"})`);
    }
    if (moves.length) {
      fs.writeFileSync(file, filed);
      console.log(`${moves.length} Concept${moves.length === 1 ? "" : "s"} moved, and ${file} written\n`);
      text = filed;
    } else {
      console.log("every Concept is filed under the kind its facts name\n");
    }
  }
  // the units the repository writes itself are every file's, as in the editor:
  // read off each file of the repository this one sits in, or off this one alone;
  // this file's own come last, so they win, as a file's own names always do
  const repoRoot = repoRootOf(path.dirname(path.resolve(file)));
  const peers = repoRoot ? walkAot(repoRoot).filter((f) => path.resolve(f) !== path.resolve(file)) : [];
  gates.defineUnitsFrom([...peers.map((f) => {
    let t = "";
    try { t = fs.readFileSync(f, "utf8"); } catch { /* an unreadable peer says no units */ }
    return { text: t };
  }), { text }]);
  const { root, nodes, errors, warnings, subsumption, deepErrors, depWarnings } = gates.judge(text);

  let i;
  if ((i = args.indexOf("--ask")) !== -1) {
    const x = find(root, nodes, args[i + 1]), y = find(root, nodes, args[i + 2]);
    const holds = x.chi % y.chi === 0n;
    console.log(`chi(${y.name}) = ${y.chi}`);
    console.log(`chi(${x.name}) = ${x.chi}`);
    console.log(`${y.chi} ${holds ? "divides" : "does not divide"} ${x.chi}`);
    console.log(`=> '${x.name}' is${holds ? "" : " NOT"} under '${y.name}'`);
    return;
  }
  if ((i = args.indexOf("--genus")) !== -1) {
    const x = find(root, nodes, args[i + 1]), y = find(root, nodes, args[i + 2]);
    const g = gcd(x.chi, y.chi);
    const genus = [root, ...nodes].find((n) => n.chi === g);
    console.log(`gcd(chi(${x.name}), chi(${y.name})) = ${g}`);
    // the top of the tree is no idea: two lines that meet only there share no kind
    if (genus === root) {
      console.log(`=> '${x.name}' and '${y.name}' share no kind: they meet only at the file's top level`);
      return;
    }
    console.log(`=> the genus of '${x.name}' and '${y.name}' is '${genus.name}'`);
    console.log(`   (${pathOf(genus)})`);
    return;
  }
  if ((i = args.indexOf("--number")) !== -1) {
    const x = find(root, nodes, args[i + 1]);
    const chain = [];
    for (let n = x; n && n.parent; n = n.parent) chain.unshift(n);
    console.log(`chi(${x.name}) = ${chain.map((n) => n.prime).join(" * ")} = ${x.chi}`);
    console.log(`   (${pathOf(x)})`);
    return;
  }
  if ((i = args.indexOf("--godel")) !== -1) {
    const x = find(root, nodes, args[i + 1]);
    const { attrPrime, valueCode, naming } = godel.buildGodel(root, nodes, godelRegistryFor(file));
    const slots = godel.decode(x, attrPrime, valueCode, naming);
    if (!slots.length) {
      console.log(`G(${x.name}) = 1 — '${x.name}' carries no attributes`);
      return;
    }
    const factors = slots.map((s) => `${s.prime}^${s.exponent}`).join(" * ");
    console.log(`G(${x.name}) = ${factors} = ${x.godel}`);
    const length = godel.digits(x.gvec);
    console.log(`   ${length.toLocaleString("en-US")} digit${length === 1 ? "" : "s"}`);
    console.log("   legend (prime^exponent -> attribute: value):");
    for (const s of slots) console.log(`     ${s.prime}^${s.exponent} -> ${s.attr}: ${s.value}`);
    return;
  }
  if (args.includes("--clashes")) {
    const report = godel.clashes(root, nodes);
    for (const { line, message } of report.findings) console.log(`${file}:${line}: ${message}`);
    console.log(`\n${report.findings.length} clash${report.findings.length === 1 ? "" : "es"}`);
    return;
  }
  if (args.includes("--overrides")) {
    const report = godel.overrides(root, nodes);
    for (const { line, message } of report.findings) console.log(`${file}:${line}: ${message}`);
    console.log(`\n${report.findings.length} override${report.findings.length === 1 ? "" : "s"}`);
    return;
  }
  if ((i = args.indexOf("--find")) !== -1) {
    const terms = args.slice(i + 1).filter((a) => !a.startsWith("--"));
    if (!terms.length) {
      console.error("usage: node verify.js <file.aot> --find \"attribute: value\" [\"attribute\" ...]");
      process.exit(2);
    }
    const { matches, unknown } = godel.find(root, nodes, terms);
    for (const u of unknown) console.log(`(no idea carries '${u}' in the file)`);
    for (const n of matches) console.log(`${file}:${n.line}: ${n.kind === KIND.INDIVIDUAL ? "- " : ""}${n.name}   (${pathOf(n)})`);
    console.log(`\n${matches.length} idea${matches.length === 1 ? "" : "s"} match { ${terms.join(", ")} }`);
    return;
  }
  if ((i = args.indexOf("--common")) !== -1) {
    const x = find(root, nodes, args[i + 1]), y = find(root, nodes, args[i + 2]);
    const { number, slots } = godel.common(root, nodes, x, y);
    console.log(`shared core of '${x.name}' and '${y.name}' = ${number}`);
    if (!slots.length) console.log(`   '${x.name}' and '${y.name}' carry no attribute in common at the same value`);
    else for (const s of slots) console.log(`   ${s.attr}: ${s.value}`);
    return;
  }
  if ((i = args.indexOf("--near")) !== -1) {
    const x = find(root, nodes, args[i + 1]);
    const k = Number(args[i + 2]) || 5;
    const ranked = godel.near(root, nodes, x, k);
    console.log(`nearest ${ranked.length} to '${x.name}' by content distance:`);
    for (const r of ranked) {
      console.log(`  ${r.dist}  ${r.node.kind === KIND.INDIVIDUAL ? "- " : ""}${r.node.name} (line ${r.node.line})`);
      for (const d of r.diff) console.log(`        ${d}`);
    }
    return;
  }
  if (args.includes("--fd")) {
    // the file's own errors first, then the dependencies all the same
    for (const f of errors) said(file, "error", f);
    if (errors.length) console.log("");
    const fds = armstrong.findings(root, nodes);
    // --fd is the one place the dependencies are reported: no check in the
    // editor or check.js reads them. Everything shows — covariation,
    // provisional and transitively implied findings included — each tagged
    // with kind/confidence, and the weaker ones marked so they read apart.
    for (const { line, message, kind, confidence, incomplete, implied } of fds) {
      const weak = implied
        ? ` [implied by ${implied.map((l) => `'${l}'`).join(" → ")}]`
        : incomplete ? " [provisional: '...' among the rows]"
        : confidence >= armstrong.MIN_CONFIDENCE ? "" : " [too few repeats]";
      console.log(`${file}:${line}: [${kind} ·conf ${confidence}]${weak} ${message}`);
    }
    const confirmed = fds.filter((f) => f.confidence >= armstrong.MIN_CONFIDENCE && !f.incomplete && !f.implied).length;
    console.log(`\n${fds.length} functional dependenc${fds.length === 1 ? "y" : "ies"} inferred from the Examples (${confirmed} confirmed, ${fds.length - confirmed} with too few repeats, provisional or implied)`);
    if (errors.length) process.exit(1);
    return;
  }
  if ((i = args.indexOf("--depends")) !== -1) {
    const x = find(root, nodes, args[i + 1]);
    const { direct, transitive } = armstrong.dependsOf(root, nodes, x);
    console.log(`'${x.name}' depends on:`);
    for (const d of direct) console.log(`   ${d.name}   (directly)`);
    for (const { node, through } of transitive) {
      console.log(`   ${node.name}   (through ${through.map((n) => n.name).join(" -> ")})`);
    }
    if (!direct.length && !transitive.length) console.log("   nothing — it references no other Concept");
    // every chain, not one witnessing path: each hop with the attribute that
    // carries it and the line that declares it
    const all = armstrong.chains(root, nodes, x);
    if (all.length) {
      console.log(`\n${all.length} chain${all.length === 1 ? "" : "s"}:`);
      for (const c of all) {
        let s = c.path[0].name;
        for (let k = 1; k < c.path.length; k++) s += ` -${c.via[k - 1]} (line ${c.lines[k - 1]})-> ${c.path[k].name}`;
        console.log(`   ${s}${c.cycle ? "   (a cycle)" : ""}`);
      }
    }
    return;
  }
  if ((i = args.indexOf("--where")) !== -1) {
    // where a Concept belongs by its facts: one written in the file, by its
    // name alone, or one described by its facts, with a name first if it has
    // one — read by the reasoner exactly as if it were written
    const terms = args.slice(i + 1).filter((a) => !a.startsWith("--")).map((t) => t.trim()).filter(Boolean);
    if (!terms.length) {
      console.error("usage: node verify.js <file.aot> --where \"Concept\"   or   --where [\"Name\"] \"fact\" [\"fact\" …]");
      process.exit(2);
    }
    const named = table.startsLower(terms[0]) ? null : terms[0];
    const facts = named ? terms.slice(1) : terms;
    const notFact = facts.find((f) => !table.startsLower(f));
    if (notFact) {
      console.error(`'${notFact}' is no fact — a fact is an attribute line, written lowercase: 'cheese topping', 'size: large'`);
      process.exit(2);
    }
    const nameKey = (s) => table.numberless(s).trim().toLowerCase();
    const written = named && nodes.find((n) => n.kind === KIND.CONCEPT && nameKey(n.name) === nameKey(named));
    if (written && facts.length) {
      console.error(`'${written.name}' is written already (line ${written.line}) — give its name alone to ask where it belongs, or another name to ask about a new Concept`);
      process.exit(2);
    }
    if (named && !written && !facts.length) {
      console.error(`no Concept named '${named}' in the file — give the facts of a new one after its name`);
      process.exit(2);
    }
    let asked = { root, nodes, q: written };
    if (!written) {
      // the Concept the query describes, written below the file's last line
      const lines = text.split(/\r?\n/);
      const parsed = parseTree([...lines, "", named || "?", ...facts.map((f) => `    ${f}`)].join("\n"));
      asked = { ...parsed, q: parsed.nodes.find((n) => n.kind === KIND.CONCEPT && n.line === lines.length + 2) };
    }
    const w = whereOf(asked.root, asked.nodes, asked.q);
    if (!w) {
      console.error("could not read that as a Concept");
      process.exit(2);
    }
    const at = (n) => `'${n.name}' (line ${n.line})`;
    const filed = (n) => {
      let p = n.parent;
      while (p && p.kind === KIND.INDIVIDUAL) p = p.parent;
      return p && p !== asked.root ? `filed under '${p.name}'` : "at the file's top level";
    };
    console.log(written ? `${at(written)}, ${filed(written)}`
      : `a Concept ${named ? `named '${named}' ` : ""}stating ${facts.join(", ")}`);
    if (!w.kinds.length) console.log("=> it is a kind of no Concept written here: no definition here is wholly among its facts");
    else if (w.kinds.length > 1) console.log(`=> it is a kind of ${w.kinds.map((g) => at(g[0])).join(" and of ")}, neither of which is the other: a Concept names one kind, so give it the facts of one, or split it`);
    else if (w.placed) console.log(`=> it is a kind of ${w.kinds[0].map(at).join(" or ")}, where it is filed`);
    else console.log(`=> file it under ${w.kinds[0].map(at).join(" or ")}: its facts take in that Concept's whole definition`);
    // why: each kind's definition, every fact with the line that gives it —
    // a line past the file's last is the query's own, and has no number
    const fileLines = text.split(/\r?\n/).length;
    w.kinds.forEach((group, k) => {
      const facts = w.because[k];
      console.log(`   '${group[0].name}' is defined by ${counted(facts.length, "fact")}:`);
      for (const f of facts) {
        console.log(f.line <= fileLines ? `     line ${f.line}: ${f.message}` : `     ${f.message.replace(/ — stated here$/, " — stated in the query")}`);
      }
    });
    if (w.same.length) console.log(`   the same definition as ${w.same.map(at).join(", ")}: nothing tells them apart`);
    const why = {
      open: "it is open ('...'), so its facts file nothing under it",
      vacuous: "it adds no fact to the kind above it",
      thin: "a kind rests on at least two facts, and it states fewer",
    }[w.asKind];
    console.log(`   kinds that belong under it by their facts: ${why ? `none — ${why}`
      : w.under.length ? w.under.map((c) => `${at(c)}, ${filed(c)}`).join("; ") : "none"}`);
    const SHOWN = 20;
    const fits = w.examples.slice(0, SHOWN).map((e) => `'- ${e.name}' (line ${e.line})`).join(", ");
    console.log(`   Examples that fit it: ${w.examples.length
      ? `${fits}${w.examples.length > SHOWN ? `, and ${w.examples.length - SHOWN} more` : ""}` : "none"}`);
    return;
  }
  if ((i = args.indexOf("--facts")) !== -1) {
    // what holds for each Example, or for the Examples of one Concept, or one
    // Example: its kinds, and every value in force with where it came from
    // and the formula and rules over it
    const name = args.slice(i + 1).filter((a) => !a.startsWith("--")).join(" ").trim();
    let examples = examplesOf(root, nodes);
    if (name) {
      const x = find(root, nodes, name);
      const under = (e) => { for (let p = e.parent; p; p = p.parent) if (p === x) return true; return false; };
      examples = x.kind === KIND.INDIVIDUAL ? [x] : examples.filter(under);
    }
    const lines = text.split(/\r?\n/);
    const source = (n) => (n === root ? "the file's top level" : `'${n.name}'`);
    for (const { node, kinds, values } of factsOf(root, nodes, lines, examples)) {
      console.log(`- ${node.name}   (line ${node.line})`);
      console.log(`    kinds: ${kinds.length ? kinds.map((k) => k.name).join(" ▸ ") : "none — at the file's top level"}`);
      if (!values.length) console.log("    (no values)");
      for (const v of values) {
        const notes = [];
        if (v.typeDefault) notes.push(`the default of ${source(v.from)} (line ${v.fromLine})`);
        else if (v.value === null) notes.push(v.own ? "declared here" : `declared on ${source(v.from)} (line ${v.fromLine})`);
        else if (!v.own) notes.push(`from ${source(v.from)} (line ${v.fromLine})`);
        if (v.formula) notes.push(`formula '${v.formula.text}' (line ${v.formula.line})`);
        for (const r of v.rules) notes.push(`rule '${r.text}' (line ${r.line})`);
        console.log(`    ${v.attr}: ${v.value === null ? "(no value)" : v.value}${notes.length ? ` — ${notes.join("; ")}` : ""}`);
      }
      console.log("");
    }
    console.log(`${examples.length} Example${examples.length === 1 ? "" : "s"}`);
    return;
  }
  if (args.includes("--suggest")) {
    // the file's own errors first, then the lattice all the same
    for (const f of errors) said(file, "error", f);
    if (errors.length) console.log("");
    const report = suggest(root, nodes);
    if (report.tooFew) {
      console.log(`nothing to suggest: ${report.objects} Example${report.objects === 1 ? "" : "s"}, expected at least 2`);
      if (errors.length) process.exit(1);
      return;
    }
    console.log(`formal context: ${report.objects} objects x ${report.columns} attributes, ${report.concepts} formal concepts`);
    console.log("");
    if (report.confirmed.length) {
      console.log(`confirmed: ${report.confirmed.length} Concept${report.confirmed.length === 1 ? " is" : "s are"} exactly the grouping${report.confirmed.length === 1 ? "" : "s"} the Examples' attributes support: ${report.confirmed.join(", ")}`);
    }
    // drift and exhaustion are errors counted in V, not advisories
    for (const f of report.findings) said(file, "error", f);
    console.log(`\nFCA audit: V = ${report.findings.length}${report.findings.length ? "" : " — the audit finds no violations"}${errors.length ? `; the file's other errors: ${errors.length}` : ""}`);
    process.exit(report.findings.length || errors.length ? 1 : 0);
  }

  for (const f of errors) said(file, "error", f);
  // Derivations and constraint bounds are Python, and this never runs
  // Python: a CI job that verified a pull request by running its code would
  // run whatever its author wrote. What the values say is the text's;
  // check.js and the editor's calculation are what compute and check them.
  for (const f of deepErrors) said(file, "error", f);
  for (const { line, message } of warnings) console.log(`${file}:${line}: warning: ${message}`);
  for (const { line, message } of depWarnings) console.log(`${file}:${line}: warning: ${message}`);
  // a value naming a row nothing lists is a gap in the model: said, not counted
  for (const u of unlistedValues(text, root, nodes)) console.log(`${file}:${u.line}: warning: ${u.message}`);
  const v = errors.length + deepErrors.length;
  const largest = nodes.length ? `, largest prime ${nodes[nodes.length - 1].prime}` : "";
  // an edge joins a line to its parent; a top-level line has none, since the
  // file is no idea
  const edges = nodes.length - root.children.length;
  console.log(`\n${nodes.length} nodes, ${edges} edges${largest}, violations V = ${v}`);
  console.log(`subsumption: ${subsumption.edges} derived is-a edges, hierarchy ${subsumption.consistent ? "consistent" : "inconsistent"}`);
  console.log(`V = 0: ${v === 0 ? "true — the file verifies" : "FALSE"}`);
  // "verifies" is about the structure, and a reader must not take it for the numbers
  const { formulas, rules } = gates.uncalculated(nodes, text.split(/\r?\n/));
  if (formulas || rules) {
    const count = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
    console.log(`${[formulas ? count(formulas, "formula") : "", rules ? count(rules, "rule") : ""].filter(Boolean).join(" and ")} not calculated here — run check.js`);
  }
  process.exit(v ? 1 : 0);
}

// Whatever goes wrong is one line and a failing exit, never a stack trace.
try {
  main();
} catch (e) {
  console.error(`verify.js could not finish — ${e && e.message ? e.message : e}`);
  process.exit(2);
}
