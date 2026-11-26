// VS Code entry point for .aot documents: publishes the arithmetic
// linter's errors (including the FCA audit and content-identical Gödel clash)
// and warnings (including the inferred functional dependencies) as diagnostics
// (squiggles + Problems panel), spelling as hints, paints the inline
// crosslinks as links, serves go-to-definition for them, and shows a
// Concept's dependency chains on hover.

const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const childProcess = require("child_process");
const { lint, tree: parseTree, KIND, INDENT } = require("./linter");
const {
  resolve, owningConcept, externalIndex, unlistedValues, unitOf, unitsFromTree,
  index: crosslinkIndex, conceptType, listedExamples, conceptIndex, trailingAlias,
} = require("./crosslinks");
const table = require("./table");
const units = require("./units");
const gates = require("./gates");
const { audit } = require("./fca");
const godel = require("./godel");
const { clashes } = godel;
const armstrong = require("./armstrong");
const spelling = require("./spelling");
const synonyms = require("./synonyms");
const park = require("./park");
const derive = require("./derive");
const repo = require("./repo");
const urls = require("./urls");
const hold = require("./hold");
const lineform = require("./lineform");
const cells = require("./cells");
const python = require("./python");
const uvenv = require("./uvenv");
const csvsync = require("./csvsync");
const recalc = require("./recalc");
const livealign = require("./livealign");
const filepaste = require("./filepaste");
const cellpaste = require("./cellpaste");
const filtersOf = require("./filters");
const tidy = require("./tidy");

const DEBOUNCE_MS = 300;

// --- the log ----------------------------------------------------------------
// What goes wrong inside the editor's calls into this extension is said in an
// output channel, "Alphabet of Thought": a provider or a handler that throws
// (each failure once), and any call that kept the editor waiting half a second
// or more, with how long the file was. Before this a freeze left nothing to go
// by: a provider's throw reached only the extension host's own log, and a slow
// call reached nothing at all.
const SLOW_MS = 500;
const LOG_KEEP = 200;
const logLines = [];
const logSeen = new Set();
let logChannel = null;
function log(line) {
  const said = `${new Date().toISOString()} ${line}`;
  logLines.push(said);
  if (logLines.length > LOG_KEEP) logLines.shift();
  try {
    if (!logChannel && vscode.window.createOutputChannel) logChannel = vscode.window.createOutputChannel("Alphabet of Thought");
    if (logChannel) logChannel.appendLine(said);
  } catch { /* nothing to write to: the lines are kept above */ }
}
function logFailure(name, e) {
  const key = `${name}\0${e && e.message}`;
  if (logSeen.has(key)) return;
  logSeen.add(key);
  log(`${name} failed — ${e && e.stack ? e.stack : e}`);
}
// The document a call is about, for the line count a slow one is logged with.
const docOfCall = (args) => {
  const a = args[0];
  const doc = a && (a.document || (a.textEditor && a.textEditor.document) || (typeof a.lineCount === "number" ? a : null));
  return doc && typeof doc.lineCount === "number" ? doc : null;
};
// `fn`, with a throw logged and answered by `fallback`, and the time it held
// the editor measured: only what it does before it returns, since what it then
// waits for (a formula running) holds nothing up.
function guarded(name, fn, fallback) {
  return function guard(...args) {
    const began = Date.now();
    let out;
    try {
      out = fn.apply(this, args);
    } catch (e) {
      logFailure(name, e);
      return fallback;
    }
    const took = Date.now() - began;
    if (took >= SLOW_MS) {
      const doc = docOfCall(args);
      log(`${name} took ${took} ms${doc ? ` on a file of ${doc.lineCount.toLocaleString("en-US")} lines` : ""}`);
    }
    if (out && typeof out.then === "function") return out.then((v) => v, (e) => { logFailure(name, e); return fallback; });
    return out;
  };
}
// A provider with every call of the editor's guarded. Its events are left as
// they are.
function guardedProvider(name, provider) {
  const out = {};
  for (const key of Object.keys(provider)) {
    const value = provider[key];
    out[key] = typeof value === "function" && !/^onDid/.test(key) ? guarded(`${name}.${key}`, value.bind(provider)) : value;
  }
  return out;
}

// uri string -> { links, root, nodes } from the last analysis of that document
const analysisByDoc = new Map();
// uri string -> { baseline, edited, lastLine, family, held } while an edit
// burst is live (see hold.js): a new finding off the lines being edited waits
// until the cursor leaves what is being edited; everything else publishes at
// once
const holdState = new Map();
// set in activate(): ends a document's burst, and publishes what waited
let releaseHold = () => {};

// The status item that says what waits — nothing is held silently. Set up
// in activate(); shown while the active document holds findings back.
let holdStatus = null;
function updateHoldStatus() {
  if (!holdStatus) return;
  const editor = vscode.window.activeTextEditor;
  const state = editor && editor.document && holdState.get(editor.document.uri.toString());
  const held = state && state.held ? state.held : [];
  if (!held.length) { holdStatus.hide(); return; }
  holdStatus.text = `$(clock) ${held.length} waiting — leave '${state.family ? state.family.name : "this"}' to see ${held.length === 1 ? "it" : "them"}`;
  holdStatus.tooltip = `Findings waiting while you write here — they show when the cursor leaves '${state.family ? state.family.name : "this"}', on save, or now on a click:\n`
    + held.slice(0, 10).map((d) => `• line ${d.range.start.line + 1}: ${d.message}`).join("\n")
    + (held.length > 10 ? `\n• and ${held.length - 10} more` : "");
  holdStatus.show();
}

// The user's accepted words (aot.acceptedWords, lowercased): the spelling
// hints skip them and a Concept ending in one is not read as plural. The
// Quick Fix on either finding appends to the list.
function acceptedWords() {
  const config = vscode.workspace.getConfiguration("aot");
  return new Set((config.get("acceptedWords", []) || []).map((w) => String(w).toLowerCase()));
}

// The pairs of Concept names the writer has declared genuinely different
// (aot.distinctConcepts), as synonyms.pairKey strings. The Quick Fix on a
// synonym warning appends to the list, and the pair is never asked about
// again — in any file, because the question is repo-wide.
function distinctConcepts() {
  const config = vscode.workspace.getConfiguration("aot");
  const out = new Set();
  for (const entry of config.get("distinctConcepts", []) || []) {
    const [a, b] = String(entry).split("|");
    if (a && b) out.add(synonyms.pairKey(a.trim(), b.trim()));
  }
  return out;
}

// Two names for one idea, over this file and every peer that is indexed.
//
// Advisory and repo-wide: 'Client' here and 'Customer' in the file next door
// is exactly the collision worth catching, and it is invisible to a file
// reading only itself. Only *this* file's side is reported (the other file
// reports its own when it is open), and the peer rides along as a related
// location so Ctrl+click reaches it. Off with aot.synonymWarnings.
function synonymWarnings(doc, root, nodes) {
  const config = vscode.workspace.getConfiguration("aot");
  if (!config.get("synonymWarnings", true)) return [];
  const here = doc.fileName || "";
  const concepts = [];
  const add = (list, file) => {
    for (const n of list) {
      if (n.kind === KIND.CONCEPT && n.name) concepts.push({ name: n.name, line: n.line, file, alias: n.alias });
    }
  };
  // the root is the file name, and it carries no line to squiggle: renaming
  // a file is not a Quick Fix, so the roots stay out of the comparison
  add(nodes, here);
  if (underWorkspace(doc)) {
    for (const other of repoOthers(doc)) add(other.nodes, other.file);
  }
  return synonyms.findings(concepts, distinctConcepts())
    .filter((f) => fileKey(f.file) === fileKey(here))
    .map((f) => ({ line: f.line, message: f.message, related: f.related }));
}

// --- stable Gödel numbers: aot.files/godel.tsv ---------------------------------
// One prime per attribute and one code per value, kept in the repository so
// the numbers a reader sees (the hover, `verify.js --godel`) stay put when an
// unrelated attribute is added, and mean the same in every file and branch.
// Read here, cached by mtime; extended and written on save (aot.godelRegistry).

const godelRegistryCache = new Map(); // path -> { mtimeMs, registry }
const godelRegistryPath = (doc) => path.join(aotFilesDir(doc), "godel.tsv");
function godelRegistry(doc) {
  const file = godelRegistryPath(doc);
  let stat;
  try { stat = fs.statSync(file); } catch { return godel.parseRegistry(""); }
  const hit = godelRegistryCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.registry;
  let registry;
  try { registry = godel.parseRegistry(fs.readFileSync(file, "utf8")); } catch { registry = godel.parseRegistry(""); }
  godelRegistryCache.set(file, { mtimeMs: stat.mtimeMs, registry });
  return registry;
}

// This document and every other in the repo, numbered as one — what the
// hover reads a node's content from.
function godelPooled(doc, root, nodes) {
  const docs = [{ root, nodes }, ...(underWorkspace(doc) ? repoOthers(doc) : [])];
  return godel.pool(docs, godelRegistry(doc));
}

// On save: a registry the repo's attributes have outgrown is written again,
// so the numbers it gave out are the ones every later reader gets.
function saveGodelRegistry(doc) {
  if (!vscode.workspace.getConfiguration("aot").get("godelRegistry", true)) return;
  if (!underWorkspace(doc) || doc.languageId !== "aot") return;
  try {
    const { root, nodes } = parsedDoc(doc);
    const pooled = godelPooled(doc, root, nodes);
    if (!pooled.grown) return;
    const file = godelRegistryPath(doc);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, godel.formatRegistry(pooled.registry));
    godelRegistryCache.delete(file);
  } catch { /* an unwritable aot.files keeps the numbers it had */ }
}

// One idea under two names in two files: the other half of univocity, which
// the content clash covers within a file. Advisory, this file's side only,
// and under the same switch as the synonyms, since it asks the same question.
function twinWarnings(doc, root, nodes) {
  if (!underWorkspace(doc) || !vscode.workspace.getConfiguration("aot").get("synonymWarnings", true)) return [];
  const docs = [{ file: doc.fileName, root, nodes }, ...repoOthers(doc)];
  return godel.twins(docs, doc.fileName, { dismissed: distinctConcepts(), registry: godelRegistry(doc) })
    .map((t) => ({ line: t.line, message: t.message, related: t.related }));
}

// --- the workspace index ----------------------------------------------------
// Every .aot file in the repo, parsed, so crosslinks resolve across files
// and the same Concept defined in two files can be flagged. Built at
// activation, refreshed per-file on save and by a watcher; the current
// document's own live edits are re-linted in analyse, so it stays fresh.
// Keyed by fileKey (the case-folded path), but every entry carries the
// file's real `fsPath` — the key identifies, the fsPath is what a link
// opens and what a message names, and folding the two would open
// 'people.aot' on a disk that spells it 'People.aot'.
// Each entry keeps the file's text as well as its tree: reconciling a Concept
// across files copies a peer's lines verbatim, so aliases, constraints and
// formulas survive the trip (src/repo.js).
const workspaceIndex = new Map(); // fileKey -> { fsPath, text, root, nodes, tables, concepts }
let workspaceExternal = null;     // cached externalIndex over the whole repo
// The file each indexed tree was read from, by its root: a node found through
// a reference or a chain says which file it stands in by walking up to it.
const fileOfRoot = new WeakMap();
const fileOfNode = (node) => {
  let root = node;
  while (root && root.parent) root = root.parent;
  return (root && fileOfRoot.get(root)) || null;
};
// One line of an indexed file, as the index last read it.
function indexedLine(fsPath, line) {
  const entry = workspaceIndex.get(fileKey(fsPath));
  if (!entry || entry.text === undefined) return "";
  if (!entry.lines) entry.lines = entry.text.split(/\r?\n/);
  return entry.lines[line] || "";
}

// Whether the platform's file system holds names case-blind. Windows and
// macOS do, Linux does not — every path comparison below follows it rather
// than assuming, so the same repo behaves the same on all three.
const CASE_BLIND_FS = process.platform === "win32" || process.platform === "darwin";

// One key for a file, whatever case it arrives in. On Windows the same file
// reaches us as 'C:\repo\a.aot' from one source and 'c:\repo\a.aot' from
// another (VS Code's URIs and Node's globs disagree about the drive letter),
// and two keys for one file would have that file flagged as its own
// duplicate Concept, and merged into its own formula registry twice.
const fileKey = (p) => (CASE_BLIND_FS ? path.normalize(p).toLowerCase() : path.normalize(p));

// Whether `file` sits inside `dir`, compared as resolved paths so no amount
// of '..' can smuggle a path out of one, and so a sibling whose name merely
// starts the same ('/repo-two' against '/repo') is never mistaken for a child.
function isInside(dir, file) {
  const norm = (p) => (CASE_BLIND_FS ? path.resolve(p).toLowerCase() : path.resolve(p));
  const rel = path.relative(norm(dir), norm(file));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

const docRootName = (doc) => path.basename(doc.fileName || "").replace(/\.[^.]*$/, "");

// Whether a document's line is a table row, read with the lines above it: an
// Example's name may hold a colon under its table (table.isRowAt). Only the
// lines it needs are read, so it is cheap on every cursor move.
const rowAt = (doc, i) => table.isRowAt((j) => (j >= 0 && j < doc.lineCount ? doc.lineAt(j).text : undefined), i);

// Whether a document is the file itself. The other side of an open diff is a
// read-only copy of the last commit (a `git:` document) under the same file
// name, so a lookup by name alone can land on it: it reads old text as if it
// were the file's, and an edit to it fails in silence. (In a remote window the
// file's own scheme is vscode-remote.)
const isRealDoc = (doc) => {
  const scheme = doc.uri && doc.uri.scheme;
  return !scheme || scheme === "file" || scheme === "vscode-remote";
};
// The document open for a file on disk, or null.
const openDocFor = (fsPath) => (vscode.workspace.textDocuments || [])
  .find((d) => d.fileName && isRealDoc(d) && fileKey(d.fileName) === fileKey(fsPath)) || null;

// A file that is gone from disk may still stand in a tab. Its document is not
// read back into the index (linkAnalysis), or what it said would go on
// contradicting the other files until the tab closed.
const goneFiles = new Set(); // fileKey
let sweepIndex = async () => {}; // set on activation: drops what is no longer on disk
let lastSweep = 0;
const SWEEP_EVERY_MS = 5000;

// Take a file, or every file under a folder, out of the index, and settle the
// CSVs it spoke for. Answers whether anything changed for the other files.
function forgetAot(fsPath) {
  const key = fileKey(fsPath);
  const out = new Map(); // key -> the path it is known by
  for (const [k, v] of workspaceIndex) if (k === key || isInside(fsPath, v.fsPath)) out.set(k, v.fsPath);
  if (!out.has(key) && /\.aot$/i.test(fsPath)) out.set(key, fsPath);
  let changed = false;
  for (const [k, known] of out) {
    if (workspaceIndex.delete(k)) changed = true;
    goneFiles.add(k);
    // what it spoke for no longer lists its rows
    for (const p of new Set([known, fsPath])) {
      const before = mirrorCache.get(p);
      if (!before) continue;
      mirrorCache.delete(p);
      if (syncEnabled() && !syncManual()) writeMirrorsItLeft(aotRoot({ fileName: p, uri: vscode.Uri.file(p) }), before, null);
      changed = true;
    }
  }
  if (changed) {
    workspaceExternal = null;
    indexGeneration++;
  }
  return changed;
}

function reindexAot(fsPath, text) {
  goneFiles.delete(fileKey(fsPath)); // read from disk, or saved: it is there
  try {
    const rootName = path.basename(fsPath).replace(/\.[^.]*$/, "");
    // the tree is all the index holds: its findings are each file's own reading
    const { root, nodes } = parseTree(text, rootName);
    const concepts = derive.conceptRegistry(root, nodes);
    fileOfRoot.set(root, fsPath);
    workspaceIndex.set(fileKey(fsPath), { fsPath, text, root, nodes, concepts });
  } catch { workspaceIndex.delete(fileKey(fsPath)); }
  workspaceExternal = null; // invalidate; rebuilt lazily
  indexGeneration++;
}

// The registry a formula in `doc` resolves its cross-Concept references
// against: every scope in the repo (the workspace index), with the current
// document's own — parsed from its live, possibly-unsaved text — overlaid
// last, so a same-named scope here shadows one elsewhere. A lone file (no
// workspace) simply sees its own. One scope kind covers both notations: a
// Concept's Examples answer whether they are table rows or '- ' lines
// (derive.conceptRegistry, unified in 1.6).
// `parsed` (optional) is the caller's already-linted { root, nodes }, so the
// paths that just parsed do not parse the document twice.
// One parse per document version, shared by everything that needs the tree.
// The tree lint() returns depends only on the text and the root name — the
// accepted words and the repo option feed the *findings*, never the nodes —
// so there is no reason for one keystroke to parse the same text several
// times, which is what it used to do: the semantic tokens parsed it twice,
// the cursor's recompute twice more on every line change, a save four times,
// and every table keystroke once again just to build a registry.
//
// Keyed on doc.version, so an entry is unusable the moment the text changes
// and there is nothing to invalidate by hand. A document that cannot report a
// version is parsed every time rather than risking a stale tree.
const parsedByDoc = new Map(); // uri string -> { version, root, nodes }

// A tree already parsed for this version, from a caller that had to lint for
// its findings anyway.
function seedParse(doc, root, nodes) {
  if (typeof doc.version !== "number") return;
  parsedByDoc.set(doc.uri.toString(), { version: doc.version, root, nodes });
}

function parsedDoc(doc) {
  if (typeof doc.version !== "number") return parseTree(doc.getText(), docRootName(doc));
  const key = doc.uri.toString();
  const hit = parsedByDoc.get(key);
  if (hit && hit.version === doc.version) return hit;
  // the tree alone (linter.tree): nothing here reads a finding
  const { root, nodes } = parseTree(doc.getText(), docRootName(doc));
  const entry = { version: doc.version, root, nodes };
  parsedByDoc.set(key, entry);
  return entry;
}

// Whether a tree a caller holds is the shared parse of the text as it stands,
// the very nodes and not an older reading: analyse() seeds the parse and
// linkAnalysis reads it, so a current analysis is one. What is kept for a
// version of the text may then serve it.
function isCurrentParse(doc, parsed) {
  if (!parsed || typeof doc.version !== "number") return false;
  const hit = parsedByDoc.get(doc.uri.toString());
  return !!hit && hit.version === doc.version && hit.nodes === parsed.nodes;
}

// What is read off a document's text, read once for each version of it. A
// keystroke asks the same thing of the same text from several places — which
// lines hold formulas, what a calculation would run — and each used to work it
// out for itself. `stamp` (optional) names whatever else the answer rests on
// (the repository's other files, the parked store): a changed stamp is a new
// answer. A document that reports no version is read every time.
const readByDoc = new Map(); // uri string -> { version, values: Map(name -> { stamp, value }) }
function once(doc, name, make, stamp) {
  if (typeof doc.version !== "number") return make();
  const key = doc.uri.toString();
  let hit = readByDoc.get(key);
  if (!hit || hit.version !== doc.version) {
    hit = { version: doc.version, values: new Map() };
    readByDoc.set(key, hit);
  }
  const had = hit.values.get(name);
  if (had && had.stamp === stamp) return had.value;
  const value = make();
  hit.values.set(name, { stamp, value });
  return value;
}
// The document's lines, for readers that only read them: never to be changed.
const linesOf = (doc) => once(doc, "lines", () => doc.getText().split(/\r?\n/));

// A file long enough that what follows the cursor is worth waiting a moment
// for: past this many lines the status bar, the short numbers and the rename
// nudge are drawn once the cursor rests, not on every move of it.
const LONG_FILE = 2000;
const CURSOR_REST_MS = 90;
let cursorRest = null; // the timer of what waits for the cursor to rest

// Bumped whenever the workspace index changes, so a registry cached against
// the repo as it stood is dropped when another file moves under it.
let indexGeneration = 0;
const registryByDoc = new Map(); // uri string -> { version, generation, registry }

// `swap` (optional): { key, concepts } — one indexed file read another way, as
// a rename reads the file it renames in as it stood before the name was typed
// over, which is what every other file's references still resolve against.
function formulaRegistry(doc, parsed, swap) {
  // a caller passing its own tree gets a registry built on that tree; only
  // the shared parse is cached, so a caller's older tree can never be served.
  // A caller holding the shared parse itself (a current analysis) is served it.
  const cacheable = (!parsed || isCurrentParse(doc, parsed)) && !swap && typeof doc.version === "number";
  const key = doc.uri.toString();
  if (cacheable) {
    const hit = registryByDoc.get(key);
    if (hit && hit.version === doc.version && hit.generation === indexGeneration) return hit.registry;
  }
  const here = fileKey(doc.fileName || "");
  const maps = [];
  for (const [fsPath, v] of workspaceIndex) {
    if (fsPath === here) continue;
    if (swap && fsPath === swap.key) maps.push(swap.concepts);
    else if (v.concepts) maps.push(v.concepts);
  }
  try {
    const { root, nodes } = parsed || parsedDoc(doc);
    maps.push(derive.conceptRegistry(root, nodes));
  } catch { /* an unparseable document still resolves against the repo */ }
  const registry = table.mergeRegistries(...maps);
  if (cacheable) registryByDoc.set(key, { version: doc.version, generation: indexGeneration, registry });
  return registry;
}

// Whether a registry is the one kept for the document as it stands.
function isOwnRegistry(doc, registry) {
  const hit = registryByDoc.get(doc.uri.toString());
  return !!hit && hit.registry === registry && hit.version === doc.version && hit.generation === indexGeneration;
}

function externalFor() {
  if (!workspaceExternal) {
    workspaceExternal = externalIndex(
      [...workspaceIndex.values()].map((v) => ({ file: v.fsPath, root: v.root, nodes: v.nodes })));
  }
  return workspaceExternal;
}

// Whether a document lives inside an open workspace folder — cross-file
// resolution and repo-wide duplicates apply only there.
function underWorkspace(doc) {
  const folders = vscode.workspace.workspaceFolders || [];
  if (!folders.length || !doc.fileName) return false;
  return folders.some((w) => isInside(w.uri.fsPath, doc.fileName));
}

// Whether the editor keeps a shared Concept in step for you, rather than
// only reporting where it drifted (aot.autoReconcile).
const autoReconcile = () => vscode.workspace.getConfiguration("aot").get("autoReconcile", true);

// Every *other* .aot in the repo, in the shape src/repo.js takes. The current
// file is left out on purpose: its own occurrences are read from the tree
// just parsed, so an unsaved edit is judged as it stands rather than as the
// index last saw it.
function repoOthers(doc) {
  const here = fileKey(doc.fileName || "");
  const out = [];
  for (const [key, v] of workspaceIndex) {
    if (key === here || v.text === undefined) continue;
    out.push({ file: v.fsPath, text: v.text, root: v.root, nodes: v.nodes });
  }
  return out;
}

// The repo option for lint, or undefined outside a workspace — where there
// are no other files, there is nothing cross-file to say.
const repoOptionFor = (doc) => (underWorkspace(doc)
  ? { file: doc.fileName, others: repoOthers(doc), autoReconcile: autoReconcile() }
  : undefined);

// The real path of the peer a maintained `...` line names by base name. The
// note carries the base name because that is what reads well in the file; the
// index knows which path on disk it stands for.
function peerPathFor(doc, base) {
  const here = fileKey(doc.fileName || "");
  const want = base.toLowerCase();
  for (const [key, v] of workspaceIndex) {
    if (key !== here && path.basename(v.fsPath).toLowerCase() === want) return v.fsPath;
  }
  return null;
}

// The line a Concept stands on in an indexed file as it reads now (its name
// numbering and case aside), or null when the index has no such Concept.
function conceptLineIn(fsPath, name) {
  const entry = workspaceIndex.get(fileKey(fsPath));
  if (!entry || !name) return null;
  const want = table.numberless(name).trim().toLowerCase();
  const hit = entry.nodes.find((n) => n.kind === KIND.CONCEPT && table.numberless(n.name).trim().toLowerCase() === want);
  return hit ? hit.line : null;
}

// The tree and its crosslinks, without any of the findings: the tree, the
// links, and the usages read back off them. It is all a rename or a renumber
// needs, and analyse() builds its findings on top of it — so the paths that
// only move names around no longer pay for the deep audits, the spelling and
// the repo-wide synonym pass that analyse() runs (renumberEdits used to call
// analyse in full, on every Format Document and on every save).
function linkAnalysis(doc) {
  const { root, nodes } = parsedDoc(doc);
  const inWs = underWorkspace(doc);
  // keep this file's entry current so other files resolve against its edits.
  // Only when the text has actually moved, though: the entry is what the
  // repo-wide external index and every merged formula registry are built
  // from, and rebuilding those on an analysis that changed nothing threw
  // away caches the rest of the repo had not invalidated. A `git:` copy is not
  // the file, and must never stand in for it here.
  if (inWs && isRealDoc(doc) && !goneFiles.has(fileKey(doc.fileName))) {
    const key = fileKey(doc.fileName);
    const prev = workspaceIndex.get(key);
    const text = doc.getText();
    if (!prev || prev.text !== text) {
      const concepts = derive.conceptRegistry(root, nodes);
      fileOfRoot.set(root, doc.fileName);
      workspaceIndex.set(key, { fsPath: doc.fileName, text, root, nodes, concepts });
      workspaceExternal = null;
      indexGeneration++;
    }
  }
  const links = resolve(doc.getText(), root, nodes, inWs ? externalFor() : undefined);
  // the links reversed: every place a node is referenced, for the "used at"
  // hover sections and Find All References
  const usagesOf = new Map();
  for (const link of links) {
    const list = usagesOf.get(link.target);
    if (list) list.push(link); else usagesOf.set(link.target, [link]);
  }
  const analysis = { links, root, nodes, usagesOf, version: doc.version };
  analysisByDoc.set(doc.uri.toString(), analysis);
  return analysis;
}

// The last analysis of this document, but only when it was made from the text
// the document now holds. A tree from an earlier version places names on
// lines that have since moved, which is what the outline — and so sticky
// scroll and the breadcrumbs — would then draw. A document that reports no
// version answers as it always did, with whatever was last analysed.
function currentAnalysis(doc) {
  const hit = analysisByDoc.get(doc.uri.toString());
  if (!hit) return null;
  if (typeof doc.version !== "number" || hit.version === undefined) return hit;
  return hit.version === doc.version ? hit : null;
}

// The units the repository writes itself (units.js), handed to the units
// module before a file is read: every indexed file's, with this document's own
// lines as they stand now. Handing over the same units again changes nothing.
function refreshUnits(doc) {
  const list = [];
  const mine = doc && doc.fileName ? fileKey(doc.fileName) : null;
  for (const [key, entry] of workspaceIndex) {
    if (key !== mine && entry.nodes) list.push(...unitsFromTree(entry.root, entry.nodes));
  }
  if (doc) {
    try { const { root, nodes } = parsedDoc(doc); list.push(...unitsFromTree(root, nodes)); } catch { /* its own lines say none */ }
  }
  const before = units.unitsGeneration();
  units.defineUnits(list);
  // a parse read its values and bounds by the units it had: new ones, new parses
  if (units.unitsGeneration() !== before) parsedByDoc.clear();
}

function analyse(doc) {
  refreshUnits(doc);
  const rootName = path.basename(doc.fileName).replace(/\.[^.]*$/, "");
  const accepted = acceptedWords();
  // the repo option is read before the lint so this file's own entry, which
  // the lint is about to refresh, can never be mistaken for one of its peers
  const repoOption = repoOptionFor(doc);
  const linted = lint(doc.getText(), rootName, accepted, repoOption);
  const { errors, warnings } = linted;
  // the tree a lint returns is the tree a plain lint returns — the accepted
  // words and the repo option feed the findings, never the nodes — so this
  // one serves every other reader of this version rather than being thrown
  // away and parsed again
  seedParse(doc, linted.root, linted.nodes);
  const { root, nodes, links, usagesOf } = linkAnalysis(doc);
  const inWs = underWorkspace(doc);
  // The FCA audit (drift / exhaustion), Tidy Data and the content-identical
  // Gödel clash are errors (counted in V); the hoists are warnings. They run
  // whatever the syntactic/subsumption pass found, so a file's errors all show
  // at once and fixing one never uncovers another that was there all along.
  let deepErrors = [];
  let depWarnings = [];
  const objects = nodes.filter((n) => n.kind === KIND.INDIVIDUAL).length;
  // the row checks (misfiled rows, sub-Concepts that overlap or leave gaps)
  // run on a file of any length: their cost grows with the rows (fca.audit)
  if (objects >= 2) deepErrors = audit(root, nodes).findings;
  // Tidy Data (tidy.js): a column is a variable, one variable a column, one
  // value a cell — errors, as gates.judge counts them
  deepErrors = deepErrors.concat(tidy.check(root, nodes, { external: inWs ? externalFor() : undefined }).findings);
  // only the strong, content-identical clashes are flagged in the editor;
  // the weaker same-name clashes are not surfaced
  deepErrors = deepErrors.concat(clashes(root, nodes).findings.filter((f) => f.kind === "content"));
  // a value every child states belongs on the parent, and a default every
  // child overrides is in force for nothing: warnings, never in V
  depWarnings = depWarnings.concat(godel.hoists(root, nodes).map((h) => ({ line: h.line, message: h.message, related: h.related })));
  // the derivations and the constraints are Python: code, not prose, so
  // spelling leaves them alone. What they find when they run is Python's
  // own business, in a collection of its own (pythonFindings) — never in V
  const pythonSpans = codeSpans(doc.getText().split(/\r?\n/), root, nodes, rootName);
  const inPython = (h) => pythonSpans.some((s) => s.line === h.line && h.startCol >= s.startCol && h.endCol <= s.endCol);
  // spelling is advisory prose-hygiene, independent of the tree's verdict:
  // words longer than four characters that no English dialect (nor the
  // user's accepted words) knows, off with aot.spellingHints — which the
  // writer of another language turns off from Ctrl+. (toggleSpelling)
  const config = vscode.workspace.getConfiguration("aot");
  const spellingOn = config.get("spellingHints", true);
  const hints = spellingOn
    ? spelling.check(doc.getText(), accepted).filter((h) => !inPython(h))
    : [];
  // a value naming no Example of the Concept typing its attribute is a gap
  // in the model rather than a contradiction in it, so it hints exactly as
  // spelling does — on its span, never in the Problems panel, never in V —
  // and its Quick Fix lists the Example. Off with aot.exampleHints.
  if (config.get("exampleHints", true)) {
    const here = fileKey(doc.fileName || "");
    // several Examples written in one value are said by the one-value-per-cell
    // check, whose advice is the right one there: the hint would say to list
    // the whole of it as an Example
    const several = new Set(deepErrors.filter((f) => f.rule === 30).map((f) => f.line));
    for (const h of unlistedValues(doc.getText(), root, nodes, inWs ? externalFor() : undefined)) {
      if (several.has(h.line)) continue;
      // the Concept whose Examples the value is held to, wherever it is written
      const c = h.concept;
      const file = c && fileOfNode(c);
      if (c && c.line && !h.related) {
        h.related = [{
          file: file && fileKey(file) !== here ? file : undefined, line: c.line,
          message: `'${c.name}' lists its Examples here`,
        }];
      }
      hints.push(h);
    }
  }
  // one idea under two names across files, asked of every file
  const twins = twinWarnings(doc, root, nodes);
  return {
    errors: errors.concat(deepErrors),
    // 'appears plural' is the same English-only guess spelling is (`Huis`,
    // `Klas`), so the one switch silences both
    warnings: warnings.filter((w) => spellingOn || !ACCEPT_PLURAL.test(w.message))
      .concat(depWarnings, synonymWarnings(doc, root, nodes), twins),
    hints,
    links,
    root,
    nodes,
    usagesOf,
  };
}

// Every span of Python in a document — each derivation from its '=' to its
// end (a value's, a cell's, a Concept's) and each constraint's bound — for
// the colouring, and to keep spelling out of code.
function codeSpans(lines, root, nodes, rootName) {
  const spans = [];
  try {
    for (const h of python.hostsOf(nodes, lines, rootName)) {
      spans.push({ line: h.line, startCol: h.startCol, endCol: h.endCol });
    }
  } catch { /* an unparseable grid colours nothing */ }
  for (const s of derive.derivationSpans(root, nodes, lines)) {
    if (s.constraint) spans.push({ line: s.line, startCol: s.startCol, endCol: s.endCol });
  }
  return spans.sort((a, b) => (a.line - b.line) || (a.startCol - b.startCol));
}

function linkRange(link) {
  return new vscode.Range(link.line - 1, link.startCol, link.line - 1, link.endCol);
}

function decorate(editor, decorationTypes) {
  if (editor.document.languageId !== "aot") return;
  const { links = [] } = analysisByDoc.get(editor.document.uri.toString()) || {};
  const concepts = [];
  const individuals = [];
  for (const link of links) {
    // dotted underline for links to an Example — or to the default a value
    // names, which is a value too — solid for links to a Concept
    const isConcept = link.target.kind !== KIND.INDIVIDUAL && !link.asValue;
    const where = link.target.line ? `line ${link.target.line}` : "the file name";
    (isConcept ? concepts : individuals).push({
      range: linkRange(link),
      hoverMessage: link.asValue
        ? `${link.connection}: the default of Concept '${link.target.name}' (${where})`
        : `${link.connection}: ${isConcept ? "Concept" : "Example"} '${link.target.name}' (${where})`,
    });
  }
  editor.setDecorations(decorationTypes.concept, concepts);
  editor.setDecorations(decorationTypes.individual, individuals);
  editor.setDecorations(decorationTypes.parked, [...parkedMarks(editor.document), ...pythonMarks(editor.document)]);
  paintShortNumbers(editor, decorationTypes);
  if (decorationTypes.stale) editor.setDecorations(decorationTypes.stale, pyDims.get(editor.document.uri.toString()) || []);
  // a function a derivation calls that a Python file here defines: underlined
  // as the crosslinks are, since Ctrl+click opens it too
  if (decorationTypes.pyLink) {
    let calls = [];
    try { calls = pythonCallLinks(editor.document); } catch { /* an unparseable file links nothing */ }
    editor.setDecorations(decorationTypes.pyLink, calls.map((c) => ({ range: c.range })));
  }
}

// The computed numbers of a document with what each shows on screen. The file
// holds every digit, so this is only ever a matter of what is drawn, and the cell
// a cursor stands in shows all of them, as a spreadsheet's formula bar does. Read
// once per version of the text, however often the cursor moves.
const shortSpansByDoc = new Map(); // uri -> { version, spans: [{ line, start, end, text, shown, cellEnd }] }
function shortSpans(doc) {
  const key = doc.uri.toString();
  const hit = shortSpansByDoc.get(key);
  if (hit && typeof doc.version === "number" && hit.version === doc.version) return hit.spans;
  const spans = [];
  try {
    const { nodes } = parsedDoc(doc);
    const lines = linesOf(doc);
    const rootName = docRootName(doc);
    // cellEnd: where the text of the table cell holding the number ends. Outside a
    // table there is none.
    const add = (line, start, end, cellEnd) => {
      const text = String(lines[line] || "").slice(start, end);
      const shown = table.shortNumber(text);
      if (shown) spans.push({ line, start, end, text: text.trim(), shown, cellEnd });
    };
    const cellValue = (line, col) => {
      const cell = table.cells(lines[line] || "")[col];
      if (cell) add(line, cell.col, cell.col + table.splitCell(cell.text).value.length, cell.col + cell.text.length);
    };
    for (const h of calcHostsOf(doc)) {
      if (h.kind === "cell") cellValue(h.line - 1, h.cell.col);
      else if (h.kind === "value") {
        const raw = lines[h.line - 1] || "";
        const d = python.valueDerivation(raw);
        if (d) add(h.line - 1, d.valueStart, d.valueStart + d.value.length);
        else {
          const colon = raw.indexOf(":");
          const lead = raw.slice(colon + 1).length - raw.slice(colon + 1).trimStart().length;
          if (colon !== -1) add(h.line - 1, colon + 1 + lead, raw.trimEnd().length);
        }
      }
    }
    // the rows a formula wrote hold its numbers too
    const rowsOf = (node) => {
      for (const r of park.ownedRows(lines, node)) {
        const count = table.cells(lines[r.line - 1] || "").length;
        for (let k = 1; k < count; k++) cellValue(r.line - 1, k);
      }
    };
    for (const node of nodes) if (node.kind === KIND.CONCEPT && node.formula !== undefined) rowsOf(node);
    const generated = generatedConcepts(doc);
    for (const names of generated.values()) {
      for (const name of names) {
        const node = nodes.find((n) => n.kind === KIND.CONCEPT && n.name.toLowerCase() === name.toLowerCase());
        if (node && node.formula === undefined) rowsOf(node);
      }
    }
    // and a parked formula's value is still its number
    for (const s of park.parkedSpans(lines, nodes, rootName, parkedFormulas(doc))) {
      if (!s.constraint) add(s.line - 1, s.startCol, s.endCol, table.isRowAt(lines, s.line - 1) ? s.endCol : undefined);
    }
  } catch { /* an unparseable file shows what it holds */ }
  shortSpansByDoc.set(key, { version: doc.version, spans });
  return spans;
}
// What `read` answers for a document, as a move of the cursor may ask it: what
// `byDoc` keeps for the text as it stands, or read now for a document never
// read; undefined once the text has changed since `byDoc` kept it. A cursor
// move is every keystroke, and reading the file again on each of them held each
// key back; what it would draw waits for the reading a pause makes (refresh).
function readForCursor(byDoc, doc, read) {
  const hit = byDoc.get(doc.uri.toString());
  if (hit && typeof doc.version === "number" && hit.version !== doc.version) return undefined;
  return read(doc);
}

const SHORT_MARGIN = 50; // lines either side of what is on screen
// `fromCursor`: drawn for a move of the cursor. Once the text has changed
// since its last reading, the numbers stay as drawn (the editor carries them
// with the edit) until the pause's reading draws them again (decorate).
function paintShortNumbers(editor, decorationTypes, fromCursor) {
  if (!decorationTypes.shortNumber || !editor.setDecorations) return;
  const doc = editor.document;
  if (doc.languageId !== "aot" || !isRealDoc(doc) || !pyConfig().get("shortNumbers", true)) {
    editor.setDecorations(decorationTypes.shortNumber, []);
    return;
  }
  const spans = fromCursor ? readForCursor(shortSpansByDoc, doc, shortSpans) : shortSpans(doc);
  if (!spans) return;
  const cursors = cursorsOf(editor);
  const visible = editor.visibleRanges;
  const options = [];
  for (const s of spans) {
    if (visible && visible.length && !visible.some((r) => s.line >= r.start.line - SHORT_MARGIN && s.line <= r.end.line + SHORT_MARGIN)) continue;
    const at = cellAtPosition(doc, { line: s.line, character: s.start });
    if (cursors.some((c) => c.line === at.line && c.cell === at.cell)) continue;
    // padded to the width of what it stands in for, so a table's pipes stay lined up.
    // The padding goes at the end of the cell, so a formula stays one space behind
    // the number, as the file writes it.
    const width = [...s.shown.replace(/\u0305/g, "")].length;
    const pad = s.cellEnd === undefined ? "" : "\u00a0".repeat(Math.max(0, s.end - s.start - width));
    const padBehindFormula = pad && s.cellEnd > s.end;
    options.push({
      range: new vscode.Range(s.line, s.start, s.line, s.end),
      hoverMessage: s.text,
      renderOptions: { after: { contentText: padBehindFormula ? s.shown : s.shown + pad } },
    });
    if (padBehindFormula) {
      options.push({ range: new vscode.Range(s.line, s.cellEnd, s.line, s.cellEnd), renderOptions: { after: { contentText: pad } } });
    }
  }
  editor.setDecorations(decorationTypes.shortNumber, options);
}

// A derivation may hold a backtick — in a Python string, `` =f("`A`") `` —
// so the markdown code span showing it is fenced with one more backtick than
// the derivation holds, and padded, which is exactly what CommonMark asks
// for. Fencing it in a bare pair would end the span at its first backtick.
function codeSpan(text) {
  const s = String(text);
  const longest = (s.match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length), 0);
  const fence = "`".repeat(longest + 1);
  return longest ? `${fence} ${s} ${fence}` : `${fence}${s}${fence}`;
}

// A parked file reads as plain values — which is what makes it safe to lint,
// and what makes it easy to overwrite by hand. Every value whose derivation
// is sitting in the `.formulas` store is marked where it stands and says, on
// hover, what computes it and how to get at that. The mark is a *background*
// rather than an underline: the two underline styles already mean "this is a
// crosslink", and a decoration that added text would push a grid's cells out
// of alignment on the one line it marked.
function parkedMarks(doc) {
  if (doc.languageId !== "aot") return [];
  if (!vscode.workspace.getConfiguration("aot").get("parkedValueMarks", true)) return [];
  const parked = parkedFormulas(doc);
  if (!parked.length) return [];
  const analysis = analysisByDoc.get(doc.uri.toString());
  const lines = doc.getText().split(/\r?\n/);
  let spans;
  try {
    const nodes = (analysis && analysis.nodes) || parsedDoc(doc).nodes;
    spans = park.parkedSpans(lines, nodes, docRootName(doc), parked);
  } catch { return []; } // an unparseable file marks nothing rather than guessing
  const store = path.basename(parkPath(doc));
  return spans.map((s) => {
    const md = new vscode.MarkdownString();
    // the one command these words link to: a file's text can add no other
    md.isTrusted = { enabledCommands: ["aot.toggleFormulaPark"] };
    if (s.constraint) {
      // a parked constraint marks the name it was written on, and still holds
      md.appendMarkdown(`**Constrained** — ${codeSpan(s.formula)}\n\n`);
      md.appendMarkdown(`Parked as ${codeSpan(s.address)} in \`${store}\`, and still checked when the file calculates: `
        + "a value that breaks it is flagged exactly as if it were written here. "
        + "[Put the formulas back](command:aot.toggleFormulaPark) (``Ctrl+Shift+` ``) to see or change it.");
      return {
        range: new vscode.Range(s.line - 1, s.startCol, s.line - 1, s.endCol),
        hoverMessage: md,
      };
    }
    md.appendMarkdown(`**Calculated** — ${codeSpan(s.formula)}\n\n`);
    if (s.concept) md.appendMarkdown("Every row of this table is the formula's. ");
    md.appendMarkdown(`Parked as ${codeSpan(s.address)} in \`${store}\`. `);
    md.appendMarkdown("A value typed over this one stands only until the formula comes home and calculates again "
      + "— change the formula instead: "
      + "[put the formulas back](command:aot.toggleFormulaPark) (``Ctrl+Shift+` ``).");
    return {
      range: new vscode.Range(s.line - 1, s.startCol, s.line - 1, s.endCol),
      hoverMessage: md,
    };
  });
}

// A { line, text } edit from table.align may instead span a
// whole block ({ line, to }, both 1-based, inclusive) when cell wrapping
// changed the block's line count; text then holds the block's lines joined
// with '\n'. One range/text pair serves either shape, the text's newlines
// following the document's EOL.
function lineEditRange(doc, e) {
  const last = (e.to || e.line) - 1;
  return new vscode.Range(e.line - 1, 0, last, doc.lineAt(last).text.length);
}
function lineEditText(doc, e) {
  return doc.eol === vscode.EndOfLine.CRLF ? e.text.replace(/\n/g, "\r\n") : e.text;
}

// Many rows saying one thing say it once. Twenty findings or more that open
// with the same fix — three hundred rows breaking one rule, say — are one
// finding at the first of them, its own message whole (so its lightbulb still
// offers its fix) and the count after it, with the first few as related
// locations: one line of the Problems panel, not three hundred. Hints are left
// on their spans. Nothing counted is rolled up: V, the status bar's problems
// and check.js count every one.
const ROLL_UP_AT = 20;
function rollUp(diags, doc) {
  const groups = new Map();
  const keyOf = (d) => `${d.severity}|${d.source || ""}|${String(d.message).split(" — ")[0]}`;
  for (const d of diags) {
    if (d.severity === vscode.DiagnosticSeverity.Hint) continue;
    const k = keyOf(d);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  const out = [];
  for (const d of diags) {
    const group = d.severity === vscode.DiagnosticSeverity.Hint ? null : groups.get(keyOf(d));
    if (!group || group.length < ROLL_UP_AT) { out.push(d); continue; }
    if (group[0] !== d) continue;
    const one = new vscode.Diagnostic(d.range, `${d.message} — and ${(group.length - 1).toLocaleString("en-US")} more like it, the first of them under Related`, d.severity);
    one.source = d.source;
    if (d.code !== undefined) one.code = d.code;
    one.relatedInformation = group.slice(1, 11).map((g) => new vscode.DiagnosticRelatedInformation(new vscode.Location(doc.uri, g.range), g.message));
    out.push(one);
  }
  return out;
}

// A finding's first partner is also the link its own line carries: a
// diagnostic's code is shown beside its message, in the hover and in the
// Problems panel, and opens where it points — the other Concept of the same
// name, the rule a value broke, the formula that failed first.
function linkFirst(diagnostic, doc) {
  const first = (diagnostic.relatedInformation || [])[0];
  if (!first || diagnostic.code !== undefined) return diagnostic;
  const { uri, range } = first.location;
  const line = range.start.line + 1;
  const away = uri.toString() !== doc.uri.toString();
  diagnostic.code = {
    value: away ? `${path.basename(uri.fsPath || uri.toString())}:${line}` : `line ${line}`,
    target: typeof uri.with === "function" ? uri.with({ fragment: `L${line}` }) : uri,
  };
  return diagnostic;
}

const analysisCost = new Map(); // uri -> how long the document's last reading took, in ms
function refresh(diagnostics, decorationTypes, doc) {
  if (doc.languageId !== "aot") return;
  if (doc.fileName) watchAotRoot(aotRoot(doc));
  // the text a first edit will be read against, should it type over a name
  if (!textBefore.has(doc.uri.toString())) textBefore.set(doc.uri.toString(), doc.getText());
  const began = Date.now();
  const { errors, warnings, hints, root, nodes } = analyse(doc);
  try { syncSavedFilter(doc); } catch { /* a filter that cannot be read is no finding */ }
  const toDiagnostic = (severity) => ({ line, message, startCol, endCol, related }) => {
    // lines are 1-based; a finding that carries columns (a table cell)
    // squiggles just that span, otherwise the whole line's content
    const at = Math.min(Math.max(line - 1, 0), doc.lineCount - 1);
    const range = startCol !== undefined
      ? new vscode.Range(at, startCol, at, endCol)
      : doc.lineAt(at).range;
    const diagnostic = new vscode.Diagnostic(range, message, severity);
    diagnostic.source = "aot";
    // a finding naming partner locations (the other half of a duplicate)
    // carries them as clickable related information — in this file when the
    // partner has no file, else in the named one (whole-line: another file's
    // line length is unknown here, and the editor clamps the range)
    if (related && related.length) {
      diagnostic.relatedInformation = related.map((r) => {
        const rAt = Math.max(r.line - 1, 0);
        const rRange = r.startCol !== undefined
          ? new vscode.Range(rAt, r.startCol, rAt, r.endCol)
          : !r.file && rAt < doc.lineCount
            ? doc.lineAt(rAt).range
            : new vscode.Range(rAt, 0, rAt, 400);
        const uri = r.file ? vscode.Uri.file(r.file) : doc.uri;
        return new vscode.DiagnosticRelatedInformation(new vscode.Location(uri, rRange), r.message);
      });
    }
    return linkFirst(diagnostic, doc);
  };
  // the linter's verdict is a problem: errors (V != 0) squiggle red and
  // warnings squiggle yellow, both reaching the Problems panel. The FCA audit
  // and the content-identical clash are folded into errors; the inferred
  // functional dependencies into warnings (see analyse). Spelling maps to
  // Hint: visible on its exact span and on hover, never in the Problems
  // panel — a word the dictionaries don't know is a nudge, not a verdict.
  let publish = [
    ...errors.map(toDiagnostic(vscode.DiagnosticSeverity.Error)),
    ...warnings.map(toDiagnostic(vscode.DiagnosticSeverity.Warning)),
    ...hints.map(toDiagnostic(vscode.DiagnosticSeverity.Hint)),
  ];
  // While an edit burst is live, a finding that is new and not on a line
  // being edited waits until the cursor leaves what is being edited (hold.js)
  // — so a parent is never nagged the instant its first child is typed —
  // while one already on screen, and every one on an edited line, publishes
  // at once. The family is re-read off this fresh tree, since lines move as
  // you type. Decorations and colours are not diagnostics and never wait.
  const state = holdState.get(doc.uri.toString());
  if (state) {
    const { show, held } = hold.partition(publish, state.baseline, state.edited);
    publish = show;
    state.held = held;
    const family = hold.familyOf(root, nodes, state.lastLine + 1);
    if (family) {
      // the line being written is in it, whatever stands there yet
      family.from = Math.min(family.from, state.lastLine + 1);
      family.to = Math.max(family.to, state.lastLine + 1);
      state.family = family;
    }
  }
  diagnostics.set(doc.uri, rollUp(publish, doc));
  verdicts.set(doc.uri.toString(), errors.length);
  updateHoldStatus();
  // the Python findings live apart from the linter's: none of them is a
  // verdict on the model, so none of them is in V
  try { pythonFindings(doc); } catch { /* the linter's findings stand regardless */ }
  pythonWarm(doc, pythonHostsIn(doc));
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document === doc) decorate(editor, decorationTypes);
  }
  chainHintsChanged.fire(); // the inlay chains track the fresh analysis
  // what a cursor move draws from this reading waited for it once the text
  // had changed: the rename nudge, and the formula the status bar shows
  const active = vscode.window.activeTextEditor;
  if (active && active.document === doc) {
    try { renameHint(active); } catch { /* a nudge that cannot be drawn is no finding */ }
    try { updateCellStatus(); } catch { /* the status bar is drawn again on the next move */ }
  }
  // the whole reading, findings and formulas and what is drawn: the next pause
  // waits twice as long as it took, and the log keeps it when it was slow
  const took = Date.now() - began;
  analysisCost.set(doc.uri.toString(), took);
  if (took >= SLOW_MS) log(`refresh took ${took} ms on a file of ${doc.lineCount.toLocaleString("en-US")} lines`);
}

// --- `@` references as links -------------------------------------------------
// A formula's `@price` and a rule's `<=@max discount` name declarations, and
// python.resolveHost — the resolution a calculation uses — says which. So each
// name is a link to the line that declares it: in `@Order@price@Acme`, `Order`
// goes to the Concept, `price` to its column and `Acme` to its row.

// What resolving reads, kept for each version of the text.
const referenceCtx = (doc) => once(doc, "referenceCtx", () => ({
  lines: linesOf(doc), registry: formulaRegistry(doc), rootName: docRootName(doc),
  index: pyHostIndex(doc, pythonHostsIn(doc)),
}), calcStamp());

// Every name the formulas and rules on a line hold: { startCol, endCol, text,
// kind, nodes | conceptNode+attrKey | site | id, reads } — `reads` the value
// the whole reference stands for, where it is one written in the file.
function referencesOnLine(doc, line) {
  const out = [];
  const raw = doc.lineAt(line).text;
  const from = (col) => { while (raw[col] === " ") col++; return col; };
  let ctx;
  const push = (at, host) => {
    let r;
    try { r = python.resolveHost(host, ctx || (ctx = referenceCtx(doc))); } catch { return; }
    for (const n of r.names || []) {
      const k = (r.spans || []).findIndex((s) => n.start >= s.start && n.start < s.start + s.length);
      const target = k === -1 ? null : r.targets[k];
      out.push(Object.assign({}, n, {
        startCol: at + n.start, endCol: at + n.start + n.length,
        whole: k === -1 ? n.text : r.spans[k].text,
        reads: target && target.kind === "value" && target.text !== undefined ? String(target.text) : null,
      }));
    }
  };
  for (const h of pythonHostsIn(doc)) {
    if (h.line - 1 === line) push(from(h.startCol + 1), h);
  }
  // a rule's bound reads the names its declaration's scope holds
  if (/[<>=]/.test(raw)) {
    let nodes = [];
    try { nodes = parsedDoc(doc).nodes; } catch { /* no tree: no rule to read */ }
    for (const a of nodes) {
      if (a.line - 1 !== line || a.kind !== KIND.ATTRIBUTE || !a.constraints) continue;
      const anchor = { kind: KIND.DEFAULT, name: a.name, parent: a.parent, children: [] };
      for (const con of a.constraints) {
        push(from(con.opCol + (con.opText || con.op).length), { kind: "value", node: anchor, line: a.line, source: con.formula });
      }
    }
  }
  return out;
}

// Where a name is declared: { file, line, start, end }, 0-based, in this
// document or another file of the repository.
function declarationOf(doc, ref) {
  const here = doc.fileName || "";
  const textOf = (file, line) => (fileKey(file) === fileKey(here)
    ? (line < doc.lineCount ? doc.lineAt(line).text : "") : indexedLine(file, line));
  const ofNode = (node) => {
    if (!node || !node.line) return null;
    const file = fileOfNode(node) || here;
    const line = node.line - 1;
    let start = node.nameCol;
    if (start === undefined) {
      const raw = textOf(file, line);
      const indent = raw.length - raw.trimStart().length;
      start = node.kind === KIND.INDIVIDUAL ? indent + 2 : indent; // past '- '
    }
    return { file, line, start, end: start + (node.name || "").length };
  };
  if (ref.nodes) return ofNode(ref.nodes.find((n) => n && !isValueCell(n)) || ref.nodes.find(Boolean));
  if (ref.conceptNode) {
    // the Concept's own attribute, else the one it has from a Concept above
    for (let c = ref.conceptNode; c; c = c.parent) {
      const hit = c.children.concat(...c.children.map((x) => x.children))
        .find((n) => isAttrDecl(n) && n.name.toLowerCase() === ref.attrKey);
      if (hit) return ofNode(hit);
    }
    return null;
  }
  if (ref.kind === "table") {
    const sc = referenceCtx(doc).registry.scopes.get(ref.id);
    if (!sc) return null;
    if (sc.node) return ofNode(sc.node);
    if (!sc.nameLine) return null;
    const raw = textOf(here, sc.nameLine - 1);
    const at = Math.max(raw.toLowerCase().indexOf(ref.text.toLowerCase()), raw.length - raw.trimStart().length);
    return { file: here, line: sc.nameLine - 1, start: at, end: at + ref.text.length };
  }
  if (ref.site && ref.site.line) {
    const line = ref.site.line - 1;
    const raw = textOf(here, line);
    let start = ref.site.col;
    if (typeof start !== "number") start = Math.max(raw.toLowerCase().indexOf(ref.text.toLowerCase()), 0);
    // the header cell's name, which an alias or a formula may follow
    const cell = table.cells(raw).find((c) => c.col <= start && start <= c.col + c.text.length);
    const name = cell ? table.splitCell(cell.text).value.trim() : "";
    const lead = cell ? cell.text.length - cell.text.trimStart().length : 0;
    const begin = cell ? Math.max(start, cell.col + lead) : start;
    return { file: here, line, start: begin, end: begin + (name.length || ref.text.length) };
  }
  return null;
}

// The reference name under the cursor, with where it is declared.
function referenceAt(doc, position) {
  const raw = doc.lineAt(position.line).text;
  if (!raw.includes("@")) return null;
  for (const ref of referencesOnLine(doc, position.line)) {
    if (position.character < ref.startCol || position.character > ref.endCol) continue;
    const decl = declarationOf(doc, ref);
    return decl ? { ref, decl } : null;
  }
  return null;
}

const refRange = (line, ref) => new vscode.Range(line, ref.startCol, line, ref.endCol);
const KIND_OF_REFERENCE = { column: "attribute", row: "Example", table: "Concept" };

// Hover on a reference: what it names, where, and what the whole of it reads.
function referenceHover(doc, position) {
  const found = referenceAt(doc, position);
  if (!found) return null;
  const { ref, decl } = found;
  const away = fileKey(decl.file) !== fileKey(doc.fileName || "");
  const uri = vscode.Uri.file(decl.file);
  const where = `[line ${decl.line + 1}${away ? ` of ${path.basename(decl.file)}` : ""}](${uri.toString()}#L${decl.line + 1})`;
  const declared = (away ? indexedLine(decl.file, decl.line) : doc.lineAt(Math.min(decl.line, doc.lineCount - 1)).text).trim();
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${ref.text}** — the ${KIND_OF_REFERENCE[ref.kind] || "name"} declared at ${where}`);
  if (declared) md.appendMarkdown(`\n\n${codeSpan(declared.length > 120 ? declared.slice(0, 117) + "…" : declared)}`);
  if (ref.reads !== null && ref.reads !== "") md.appendMarkdown(`\n\n${codeSpan(ref.whole)} reads ${codeSpan(ref.reads)}`);
  return new vscode.Hover(md, refRange(position.line, ref));
}

// Ctrl+click on a crosslink jumps to the defining node's line.
const definitionProvider = {
  provideDefinition(doc, position) {
    // a name in a formula or a rule opens the line that declares it
    const found = referenceAt(doc, position);
    if (found) {
      const { ref, decl } = found;
      return [{
        originSelectionRange: refRange(position.line, ref),
        targetUri: fileKey(decl.file) === fileKey(doc.fileName || "") ? doc.uri : vscode.Uri.file(decl.file),
        targetRange: new vscode.Range(decl.line, 0, decl.line, decl.end),
        targetSelectionRange: new vscode.Range(decl.line, decl.start, decl.line, decl.end),
      }];
    }
    // a sidecar function called in a Python derivation opens its `def`
    const def = pythonDefinition(doc, position);
    if (def) return def;
    const { links } = analysisByDoc.get(doc.uri.toString()) || analyse(doc);
    for (const link of links) {
      if (!linkRange(link).contains(position)) continue;
      const line = Math.max(link.target.line - 1, 0);
      // a cross-file target opens the other file at the target's line
      if (link.file) {
        return new vscode.Location(vscode.Uri.file(link.file), new vscode.Range(line, 0, line, 0));
      }
      const at = Math.min(line, doc.lineCount - 1);
      return new vscode.Location(doc.uri, doc.lineAt(at).range);
    }
    return null;
  },
};

// The defining Concept or Example whose name sits under the cursor, or null.
function definingNodeAt(analysis, doc, position) {
  for (const node of analysis.nodes) {
    if (node.line - 1 !== position.line) continue;
    if (node.kind !== KIND.CONCEPT && node.kind !== KIND.INDIVIDUAL) continue;
    const raw = doc.lineAt(node.line - 1).text;
    let start = node.nameCol;
    if (start === undefined) {
      const indent = raw.length - raw.trimStart().length;
      start = node.kind === KIND.INDIVIDUAL ? indent + 2 : indent; // past '- '
    }
    if (position.character >= start && position.character <= start + node.name.length) return node;
  }
  return null;
}

// The markdown lines for where a node is referenced, capped to stay readable.
const MAX_USAGES = 8;
function appendUsages(md, doc, analysis, node) {
  const usages = analysis.usagesOf ? analysis.usagesOf.get(node) || [] : [];
  if (!usages.length) return false;
  // a line once, though its name and its value may both link here
  const lines = [...new Set(usages.map((link) => link.line))];
  md.appendMarkdown(`\n**used at**\n\n`);
  for (const line of lines.slice(0, MAX_USAGES)) {
    const at = Math.min(Math.max(line - 1, 0), doc.lineCount - 1);
    md.appendMarkdown(`- line ${line}: \`${doc.lineAt(at).text.trim()}\`\n`);
  }
  if (lines.length > MAX_USAGES) md.appendMarkdown(`- +${lines.length - MAX_USAGES} more\n`);
  return true;
}

// The markdown for one Example's full details: what it is an Example of,
// where it is defined, and the values it carries.
function exampleMarkdown(doc, analysis, ex, withUsages) {
  const md = new vscode.MarkdownString();
  const owner = owningConcept(ex);
  md.appendMarkdown(`**'- ${ex.name}'**${owner && owner.name !== ex.name ? ` — Example of '${owner.name}'` : ""} (line ${ex.line})\n\n`);
  for (const c of ex.children) {
    if (c.kind === KIND.DEFAULT) md.appendMarkdown(`- ${c.name}: ${c.value}\n`);
    else if (c.kind === KIND.ATTRIBUTE) md.appendMarkdown(`- ${c.name}\n`);
    else if (c.kind === KIND.INDIVIDUAL) md.appendMarkdown(`- \\- ${c.name}\n`);
  }
  if (withUsages) appendUsages(md, doc, analysis, ex);
  return md;
}

// The '@'-separated parts of the reference ending at the cursor. A part may
// hold spaces but never an operator or paren, so the reference is the
// trailing run of `@part`s. Returns the parts after each '@' (the last is
// the fragment being typed), or null when the cursor is not in a reference.
function refSegments(before) {
  const m = /(?:@[^@()+\-*/&,`]*)+$/.exec(before);
  if (!m) return null;
  return m[0].split("@").slice(1); // drop the empty piece before the first '@'
}

// Typing '@' in a formula (a table cell or a line-form value) offers the
// references you can name: this table's columns/attributes first (best
// practice is @column), then its Examples/rows, then — last — the repo's
// tables by the Concept/Example/Attribute each sits under. A table always
// leads a reference (`@Order@…`), so its columns/Examples are offered once
// one has been picked. In a table the local names come from the block's
// header and first column; on a line-form value, from the sibling
// attributes and Examples.
const referenceCompletion = {
  provideCompletionItems(doc, position) {
    const before = doc.lineAt(position.line).text.slice(0, position.character);
    // only when an '@' reference is being typed (the trigger, or continuing one)
    if (!/@[^@]*$/.test(before)) return [];
    const segs = refSegments(before) || [""];
    const lines = doc.getText().split(/\r?\n/);
    const registry = formulaRegistry(doc);
    const items = [];
    // A name may hold spaces, and the editor's own word stops at one, so a
    // pick replaces everything typed since the last '@' — `@list p` picking
    // 'list price' writes `@list price`, not `@list list price`.
    const typed = segs[segs.length - 1] || "";
    const replacing = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
    const fit = (it) => {
      it.range = replacing;
      it.filterText = typeof it.label === "string" ? it.label : it.label.label;
      return it;
    };
    const pushCols = (cols) => cols.forEach((c, i) => {
      const it = new vscode.CompletionItem(c, vscode.CompletionItemKind.Field);
      it.detail = "column"; it.sortText = "0" + String(i).padStart(3, "0");
      items.push(fit(it));
    });
    const pushRows = (rs) => rs.forEach((r, i) => {
      const it = new vscode.CompletionItem(r, vscode.CompletionItemKind.EnumMember);
      it.detail = "Example"; it.sortText = "1" + String(i).padStart(3, "0");
      items.push(fit(it));
    });

    // a part after a foreign table selector (@Table@…): offer that table's
    // own columns and Examples, nothing else
    if (segs.length >= 2) {
      const foreign = registry.scopes.get(segs[0].toLowerCase());
      if (foreign) { pushCols(foreign.columns); pushRows(foreign.rows); return items; }
    }

    // the first part (or a local column paired with an Example): the current
    // table's columns and Examples, exactly as before
    let columns = [], rows = [], hasContext = false;
    const block = table.blockAt(lines, position.line);
    if (block) {
      ({ columns, rows } = table.referenceNames(block));
      hasContext = true;
    } else {
      const rootName = path.basename(doc.fileName).replace(/\.[^.]*$/, "");
      const { nodes } = lint(doc.getText(), rootName);
      const refs = derive.referencesAt(nodes, position.line + 1);
      if (refs) { columns = refs.columns; rows = refs.rows; hasContext = true; }
    }
    if (!hasContext) return items; // not on a formula-bearing line
    pushCols(columns); pushRows(rows);

    // the tables come last, and only while the very first part is typed — a
    // table selector always leads. Picking one inserts `Name@` and reopens
    // the suggestions on its columns.
    if (segs.length <= 1) {
      const seen = new Set();
      let i = 0;
      for (const s of registry.scopes.values()) {
        const name = s.name;
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        const it = new vscode.CompletionItem(name, vscode.CompletionItemKind.Struct);
        it.detail = "table"; it.sortText = "2" + String(i++).padStart(3, "0");
        it.insertText = name + "@";
        it.command = { command: "editor.action.triggerSuggest", title: "" };
        items.push(fit(it));
      }
    }
    return items;
  },
};

// The values an attribute can take, offered where its value is typed. An
// attribute that names a Concept is answerable to that Concept's Examples —
// the same rule the unlisted-value hint applies — so those are the
// suggestions: the Concept's default first, then its Examples, each whole, and
// nothing else. The editor's own list, of every word in the file, is off for a
// .aot (the manifest's defaults), and what an archived `_<Concept>.csv` still
// remembers is no Example. Shared by the line form and the table cells, so the
// two spellings behave alike.
//
// The Concept is found as a value's crosslink finds it: in this file, else in
// another file of the repository. And its Examples are all of them: the ones
// it lists here, the ones the same Concept lists in other files (a Concept's
// extension is the union of what every file says), and those of the kinds
// beneath it, which are Examples of it too.

// Every place a Concept is written in the repository, by its name with case
// and numbering aside: [{ node, file }]. Built once for each state of the index.
let conceptPlaces = null; // { generation, byName }
function placesOfConcept(name) {
  if (!conceptPlaces || conceptPlaces.generation !== indexGeneration) {
    const byName = new Map();
    for (const v of workspaceIndex.values()) {
      for (const n of [v.root, ...v.nodes]) {
        if (!n || n.kind !== KIND.CONCEPT || !n.name) continue;
        const key = table.numberless(n.name).trim().toLowerCase();
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push({ node: n, file: v.fsPath });
      }
    }
    conceptPlaces = { generation: indexGeneration, byName };
  }
  return conceptPlaces.byName.get(table.numberless(String(name || "")).trim().toLowerCase()) || [];
}

// The Concept that types an attribute or a column: this file's own, else the
// repository's.
function typingConcept(doc, parsed, node) {
  const { concepts } = crosslinkIndex(parsed.root, parsed.nodes);
  if (underWorkspace(doc)) {
    for (const [key, ent] of externalFor().concepts) if (!concepts.has(key)) concepts.set(key, ent.node);
  }
  return conceptType(node, concepts);
}

// `span` is the value being typed, on `line`: what picking one replaces, so a
// value of several words is replaced whole and not from its last word on.
function valueItemsFor(doc, type, line, span) {
  const items = [];
  const seen = new Set();
  const range = span ? new vscode.Range(line, span.start, line, span.end) : undefined;
  const push = (text, detail, kind, group, i) => {
    const key = table.numberless(String(text)).trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    const it = new vscode.CompletionItem(text, kind);
    it.detail = detail;
    it.sortText = group + String(i).padStart(4, "0");
    if (range) {
      it.range = range;
      it.filterText = text;
    }
    items.push(it);
  };
  // the value the attribute already reads when nothing is written
  if (type.value) push(String(type.value), `the default of ${type.name}`, vscode.CompletionItemKind.Constant, "0", 0);
  // what this Concept lists where it types the attribute from, kinds beneath included
  const here = fileKey(doc.fileName || "");
  let n = 1;
  const listed = (concept, where) => {
    for (const ex of derive.rollupRowsOf(concept)) {
      const kind = derive.kindAbove(ex);
      const of = kind && kind !== concept && kind.name ? `${kind.name}, a kind of ${type.name}` : type.name;
      push(ex.name, `Example of ${of}${where}`, vscode.CompletionItemKind.EnumMember, where ? "1" : "0", n++);
    }
  };
  const places = placesOfConcept(type.name);
  const whereOf = (file) => (!file || fileKey(file) === here ? "" : ` — in ${path.basename(file)}`);
  const own = places.find((p) => p.node === type);
  listed(type, whereOf(own && own.file));
  // and what the same Concept lists in the other files
  for (const place of places) {
    if (place.node !== type) listed(place.node, whereOf(place.file));
  }
  return items;
}

// The same dropdown inside a table cell: the cursor's column may be typed by
// a Concept (its header cell names one, or carries one as an (alias)), and
// then the cell's value is one of that Concept's Examples. A value the list
// lacks still hints once written (unlistedValues), and its Quick Fix lists
// it under the Concept — so picking from the dropdown and coining a fresh
// Example both keep the model whole.
function tableCellItems(doc, position, line, parsed) {
  if (table.isSeparator(line.trim()) || isHeaderRow(doc, position.line)) return [];
  const col = table.colAt(line, position.character);
  if (col === 0) return []; // the name column declares Examples, not values
  const cell = table.cells(line)[col];
  if (cell && cell.text.slice(0, Math.max(0, position.character - cell.col)).includes("=")) return []; // a formula
  // the header is the row's own table's: the line its Example's Concept heads
  const row = parsed.nodes.find((n) => n.line === position.line + 1 && n.kind === KIND.INDIVIDUAL && n.nameCol !== undefined);
  let headerLine = -1;
  if (row) {
    for (let p = row.parent; p && headerLine === -1; p = p.parent) {
      for (const c of p.children) {
        if (c.cell && c.line <= row.line && (c.kind === KIND.ATTRIBUTE || (c.kind === KIND.DEFAULT && c.header))) headerLine = Math.max(headerLine, c.line - 1);
      }
      if (p.kind === KIND.CONCEPT) break;
    }
  }
  if (headerLine === -1) {
    // a row the tree does not hold yet (its name is still to come): the table's first line
    headerLine = tableSpanAt(doc, position.line).start;
  }
  if (headerLine < 0 || headerLine >= doc.lineCount || headerLine === position.line) return [];
  const span = table.cells(doc.lineAt(headerLine).text)[col];
  if (!span) return [];
  const attr = parsed.nodes.find((n) => (n.kind === KIND.ATTRIBUTE || (n.kind === KIND.DEFAULT && n.header)) && n.cell
    && n.line === headerLine + 1
    && n.nameCol >= span.col && n.nameCol <= span.col + span.text.length);
  if (!attr) return [];
  const type = typingConcept(doc, parsed, attr);
  if (!type) return [];
  // what is replaced: the cell's value, a formula behind it left where it is
  const written = cell ? table.splitCell(cell.text).value.length : 0;
  const start = cell && cell.text ? cell.col : position.character;
  return valueItemsFor(doc, type, position.line, { start, end: Math.max(start + written, position.character) });
}

const valueCompletion = {
  provideCompletionItems(doc, position) {
    // the cheap guards first: this runs on every keystroke, and only a value
    // being typed (never a formula) has values to offer
    const line = doc.lineAt(position.line).text;
    // the tree of the text as it stands (parsedDoc): a value is offered on the
    // line being typed, which an older reading of the file does not hold
    let parsed;
    if (rowAt(doc, position.line)) {
      try { parsed = parsedDoc(doc); } catch { return []; }
      return tableCellItems(doc, position, line, parsed);
    }
    // an Example listed under an attribute a Concept types (`shade hue` with
    // `- Crimson` beneath) is that attribute's value, written the other way
    const dash = /^(\s*- )/.exec(line);
    if (dash) {
      if (position.character < dash[1].length) return [];
      try { parsed = parsedDoc(doc); } catch { return []; }
      const ex = parsed.nodes.find((n) => n.line === position.line + 1 && n.kind === KIND.INDIVIDUAL);
      const owner = ex && ex.parent;
      if (!owner || (owner.kind !== KIND.ATTRIBUTE && owner.kind !== KIND.DEFAULT)) return [];
      const listedType = typingConcept(doc, parsed, owner);
      if (!listedType) return [];
      return valueItemsFor(doc, listedType, position.line, { start: dash[1].length, end: Math.max(line.trimEnd().length, position.character) });
    }
    const colon = line.indexOf(":");
    if (colon === -1 || position.character <= colon) return [];
    const typed = line.slice(colon + 1, position.character);
    if (typed.includes("=")) return [];

    try { parsed = parsedDoc(doc); } catch { return []; }
    const node = parsed.nodes.find((n) => n.line === position.line + 1
      && (n.kind === KIND.DEFAULT || n.kind === KIND.ATTRIBUTE) && !n.cell);
    if (!node) return [];
    const type = typingConcept(doc, parsed, node);
    if (!type) return [];
    // what is replaced: the value, from its first character to its last, a
    // formula behind it left where it is
    const after = line.slice(colon + 1);
    const start = Math.min(colon + 1 + (after.length - after.trimStart().length), position.character);
    const d = python.valueDerivation(line);
    const end = d ? d.valueStart + d.value.length : line.trimEnd().length;
    return valueItemsFor(doc, type, position.line, { start, end: Math.max(end, position.character) });
  },
};

// Resolve a path-shaped value to an existing file's absolute path, or null:
// an absolute path as written, else relative to the .aot's folder, else to
// the workspace root; `~/` expands to the home directory.
function resolveFilePath(doc, text) {
  let raw = text.trim();
  if (raw.startsWith("~/") || raw === "~") {
    raw = path.join(process.env.USERPROFILE || process.env.HOME || "", raw.slice(1));
  }
  const candidates = [];
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) candidates.push(raw);
  else {
    if (doc.fileName) candidates.push(path.join(path.dirname(doc.fileName), raw));
    const ws = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    if (ws) candidates.push(path.join(ws.uri.fsPath, raw));
    // `aot.files/…` is written from the repository's root — where a picture
    // or text Python wrote is — even when the folder open is below it
    if (doc.fileName) candidates.push(path.join(aotRoot(doc), raw));
  }
  for (const c of candidates) {
    try { if (fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch { /* keep trying */ }
  }
  return null;
}

// Every file-path value in the document that resolves to a real file.
function fileLinksIn(doc) {
  return urls.findFiles(doc.getText().split(/\r?\n/), (t) => resolveFilePath(doc, t));
}

// The repo's own copy of a cited file, or null: the value points outside
// aot.files, but a file of the same name is held there. Ctrl+click and the
// hover answer with the copy — the file that travels with the repo — while
// the written value, and the lightbulb that offers to rewrite it, keep
// seeing the path as typed.
function repoCopyOf(doc, fsPath) {
  const dir = aotFilesDir(doc);
  if (isInside(dir, fsPath)) return null;
  const copy = path.join(dir, path.basename(fsPath));
  try { if (fs.existsSync(copy) && fs.statSync(copy).isFile()) return copy; } catch { /* unreadable: no copy */ }
  return null;
}

// A free name in `dir` for `base`: the name itself when nothing holds it,
// else 'name (2).ext', 'name (3).ext', … — the convention every desktop uses.
// `takes`, when given, has the last word on a name (a file that will do as it is).
function freeName(dir, base, takes) {
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${stem} (${n})${ext}`;
    if (takes ? takes(name) : !fs.existsSync(path.join(dir, name))) return name;
  }
}

// The file link under a position, or the only one on its line.
function fileLinkAt(doc, position) {
  const here = fileLinksIn(doc).filter((f) => f.line === position.line + 1);
  return here.find((f) => position.character >= f.startCol && position.character <= f.endCol) || here[0] || null;
}

// AOT: Copy File into aot.files — the lightbulb on a file-path value that
// points outside the repo's own file store. The file is copied in and the
// value rewritten to name the copy, so a model travels with its evidence:
// clone the repo and everything it cites comes too, instead of a path into
// somebody's Desktop that means nothing on any other machine.
//
// Never silently destructive. A file already there with the same bytes is
// simply relinked — no write at all — and one that differs asks first,
// offering to keep both under a numbered name. The copy is written with
// forward slashes whatever the platform, so the .aot reads the same on
// Windows, Linux and macOS.
async function copyFileIntoRepo() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "aot") return;
  const doc = editor.document;
  const link = fileLinkAt(doc, editor.selection.active);
  if (!link) {
    vscode.window.showInformationMessage("AOT: put the cursor on a file path to copy it into aot.files.");
    return;
  }
  const dir = aotFilesDir(doc);
  const base = path.basename(link.fsPath);
  if (isInside(dir, link.fsPath)) {
    vscode.window.showInformationMessage(`AOT: '${base}' already lives in aot.files.`);
    return;
  }
  let name = base;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const source = fs.readFileSync(link.fsPath);
    const target = path.join(dir, base);
    let write = true;
    if (fs.existsSync(target)) {
      if (fs.readFileSync(target).equals(source)) {
        write = false; // the very same file is already here: just point at it
      } else {
        const choice = await vscode.window.showWarningMessage(
          `'${base}' is already in aot.files, holding something different.`,
          { modal: true, detail: "Keep both, and the copy is named '" + freeName(dir, base) + "'." },
          "Keep Both", "Replace");
        if (!choice) return;
        if (choice === "Keep Both") name = freeName(dir, base);
      }
    }
    if (write) fs.writeFileSync(path.join(dir, name), source);
  } catch (e) {
    vscode.window.showErrorMessage(`AOT: could not copy '${base}' into aot.files — ${e.message}`);
    return;
  }
  const rel = `aot.files/${name}`;
  await editor.edit((b) => b.replace(
    new vscode.Range(link.line - 1, link.startCol, link.line - 1, link.endCol), rel));
  vscode.window.showInformationMessage(`AOT: '${base}' is in aot.files; the value now reads ${rel}.`);
}

// --- a file or a picture pasted -------------------------------------------------------
// Pasting a file, or a picture with no file behind it, saves it in aot.files and
// writes its path, which is a link (src/filepaste.js says what counts, what it is
// called and what is written where). Nothing there is ever written over: the same
// file again is linked to the copy already there, and another of its name is
// numbered. Undoing the paste takes the link back and leaves the file.
//
// VS Code asks for the edit first and applies it after, so the names are settled
// as it asks, reading only, and the files are written as the edit is applied
// (resolveDocumentPasteEdit). "Paste As" applies an edit with no such second
// call, so there they are written at once.

// Where a document's aot.files is, or null for one with no place on disk and no
// folder open: a path in it would lead nowhere.
function storeOf(doc) {
  if (path.isAbsolute(doc.fileName || "")) return aotFilesDir(doc);
  const ws = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  return ws ? path.join(repoRootOf(ws.uri.fsPath) || ws.uri.fsPath, "aot.files") : null;
}

// What the clipboard holds that a paste saves, each as { fsPath } or { bytes } —
// a folder holds no file, and is left to VS Code's own paste.
async function clipboardFiles(data) {
  // A `file` address is on this machine. In a remote window (WSL, SSH) the
  // clipboard's own machine is another, and VS Code hands its addresses on as
  // `vscode-local`, as it does a remote machine's elsewhere as `vscode-remote`:
  // what came along is what there is to read, and never what stands at that path
  // here.
  const away = new Set();
  const placeOf = (uri) => {
    if (!uri || !/^(?:file|vscode-local|vscode-remote)$/.test(uri.scheme)) return null;
    if (uri.scheme === "file") return uri.fsPath;
    away.add(uri.path);
    return uri.path;
  };
  const files = [];
  for (const [mime, item] of data) {
    const file = item && typeof item.asFile === "function" ? item.asFile() : undefined;
    if (file) files.push({ mime, name: file.name, fsPath: placeOf(file.uri), read: () => file.data() });
  }
  const paths = [];
  const list = data.get("text/uri-list");
  for (const l of list ? String(await list.asString()).split(/\r?\n/) : []) {
    if (!l.trim() || l.startsWith("#")) continue;
    let uri = null;
    try { uri = vscode.Uri.parse(l.trim()); } catch { /* no address */ }
    const at = placeOf(uri);
    if (at) paths.push(at);
  }
  const plain = data.get("text/plain");
  const text = !!plain && !!String(await plain.asString()).trim();
  const out = [];
  for (const f of filepaste.filesOf({ files, paths, text })) {
    let stat = null;
    if (f.fsPath && !away.has(f.fsPath)) try { stat = fs.statSync(f.fsPath); } catch { /* not there: what came along */ }
    if (stat) {
      if (stat.isFile()) out.push({ ...f, name: path.basename(f.fsPath) });
      continue;
    }
    if (!f.read) continue;
    let bytes = null;
    try { bytes = Buffer.from(await f.read()); } catch { /* nothing to read */ }
    if (bytes && bytes.length) out.push({ ...f, fsPath: null, bytes });
  }
  return out;
}

// Whether a file already in the store holds what is being pasted, read a piece at
// a time: a file can be large, and the sizes settle most of them.
function holdsSame(target, f) {
  let size;
  try { size = fs.statSync(target).size; } catch { return false; }
  if (f.bytes) return size === f.bytes.length && fs.readFileSync(target).equals(f.bytes);
  let a, b;
  try {
    if (fs.statSync(f.fsPath).size !== size) return false;
    a = fs.openSync(target, "r");
    b = fs.openSync(f.fsPath, "r");
    const one = Buffer.alloc(1 << 20), two = Buffer.alloc(1 << 20);
    for (;;) {
      const n = fs.readSync(a, one, 0, one.length, null);
      const m = fs.readSync(b, two, 0, two.length, null);
      if (n !== m || one.compare(two, 0, m, 0, n) !== 0) return false;
      if (!n) return true;
    }
  } catch {
    return false;
  } finally {
    if (a !== undefined) fs.closeSync(a);
    if (b !== undefined) fs.closeSync(b);
  }
}

// The CSVs the repository's Concepts write, by lowercased name. One pasted under
// such a name would be that Concept's table: read into it, and written over.
function mirroredCsvs(dir, doc) {
  const out = new Set();
  const add = (facts) => { for (const g of (facts && facts.grids) || []) out.add(csvName(g.name).toLowerCase()); };
  for (const f of scanAotFiles(path.dirname(dir))) add(mirrorFactsOf(f, doc));
  add(mirrorFacts(doc.fileName || "", doc.getText()));
  return out;
}

// What a picture with no name is called: the place it is pasted, as a picture a
// formula writes is (python.outputStem) — its Concept, the attribute, the Example.
function placeName(doc, pos, ext) {
  let parts = [docRootName(doc), "picture"];
  try {
    const { root, nodes } = parsedDoc(doc);
    const text = doc.lineAt(pos.line).text;
    if (rowAt(doc, pos.line)) {
      const lines = doc.getText().split(/\r?\n/);
      const block = table.blockAt(lines, pos.line);
      const head = block ? table.headerIndex(block) : -1;
      if (head !== -1) {
        const header = block.rows[head].cells;
        const row = block.rows[pos.line - block.start];
        const col = table.colAt(text, pos.character);
        const example = row === block.rows[head] || col === 0 ? "" : table.splitCell(row.cells[0] || "").value;
        parts = [table.headerTerm(header[0], true).name, (col > 0 && table.columnTerm(header[col] || "")) || "picture", example];
      }
    } else {
      const here = text.trim()
        ? nodes.filter((n) => n.line === pos.line + 1).reduce((best, n) => (!best || n.depth < best.depth ? n : best), null)
        : scaffoldParent(doc, pos.line, pos.character, root, nodes);
      const up = (kind) => { for (let n = here; n; n = n.parent) if (n.kind === kind && n.name) return n.name; return ""; };
      const named = here && (here.kind === KIND.ATTRIBUTE || here.kind === KIND.DEFAULT) && here.name;
      parts = [up(KIND.CONCEPT) || docRootName(doc), named || "picture", up(KIND.INDIVIDUAL)];
    }
  } catch { /* the file's own name, for one that cannot be read */ }
  return `${python.outputStem(parts.filter(Boolean).join("@"))}.${ext}`;
}

// The files as the store will hold them: each with its `link`, and what to write
// there (`write`), which is nothing for one already there.
function settleFiles(doc, dir, pos, found) {
  const claimed = new Set();
  let mirrored = null;
  return found.map((f) => {
    // a file that lives there already is linked where it stands
    if (f.fsPath && isInside(dir, f.fsPath)) {
      return { ...f, link: filepaste.linkTo(path.relative(dir, f.fsPath).replace(/\\/g, "/")), write: null };
    }
    const base = f.nameless ? placeName(doc, pos, filepaste.pictureExt(f.mime) || "png") : filepaste.storedName(f.name);
    let write = null;
    const name = freeName(dir, base, (n) => {
      const key = n.toLowerCase();
      if (claimed.has(key)) return false;
      if (/\.csv$/i.test(n)) {
        mirrored = mirrored || mirroredCsvs(dir, doc);
        if (mirrored.has(key)) return false;
      }
      const target = path.join(dir, n);
      write = fs.existsSync(target) ? null : target;
      return write !== null || holdsSame(target, f);
    });
    claimed.add(name.toLowerCase());
    return { ...f, name, link: filepaste.linkTo(name), write };
  });
}

async function writeFiles(dir, stored) {
  for (const f of stored) {
    if (!f.write) continue;
    await fs.promises.mkdir(dir, { recursive: true });
    if (f.bytes) await fs.promises.writeFile(f.write, f.bytes, { flag: "wx" });
    else await fs.promises.copyFile(f.fsPath, f.write, fs.constants.COPYFILE_EXCL);
  }
  const fresh = stored.filter((f) => f.write);
  const said = stored.length === 1 ? `'${path.basename(stored[0].link)}'` : `${stored.length} files`;
  vscode.window.setStatusBarMessage(fresh.length ? `AOT: saved ${said} in aot.files` : `AOT: ${said} ${stored.length === 1 ? "is" : "are"} in aot.files already, and linked`, 5000);
}

const PASTE_AS = 1; // vscode.DocumentPasteTriggerKind.PasteAs
const filePaste = {
  async provideDocumentPasteEdits(doc, ranges, data, context) {
    const found = await clipboardFiles(data);
    if (!found.length || !ranges.length) return undefined;
    const dir = storeOf(doc);
    if (!dir) {
      vscode.window.showInformationMessage("AOT: save the file first — a pasted file is kept in aot.files, beside the file that links to it.");
      return undefined;
    }
    const pos = ranges[0].start;
    const stored = settleFiles(doc, dir, pos, found);
    const links = stored.map((f) => f.link);
    const edit = new vscode.DocumentPasteEdit("", "Save in aot.files and link", pasteKind());
    if (pos.line < doc.lineCount && rowAt(doc, pos.line)) {
      const spread = links.length > 1 && ranges.length === 1 ? rowsPasted(doc, pos, filepaste.asRows(links)) : null;
      if (spread) {
        edit.additionalEdit = new vscode.WorkspaceEdit();
        edit.additionalEdit.set(doc.uri, spread);
      } else edit.insertText = links.join(", ");
    } else {
      edit.insertText = filepaste.place(doc.lineAt(pos.line).text, pos.character, links);
    }
    edit.stored = { dir, files: stored };
    return context && context.triggerKind === PASTE_AS ? filePaste.resolveDocumentPasteEdit(edit).then((e) => [e]) : [edit];
  },
  async resolveDocumentPasteEdit(edit) {
    try {
      await writeFiles(edit.stored.dir, edit.stored.files);
    } catch (e) {
      // no link to a file that is not there
      edit.insertText = "";
      edit.additionalEdit = undefined;
      vscode.window.showErrorMessage(`AOT: could not save the paste in aot.files — ${e.message}`);
    }
    return edit;
  },
};
const pasteKind = () => vscode.DocumentDropOrPasteEditKind.Empty.append("aot", "file");

// --- cells pasted from a spreadsheet --------------------------------------------------
// Cells copied from Excel are a table at once (src/cellpaste.js says what counts as
// cells and what is written). Pasted in a table they are its cells, as Ctrl+V there
// has them (pasteCells): this is what the context menu's Paste takes. One cell is
// its text, without the line break a spreadsheet puts behind it.

// Whether the nearest line to this one that is no `...` line is a table's row: one
// that a table written here would be read on with.
function rowBeside(doc, line, dir) {
  let i = line + dir;
  while (i >= 0 && i < doc.lineCount && /^ *\.\.\./.test(doc.lineAt(i).text)) i += dir;
  return i >= 0 && i < doc.lineCount && rowAt(doc, i);
}

const cellPaste = {
  async provideDocumentPasteEdits(doc, ranges, data) {
    if (ranges.length !== 1) return undefined;
    const read = async (mime) => {
      const item = data.get(mime);
      return item ? String(await item.asString()) : "";
    };
    const rows = cellpaste.cellsOf({ text: await read("text/plain"), html: await read("text/html") });
    if (!rows) return undefined;
    const { start, end } = ranges[0];
    const inTable = rowAt(doc, start.line);
    const edit = new vscode.DocumentPasteEdit("", "Paste as a table", cellsKind());
    if (rows.length === 1 && rows[0].length === 1) {
      edit.title = "Paste the cell";
      edit.insertText = inTable ? rows[0][0].replace(/\|/g, "¦") : rows[0][0];
    } else if (inTable) {
      const spread = rowsPasted(doc, start, rows.map((r) => r.map((t) => ({ data: t }))));
      if (!spread) return undefined;
      edit.title = "Paste the cells";
      edit.additionalEdit = new vscode.WorkspaceEdit();
      edit.additionalEdit.set(doc.uri, spread);
    } else {
      const before = doc.lineAt(start.line).text.slice(0, start.character);
      const after = doc.lineAt(end.line).text.slice(end.character);
      edit.insertText = cellpaste.place(rows, {
        before,
        after,
        under: !before.trim() && rowBeside(doc, start.line, -1),
        over: after.trim() ? rowAt(doc, end.line) : rowBeside(doc, end.line, 1),
      });
    }
    return edit.insertText || edit.additionalEdit ? [edit] : undefined;
  },
};
const cellsKind = () => vscode.DocumentDropOrPasteEditKind.Empty.append("aot", "cells");

// A URL or file path under the cursor answers on hover: a URL with light
// metadata (a HEAD request, cached, off with aot.urlMetadata), and an image
// URL or image file with the picture itself. A non-image file just confirms
// the resolved path. Ctrl+click (the DocumentLinkProvider) opens either.
// Both answer with the aot.files copy of an outside file when one is there,
// so the hover always names exactly what the click will open.
function linkHoverAt(doc, position) {
  if (position.line >= doc.lineCount) return null;
  const lineText = doc.lineAt(position.line).text;
  const at = (s) => position.character >= s.startCol && position.character <= s.endCol;
  const rangeOf = (s) => new vscode.Range(position.line, s.startCol, position.line, s.endCol);

  // a file path: show the picture for an image, else the resolved path —
  // the aot.files copy where one exists, matching what Ctrl+click opens
  const file = fileLinksIn(doc).find((f) => f.line === position.line + 1 && at(f));
  if (file) {
    const target = repoCopyOf(doc, file.fsPath) || file.fsPath;
    const md = new vscode.MarkdownString();
    md.supportHtml = true;
    const uri = vscode.Uri.file(target);
    if (urls.isImage(target)) md.appendMarkdown(`![](${uri.toString()}|width=320)\n\n`);
    md.appendMarkdown(`\`${target}\``);
    return new vscode.Hover(md, rangeOf(file));
  }

  const span = urls.findUrls([lineText]).find(at);
  if (!span) return null;
  // Whoever wrote the file learns nothing from a hover. In a workspace VS Code
  // does not trust no request goes out and no remote picture loads, and an
  // address on this machine or its network is never contacted from any hover.
  // Ctrl+click still opens either: that is the writer's own decision.
  if (!workspaceTrusted() || urls.isInternalUrl(span.url)) return null;
  const range = rangeOf(span);
  const wantMeta = vscode.workspace.getConfiguration("aot").get("urlMetadata", true);
  if (urls.isImage(span.url)) {
    // an image URL: show the picture (plus metadata beneath when enabled)
    if (!wantMeta) {
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`![](${span.url})`);
      return new vscode.Hover(md, range);
    }
    return urls.metadata(span.url).then((m) => {
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`![](${span.url})\n\n` + (m.error ? `unreachable: ${m.error}`
        : [`status ${m.status}`, m.contentType && `type ${m.contentType}`, m.lastModified && `last modified ${m.lastModified}`].filter(Boolean).join(" · ")));
      return new vscode.Hover(md, range);
    });
  }
  if (!wantMeta) return null;
  return urls.metadata(span.url).then((m) => {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(m.error
      ? `**${span.url}** — unreachable: ${m.error}`
      : `**${span.url}**\n\n` + [
          `status ${m.status}`,
          m.contentType && `type ${m.contentType}`,
          m.lastModified && `last modified ${m.lastModified}`,
        ].filter(Boolean).join(" · "));
    return new vscode.Hover(md, range);
  });
}

// Hovering shows what the cursor rests on:
//   - a URL -> its metadata, fetched on demand;
//   - a crosslink to an Example -> that Example's full details (its owner,
//     defining line, and every value it carries);
//   - a Concept's defining name, or a crosslink to a Concept -> its
//     dependency chains — `Trip ─driver person→ Person ─home address→
//     Address (3 Concepts)`, one chain per crosslinked attribute — plus
//     where it is used;
//   - an Example's defining name -> its details plus where it is used as a
//     value.
// The hover on a maintained `...` line answers the part of it under the
// cursor. Over `N more`: those N Examples — the ones written elsewhere and
// not here — grouped by the file each is written in. Over a file name: that
// file's Examples of the Concept. Anywhere else: the whole extension, this
// file's share and every peer's. Every Example is a link to where it is
// written, and a long list is cut short with how many more it holds.
const NOTE_HOVER_CAP = 12;
const mdText = (s) => String(s).replace(/[\\`*_{}[\]()#+!|<>]/g, "\\$&");
function crossFileHover(doc, analysis, position) {
  if (!underWorkspace(doc)) return null;
  const node = (analysis.nodes || []).find((n) =>
    n.kind === KIND.MAP && repo.NOTE_RE.test(n.name) && n.line - 1 === position.line);
  if (!node || !node.parent) return null;
  const concept = node.parent;
  const all = repo.occurrences([
    ...repoOthers(doc),
    { file: doc.fileName, text: doc.getText(), root: analysis.root, nodes: analysis.nodes },
  ]);
  const fold = (name) => table.numberless(name).trim().toLowerCase();
  const list = all.get(fold(concept.name)) || [];
  if (list.length < 2) return null;
  const isHere = (occ) => fileKey(occ.file) === fileKey(doc.fileName);
  const examplesOf = (occ) => occ.node.children.filter((c) => c.kind === KIND.INDIVIDUAL);
  const linkTo = (file, line, label) => `[${label}](${vscode.Uri.file(file).with({ fragment: `L${line}` })})`;
  const where = (occ) => linkTo(occ.file, occ.node.line, isHere(occ) ? "here" : mdText(path.basename(occ.file)));
  const listed = (occ, exs) => {
    const shown = exs.slice(0, NOTE_HOVER_CAP).map((e) => linkTo(occ.file, e.line, mdText(e.name)));
    if (exs.length > NOTE_HOVER_CAP) shown.push(`… and ${exs.length - NOTE_HOVER_CAP} more`);
    return shown.length ? shown.join(", ") : "_none_";
  };
  const md = new vscode.MarkdownString();
  // trusted for its links to the peers' lines, and for no command at all
  md.isTrusted = { enabledCommands: [] };
  const parts = repo.noteParts(doc.lineAt(position.line).text);
  const ch = position.character;
  const over = (s) => s && ch >= s.startCol && ch <= s.endCol;
  const spanOf = (s) => new vscode.Range(position.line, s.startCol, position.line, s.endCol);
  if (parts && over(parts.count)) {
    const seen = new Set(list.filter(isHere).flatMap((o) => examplesOf(o).map((e) => fold(e.name))));
    md.appendMarkdown(`**${parts.count.n} more ${mdText(concept.name)}** — written elsewhere, and not here\n\n`);
    for (const occ of list) {
      if (isHere(occ)) continue;
      const exs = examplesOf(occ).filter((e) => !seen.has(fold(e.name)));
      for (const e of exs) seen.add(fold(e.name));
      if (exs.length) md.appendMarkdown(`- ${where(occ)} (${exs.length}): ${listed(occ, exs)}\n`);
    }
    return new vscode.Hover(md, spanOf(parts.count));
  }
  const file = parts && parts.files.find(over);
  const named = file && list.find((o) => !isHere(o) && path.basename(o.file).toLowerCase() === file.file.toLowerCase());
  if (named) {
    const exs = examplesOf(named);
    md.appendMarkdown(`**${mdText(concept.name)}** in ${where(named)} — ${exs.length} Example${exs.length === 1 ? "" : "s"}\n\n${listed(named, exs)}`);
    return new vscode.Hover(md, spanOf(file));
  }
  const total = new Set(list.flatMap((o) => examplesOf(o).map((e) => fold(e.name)))).size;
  md.appendMarkdown(`**${mdText(concept.name)}** — ${total} Example${total === 1 ? "" : "s"} across ${list.length} files\n\n`);
  for (const occ of [...list.filter(isHere), ...list.filter((o) => !isHere(o))]) {
    md.appendMarkdown(`- ${where(occ)} (${examplesOf(occ).length}): ${listed(occ, examplesOf(occ))}\n`);
  }
  return new vscode.Hover(md, doc.lineAt(position.line).range);
}

// A node's content, as its Gödel number says it: G as a factorisation, a
// line per attribute with where an inherited one came from, what it
// overrides, and the nearest sibling of its kind and how it differs. The
// numbers come from the whole repository numbered as one, with the registry,
// so they are the ones `verify.js --godel` prints. False when there is
// nothing to say.
function appendContent(md, doc, analysis, node) {
  let profile;
  try {
    const tables = godelPooled(doc, analysis.root, analysis.nodes);
    profile = godel.profile(analysis.root, analysis.nodes, node, tables);
  } catch { return false; }
  // nothing carried, and a sibling carrying nothing either, is no content to
  // call identical
  if (!profile || (!profile.slots.length && (!profile.nearest || profile.nearest.dist === 0))) return false;
  const name = (n) => (n.kind === KIND.INDIVIDUAL ? `- ${n.name}` : n.name);
  // how long G is comes from its logarithm: the integer is made only when it
  // is short enough to read, and a longer one is given to three figures. A
  // lone prime is already the integer.
  const plain = profile.digits <= 30 ? String(profile.number) : null;
  const whole = !profile.slots.length || plain === profile.factors ? ""
    : plain ? ` = ${plain}`
      : ` ≈ ${godel.approx(profile.vec)} (${profile.digits.toLocaleString("en-US")} digits)`;
  if (md.value.trim()) md.appendMarkdown("\n\n---\n\n");
  md.appendMarkdown(`**Content** — G = ${profile.factors}${whole}\n\n`);
  for (const s of profile.slots) {
    const value = s.value === "(unvalued)" ? "*(declared, no value)*" : codeSpan(s.value);
    const where = s.own ? ""
      : s.typeDefault ? ` — the default of '${name(s.from)}'${s.fromLine ? ` (line ${s.fromLine})` : ""}`
        : s.from ? ` — from '${name(s.from)}'${s.fromLine ? ` (line ${s.fromLine})` : ""}` : "";
    const through = s.via ? ` — through '${s.via}'` : "";
    md.appendMarkdown(`- \`${s.attr}\`: ${value}${where}${through}\n`);
  }
  for (const o of profile.overrides) {
    md.appendMarkdown(`- overrides \`${o.attr}\`: ${codeSpan(o.replaces)} from '${name(o.from)}' with ${codeSpan(o.value)}\n`);
  }
  const near = profile.nearest;
  if (near) {
    md.appendMarkdown(near.dist === 0
      ? `\nIdentical in content to '${name(near.node)}' (line ${near.node.line}).`
      : `\nNearest sibling: '${name(near.node)}' (line ${near.node.line}), ${near.dist} slot${near.dist === 1 ? "" : "s"} apart — ${near.diff.map(codeSpan).join(", ")}.`);
  }
  return true;
}

// The link that opens a Concept's CSV, once it has one. A plain file link needs
// no trust, so the hover stays untrusted around the file's own text: nothing a
// value says can become a command link. False when there is no CSV to open.
function appendCsvLink(md, doc, concept) {
  if (concept.kind !== KIND.CONCEPT || !concept.name) return false;
  const file = csvName(concept.name);
  const csvPath = path.join(aotFilesDir(doc), file);
  if (!fs.existsSync(csvPath)) return false;
  md.appendMarkdown(`[Open ${mdText(file)}](${vscode.Uri.file(csvPath)})\n\n`);
  return true;
}

// A built-in unit named by an alias: where it sits in the hierarchy, and what it is
// worth. `distance (km)` types `distance` by `km` as `type (category)` types `type`
// by `Category`, but `km` is written in no file for a hover to show.
function unitHover(doc, position) {
  const raw = doc.lineAt(position.line).text;
  const open = raw.lastIndexOf("(", position.character);
  const close = raw.indexOf(")", position.character);
  if (open === -1 || close === -1) return null;
  const alias = raw.slice(open + 1, close).trim();
  if (!alias || /[|()]/.test(alias)) return null;
  const { nodes } = parsedDoc(doc);
  const node = nodes.find((n) => n.line === position.line + 1 && n.alias === alias && (n.kind === KIND.DEFAULT || n.kind === KIND.ATTRIBUTE));
  if (!node || unitOf(node) !== alias) return null;
  const said = (units.wordsOf(alias) || []).map((w) => units.describe(w)).filter(Boolean);
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`${said.join("  \n") || `A unit this repository writes.`}  \nA plain number in \`${node.name}\` is in \`${alias}\`; a cell with a unit of its own is converted.`);
  return new vscode.Hover(md, new vscode.Range(position.line, open + 1, position.line, close));
}

const hoverProvider = {
  // a column's header also shows the column at a glance (columnProfileHover),
  // after whatever else the header answers with — a crosslink's Concept, say
  provideHover(doc, position) {
    const profile = columnProfileHover(doc, position);
    const other = hoverAt(doc, position);
    if (!profile) return other;
    if (!other) return profile;
    const first = Array.isArray(other.contents) ? other.contents[0] : other.contents;
    if (!first || typeof first.appendMarkdown !== "function") return other;
    first.appendMarkdown(`\n\n---\n\n${profile.contents.value}`);
    return other;
  },
};
const hoverAtProvider = {
  provideHover(doc, position) {
    // a URL or file path answers (metadata / picture) before anything else
    const link = linkHoverAt(doc, position);
    if (link) return link;
    // inside a Python derivation: the function it calls, or what computed its value
    const py = pythonHover(doc, position);
    if (py) return py;
    // a name in a rule's bound: what it names and where
    const bound = referenceHover(doc, position);
    if (bound) return bound;
    const unit = unitHover(doc, position);
    if (unit) return unit;
    const analysis = analysisByDoc.get(doc.uri.toString()) || analyse(doc);
    // a maintained `...` line answers with the whole extension: what this
    // file lists and what every peer lists, each one a place you can go
    const spread = crossFileHover(doc, analysis, position);
    if (spread) return spread;
    // a link to an Example: show the Example itself
    for (const link of analysis.links) {
      if (link.target.kind === KIND.INDIVIDUAL && linkRange(link).contains(position)) {
        return new vscode.Hover(exampleMarkdown(doc, analysis, link.target, false), linkRange(link));
      }
    }
    let concept = null;
    let range = null;
    for (const link of analysis.links) {
      if (link.target.kind !== KIND.INDIVIDUAL && linkRange(link).contains(position)) {
        concept = link.target;
        range = linkRange(link);
        break;
      }
    }
    if (!concept) {
      const node = definingNodeAt(analysis, doc, position);
      if (node && node.kind === KIND.INDIVIDUAL) {
        // an Example's defining name: details plus its usages, and its content
        const md = exampleMarkdown(doc, analysis, node, true);
        appendContent(md, doc, analysis, node);
        return md.value.trim() ? new vscode.Hover(md) : null;
      }
      if (node && node.kind === KIND.CONCEPT) {
        concept = node;
        const raw = doc.lineAt(node.line - 1).text;
        const start = raw.length - raw.trimStart().length;
        range = new vscode.Range(node.line - 1, start, node.line - 1, start + node.name.length);
      }
    }
    if (!concept) return null;
    const found = chainsFor(doc, analysis, concept);
    const md = new vscode.MarkdownString();
    const hadCsv = appendCsvLink(md, doc, concept);
    if (found.length) {
      md.appendMarkdown(`**'${concept.name}' dependency chains**\n\n`);
      for (const chain of found) {
        md.appendMarkdown(`- ${chainMarkdown(doc, chain)} — ${new Set(chain.path).size} Concepts\n`);
      }
    }
    const hadUsages = appendUsages(md, doc, analysis, concept);
    // its content, when the Concept is this file's own
    const hadContent = analysis.nodes.includes(concept) && appendContent(md, doc, analysis, concept);
    if (!found.length && !hadUsages && !hadContent && !hadCsv) return null;
    return new vscode.Hover(md, range);
  },
};
// everything a hover answers but the column's profile
const hoverAt = (doc, position) => hoverAtProvider.provideHover(doc, position);

// Find All References (Shift+F12): the declaration plus every crosslink
// that resolves to the Concept or Example under the cursor.
const referenceProvider = {
  provideReferences(doc, position, context) {
    const analysis = analysisByDoc.get(doc.uri.toString()) || analyse(doc);
    let node = null;
    for (const link of analysis.links) {
      if (linkRange(link).contains(position)) { node = link.target; break; }
    }
    if (!node) node = definingNodeAt(analysis, doc, position);
    // an attribute, a header cell, or a name inside a formula: what F2 means there
    const registry = formulaRegistry(doc, analysis);
    const records = renameRecords(doc, analysis, registry);
    if (!node) {
      const found = renameContext(doc, position, analysis, registry, records);
      node = found && found.node;
    }
    if (!node) return null;
    const locations = (analysis.usagesOf.get(node) || [])
      .map((link) => new vscode.Location(doc.uri, linkRange(link)));
    // and every formula and rule that reads it, by whatever spelling
    const seen = new Set(locations.map((l) => `${l.range.start.line}:${l.range.start.character}`));
    for (const use of renameSpans(doc, analysis, registry, records, node, true).uses) {
      const key = `${use.line - 1}:${use.startCol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      locations.push(new vscode.Location(doc.uri, new vscode.Range(use.line - 1, use.startCol, use.line - 1, use.endCol)));
    }
    if ((!context || context.includeDeclaration) && node.line) {
      const at = Math.min(Math.max(node.line - 1, 0), doc.lineCount - 1);
      locations.unshift(new vscode.Location(doc.uri, doc.lineAt(at).range));
    }
    return locations;
  },
};

// F2 renames a name everywhere it is meant: the declaration — a Concept,
// an Example, an attribute, line-form or a table's header or first-column
// cell — every crosslink that resolves to it, and every `@` reference in a
// derivation or a constraint that resolves to it (python.resolveHost, the
// resolution a run uses), so a rename never leaves Python pointing at
// yesterday's name. An attribute renames with
// its whole scope: the same-named copies its host's Examples carry, and
// the ancestor declaration whose constraint governs it. An attribute
// wearing a renamed Concept's name (the crosslink) follows it, and the
// formulas reading that attribute follow in turn. Spans that resolve by
// another text — an alias, a plural — keep their own spelling. Current
// file only: a reference from another file keeps its name and shows its
// own finding there.
const nameStartOf = (doc, node) => {
  if (node.nameCol !== undefined) return node.nameCol;
  const raw = doc.lineAt(node.line - 1).text;
  const indent = raw.length - raw.trimStart().length;
  return node.kind === KIND.INDIVIDUAL ? indent + 2 : indent; // past '- '
};
const isAttrDecl = (n) => n.kind === KIND.ATTRIBUTE || (n.kind === KIND.DEFAULT && !n.cell);
const isValueCell = (n) => n.kind === KIND.DEFAULT && n.cell; // a cell's value, named by its column
const underConcept = (n, c) => n.parent === c
  || (n.parent && n.parent.kind === KIND.INDIVIDUAL && n.parent.parent === c);

function renameRecords(doc, analysis, registry) {
  // The text as it stands is read once for each version of it. The nudge asks
  // on every move of the cursor onto a name, and reading every formula again
  // there held each move back by the slowest formula. It reads them as the `@`
  // links do, through the same index, so a Concept both read is read once.
  if (isCurrentParse(doc, analysis) && isOwnRegistry(doc, registry)) {
    return once(doc, "renameRecords", () => recordsWith(analysis, referenceCtx(doc), pythonHostsIn(doc)), calcStamp());
  }
  const lines = doc.getText().split(/\r?\n/);
  const rootName = docRootName(doc);
  let hosts;
  try { hosts = python.hostsOf(analysis.nodes, lines, rootName); } catch { return []; }
  return recordsWith(analysis, { lines, registry, rootName, index: pyHostIndex(doc, hosts) }, hosts);
}

// The names the formulas and rules of a tree hold, resolved in `ctx`.
function recordsWith(analysis, ctx, hosts) {
  const lines = ctx.lines;
  const out = [];
  // where the source begins on its line: past the '=' (or the operator) and
  // the spaces after it — the resolver counts from there
  const from = (raw, col) => { while (raw[col] === " ") col++; return col; };
  const push = (line, at, r) => {
    for (const n of r.names || []) out.push(Object.assign({}, n, { line, startCol: at + n.start, endCol: at + n.start + n.length }));
  };
  for (const h of hosts) {
    let r;
    try { r = python.resolveHost(h, ctx); } catch { continue; }
    push(h.line, from(lines[h.line - 1] || "", h.startCol + 1), r);
  }
  // a constraint's bound reads the names its declaration's scope holds
  for (const a of analysis.nodes) {
    if (a.kind !== KIND.ATTRIBUTE || !a.constraints) continue;
    const anchor = { kind: KIND.DEFAULT, name: a.name, parent: a.parent, children: [] };
    for (const con of a.constraints) {
      let r;
      try { r = python.resolveHost({ kind: "value", node: anchor, line: a.line, source: con.formula }, ctx); } catch { continue; }
      push(a.line, from(lines[a.line - 1] || "", con.opCol + (con.opText || con.op).length), r);
    }
  }
  return out;
}

// The declared name at `position`: its node and the exact range of the
// name on its line — a Concept, an Example, an attribute, a header or
// first-column cell; never a cell's value.
function declarationAt(doc, position, analysis) {
  for (const node of analysis.nodes) {
    if (node.line - 1 !== position.line || !node.name || isValueCell(node)) continue;
    const start = nameStartOf(doc, node);
    if (position.character >= start && position.character <= start + node.name.length) {
      return { node, range: new vscode.Range(node.line - 1, start, node.line - 1, start + node.name.length) };
    }
  }
  return null;
}

// The node a rename at `position` means, with the exact range under the
// cursor: a crosslink names its target, a declaration itself, a formula
// reference the declaration it resolves to.
function renameContext(doc, position, analysis, registry, records) {
  for (const link of analysis.links) {
    if (!link.file && linkRange(link).contains(position)) return { node: link.target, range: linkRange(link) };
  }
  const decl = declarationAt(doc, position, analysis);
  if (decl) return decl;
  const site = (r) => nodeAtSite(analysis, doc, r.site, r.text);
  for (const r of records) {
    if (r.line - 1 !== position.line || position.character < r.startCol || position.character > r.endCol) continue;
    const node = r.nodes ? r.nodes.find((n) => !isValueCell(n))
      : r.conceptNode ? r.conceptNode.children.concat(...r.conceptNode.children.map((c) => c.children))
        .find((n) => isAttrDecl(n) && n.name.toLowerCase() === r.attrKey)
      : r.kind === "table" ? tableNode(analysis, doc, registry, r)
      : r.site ? site(r) : null;
    if (node) return { node, range: new vscode.Range(r.line - 1, r.startCol, r.line - 1, r.endCol) };
  }
  return null;
}

// The declaring node a walker's `site` (line + name column) points at.
function nodeAtSite(analysis, doc, site, text) {
  if (!site || !site.line) return null;
  return analysis.nodes.find((n) => n.line === site.line && n.name && !isValueCell(n)
    && (site.col === null ? n.name.toLowerCase() === text.toLowerCase() : nameStartOf(doc, n) === site.col)) || null;
}

// The node a table-name reference declares from: a line-form Concept's own
// node, or the Concept/Example/Attribute line a grid sits under.
function tableNode(analysis, doc, registry, r) {
  const sc = registry.scopes.get(r.id);
  if (!sc) return null;
  if (sc.node) return analysis.nodes.includes(sc.node) ? sc.node : null;
  return sc.nameLine ? nodeAtSite(analysis, doc, { line: sc.nameLine, col: null }, r.text) : null;
}

// Every span a rename of `target` edits: `decl` — the declarations the
// name means (the target, an attribute's same-named copies across its
// host's Examples, and the ancestor constraint that governs it by name) —
// and `uses` — the crosslinks and the formula references, exactly as
// evaluation resolves them. One collection, shared by F2 and the ghost
// nudge, so the nudge counts exactly what F2 would edit.
// `anySpelling` also gathers the uses written another way (an alias, a
// plural): what Find All References lists, and a rename leaves as written.
function renameSpans(doc, analysis, registry, records, target, anySpelling) {
  const lower = target.name.toLowerCase();
  const set = new Set([target]);
  // an attribute (line or header cell) or a value cell gathers its
  // same-named copies; a Concept named in a header cell (1.9) renames like
  // any Concept — through its crosslinks — so it stays out of this branch
  if (isAttrDecl(target) || (target.cell && target.kind !== KIND.CONCEPT)) {
    const host = target.parent && target.parent.kind === KIND.INDIVIDUAL ? target.parent.parent : target.parent;
    const owners = host ? [host, ...host.children.filter((c) => c.kind === KIND.INDIVIDUAL)] : [];
    for (const o of owners) for (const c of o.children) {
      if ((isAttrDecl(c) || (c.cell && c.kind === KIND.ATTRIBUTE)) && c.name.toLowerCase() === lower) set.add(c);
    }
    for (let p = target.parent; p; p = p.parent) {
      for (const c of p.children) {
        if (c.kind === KIND.ATTRIBUTE && c.name.toLowerCase() === lower && c.constraints) set.add(c);
      }
    }
  }

  const decl = [], uses = [];
  const seen = new Set();
  const push = (list, line, startCol, endCol) => {
    const key = line + ":" + startCol;
    if (!seen.has(key)) { seen.add(key); list.push({ line, startCol, endCol }); }
  };
  for (const n of set) {
    const start = nameStartOf(doc, n);
    push(decl, n.line, start, start + n.name.length);
  }
  // crosslinks follow — and an attribute wearing the renamed name is
  // renamed with it, so the formulas reading that attribute follow too
  for (const n of [...set]) {
    for (const link of analysis.usagesOf.get(n) || []) {
      const raw = doc.lineAt(link.line - 1).text.slice(link.startCol, link.endCol);
      if (raw.toLowerCase() !== lower && !anySpelling) continue; // resolved by alias or plural: its text is its own
      push(uses, link.line, link.startCol, link.endCol);
      const wearer = analysis.nodes.find((nn) => nn.line === link.line && !isValueCell(nn) && nn.name
        && (nn.kind === KIND.ATTRIBUTE || nn.kind === KIND.DEFAULT)
        && nameStartOf(doc, nn) === link.startCol && nn.name.toLowerCase() === lower);
      if (wearer) set.add(wearer);
    }
  }
  // formula references, exactly as evaluation resolves them
  const resolvesToSet = (r) => {
    if (r.nodes) return r.nodes.some((n) => set.has(n));
    if (r.conceptNode) return [...set].some((n) =>
      (n.kind === KIND.ATTRIBUTE || n.kind === KIND.DEFAULT)
      && n.name.toLowerCase() === r.attrKey && underConcept(n, r.conceptNode));
    if (r.kind === "table") { const n = tableNode(analysis, doc, registry, r); return n ? set.has(n) : false; }
    if (r.site) { const n = nodeAtSite(analysis, doc, r.site, r.text); return n ? set.has(n) : false; }
    return false;
  };
  for (const r of records) {
    if (r.text.toLowerCase() !== lower && !anySpelling) continue;
    if (!resolvesToSet(r)) continue;
    push(uses, r.line, r.startCol, r.endCol);
  }
  return { decl, uses };
}

// Numbered Examples renumber themselves on save and on Format Document:
// once any Example under a Concept starts `N. `, all of that Concept's
// Examples take the sequential prefix, and every same-file reference to a
// renamed Example — crosslinks, formula references, table name cells —
// follows through the rename engine, the exact spans F2 would edit.
// Returns whole-line rewrites ({ line, text }, 1-based) against the
// document as it stands; the caller folds them in with the align and
// recompute edits (dropping those on lines renumbering rewrites, since a
// renumbered line makes them stale — the next save re-aligns).
function renumberEdits(doc) {
  let analysis;
  try { analysis = linkAnalysis(doc); } catch { return []; }
  const pairs = [];
  for (const c of [analysis.root, ...analysis.nodes]) {
    if (!c || c.kind !== KIND.CONCEPT) continue;
    const changes = derive.renumberExamples(c);
    if (changes) pairs.push(...changes);
  }
  // Concept numbering (`1. ` / `1.1 ` / `1.1.1 `) renames declarations
  // only: resolution strips the prefix (table.numberless), so crosslinks,
  // typed attributes and derivations keep working without a rename cascade.
  const conceptPairs = derive.renumberConcepts(analysis.root, analysis.nodes);
  if (!pairs.length && !conceptPairs.length) return [];
  const registry = formulaRegistry(doc, analysis);
  const records = renameRecords(doc, analysis, registry);
  const byLine = new Map(); // 1-based line -> its spans with replacements
  for (const { node, newName } of pairs) {
    const { decl, uses } = renameSpans(doc, analysis, registry, records, node);
    for (const s of [...decl, ...uses]) {
      const old = doc.lineAt(s.line - 1).text.slice(s.startCol, s.endCol);
      // case follows the span, exactly as F2 renames (renameProvider)
      const text = old === old.toLowerCase() ? newName.toLowerCase() : newName;
      if (old === text) continue;
      if (!byLine.has(s.line)) byLine.set(s.line, []);
      byLine.get(s.line).push({ startCol: s.startCol, endCol: s.endCol, text });
    }
  }
  for (const { node, newName } of conceptPairs) {
    const start = nameStartOf(doc, node);
    if (!byLine.has(node.line)) byLine.set(node.line, []);
    byLine.get(node.line).push({ startCol: start, endCol: start + node.name.length, text: newName });
  }
  const out = [];
  for (const [line, spans] of byLine) {
    let text = doc.lineAt(line - 1).text;
    for (const s of spans.sort((a, b) => b.startCol - a.startCol)) {
      text = text.slice(0, s.startCol) + s.text + text.slice(s.endCol);
    }
    out.push({ line, text });
  }
  return out;
}

// --- a name typed over ------------------------------------------------------------
// Typing over a declared name renames that one declaration, and leaves every
// use of the old name pointing at nothing. So the edit is followed: while the
// cursor stays in the name it is a rename in progress; when it leaves — or the
// file is saved, or another editor takes over — the uses the old name still
// has across the workspace are found (workspaceRenameSpans, against the text
// as it stood before), and one notice offers to update them: one edit, one
// undo, other files left unsaved for review. The offer stays on the
// declaration's lightbulb until it is taken, dismissed, or moot. Undo and
// redo never start one, nor does an edit the extension makes itself or a
// save's own edits.
const typedRenames = new Map(); // uri -> { before, oldName, line, start, length }
const textBefore = new Map();   // uri -> the text before its latest change
const renameOffers = new Map(); // uri -> [{ line, oldName, newName, here, files, count }]
let ownEdits = 0;               // > 0 while the extension applies an edit of its own
const savingDocs = new Set();   // uri while a save's own edits land

// A name a rename may be typed over: a Concept, an Example, an attribute
// declaration (a line, or a header cell) — never a cell's value.
const typedRenameable = (n) => n.name && !isValueCell(n)
  && (n.kind === KIND.CONCEPT || n.kind === KIND.INDIVIDUAL || n.kind === KIND.ATTRIBUTE || isAttrDecl(n));

// Whether a change on one line could stand in a name: a Concept's, an Example's,
// an attribute's — anything but a value. In a table that is the header and the
// first cell of a row; on a line, what stands before its colon.
function mayBeName(doc, change) {
  const line = change.range.start.line;
  if (line >= doc.lineCount) return true;
  const text = doc.lineAt(line).text;
  if (rowAt(doc, line)) return isHeaderRow(doc, line) || table.colAt(text, change.range.start.character) === 0;
  if (/^\s*- /.test(text)) return true; // an Example's line is its name, colons and all
  const colon = text.indexOf(":");
  return colon === -1 || change.range.start.character <= colon;
}

function trackTypedRename(event) {
  const doc = event.document;
  if (doc.languageId !== "aot") return;
  const key = doc.uri.toString();
  const before = textBefore.get(key);
  textBefore.set(key, doc.getText());
  // a row drawn again around what was typed (alignTyped) moved padding and
  // nothing else: no name changed, and a rename being typed goes on
  if (aligning > 0) return;
  const session = typedRenames.get(key);
  if (ownEdits > 0 || savingDocs.has(key) || before === undefined) {
    if (session) typedRenames.delete(key);
    return;
  }
  const c = event.contentChanges.length === 1 ? event.contentChanges[0] : null;
  const single = !!c && c.range.start.line === c.range.end.line && !/[\r\n]/.test(c.text);
  if (session) {
    // inside the name being typed, the rename goes on
    if (single && c.range.start.line === session.line && c.range.start.character >= session.start
      && c.range.end.character <= session.start + session.length) {
      session.length += c.text.length - (c.range.end.character - c.range.start.character);
      return;
    }
    closeTypedRename(doc); // an edit anywhere else ends it
  }
  // undo and redo bring names back, they do not rename
  const undoing = event.reason === 1 || event.reason === 2;
  const active = vscode.window.activeTextEditor;
  if (!single || undoing || !active || active.document !== doc) return;
  // Most typing is in a value, which names nothing, and the line alone says so:
  // a table row past its first cell, or what follows a colon. Reading the whole
  // file as it was, on every character typed into a cell, was a fifth of a
  // second a keystroke on a table of five thousand rows.
  if (!mayBeName(doc, c)) return;
  let parsed;
  try {
    // the tree as it was is usually at hand: the last version's own reading
    const hit = parsedByDoc.get(key);
    parsed = hit && typeof doc.version === "number" && hit.version === doc.version - 1 ? hit : parseTree(before, docRootName(doc));
  } catch { return; }
  const pre = textDoc(doc.fileName, before);
  for (const node of parsed.nodes) {
    if (node.line - 1 !== c.range.start.line || !typedRenameable(node)) continue;
    const start = nameStartOf(pre, node);
    if (c.range.start.character < start || c.range.end.character > start + node.name.length) continue;
    typedRenames.set(key, {
      before, oldName: node.name, line: c.range.start.line, start,
      length: node.name.length + c.text.length - (c.range.end.character - c.range.start.character),
    });
    return;
  }
}

// The cursor left the name, the file saved, or another editor took over:
// the rename is done, and its uses are counted.
function closeTypedRename(doc) {
  const key = doc.uri.toString();
  const s = typedRenames.get(key);
  if (!s) return null;
  typedRenames.delete(key);
  let now;
  try { now = lint(doc.getText(), docRootName(doc)); } catch { return null; }
  // the name now standing where the old one stood — a different name, not
  // just a different case (names resolve case-insensitively)
  const node = now.nodes.find((n) => n.line - 1 === s.line && typedRenameable(n) && nameStartOf(doc, n) === s.start);
  if (!node || node.name.toLowerCase() === s.oldName.toLowerCase()) return null;
  return offerTypedRename(doc, s, node, now);
}

async function offerTypedRename(doc, s, renamed, now) {
  const key = doc.uri.toString();
  let analysis, target;
  try {
    analysis = textAnalysis(doc.fileName, s.before);
    const pre = textDoc(doc.fileName, s.before);
    target = analysis.nodes.find((n) => n.line - 1 === s.line && n.name === s.oldName && nameStartOf(pre, n) === s.start);
  } catch { return null; }
  if (!target) return null;
  const found = workspaceRenameSpans(doc, analysis, s.before, target);
  // the declaration typed over is done; every other span is on a line the
  // typing did not touch, but for those after the name on its own line
  const delta = renamed.name.length - s.oldName.length;
  const here = found.here
    .filter((x) => !(x.line - 1 === s.line && x.startCol === s.start))
    .map((x) => (x.line - 1 === s.line && x.startCol > s.start ? { ...x, startCol: x.startCol + delta, endCol: x.endCol + delta } : x));
  const { count } = renameEdit(doc, here, found.files, s.oldName, renamed.name);
  if (!count) return null;
  const offer = { line: s.line, oldName: s.oldName, newName: renamed.name, here, files: found.files, count };
  renameOffers.set(key, [...(renameOffers.get(key) || []).filter((o) => o.line !== s.line), offer]);
  const inFiles = found.files.map((f) => `${f.spans.length} in ${path.basename(f.fsPath)}`);
  const where = here.length && inFiles.length ? ` — ${[`${here.length} here`, ...inFiles].join(", ")}` : inFiles.length ? ` — ${inFiles.join(", ")}` : "";
  // a name that already names another of its kind: the update would make the two one
  const lower = renamed.name.toLowerCase();
  const twin = now.nodes.find((n) => n !== renamed && n.kind === renamed.kind && n.name && n.name.toLowerCase() === lower
    && (renamed.kind === KIND.CONCEPT || n.parent === renamed.parent));
  const merge = twin ? `; '${renamed.name}' already names another ${renamed.kind === KIND.CONCEPT ? "Concept" : renamed.kind === KIND.INDIVIDUAL ? "Example" : "attribute"} (line ${twin.line}), so updating them would merge the two into it` : "";
  const update = `Update ${count} Use${count === 1 ? "" : "s"}`;
  const answer = await vscode.window.showWarningMessage(
    `AOT: '${s.oldName}' is now '${renamed.name}' — ${count} use${count === 1 ? " still says" : "s still say"} '${s.oldName}'${where}${merge}.`,
    ...(twin ? ["Dismiss", update] : [update, "Dismiss"]));
  if (answer === update) await applyTypedRename(key, s.line);
  else if (answer === "Dismiss") dropRenameOffer(key, s.line);
  return answer;
}

function dropRenameOffer(key, line) {
  const left = (renameOffers.get(key) || []).filter((o) => o.line !== line);
  if (left.length) renameOffers.set(key, left); else renameOffers.delete(key);
}

// AOT: the offer taken — from the notice or the lightbulb. Only spans that
// still say the old name are edited; one undo takes it all back.
async function applyTypedRename(key, line) {
  const offer = (renameOffers.get(key) || []).find((o) => o.line === line);
  dropRenameOffer(key, line);
  if (!offer) return false;
  const doc = (vscode.workspace.textDocuments || []).find((d) => d.uri.toString() === key)
    || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.toString() === key ? vscode.window.activeTextEditor.document : null);
  if (!doc) return false;
  const { edit, count } = renameEdit(doc, offer.here, offer.files, offer.oldName, offer.newName);
  if (!count) return false;
  ownEdits++;
  try { await vscode.workspace.applyEdit(edit); } finally { ownEdits--; }
  return true;
}

// A text read as a document — what renameSpans and renameRecords read off
// one: its lines, its file name, a uri. For a file no editor has open, and
// for a file's text as it stood before a name was typed over. No version:
// nothing caches a parse of it.
function textDoc(fsPath, text) {
  const lines = String(text).split(/\r?\n/);
  return {
    fileName: fsPath, languageId: "aot", uri: vscode.Uri.file(fsPath),
    lineCount: lines.length,
    getText: () => lines.join("\n"),
    lineAt: (i) => ({ text: lines[i] || "", range: new vscode.Range(i, 0, i, (lines[i] || "").length) }),
  };
}

// The tree and its crosslinks for a text, read against every other indexed
// file — and, when `swapIn` is given ({ file, root, nodes }), against that
// file read as `swapIn` has it rather than as the index does.
function textAnalysis(fsPath, text, swapIn) {
  const { root, nodes } = lint(text, path.basename(fsPath).replace(/\.[^.]*$/, ""));
  const here = fileKey(fsPath);
  const entries = [];
  for (const [key, v] of workspaceIndex) {
    if (key === here) continue;
    if (swapIn && key === fileKey(swapIn.file)) entries.push(swapIn);
    else entries.push({ file: v.fsPath, root: v.root, nodes: v.nodes });
  }
  const links = resolve(text, root, nodes, externalIndex(entries));
  const usagesOf = new Map();
  for (const l of links) {
    if (!usagesOf.has(l.target)) usagesOf.set(l.target, []);
    usagesOf.get(l.target).push(l);
  }
  return { root, nodes, links, usagesOf };
}

// One rename, the whole workspace: every span a rename of `target` edits —
// shared by F2 and by the offer that follows a name typed over by hand.
//
//   this file    renameSpans: the declarations the name means, and every
//                crosslink and `@` reference resolving to them;
//   peer files   a Concept written there too — one idea in two places — its
//                declaration and its own uses there;
//   other files  every crosslink and `@` reference resolving to `target`.
//
// `analysis` is the tree `target` is a node of, read over `text` — this
// file as it reads now (F2), or as it read before a name was typed over
// (the offer), which is what every other file still resolves against. A
// span is found only where it says the old name (an alias or a plural keeps
// its own words). Answers { here: [span], files: [{ fsPath, spans }] },
// spans { line, startCol, endCol } with 1-based lines on the text read.
function workspaceRenameSpans(doc, analysis, text, target) {
  const lower = target.name.toLowerCase();
  const hereDoc = textDoc(doc.fileName, text);
  const registry = formulaRegistry(hereDoc, { root: analysis.root, nodes: analysis.nodes });
  const { decl, uses } = renameSpans(hereDoc, analysis, registry, renameRecords(hereDoc, analysis, registry), target);
  const files = [];
  if (!underWorkspace(doc) || (target.kind !== KIND.CONCEPT && target.kind !== KIND.INDIVIDUAL)) {
    return { here: [...decl, ...uses], files };
  }
  const mine = { file: doc.fileName, root: analysis.root, nodes: analysis.nodes };
  const swap = { key: fileKey(doc.fileName), concepts: derive.conceptRegistry(analysis.root, analysis.nodes) };
  const fold = (name) => table.numberless(name).trim().toLowerCase();
  for (const [key, entry] of workspaceIndex) {
    if (key === swap.key || entry.text === undefined) continue;
    let other;
    try { other = textAnalysis(entry.fsPath, entry.text, mine); } catch { continue; }
    const otherDoc = textDoc(entry.fsPath, entry.text);
    const otherRegistry = formulaRegistry(otherDoc, { root: other.root, nodes: other.nodes }, swap);
    const records = renameRecords(otherDoc, other, otherRegistry);
    const spans = [];
    const seen = new Set();
    const push = (s) => {
      const k = `${s.line}:${s.startCol}`;
      if (!seen.has(k)) { seen.add(k); spans.push({ line: s.line, startCol: s.startCol, endCol: s.endCol }); }
    };
    if (target.kind === KIND.CONCEPT) {
      for (const peer of other.nodes) {
        if (peer.kind !== KIND.CONCEPT || fold(peer.name) !== fold(target.name)) continue;
        const s = renameSpans(otherDoc, other, otherRegistry, records, peer);
        for (const x of [...s.decl, ...s.uses]) {
          if (otherDoc.lineAt(x.line - 1).text.slice(x.startCol, x.endCol).toLowerCase() === lower) push(x);
        }
      }
    }
    // a reference to it — or to any file's spelling of the same idea,
    // whichever the workspace index resolved the name to: a Concept is one
    // idea in every file that writes it (repo.js), and an Example of one
    // name under it is one individual
    const conceptAbove = (n) => { for (let p = n.parent; p; p = p.parent) if (p.kind === KIND.CONCEPT) return p; return null; };
    const sameIdea = (n) => {
      if (n === target) return true;
      if (!n || n.kind !== target.kind || fold(n.name) !== fold(target.name)) return false;
      if (target.kind === KIND.CONCEPT) return true;
      const a = conceptAbove(n), b = conceptAbove(target);
      return !!a && !!b && fold(a.name) === fold(b.name);
    };
    for (const l of other.links) {
      if (sameIdea(l.target) && otherDoc.lineAt(l.line - 1).text.slice(l.startCol, l.endCol).toLowerCase() === lower) push(l);
    }
    for (const r of records) {
      if (String(r.text).toLowerCase() !== lower) continue;
      const scope = r.kind === "table" && r.id ? otherRegistry.scopes.get(r.id) : null;
      if ((scope && sameIdea(scope.node)) || (r.nodes && r.nodes.some(sameIdea))) push(r);
    }
    if (spans.length) files.push({ fsPath: entry.fsPath, spans });
  }
  return { here: [...decl, ...uses], files };
}

// The text a rename edits in another file: its open buffer, else the disk.
function liveTextOf(fsPath) {
  const open = openDocFor(fsPath);
  if (open) return open.getText();
  try { return fs.readFileSync(fsPath, "utf8"); } catch { return null; }
}

// Case follows the span, not the typist: Concepts are capitalised and
// attributes lowercase by convention, and every link resolves
// case-insensitively — so a span that is all lowercase today (an attribute
// name, its alias, a lowercase reference) takes the new name lowercased, and
// every other span takes it exactly as typed.
const renamedAs = (old, name) => (old === old.toLowerCase() ? name.toLowerCase() : name);

// The edit renaming `oldName` to `newName` over spans found by
// workspaceRenameSpans — this file's on `doc` as it reads now, the rest on
// each file's live text. A span that no longer says the old name is passed
// over. Answers { edit, count }.
function renameEdit(doc, here, files, oldName, newName) {
  const edit = new vscode.WorkspaceEdit();
  let count = 0;
  const lower = oldName.toLowerCase();
  const add = (uri, lineText, s) => {
    const old = String(lineText || "").slice(s.startCol, s.endCol);
    if (old.toLowerCase() !== lower) return;
    edit.replace(uri, new vscode.Range(s.line - 1, s.startCol, s.line - 1, s.endCol), renamedAs(old, newName));
    count++;
  };
  for (const s of here) add(doc.uri, s.line - 1 < doc.lineCount ? doc.lineAt(s.line - 1).text : "", s);
  for (const f of files) {
    const text = liveTextOf(f.fsPath);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    for (const s of f.spans) add(vscode.Uri.file(f.fsPath), lines[s.line - 1], s);
  }
  return { edit, count };
}

const renameProvider = {
  prepareRename(doc, position) {
    const analysis = analysisByDoc.get(doc.uri.toString()) || analyse(doc);
    const registry = formulaRegistry(doc, analysis);
    const found = renameContext(doc, position, analysis, registry, renameRecords(doc, analysis, registry));
    if (!found || !found.node.line) throw new Error("nothing renameable here — put the cursor on a Concept, Example or attribute name");
    return { range: found.range, placeholder: found.node.name };
  },
  provideRenameEdits(doc, position, newName) {
    const name = newName.trim();
    if (!name || /[@|:()=`\\]/.test(name) || name.startsWith("-")) {
      throw new Error("a name cannot be empty, start with '-', or hold @ | : ( ) = ` \\");
    }
    const analysis = currentAnalysis(doc) || linkAnalysis(doc);
    const registry = formulaRegistry(doc, analysis);
    const records = renameRecords(doc, analysis, registry);
    const found = renameContext(doc, position, analysis, registry, records);
    if (!found || !found.node.line) throw new Error("nothing renameable here — put the cursor on a Concept, Example or attribute name");
    // the whole workspace: a Concept's peers in other files, and every
    // reference to it there; other files are edited and left unsaved
    const { here, files } = workspaceRenameSpans(doc, analysis, doc.getText(), found.node);
    return renameEdit(doc, here, files, found.node.name, name).edit;
  },
};

// A note in faint ghost text at the end of the cursor's line. Standing in a
// declared name that is used elsewhere says how many uses it has: type over
// it, and once the cursor leaves the name the extension offers to update
// them (a name typed over). Standing in a usage — an attribute wearing a
// Concept's name, a value naming an Example — names what it points at, and
// that typing over it changes just this one reference. It reuses the
// rename's own span collection for this file, so the count is what a rename
// edits here; a name nothing uses shows nothing. Read off the analysis of
// the text as it is now, never an older one whose lines have moved; cached
// per cursor-name and document version, so resting costs one walk.
let renameHintType = null; // created on activation
let renameHintLast = null; // { key, count } for the name the cursor is in
function renameHint(editor) {
  if (!renameHintType) return;
  const doc = editor.document;
  const sel = editor.selections && editor.selections.length === 1 ? editor.selections[0] : null;
  const clear = () => editor.setDecorations(renameHintType, []);
  if (!sel || !sel.active) return clear();
  // Once the text has changed since its last reading, the nudge waits for the
  // reading a pause in the typing makes (refresh draws it again): reading the
  // whole file's links here, on the cursor move every keystroke is, held each
  // key back by that reading. A file never read yet is read now.
  const analysis = currentAnalysis(doc) || (analysisByDoc.has(doc.uri.toString()) ? null : linkAnalysis(doc));
  if (!analysis) return clear();
  // a usage first, exactly as F2 reads the cursor (renameContext)
  const link = analysis.links.find((l) => !l.file && l.target.line && linkRange(l).contains(sel.active));
  const found = link ? { node: link.target, usage: true } : declarationAt(doc, sel.active, analysis);
  if (!found || !found.node.line) return clear();
  const key = `${doc.uri.toString()}:${doc.version}:${found.usage ? "u" : "d"}:${found.node.line}:${found.node.name}`;
  if (!renameHintLast || renameHintLast.key !== key) {
    const registry = formulaRegistry(doc, analysis);
    const { uses } = renameSpans(doc, analysis, registry, renameRecords(doc, analysis, registry), found.node);
    renameHintLast = { key, count: uses.length };
  }
  const n = renameHintLast.count;
  if (!n) return clear();
  const text = found.usage
    ? `names '${found.node.name}' — typing changes just this one`
    : `${n} use${n === 1 ? "" : "s"} elsewhere`;
  const end = doc.lineAt(sel.active.line).range.end;
  editor.setDecorations(renameHintType, [{
    range: new vscode.Range(end.line, end.character, end.line, end.character),
    renderOptions: { after: { contentText: text } },
  }]);
}

// Dependency chains in small print: an inlay hint at the end of every line
// that carries a dependency-forming crosslink shows where the link's
// Concept leads onward — `→Address` on a `person` crosslink when Person
// rests on Address — in the editor's native faint inline style. The linked
// Concept itself is left out: the line already names it. One hint per line,
// at most MAX_HOPS Concepts, `…` when the chain runs on; the full chains
// stay on hover. Off with aot.chainHints.
const chainHintsChanged = new vscode.EventEmitter();
const MAX_HOPS = 3;
const MAX_LINE_CHAINS = 3;

// Every dependency chain out of a Concept, followed into the other files of
// the repository: an attribute here that a Concept there types is an edge
// (the crosslink says so), and from that Concept on its own file's graph leads.
function chainsFor(doc, analysis, concept) {
  if (!analysis.chainEdges) {
    const here = fileKey(doc.fileName || "");
    const leaving = new Map(); // a Concept of this file -> its edges into another
    for (const link of analysis.links) {
      if (!link.file || link.connection !== "attribute-is-a-Concept" || !link.target) continue;
      let attr = null;
      for (const n of analysis.nodes) {
        if (n.line !== link.line || !n.name || (n.kind !== KIND.ATTRIBUTE && n.kind !== KIND.DEFAULT)) continue;
        const at = nameStartOf(doc, n);
        if (!attr || (at <= link.startCol && at > nameStartOf(doc, attr))) attr = n;
      }
      const from = attr && owningConcept(attr);
      if (!from) continue;
      if (!leaving.has(from)) leaving.set(from, []);
      if (!leaving.get(from).some((e) => e.to === link.target && e.via === attr.name)) {
        leaving.get(from).push({ to: link.target, via: attr.name, line: link.line });
      }
    }
    analysis.chainEdges = (node) => {
      const file = fileOfNode(node);
      if (!file || fileKey(file) === here) return leaving.get(node) || [];
      const entry = workspaceIndex.get(fileKey(file));
      if (!entry || !entry.root) return [];
      if (!entry.graph) entry.graph = armstrong.dependencyGraph(entry.root, entry.nodes).edges;
      return entry.graph.get(node) || [];
    };
    analysis.chainCache = new Map();
  }
  if (!analysis.chainCache.has(concept)) {
    analysis.chainCache.set(concept, armstrong.chains(analysis.root, analysis.nodes, concept, analysis.chainEdges));
  }
  return analysis.chainCache.get(concept);
}

// Where a Concept of a chain is written, and a markdown link to a line there.
const chainUri = (doc, node) => {
  const file = fileOfNode(node);
  return file && fileKey(file) !== fileKey(doc.fileName || "") ? vscode.Uri.file(file) : doc.uri;
};
const lineLink = (text, uri, line) =>
  `[${String(text).replace(/([\\[\]])/g, "\\$1")}](${uri.toString()}#L${Math.max(line || 1, 1)})`;

// One chain as markdown: each Concept a link to its line, each ─attribute→ a
// link to the line that declares it.
function chainMarkdown(doc, chain) {
  let s = lineLink(chain.path[0].name, chainUri(doc, chain.path[0]), chain.path[0].line);
  for (let i = 1; i < chain.path.length; i++) {
    const via = lineLink(chain.via[i - 1], chainUri(doc, chain.path[i - 1]), (chain.lines || [])[i - 1]);
    s += ` ─${via}→ ${lineLink(chain.path[i].name, chainUri(doc, chain.path[i]), chain.path[i].line)}`;
  }
  return `${s}${chain.cycle ? " ↩ (cycle)" : ""}`;
}
const inlayProvider = {
  onDidChangeInlayHints: chainHintsChanged.event,
  provideInlayHints(doc, range) {
    // how each Python derivation last ran, at the end of its line
    let py = [];
    try { py = pythonInlays(doc, range); } catch { /* a chain hint still shows */ }
    if (!vscode.workspace.getConfiguration("aot").get("chainHints", true)) return py;
    const analysis = analysisByDoc.get(doc.uri.toString());
    if (!analysis) return py;
    // the typed attributes of each line: a table's header may hold several
    const byLine = new Map();
    for (const link of analysis.links) {
      // only an attribute typed by a Concept *depends* on it — a Concept
      // crosslinking another (contained name, alias) names a kind and
      // inherits nothing, so no dependency arrow rides those lines
      if (link.connection !== "attribute-is-a-Concept" || !link.target) continue;
      const line = link.line - 1;
      if (line < range.start.line || line > range.end.line || line >= doc.lineCount) continue;
      if (!byLine.has(line)) byLine.set(line, []);
      if (!byLine.get(line).some((l) => l.target === link.target)) byLine.get(line).push(link);
    }
    const text = (value) => new vscode.InlayHintLabelPart(value);
    // a Concept's name, which Ctrl+click follows to where it is written
    const named = (node) => {
      const part = text(node.name);
      part.location = new vscode.Location(chainUri(doc, node), new vscode.Position(Math.max((node.line || 1) - 1, 0), 0));
      return part;
    };
    const out = [];
    for (const [line, links] of byLine) {
      // every chain of every typed attribute, as far as the small print shows
      // it: two that differ only further on are one here
      const shown = [];
      const every = [];
      const seen = new Set();
      for (const link of links) {
        for (const chain of chainsFor(doc, analysis, link.target)) {
          every.push(chain);
          const hops = chain.path.slice(1, 1 + MAX_HOPS);
          const runsOn = chain.path.length > 1 + hops.length;
          const key = [link.target.name, ...hops.map((n) => n.name), runsOn].join("→");
          if (seen.has(key)) continue;
          seen.add(key);
          shown.push({ link, hops, runsOn });
        }
      }
      if (!shown.length) continue;
      const parts = [];
      shown.slice(0, MAX_LINE_CHAINS).forEach(({ link, hops, runsOn }, i) => {
        if (i) parts.push(text(" · "));
        // one typed attribute: the line names its Concept already; several: which one
        if (links.length > 1) parts.push(named(link.target));
        for (const n of hops) parts.push(text("→"), named(n));
        if (runsOn) parts.push(text("…"));
      });
      const all = new vscode.MarkdownString();
      all.appendMarkdown(`**dependency chains**\n\n${every.map((c) => `- ${chainMarkdown(doc, c)}`).join("\n")}`);
      if (shown.length > MAX_LINE_CHAINS) {
        const more = text(` +${shown.length - MAX_LINE_CHAINS} more`);
        more.tooltip = all;
        parts.push(more);
      }
      const hint = new vscode.InlayHint(doc.lineAt(line).range.end, parts);
      hint.paddingLeft = true;
      hint.tooltip = all;
      out.push(hint);
    }
    return out.concat(py);
  },
};

// The lightbulb on a spelling hint or an appears-plural warning accepts the
// word: it joins aot.acceptedWords in the user settings, the spelling hints
// skip it and a Concept ending in it is no longer read as plural. The word
// is read back out of the message (both formats are this extension's own).
const ACCEPT_SPELLING = /— '(.+)' is not in the dictionary/;
const ACCEPT_PLURAL = /— Concept '(.+?)' appears plural/;
// A spelling hint also offers to *apply* a correction. The candidates are
// not in the message: computing them is the expensive half of spelling
// (spelling.js), so they are fetched for the one word the lightbulb is open
// on, off the typing path. With a single candidate the fix is preferred, so
// Auto Fix / Ctrl+. Enter applies it in one stroke.
// the lightbulb on an unlisted value lists it as an Example of the Concept
// that types its attribute; both names are read back out of the message,
// which is this extension's own (crosslinks.unlistedValues)
const UNLISTED_VALUE = /— '(.+)' is not an Example of Concept '(.+?)': its Examples are /;
// the lightbulb on a synonym warning records that the two names are two
// ideas, not one, and the pair is never raised again (src/synonyms.js)
const SYNONYM_PAIR = /— '(.+?)' and '(.+?)' \((?:line \d+|[^)]+)\) are (?:two words for one idea|one word with two endings)/;
// the same two ways out for one content under two names in two files
// (godel.twins): rename one to the other, or keep them apart
const TWIN_PAIR = /— '(.+?)' and '(.+?)' \([^)]+\) carry exactly the same attributes and values/;
// a value every child states belongs on the parent, and a default no child
// keeps comes off (godel.hoists, derive.hoistOps)
const HOIST = /^write '(.+?): .*?' once under .* — every child of '(.+?)' sets it \(lines [\d, ]+\)/;
const DEAD_DEFAULT = /— '(.+?)' sets '(.+?): (.*?)' but every child overrides it/;
// The repo-wide findings (src/repo.js). Everything a shared Concept can be
// made to agree on is already agreed by the time these show — save does it —
// so each lightbulb here offers the decision a tool may not take for you:
// which of two values is the right one, and whether two ideas that collided
// on a word are really the same idea at all.
const REPO_VALUE_CLASH = /— '(.+?)' sets '(.+?)' to '(.+?)' here but '(.+?)' in /;
const REPO_GENUS_CLASH = /— '(.+?)' is filed under '.+?' here but '.+?' in /;
const REPO_STALE_NOTE = /— '.+?' (lists \d+ of its Examples here and the rest live elsewhere|keeps a '\.\.\.' note saying where the rest of its Examples live)/;
const TAB_FINDING = /^replace the tab with a space — /;
const IDENTICAL_ROWS = /^give one a value that tells them apart, or add '\.\.\.' to one .* — '(.+?)' and '(.+?)'/;
// The run of non-blank lines holding a tab around `line`, outside any table:
// what a spreadsheet's rows look like pasted in. { from, to }, 0-based.
function tabbedRun(doc, line) {
  const tabbedAt = (i) => i >= 0 && i < doc.lineCount && /\S\t+\S/.test(doc.lineAt(i).text) && !rowAt(doc, i);
  let from = line, to = line;
  while (tabbedAt(from - 1)) from--;
  while (tabbedAt(to + 1)) to++;
  return { from, to };
}
const codeActionProvider = {
  provideCodeActions(doc, range, context) {
    const actions = [];
    // a name typed over whose uses still say the old one: the offer the
    // notice made, kept on the declaration until taken, dismissed or moot
    for (const offer of renameOffers.get(doc.uri.toString()) || []) {
      if (offer.line !== range.start.line) continue;
      const fix = new vscode.CodeAction(`Update ${offer.count} use${offer.count === 1 ? "" : "s"} of '${offer.oldName}' to '${offer.newName}'`, vscode.CodeActionKind.QuickFix);
      fix.command = { command: "aot.applyTypedRename", title: fix.title, arguments: [doc.uri.toString(), offer.line] };
      actions.push(fix);
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const misspelt = ACCEPT_SPELLING.exec(diagnostic.message);
      if (!misspelt) continue;
      const words = spelling.suggestionsFor(misspelt[1]);
      words.forEach((word) => {
        const fix = new vscode.CodeAction(`Replace with '${word}'`, vscode.CodeActionKind.QuickFix);
        fix.diagnostics = [diagnostic];
        fix.edit = new vscode.WorkspaceEdit();
        fix.edit.replace(doc.uri, diagnostic.range, word);
        fix.isPreferred = words.length === 1;
        actions.push(fix);
      });
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const spelt = ACCEPT_SPELLING.exec(diagnostic.message);
      const plural = ACCEPT_PLURAL.exec(diagnostic.message);
      // a plural finding is about the Concept's last word, which carries the number
      const word = spelt ? spelt[1] : plural ? plural[1].split(/\s+/).pop() : null;
      if (!word) continue;
      const action = new vscode.CodeAction(
        `Accept '${word}' (add to aot.acceptedWords)`, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.command = { command: "aot.acceptWord", title: `Accept '${word}'`, arguments: [word] };
      actions.push(action);
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const unlisted = UNLISTED_VALUE.exec(diagnostic.message);
      if (!unlisted) continue;
      const [, value, concept] = unlisted;
      const action = new vscode.CodeAction(
        `Add '${value}' as an Example of '${concept}'`, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.command = {
        command: "aot.addExample",
        title: `Add '${value}' as an Example of '${concept}'`,
        arguments: [value, concept],
      };
      actions.push(action);
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const pair = SYNONYM_PAIR.exec(diagnostic.message) || TWIN_PAIR.exec(diagnostic.message);
      if (!pair) continue;
      const [, mine, other] = pair;
      // the two ways out. Renaming is the usual one, so it comes first and is
      // preferred; declaring them distinct is the dismissal, and it is
      // remembered rather than repeated.
      const rename = new vscode.CodeAction(
        `Rename '${mine}' to '${other}'`, vscode.CodeActionKind.QuickFix);
      rename.diagnostics = [diagnostic];
      rename.isPreferred = true;
      rename.command = {
        command: "aot.renameConcept",
        title: `Rename '${mine}' to '${other}'`,
        arguments: [mine, other],
      };
      actions.push(rename);
      const distinct = new vscode.CodeAction(
        `Keep '${mine}' and '${other}' as different ideas (add to aot.distinctConcepts)`,
        vscode.CodeActionKind.QuickFix);
      distinct.diagnostics = [diagnostic];
      distinct.command = {
        command: "aot.acceptDistinct",
        title: `Keep '${mine}' and '${other}' apart`,
        arguments: [mine, other],
      };
      actions.push(distinct);
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const hoist = HOIST.exec(diagnostic.message);
      const dead = hoist ? null : DEAD_DEFAULT.exec(diagnostic.message);
      if (!hoist && !dead) continue;
      // the finding names its parent by name; the parent's line is read back
      // off the same finding, found again on the line the squiggle stands on
      let found = null;
      try {
        const { root, nodes } = parsedDoc(doc);
        found = godel.hoists(root, nodes).find((h) => h.line === diagnostic.range.start.line + 1
          && h.kind === (hoist ? "hoist" : "dead") && h.attr === (hoist ? hoist[1] : dead[2]));
      } catch { /* an unparseable document offers nothing */ }
      if (!found) continue;
      const parentLine = found.parent.line;
      const title = hoist ? `Move '${found.attr}: ${found.value}' up to '${hoist[2]}'` : `Keep just '${found.attr}'`;
      const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.isPreferred = !!hoist;
      action.command = {
        command: "aot.hoistValue", title,
        arguments: [parentLine, found.attr, hoist ? found.value : "", hoist ? "hoist" : "bare"],
      };
      actions.push(action);
    }
    // two rows carrying the same data, meant to: a `...` on this one says it
    // differs in something the file does not say, and one under its parent
    // says the same of every row there
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const same = IDENTICAL_ROWS.exec(diagnostic.message);
      if (!same) continue;
      const line = diagnostic.range.start.line;
      let parentName = "";
      try {
        const { nodes } = parsedDoc(doc);
        const row = nodes.find((n) => n.line === line + 1 && n.kind === KIND.INDIVIDUAL);
        parentName = row && row.parent ? row.parent.name : "";
      } catch { /* the row's parent goes unnamed */ }
      const own = new vscode.CodeAction(`Add '...' to '${same[1]}' (it differs in something not written here)`, vscode.CodeActionKind.QuickFix);
      own.diagnostics = [diagnostic];
      own.command = { command: "aot.markOpen", title: own.title, arguments: [doc.uri.toString(), line, "row"] };
      actions.push(own);
      const all = new vscode.CodeAction(`Add '...' under '${parentName || "the table"}' (its rows may repeat)`, vscode.CodeActionKind.QuickFix);
      all.diagnostics = [diagnostic];
      all.command = { command: "aot.markOpen", title: all.title, arguments: [doc.uri.toString(), line, "parent"] };
      actions.push(all);
    }
    // a tab in a value or a name: a space in its place — and on lines pasted
    // from a spreadsheet outside any table, the table those lines are
    const tabbed = new Set();
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot" || !TAB_FINDING.test(diagnostic.message)) continue;
      const line = diagnostic.range.start.line;
      if (tabbed.has(line) || line >= doc.lineCount) continue;
      tabbed.add(line);
      const text = doc.lineAt(line).text;
      const lead = text.match(/^[ \t]*/)[0].length;
      const fix = new vscode.CodeAction("Replace the tabs with spaces", vscode.CodeActionKind.QuickFix);
      fix.diagnostics = [diagnostic];
      fix.isPreferred = true;
      fix.edit = new vscode.WorkspaceEdit();
      fix.edit.replace(doc.uri, new vscode.Range(line, lead, line, text.length), text.slice(lead).replace(/\t+/g, " "));
      actions.push(fix);
      if (!rowAt(doc, line)) {
        const run = tabbedRun(doc, line);
        if (run.to > run.from) {
          const title = `Create a table from these ${run.to - run.from + 1} tab-separated lines`;
          const make = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          make.diagnostics = [diagnostic];
          make.command = { command: "aot.table.fromLines", title, arguments: [doc.uri.toString(), run.from, run.to] };
          actions.push(make);
        }
      }
    }
    for (const diagnostic of context.diagnostics || []) {
      if (diagnostic.source !== "aot") continue;
      const clash = REPO_VALUE_CLASH.exec(diagnostic.message);
      if (clash) {
        const [, concept, attr, ours, theirs] = clash;
        // one action per candidate, this file's own first: the value you are
        // looking at is the likelier keeper, and picking either settles it
        // for every file at once
        for (const value of [ours, theirs]) {
          const action = new vscode.CodeAction(
            `Set '${attr}' to '${value}' everywhere`, vscode.CodeActionKind.QuickFix);
          action.diagnostics = [diagnostic];
          action.command = {
            command: "aot.setValueEverywhere",
            title: `Set '${attr}' to '${value}' everywhere`,
            arguments: [concept, attr, value],
          };
          actions.push(action);
        }
        continue;
      }
      const genus = REPO_GENUS_CLASH.exec(diagnostic.message);
      if (genus) {
        const action = new vscode.CodeAction(
          `Qualify this '${genus[1]}' (rename, so the two names stop colliding)`,
          vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.command = { command: "editor.action.rename", title: `Rename '${genus[1]}'` };
        actions.push(action);
        continue;
      }
      if (REPO_STALE_NOTE.test(diagnostic.message)) {
        const action = new vscode.CodeAction(
          "Reconcile Concepts across files", vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.command = {
          command: "aot.reconcileAcrossFiles", title: "Reconcile Concepts across files",
        };
        actions.push(action);
      }
    }
    // a file-path value pointing outside the repo's own file store offers to
    // bring the file in, so the model carries what it cites
    const cursor = range && range.start;
    if (cursor) {
      const link = fileLinkAt(doc, cursor);
      if (link && !isInside(aotFilesDir(doc), link.fsPath)) {
        const action = new vscode.CodeAction(
          `Copy '${path.basename(link.fsPath)}' into aot.files`, vscode.CodeActionKind.QuickFix);
        action.command = { command: "aot.copyFileIntoRepo", title: "Copy into aot.files" };
        actions.push(action);
      }
    }
    // a derivation under the cursor offers the copy-down: onto the same
    // column's other rows (table), or the same attribute of every sibling
    // Example (line form)
    const at = range && range.start;
    const lineText = at && at.line < doc.lineCount ? doc.lineAt(at.line).text : "";
    if (at && at.line < doc.lineCount && rowAt(doc, at.line)) {
      const cs = table.cells(lineText);
      const cell = cs.find((c) => at.character >= c.col && at.character <= c.col + Math.max(c.text.length, 1));
      if (cell && table.splitCell(cell.text).eq !== -1) {
        const down = new vscode.CodeAction("Copy formula down the column", vscode.CodeActionKind.QuickFix);
        down.command = { command: "aot.table.copyFormulaDown", title: "Copy formula down the column" };
        actions.push(down);
        const across = new vscode.CodeAction("Copy formula across the row", vscode.CodeActionKind.QuickFix);
        across.command = { command: "aot.table.copyFormulaAcross", title: "Copy formula across the row" };
        actions.push(across);
        // every row derives this column the same way: the derivation is the
        // column's definition, and belongs on its header
        const block = table.blockAt(doc.getText().split(/\r?\n/), at.line);
        const def = block && table.columnDefinition(block, cs.indexOf(cell));
        if (def) {
          const title = `Define '${def.name}' for the whole column (${def.name} =${def.source})`;
          const define = new vscode.CodeAction(title, vscode.CodeActionKind.RefactorRewrite);
          define.command = { command: "aot.table.defineColumn", title };
          actions.push(define);
        }
      }
    } else {
      const colon = lineText.indexOf(":");
      if (colon !== -1 && table.splitCell(lineText.slice(colon + 1).trim()).eq !== -1) {
        const action = new vscode.CodeAction("Copy formula to all sibling Examples", vscode.CodeActionKind.QuickFix);
        action.command = { command: "aot.copyFormulaToSiblings", title: "Copy formula to all sibling Examples" };
        actions.push(action);
      }
    }
    // No flip here: offered on every line of every Concept with Examples, it
    // lit the lightbulb everywhere. The flip lives on its keys (Ctrl+Alt+T,
    // Ctrl+K T), the right-click menu and the Command Palette.
    // a Python derivation: run it, stub what it calls, or move it out
    try { actions.push(...pythonActions(doc, range)); } catch { /* none offered */ }
    // Spelling on or off. On a word it flagged the offer stands beside Replace
    // and Accept; anywhere else it answers Ctrl+. only, never the lightbulb
    // that follows the cursor. It has to be offered there: once spelling is
    // off, no hint is left to open the menu on, and this is the way back.
    const onFinding = (context.diagnostics || []).some((d) => d.source === "aot"
      && (ACCEPT_SPELLING.test(d.message) || ACCEPT_PLURAL.test(d.message)));
    const asked = !!vscode.CodeActionTriggerKind && context.triggerKind === vscode.CodeActionTriggerKind.Invoke;
    if (onFinding || asked) {
      const on = vscode.workspace.getConfiguration("aot").get("spellingHints", true);
      const title = `Turn ${on ? "off" : "on"} spelling checks`;
      const toggle = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      toggle.command = { command: "aot.toggleSpelling", title };
      actions.push(toggle);
    }
    return actions;
  },
};

// The lightbulb on two rows carrying the same data: a `...` on the row at
// `line` (0-based) — in a table, its cell in the `...` column, which the table
// gains if it has none — or, with `scope` "parent", a `...` under the row's
// parent, the last of the parent's lines.
async function markOpen(uri, line, scope) {
  const doc = (vscode.workspace.textDocuments || []).find((d) => d.uri.toString() === uri);
  if (!doc || line >= doc.lineCount) return false;
  let nodes;
  try { ({ nodes } = parsedDoc(doc)); } catch { return false; }
  const row = nodes.find((n) => n.line === line + 1 && n.kind === KIND.INDIVIDUAL);
  if (!row) return false;
  const lines = doc.getText().split(/\r?\n/);
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const indentOf = (l) => (lines[l - 1] || "").match(/^ */)[0];
  const edit = new vscode.WorkspaceEdit();
  const edits = [];
  // a line inserted after the 1-based line `after`
  const insertAfter = (after, text) => {
    const at = Math.min(after, lines.length) - 1;
    const end = (lines[at] || "").length;
    edits.push(vscode.TextEdit.insert(new vscode.Position(at, end), eol + text));
  };
  if (scope === "parent") {
    const parent = row.parent;
    if (!parent || !(parent.line >= 1)) insertAfter(lines.length, "...");
    else insertAfter(derive.lastLineOf(parent), indentOf(parent.line) + " ".repeat(INDENT) + "...");
  } else if (row.nameCol !== undefined && rowAt(doc, line)) {
    const block = table.blockAt(lines, line);
    const head = block ? table.headerIndex(block) : -1;
    if (head === -1) return false;
    table.padRows(block);
    let col = block.rows[head].cells.findIndex((c, k) => k > 0 && String(c).trim() === "...");
    if (col === -1) {
      const width = table.widthsOf(block).length;
      for (const r of block.rows) if (!r.sep) r.cells[width] = r === block.rows[head] ? "..." : "";
      col = width;
    }
    block.rows[line - block.start].cells[col] = "...";
    edits.push(vscode.TextEdit.replace(new vscode.Range(block.start, 0, block.end, lines[block.end].length), table.render(block).join(eol)));
  } else {
    insertAfter(derive.lastLineOf(row), indentOf(row.line) + " ".repeat(INDENT) + "...");
  }
  edit.set(doc.uri, edits);
  return vscode.workspace.applyEdit(edit);
}

// AOT: Add Example — the lightbulb on an unlisted value. `value` joins the
// Concept named by `conceptName` as an Example, in whichever form that
// Concept is already written: a row on its table, or a `- value` line under
// its last Example. The cursor lands on the new Example so the writer can
// carry straight on filling it in — the point of the fix is to get the idea
// into the model, not to leave them hunting for where it went.
async function addExample(value, conceptName) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "aot") return;
  const doc = editor.document;
  const rootName = path.basename(doc.fileName).replace(/\.[^.]*$/, "");
  const { root, nodes } = lint(doc.getText(), rootName);
  const key = conceptName.toLowerCase();
  const concept = [root, ...nodes].find((n) => n && n.kind === KIND.CONCEPT
    && (n.name.toLowerCase() === key || (n.alias && n.alias.toLowerCase() === key)));
  if (!concept) {
    vscode.window.showWarningMessage(`AOT: this file no longer defines the Concept '${conceptName}'.`);
    return;
  }
  const lines = doc.getText().split(/\r?\n/);
  const edit = derive.addExample(
    root, nodes, lines, concept, value, rootName, formulaRegistry(doc, { root, nodes }));
  if (!edit) {
    vscode.window.showWarningMessage(`AOT: could not find where to list '${value}' under '${conceptName}'.`);
    return;
  }
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const { from, to, block } = edit;
  await editor.edit((b) => {
    if (to < from) {
      // a pure insert: on the line below `from - 1`, or appended when the
      // Concept's last Example ends the file
      if (from >= doc.lineCount) {
        const last = doc.lineCount - 1;
        b.insert(new vscode.Position(last, doc.lineAt(last).text.length), eol + block.join(eol));
      } else {
        b.insert(new vscode.Position(from, 0), block.join(eol) + eol);
      }
    } else {
      b.replace(new vscode.Range(from, 0, to, doc.lineAt(to).text.length), block.join(eol));
    }
  });
  // the cursor stays on the value the Fix was invoked from — the editor
  // carries the selection through the edit — because the user is
  // mid-thought at the usage, not at the Concept; the hint clearing is the
  // confirmation, and the status bar names the line the Example landed on
  // for when they want to go build on it
  const at = to < from ? Math.min(from, doc.lineCount - 1) : from + block.length - 1;
  vscode.window.setStatusBarMessage(
    `AOT: '${value}' listed as an Example of '${concept.name}' (line ${at + 1})`, 5000);
}

// --- reconciling a Concept across files -------------------------------------
// A Concept in two files is one idea seen twice, so the two are held to one
// definition and the editor closes the gap for you rather than reporting it:
// on save, an attribute a peer declares and this file does not have in force
// is written in, and the `...` line saying how many Examples live elsewhere
// is kept true. Nothing you wrote is ever deleted and no peer's file is ever
// touched — saving a file reconciles that file. The disagreements no tool may
// settle (one attribute with two values, one Concept under two kinds) stay
// put, as errors with their own lightbulbs. See src/repo.js.

// repo ops as edits on `doc`. An insert lands at the start of the line below
// its anchor, a delete takes the whole line with it, so applying these and
// applying them through repo.applyOps come to the same text.
function opsToTextEdits(doc, ops) {
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const out = [];
  for (const op of ops) {
    if (op.type === "block") {
      out.push(vscode.TextEdit.replace(
        new vscode.Range(op.from, 0, op.to, doc.lineAt(op.to).text.length), op.block.join(eol)));
    } else if (op.type === "replace") {
      out.push(vscode.TextEdit.replace(doc.lineAt(op.line - 1).range, op.text));
    } else if (op.type === "delete") {
      const at = op.line - 1;
      out.push(vscode.TextEdit.delete(at + 1 < doc.lineCount
        ? new vscode.Range(at, 0, at + 1, 0)
        : new vscode.Range(at > 0 ? at - 1 : at, at > 0 ? doc.lineAt(at - 1).text.length : 0,
          at, doc.lineAt(at).text.length)));
    } else if (op.afterLine >= doc.lineCount) {
      const last = doc.lineCount - 1;
      out.push(vscode.TextEdit.insert(
        new vscode.Position(last, doc.lineAt(last).text.length), eol + op.text));
    } else {
      out.push(vscode.TextEdit.insert(new vscode.Position(op.afterLine, 0), op.text + eol));
    }
  }
  return out;
}

// The `...` a Concept's first subtype brings with it. A parent with one
// sub-Concept "simply is" that subtype (the lone-subtype warning), and that is
// rarely what was meant the moment the first one is typed: the others are still
// to come. So when a burst of typing ends — the cursor leaves what it was
// writing in, or the file is saved — a parent whose one subtype was written in
// that burst, with no `...` of its own and no other file giving it a second
// one, gets a `...` line after the subtype's lines, saying the division goes
// on. Typing two or three subtypes before moving on adds nothing. Once per
// parent a session: a `...` deleted stays deleted, and an undo brings back what
// it undid.
const openedParents = new Set(); // `${uri}\0${parent name}`
function openMarkerOps(doc, edited) {
  if (!edited || !edited.size || doc.languageId !== "aot") return [];
  let linted;
  try { linted = lint(doc.getText(), docRootName(doc), acceptedWords(), repoOptionFor(doc)); } catch { return []; }
  const lines = doc.getText().split(/\r?\n/);
  const ops = [];
  for (const w of linted.warnings) {
    if (!w.loneSubtype) continue;
    const parent = linted.nodes.find((n) => n.line === w.line && n.kind === KIND.CONCEPT);
    const sub = parent && parent.children.find((c) => c.kind === KIND.CONCEPT);
    if (!sub || !edited.has(sub.line - 1)) continue;
    const key = `${doc.uri.toString()}\0${parent.name.toLowerCase()}`;
    if (openedParents.has(key)) continue;
    openedParents.add(key);
    const indent = (lines[sub.line - 1] || "").match(/^ */)[0];
    ops.push({ type: "insert", afterLine: derive.lastLineOf(sub), text: `${indent}...` });
  }
  return ops;
}

// AOT: Set Up Git Merge for .aot Files. git merges an .aot by meaning with
// verify.js as its merge driver: `*.aot merge=aot` and the stable Gödel
// numbers merged by union go into .gitattributes (committed, so the
// repository says how its files merge), and the driver itself — a program
// on this machine — into the repository's local git config, which is never
// committed. Nothing is set up without this command.
const GIT_ATTRIBUTES = ["*.aot merge=aot", "aot.files/godel.tsv merge=union"];
const verifyScript = () => path.join(__dirname, "..", "verify.js");
const mergeDriver = () => `node "${verifyScript().split(path.sep).join("/")}" --merge %O %A %B %P`;
// git is started by the absolute path PATH's own entries give it, never by
// its bare name with a repository as the working directory — where Windows
// would run a git.exe the repository itself planted (the README's rule for
// python and uv). No git on PATH is an error the caller reports.
const defaultGitRun = (root, args) => {
  const git = python.resolveExecutable("git");
  if (!git) throw new Error("git was not found on PATH");
  return childProcess.execFileSync(git, args, { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
};
let gitRun = defaultGitRun;

async function setUpGitMerge() {
  const editor = vscode.window.activeTextEditor;
  const folders = vscode.workspace.workspaceFolders || [];
  const start = editor && editor.document && editor.document.fileName
    ? path.dirname(editor.document.fileName) : folders[0] && folders[0].uri.fsPath;
  const root = start && repoRootOf(start);
  if (!root) {
    vscode.window.showInformationMessage("AOT: open a file in a git repository to set up how its .aot files merge.");
    return { ok: false };
  }
  const attrFile = path.join(root, ".gitattributes");
  let text = "";
  try { text = fs.readFileSync(attrFile, "utf8"); } catch { /* none yet */ }
  const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
  const missing = GIT_ATTRIBUTES.filter((l) => !have.has(l));
  if (missing.length) fs.writeFileSync(attrFile, text + (text && !/\n$/.test(text) ? "\n" : "") + missing.join("\n") + "\n");
  try {
    gitRun(root, ["config", "--local", "merge.aot.name", "AOT: merge .aot files by meaning (verify.js --merge)"]);
    gitRun(root, ["config", "--local", "merge.aot.driver", mergeDriver()]);
  } catch (e) {
    vscode.window.showErrorMessage(`AOT: git could not be configured — ${String(e.stderr || e.message).trim()}`);
    return { ok: false, root };
  }
  vscode.window.showInformationMessage(`AOT: .aot files in ${path.basename(root)} now merge by meaning — `
    + `${missing.length ? "commit .gitattributes; " : ""}the driver runs Node.js ('node' on PATH), and falls back to git's own merge whenever it cannot vouch for its result.`);
  return { ok: true, root };
}

// On activation: a driver set up earlier that points at a verify.js no longer
// there — an older copy of this extension — is pointed at this one. Only
// then: a repository that never ran the setup is never touched.
function repairGitMerge() {
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const root = repoRootOf(folder.uri.fsPath);
    if (!root) continue;
    let config = "";
    try { config = fs.readFileSync(path.join(root, ".git", "config"), "utf8"); } catch { continue; }
    const m = /\[merge "aot"\][^[]*?driver\s*=\s*(.*)/.exec(config);
    const script = m && /"([^"]*verify\.js)"/.exec(m[1].replace(/\\"/g, "\""));
    if (!script || fs.existsSync(script[1]) || path.resolve(script[1]) === path.resolve(verifyScript())) continue;
    try { gitRun(root, ["config", "--local", "merge.aot.driver", mergeDriver()]); } catch { /* left as it was */ }
  }
}

// The lightbulb on a hoist or a dead default (godel.hoists): the fact moves
// onto the parent once and off every child — or the dead value comes off,
// the attribute kept — as one undoable edit (derive.hoistOps).
async function hoistValue(parentLine, attr, value, mode) {
  const editor = vscode.window.activeTextEditor;
  const doc = editor && editor.document;
  if (!doc || doc.languageId !== "aot") return;
  const rootName = docRootName(doc);
  const { root, nodes } = lint(doc.getText(), rootName);
  const ops = derive.hoistOps(doc.getText().split(/\r?\n/), root, nodes, parentLine, attr, value, rootName, mode);
  if (!ops || !ops.length) {
    vscode.window.setStatusBarMessage("AOT: nothing to move — the file changed since the warning was found.", 4000);
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.set(doc.uri, opsToTextEdits(doc, ops));
  await vscode.workspace.applyEdit(edit);
}

// The reconcile ops for one document, or [] when there is nothing to do —
// outside a workspace, with aot.autoReconcile off, or in a file whose text
// will not parse.
function reconcileOpsFor(doc) {
  if (!underWorkspace(doc) || !autoReconcile()) return [];
  try {
    const rootName = docRootName(doc);
    const text = doc.getText();
    const { root, nodes } = lint(text, rootName);
    const all = repo.occurrences([...repoOthers(doc), { file: doc.fileName, text, root, nodes }]);
    return repo.reconcileFile(
      doc.fileName, all, text.split(/\r?\n/), rootName, formulaRegistry(doc, { root, nodes }), root);
  } catch { return []; }
}

// AOT: Reconcile Concepts Across Files — the repo-wide sweep, for the files
// that were never open when a peer changed. Every .aot is re-read from disk,
// reconciled against the whole repo and saved. The same additive ops a save
// applies, so a file already in step is left untouched.
async function reconcileAcrossFiles() {
  if (!(vscode.workspace.workspaceFolders || []).length) {
    vscode.window.showInformationMessage("AOT: reconciling across files needs an open workspace.");
    return;
  }
  buildWorkspaceIndex(); // from disk, so a closed file is judged as it stands
  const entries = [...workspaceIndex.values()]
    .filter((v) => v.text !== undefined)
    .map((v) => ({ file: v.fsPath, text: v.text, root: v.root, nodes: v.nodes }));
  const all = repo.occurrences(entries);
  const registry = table.mergeRegistries(
    ...entries.map((e) => derive.conceptRegistry(e.root, e.nodes)));
  let changed = 0;
  for (const entry of entries) {
    const rootName = path.basename(entry.file).replace(/\.[^.]*$/, "");
    const ops = repo.reconcileFile(
      entry.file, all, entry.text.split(/\r?\n/), rootName, registry, entry.root);
    if (!ops.length) continue;
    // a file gone since it was indexed is skipped, never the end of the sweep
    let doc;
    try { doc = await vscode.workspace.openTextDocument(entry.file); } catch { continue; }
    const edit = new vscode.WorkspaceEdit();
    edit.set(doc.uri, opsToTextEdits(doc, ops));
    const beforeText = doc.getText();
    if (await vscode.workspace.applyEdit(edit)) {
      markBroughtIn(doc, beforeText); // what a peer file says, not what was written here
      await doc.save();
      changed++;
    }
  }
  vscode.window.setStatusBarMessage(changed
    ? `AOT: reconciled ${changed} file${changed === 1 ? "" : "s"} across the repo`
    : "AOT: every shared Concept is already in step", 5000);
}

// AOT: Set Value Everywhere — the lightbulb on a value two files disagree
// about. One name means one thing, so once you say which value is right it
// is written to every file that names the attribute on that Concept.
async function setValueEverywhere(conceptName, attr, value) {
  const key = table.numberless(String(conceptName)).trim().toLowerCase();
  const want = String(attr).toLowerCase();
  buildWorkspaceIndex();
  let changed = 0;
  for (const entry of [...workspaceIndex.values()]) {
    if (entry.text === undefined) continue;
    const targets = entry.nodes.filter((n) =>
      n.kind === KIND.CONCEPT && table.numberless(n.name).trim().toLowerCase() === key);
    if (!targets.length) continue;
    const doc = await vscode.workspace.openTextDocument(entry.fsPath);
    const edits = [];
    for (const node of targets) {
      const hit = repo.declared(node).get(want);
      // a table cell is the grid's business, not a line's; those follow from
      // the CSV mirror and the table editor rather than a line rewrite
      if (!hit || hit.cell || (hit.value != null && String(hit.value) === String(value))) continue;
      const raw = doc.lineAt(hit.line - 1).text;
      const colon = raw.indexOf(":");
      // the value as read, written the way the file holds it: an '=' in it
      // must never open a derivation where it lands
      const written = table.writtenValue(value);
      edits.push(vscode.TextEdit.replace(
        doc.lineAt(hit.line - 1).range,
        colon === -1 ? `${raw.trimEnd()}: ${written}` : `${raw.slice(0, colon + 1)} ${written}`));
    }
    if (!edits.length) continue;
    const edit = new vscode.WorkspaceEdit();
    edit.set(doc.uri, edits);
    const beforeText = doc.getText();
    if (await vscode.workspace.applyEdit(edit)) {
      markBroughtIn(doc, beforeText);
      await doc.save();
      changed++;
    }
  }
  vscode.window.setStatusBarMessage(
    `AOT: '${attr}' set to '${value}' in ${changed} file${changed === 1 ? "" : "s"}`, 5000);
}

// Every table in the document re-aligned. Nothing is computed here.
function alignTables(editor) {
  const doc = editor.document;
  if (doc.languageId !== "aot") return;
  const edits = table.align(doc.getText(), formulaRegistry(doc), docRootName(doc));
  if (!edits.length) return;
  return editor.edit((b) => {
    for (const e of edits) b.replace(lineEditRange(doc, e), lineEditText(doc, e));
  });
}

// AOT: Calculate Now (F9) — what is out of date, every formula that reads
// nothing in the file (a date, a random number, a file it loads), any that
// failed, and every constraint. In manual calculation it is the only trigger.
function recomputeFormulas(editor) {
  if (editor.document.languageId !== "aot") return;
  return runPython(editor, { mode: "now" });
}

// --- parking the derivations (Ctrl+Shift+`) ----------------------------------
// One key takes every '=' derivation — and every constraint on an attribute
// declaration — out of the data and puts it in a store beside the file; the
// same key puts them back.
//
// The order is the whole design. **The recompute runs first**, so every
// derived value is materialised in the data, and only then do the formulas
// leave. What is left in the .aot is a complete set of values that still says
// exactly what it said. The derivations are done with; the constraints are
// not, because a bound computes nothing that could stand in its place — so
// the editor and `node verify.js` read the parked constraints back out of the
// store and hold every value to them (park.parkedConstraints). A parked file
// is not a file with holes in it; it is a file whose arithmetic has already
// been done, with its rules still in force.
//
// The store is `aot.files/<file>.formulas`, beside the CSV mirror. Its
// existence is the state: a file is parked when it has one.

const parkPath = (doc) =>
  path.join(aotFilesDir(doc), path.basename(doc.fileName).replace(/\.aot$/i, "") + ".formulas");

// The derivations parked out of a document, or []. Read from the store and
// remembered until the store itself changes, because the mark on a parked
// value is recomputed on every keystroke and the file system should not be
// asked twice for an answer that has not moved.
const parkCache = new Map(); // store path -> { mtimeMs, size, parked }
function parkedFormulas(doc) {
  if (!doc.fileName) return [];
  let store;
  try { store = parkPath(doc); } catch { return []; }
  let stat;
  try { stat = fs.statSync(store); } catch {
    // a store that is gone is a change to what the file's rules are
    if (parkCache.delete(store)) calcEpoch++;
    return [];
  }
  const seen = parkCache.get(store);
  if (seen && seen.mtimeMs === stat.mtimeMs && seen.size === stat.size) return seen.parked;
  let parked = [];
  try { parked = park.parse(fs.readFileSync(store, "utf8")); } catch { /* unreadable: nothing is marked */ }
  parkCache.set(store, { mtimeMs: stat.mtimeMs, size: stat.size, parked });
  calcEpoch++; // and so is one that changed
  return parked;
}

// Apply { line, to?, text } line edits to an array of lines, last first so
// earlier indices stay true while a multi-line edit changes the count.
function applyLineEdits(lines, edits) {
  const out = lines.slice();
  for (const e of [...edits].sort((a, b) => (b.line - a.line))) {
    const from = e.line - 1, to = (e.to || e.line) - 1;
    out.splice(from, to - from + 1, ...e.text.split("\n"));
  }
  return out;
}

// Replace the whole document with `lines`, re-aligned, in one undoable edit.
function rewriteDocument(editor, lines) {
  const doc = editor.document;
  const rootName = docRootName(doc);
  let text = lines.join("\n");
  try {
    const aligned = table.align(text, formulaRegistry(doc), rootName);
    if (aligned.length) text = applyLineEdits(text.split("\n"), aligned).join("\n");
  } catch { /* an unalignable document is rewritten as it stands */ }
  const last = doc.lineCount - 1;
  const whole = new vscode.Range(0, 0, last, doc.lineAt(last).text.length);
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  return editor.edit((b) => b.replace(whole, text.replace(/\n/g, eol)));
}

async function parkFormulas(editor, store) {
  const doc = editor.document;
  // every derivation run fresh and every constraint checked first, so what
  // parks is current. With Python switched off (or the workspace untrusted)
  // the values park as they stand; a refused consent is a "no", and nothing
  // parks.
  let py = { ran: 0, failed: 0 };
  if (pythonWorkIn(doc)) {
    py = await runPython(editor, { mode: "all", quiet: true });
    if (py.blocked === "refused") return;
    if (py.blocked) {
      vscode.window.setStatusBarMessage(`AOT: formulas not calculated (${py.blocked === "off" ? "aot.python.enabled is off" : "the workspace is not trusted"}) — their values park as they stand.`, 5000);
    }
  }
  // the values are written (the run above), the tables drawn, and only then
  // do the derivations leave
  await alignTables(editor);
  const rootName = docRootName(doc);
  const lines = doc.getText().split(/\r?\n/);
  let tree;
  try { tree = lint(doc.getText(), rootName); }
  catch { return vscode.window.showWarningMessage("AOT: the file does not parse — fix it before parking its formulas."); }
  const { lines: parkedLines, parked, stayed } = park.park(lines, tree.nodes, rootName, generatedConcepts(doc));
  // a bare `=` line comes home above the Concept that stood beneath it:
  // one with none beneath it has nowhere to come home to, so it stays
  if (stayed && stayed.length) {
    vscode.window.showWarningMessage(`AOT: the bare '=' line${stayed.length === 1 ? ` on line ${stayed[0]} has` : `s on lines ${stayed.join(", ")} have`} no Concept beneath to come home above, so ${stayed.length === 1 ? "it stays" : "they stay"} in the file — once ${stayed.length === 1 ? "it writes a table, it parks" : "they write their tables, they park"} with the rest.`);
  }
  if (!parked.length) {
    return vscode.window.setStatusBarMessage("AOT: no derivations or constraints to park.", 3000);
  }
  await rewriteDocument(editor, parkedLines);
  // a Python value's provenance goes with it: what computed it, and when
  const entry = pySessions.get(doc.uri.toString());
  const notes = py.ran && entry && entry.hello
    ? [`Python values computed ${new Date().toISOString().slice(0, 16).replace("T", " ")} with ${pyVersions(entry.hello)}`]
    : [];
  try {
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.writeFileSync(store, park.serialise(parked, notes));
    parkCache.delete(store); // the marks read the store the moment it lands
  } catch (e) {
    return vscode.window.showErrorMessage(`AOT: could not write ${path.basename(store)} — ${e.message}`);
  }
  // the parked constraints hold from the store now, so judge the file again
  // with the store in place
  relintAll();
  const bounds = parked.filter((p) => park.isConstraintEntry(p.formula)).length;
  const derivations = parked.length - bounds;
  const counted = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const what = [derivations && counted(derivations, "derivation"), bounds && counted(bounds, "constraint")]
    .filter(Boolean).join(" and ");
  vscode.window.setStatusBarMessage(
    `AOT: ${what} parked in ${path.basename(store)} — Ctrl+Shift+\` puts them back.`, 5000);
  if (py.failed) {
    vscode.window.showWarningMessage(
      `AOT: ${py.failed} formula${py.failed === 1 ? "" : "s"} did not calculate, and parked with ${py.failed === 1 ? "its" : "their"} previous value${py.failed === 1 ? "" : "s"} — see the Problems panel.`);
  }
}

async function unparkFormulas(editor, store) {
  const doc = editor.document;
  let parked;
  try { parked = park.parse(fs.readFileSync(store, "utf8")); }
  catch (e) { return vscode.window.showErrorMessage(`AOT: could not read ${path.basename(store)} — ${e.message}`); }
  const rootName = docRootName(doc);
  let tree;
  try { tree = lint(doc.getText(), rootName); }
  catch { return vscode.window.showWarningMessage("AOT: the file does not parse — fix it before putting its formulas back."); }
  const lines = doc.getText().split(/\r?\n/);
  const { lines: back, missing } = park.unpark(lines, tree.nodes, rootName, parked);
  const beforeText = doc.getText();
  await rewriteDocument(editor, back);
  // the store is a file on disk like any other: what comes home from it that
  // never ran here is asked about before it runs
  markBroughtIn(doc, beforeText);
  // a derivation whose row was renamed or deleted while it was parked is
  // never invented back: it stays in the store, and the store stays
  try {
    parkCache.delete(store);
    if (missing.length) {
      fs.writeFileSync(store, park.serialise(parked.filter((p) => missing.includes(p.address))));
      vscode.window.showWarningMessage(
        `AOT: ${missing.length} parked ${missing.length === 1 ? "entry no longer names" : "entries no longer name"} anything in the file `
        + `(${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}) — kept in ${path.basename(store)}.`);
    } else {
      fs.unlinkSync(store);
    }
  } catch (e) {
    vscode.window.showErrorMessage(`AOT: the formulas are back, but ${path.basename(store)} could not be updated — ${e.message}`);
  }
  // the constraints are written on their declarations again, and no longer
  // held from the store as well
  relintAll();
}

function toggleFormulaPark(editor) {
  const doc = editor.document;
  if (doc.languageId !== "aot" || !doc.fileName) return;
  const store = parkPath(doc);
  return fs.existsSync(store) ? unparkFormulas(editor, store) : parkFormulas(editor, store);
}

// --- formulas -----------------------------------------------------------------
// What stands behind `=` is Python, and it calculates as a spreadsheet does:
// when a cell is left, a file saved, a CSV arrives (recalc.js says when), each
// pass running what is out of date and whatever reads it, in place, in one
// persistent Python process per document (python.js, aot_runtime.py), so a
// DataFrame one formula makes is there for the next. F9 asks for it by hand, and
// is the only trigger with aot.calculation set to manual.
//
// Running code a document carries is a trust decision, so three gates stand
// in front of it: aot.python.enabled (off until the first formula offers to turn
// it on, which no repository can do for you), VS Code's workspace
// trust, and — for the Python files in aot.files, whose top-level code runs
// the moment they are loaded — consent keyed to a hash of those files, asked
// again whenever one of them changes. The consent lives in the workspace
// state, never in a file: a repository cannot ship its own.
//
// What a run leaves behind is ordinary text: values in front of their
// derivations, a Concept's table beneath it, a picture or a long text in
// aot.files with its path as the value. Nothing here counts toward V — a
// failure is a verdict on a machine, not on the model — so every Python
// finding goes to a collection of its own.

const PY_RUNS_KEY = "aot.python.runs";
// the Python files the writer has allowed to run, each by the hash of the
// content allowed: fileKey -> sha256
const PY_APPROVED_KEY = "aot.python.approved";
// the uv projects installed, each by the digest of the pyproject.toml and
// uv.lock that were reviewed and installed: projectKey -> sha256
const UV_SYNCED_KEY = "aot.python.uvSynced";
let pySpawn = childProcess.spawn; // the tests swap in a fake runtime (and a fake uv)
// a bare command found on PATH alone, never in the folder the run starts in
// (python.resolveExecutable); the tests' fake launches whatever it is given
let pyResolve = (cmd, base) => python.resolveExecutable(cmd, { base });
const pySessions = new Map(); // uri -> { session, hello, live: Set<address>, idle, starting }
const pyStatus = new Map();   // uri -> Map<address, { state, source, ms, rows, message, … }>
const pyDims = new Map();     // uri -> [{ range, message }] values older than their derivation
let pyState = null;           // context.workspaceState, or a stand-in
let pyDiagnostics = null;     // the "aot-python" collection

const pyConfig = () => vscode.workspace.getConfiguration("aot");
const pythonEnabled = () => pyConfig().get("python.enabled", false) === true;
const workspaceTrusted = () => vscode.workspace.isTrusted === true;

function pyMemento() {
  if (pyState) return pyState;
  const store = new Map();
  pyState = { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } };
  return pyState;
}

// Each derivation's last successful run, per file: { source, run, at } by
// address — the source hash says whether it was edited since, the run hash
// whether anything it reads moved.
function runRecords(doc) {
  const all = pyMemento().get(PY_RUNS_KEY, {}) || {};
  return all[fileKey(doc.fileName || "")] || {};
}
async function saveRunRecords(doc, records) {
  const all = Object.assign({}, pyMemento().get(PY_RUNS_KEY, {}) || {});
  all[fileKey(doc.fileName || "")] = records;
  calcEpoch++; // what a bare `=` line wrote is part of what a reference reads
  await pyMemento().update(PY_RUNS_KEY, all);
}

// What each bare `=` line last wrote — address -> Concept names — from its
// run record, which outlasts the session.
function generatedConcepts(doc) {
  const out = new Map();
  for (const [address, rec] of Object.entries(runRecords(doc))) {
    if (address.startsWith("@=") && rec && Array.isArray(rec.concepts)) out.set(address, rec.concepts);
  }
  return out;
}

// The derivations of a document indexed for resolving references, with what
// each bare `=` line last wrote, so `@Sales` reads the table its Python made.
function pyHostIndex(doc, hosts) {
  let nodes = [];
  try { nodes = parsedDoc(doc).nodes; } catch { /* no nodes: nothing for a rename to follow */ }
  return python.hostIndex(hosts, generatedConcepts(doc), nodes, linesOf(doc));
}

// The constraints a file's store still holds, by the declaration they bound.
const parkedConstraintsOf = (doc, nodes) => park.parkedConstraints(nodes, docRootName(doc), parkedFormulas(doc));

// --- the repository's Python -------------------------------------------------
// A derivation reaches the file's sidecar, aot.files/<file>.py, by its names
// alone, and any other Python file of the repository by naming it as a
// module — `=finance.revenue(@Sales)` — or by path, aot.use("tools/x.py").

const sidecarPath = (doc) => path.join(aotFilesDir(doc), docRootName(doc) + ".py");

// Every Python file of the repository a derivation may reach, walked once and
// kept until a Python file is created, deleted or saved. A virtual
// environment, node_modules, bytecode and hidden folders are not the
// repository's own code, and are never offered.
const PY_SKIP_DIRS = new Set(["node_modules", "__pycache__", "site-packages"]);
const pyIndexCache = new Map(); // root key -> [absolute paths]
function pyIndex(doc) {
  const root = aotRoot(doc);
  const key = fileKey(root);
  const hit = pyIndexCache.get(key);
  if (hit) return hit;
  const files = [];
  const walk = (dir, depth) => {
    if (depth > 16 || files.length > 5000) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && e.name === "pyvenv.cfg")) return; // a virtual environment
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!e.name.startsWith(".") && !PY_SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), depth + 1);
      } else if (e.isFile() && /\.py$/i.test(e.name)) files.push(path.join(dir, e.name));
    }
  };
  walk(root, 0);
  files.sort();
  pyIndexCache.set(key, files);
  return files;
}
const forgetPyIndex = () => { pyIndexCache.clear(); calcEpoch++; };
// A path pyIndex would walk to: not under a hidden folder (.venv, .git) or
// one of the folders it skips.
const isRepoPython = (p) => !/[\\/](\.[^\\/]+|node_modules|__pycache__|site-packages)[\\/]/.test(String(p));

// A file's sha256 over its bytes — the runtime hashes the same bytes — kept
// until the file moves. (SHA-256, not SHA-1: a SHA-1 collision can be
// chosen, so a file allowed and its replacement could share one.)
const fileHashCache = new Map(); // path -> { mtimeMs, size, hash }
function fileDigest(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = fileHashCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.hash;
  let body;
  try { body = fs.readFileSync(file); } catch { return null; }
  const hash = crypto.createHash("sha256").update(body).digest("hex");
  fileHashCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, hash });
  return hash;
}

// The code a derivation's value depends on, hashed: the file's sidecar, and
// every repository file the modules and paths it names reach. A change to
// one of them makes this derivation stale, and no other. (A module those
// import in turn is not followed: run the line to take it in.)
function codeHash(doc, host, index, defs) {
  const root = aotRoot(doc), af = aotFilesDir(doc);
  const files = new Set();
  const own = sidecarPath(doc);
  if (fs.existsSync(own)) files.add(own);
  const { names, paths } = python.referencedModules(host.source);
  for (const n of names) {
    if (PY_PRELOADED.includes(n) || (defs && defs.has(n))) continue;
    for (const f of python.moduleFiles(n, index, root, af)) files.add(f);
  }
  for (const p of paths) {
    for (const base of [af, root]) {
      const f = path.resolve(base, p);
      if (fs.existsSync(f)) { files.add(f); break; }
    }
  }
  const h = crypto.createHash("sha1");
  for (const f of [...files].sort()) h.update(f + "\0" + (fileDigest(f) || "") + "\0");
  return h.digest("hex").slice(0, 16);
}

// --- allowing the repository's Python to run ---------------------------------
// A Python file runs only once its present content has been allowed. The
// runtime checks each file as it loads — the sidecar, a module a derivation
// names, one those import — and a file not allowed stops the derivation with
// the question, asked here, naming exactly that file. Allowing it records the
// hash of what was read: a change that arrives from outside (a pull, another
// tool) is asked about again, while a change saved in this editor is the
// writer's own and is allowed as it is saved. Kept in the workspace state,
// never in a file, so no repository can ship its own answer.

const approvals = () => pyMemento().get(PY_APPROVED_KEY, {}) || {};
// A copy of each allowed version, in the extension's own storage, so a file
// that changed outside the editor can be shown against what was allowed.
let pySnapshotRoot = null; // set on activation
const snapshotOf = (digest) => path.join(pySnapshotRoot || path.join(os.tmpdir(), "aot-approved"), `${digest}.py`);
async function approveFile(file, digest) {
  await pyMemento().update(PY_APPROVED_KEY, Object.assign({}, approvals(), { [fileKey(file)]: digest }));
  try {
    const body = fs.readFileSync(file);
    if (crypto.createHash("sha256").update(body).digest("hex") === digest) {
      fs.mkdirSync(path.dirname(snapshotOf(digest)), { recursive: true });
      fs.writeFileSync(snapshotOf(digest), body);
    }
  } catch { /* nothing to keep: the question simply offers the file */ }
}
const isApproved = (file, digest) => !!digest && approvals()[fileKey(file)] === digest;

// Ask about one file a formula reached. true when the writer lets it run. A file
// allowed before and changed since offers the change itself, beside what was
// allowed. Nothing stops for the answer: the values stand as they are until it comes.
async function askToRun(doc, consent) {
  const file = consent.path;
  const rel = path.relative(aotRoot(doc), file).split(path.sep).join("/");
  const before = approvals()[fileKey(file)];
  const why = before ? "has changed since you last allowed it, and not in this editor" : "has not been run here before";
  const diffable = !!before && fs.existsSync(snapshotOf(before));
  const look = diffable ? "Show Changes" : "Open File";
  const pick = await vscode.window.showWarningMessage(
    `AOT: a formula reaches ${rel}, which ${why}. Its code runs with your permissions as soon as it loads, so read it first if you did not write it.`,
    "Enable", look);
  if (pick === "Enable") {
    await approveFile(file, consent.digest);
    return true;
  }
  if (pick === "Show Changes") {
    vscode.commands.executeCommand("vscode.diff", vscode.Uri.file(snapshotOf(before)), vscode.Uri.file(file), `${rel}: as allowed ↔ as it is now`);
    vscode.window.setStatusBarMessage("AOT: nothing ran — press F9 to be asked again once you have read the change.", 6000);
  } else if (pick === "Open File" && vscode.window.showTextDocument) {
    vscode.window.showTextDocument(vscode.Uri.file(file));
  }
  return false;
}

// The same questions asked by a calculation nobody pressed a key for: once per
// thing to ask about, never in the way, and the status bar's "Formulas paused"
// asks again. An answer of yes calculates at once.
const askedAbout = new Set();
function askAboutFileOnce(doc, consent) {
  const key = `${fileKey(consent.path)}\0${consent.digest}`;
  if (askedAbout.has(key)) return;
  askedAbout.add(key);
  askToRun(doc, consent).then((yes) => { if (yes) commitCalc(doc, "enabled"); }, () => {});
}
function askAboutCodeOnce(doc, asked) {
  const key = `${fileKey(doc.fileName)}\0${asked.map((a) => a.key).sort().join()}`;
  if (askedAbout.has(key)) return;
  askedAbout.add(key);
  askToRunCode(doc, asked).then(async (yes) => {
    if (!yes) return;
    await approveCode(doc.fileName, asked.map((a) => a.key));
    commitCalc(doc, "enabled");
  }, () => {});
}

// A Python file saved in this editor: its new content is allowed when what it
// replaced was (or when it is new) — the writer's own edit is never asked
// about. The digest before the save is taken as the save begins.
const pyBeforeSave = new Map(); // fileKey -> sha256 | null (a new file)
function pyWillSave(doc) {
  const file = doc.fileName;
  pyBeforeSave.set(fileKey(file), fs.existsSync(file) ? fileDigest(file) : null);
}
async function pyDidSave(doc) {
  const file = doc.fileName;
  fileHashCache.delete(file);
  const key = fileKey(file);
  if (!pyBeforeSave.has(key)) return;
  const before = pyBeforeSave.get(key);
  pyBeforeSave.delete(key);
  if (before === null) forgetPyIndex(); // a new file: the repository has one more
  if (before === null || isApproved(file, before)) {
    const now = fileDigest(file);
    if (now) await approveFile(file, now);
  }
}

// --- allowing the Python a .aot carries ---------------------------------------
// A .aot is a program too: every derivation and every constraint's bound in
// it runs as it calculates. So the same rule the Python files follow holds for
// it, piece by piece. Each piece is known by a hash of its text:
//
//   - one written in this editor is the writer's own, and runs without a
//     question: it stands in the editor and not yet on disk, or it was on
//     neither when the file was saved here;
//   - one that arrived from outside — on disk and never run here (a pull,
//     a clone, another tool), or brought in by the editor itself from
//     somewhere else (unparking a store, folding a CSV back, reconciling a
//     peer file) — is asked about before anything runs;
//   - once allowed, or once run, a piece is the writer's for this file.
//
// The answers are kept in the workspace state, as every consent is.

const PY_CODE_KEY = "aot.python.approvedCode";
const externalCode = new Map(); // fileKey -> Set(code key): brought in from elsewhere

const codeKey = (kind, text) => crypto.createHash("sha256").update(kind + "\0" + String(text).trim()).digest("hex");

// Every piece of Python a text carries: code key -> { kind, text, line } —
// each derivation, each bound written on a declaration, and each bound the
// file's store still holds (a parked constraint is checked on every run).
function codeItemsOf(text, rootName, parkedEntries) {
  const out = new Map();
  let parsed;
  try { parsed = lint(text, rootName); } catch { return out; }
  const add = (kind, code, line) => {
    if (!String(code).trim()) return;
    const k = codeKey(kind, code);
    if (!out.has(k)) out.set(k, { kind, text: String(code).trim(), line });
  };
  try {
    for (const h of python.hostsOf(parsed.nodes, text.split(/\r?\n/), rootName)) add("derivation", h.source, h.line);
  } catch { /* an unparseable grid carries no derivation it can run */ }
  for (const n of parsed.nodes) {
    if (n.kind === KIND.ATTRIBUTE && n.constraints) for (const c of n.constraints) add("bound", c.op + c.formula, n.line);
  }
  if (parkedEntries && parkedEntries.length) {
    try {
      for (const [decl, chain] of park.parkedConstraints(parsed.nodes, rootName, parkedEntries)) {
        for (const c of chain) add("bound", c.op + c.formula, decl.line);
      }
    } catch { /* a store that names nothing holds nothing */ }
  }
  return out;
}

const approvedCodeAll = () => pyMemento().get(PY_CODE_KEY, {}) || {};
const approvedCodeOf = (file) => approvedCodeAll()[fileKey(file || "")] || {};
async function approveCode(file, keys) {
  if (!keys.length) return;
  const all = Object.assign({}, approvedCodeAll());
  const mine = Object.assign({}, all[fileKey(file)] || {});
  for (const k of keys) mine[k] = 1;
  all[fileKey(file)] = mine;
  await pyMemento().update(PY_CODE_KEY, all);
}

// The pieces of a document's Python: { own: [key], asked: [{ key, kind,
// text, line }] } — own the writer's (written here, or run here before this
// was asked), asked the ones from outside, not yet allowed.
function codeConsent(doc) {
  const rootName = docRootName(doc);
  const parked = parkedFormulas(doc);
  const now = codeItemsOf(doc.getText(), rootName, parked);
  let diskText = "";
  try { diskText = fs.readFileSync(doc.fileName, "utf8"); } catch { /* never saved */ }
  const disk = codeItemsOf(diskText, rootName, parked);
  const allowed = approvedCodeOf(doc.fileName);
  const brought = externalCode.get(fileKey(doc.fileName)) || new Set();
  // a derivation that ran here before this was asked is the writer's already
  const ran = new Set(Object.values(runRecords(doc)).map((r) => r.source));
  const own = [], asked = [];
  for (const [key, item] of now) {
    if (allowed[key]) continue;
    if (item.kind === "derivation" && ran.has(python.sourceHash(item.text))) own.push(key);
    else if (disk.has(key) || brought.has(key)) asked.push(Object.assign({ key }, item));
    else own.push(key);
  }
  return { own, asked };
}

// Whatever an edit the editor makes brings in from somewhere else: the
// pieces of Python it adds are marked as arrived, not written.
function markBroughtIn(doc, beforeText) {
  const rootName = docRootName(doc);
  const before = codeItemsOf(beforeText, rootName, null);
  const key = fileKey(doc.fileName || "");
  const set = externalCode.get(key) || new Set();
  for (const k of codeItemsOf(doc.getText(), rootName, null).keys()) if (!before.has(k)) set.add(k);
  externalCode.set(key, set);
}

// What the editor last knew a .aot's Python on disk to be: fileKey -> Set of
// code keys. Read when the document opens clean, after each save here, and
// whenever a change leaves the document clean — a reload of what another tool
// wrote, which is no writing of this editor's.
const diskCode = new Map();
function rememberDiskCode(doc) {
  if (!doc || !doc.fileName || doc.languageId !== "aot") return;
  try { diskCode.set(fileKey(doc.fileName), new Set(codeItemsOf(doc.getText(), docRootName(doc), parkedFormulas(doc)).keys())); } catch { /* a file that does not parse holds nothing */ }
}

// A save the will-save step never saw. VS Code gives every will-save listener
// a shared time budget and stops calling one that runs over it a few times, for
// the rest of the session — and then a formula written here and saved before
// any calculation allowed it would reach the disk unallowed, and be asked
// about as though it came from outside (picked from the '@' list and saved
// with the cursor still in its cell, say). So the save itself decides: what is
// new since the file last stood on disk, and not brought in by the editor from
// elsewhere, was written here. A file the editor knew nothing of is asked about
// as ever.
function approveSavedHere(doc) {
  const known = diskCode.get(fileKey(doc.fileName || ""));
  if (!known) return;
  const brought = externalCode.get(fileKey(doc.fileName)) || new Set();
  let now;
  try { now = codeItemsOf(doc.getText(), docRootName(doc), parkedFormulas(doc)); } catch { return; }
  const own = [...now.keys()].filter((k) => !known.has(k) && !brought.has(k));
  if (own.length) approveCode(doc.fileName, own);
}

// A .aot about to be saved here: what the writer wrote since the last save
// — in the editor, not on disk, not brought in — is theirs. Taken as the save
// begins, before any edit the save itself makes (a reconcile) is applied.
function aotWillSave(doc) {
  if (!doc.fileName) return;
  try {
    const { own } = codeConsent(doc);
    if (own.length) approveCode(doc.fileName, own);
  } catch { /* a file that does not parse holds nothing to allow */ }
  // which Concepts the file speaks for as it stands on disk, for the save to
  // tell which of them it has stopped speaking for (syncAotToCsv)
  const facts = mirrorFactsOf(doc.fileName);
  if (facts) ownedBeforeSave.set(fileKey(doc.fileName), facts.grids.map((g) => g.name));
}
const ownedBeforeSave = new Map(); // fileKey -> [Concept names]

// Ask about the pieces of a .aot's Python that came from outside. true when the
// writer lets them run. Nothing stops for the answer: the values stand as they
// are until it comes.
async function askToRunCode(doc, asked) {
  const rel = relToRepo(doc, doc.fileName);
  const n = (kind) => asked.filter((a) => a.kind === kind).length;
  const parts = [];
  if (n("derivation")) parts.push(`${n("derivation")} formula${n("derivation") === 1 ? "" : "s"}`);
  if (n("bound")) parts.push(`${n("bound")} constraint${n("bound") === 1 ? "" : "s"}`);
  const first = asked.slice(0, 3).map((a) => `line ${a.line}: ${a.kind === "derivation" ? "=" : ""}${a.text.length > 60 ? a.text.slice(0, 57) + "…" : a.text}`).join("; ");
  const pick = await vscode.window.showWarningMessage(
    `AOT: ${parts.join(" and ")} in ${rel} came from outside this editor — ${first}${asked.length > 3 ? "; …" : ""}. They run with your permissions, so read them first if you did not write them.`,
    "Enable", "Show Them");
  if (pick === "Enable") return true;
  if (pick === "Show Them") {
    try {
      const listing = asked.map((a) => `# line ${a.line} (${a.kind})\n${a.kind === "derivation" ? "=" : ""}${a.text}\n`).join("\n");
      const shown = await vscode.workspace.openTextDocument({ content: listing, language: "python" });
      if (vscode.window.showTextDocument) await vscode.window.showTextDocument(shown, { preview: true });
      vscode.window.setStatusBarMessage("AOT: nothing ran — press F9 to be asked again once you have read them.", 6000);
    } catch { /* nowhere to show them */ }
  }
  return false;
}

// The functions a Python file defines, read off its text — nothing is run
// to learn them: name -> { line (0-based), signature, doc }.
function sidecarDefs(doc) {
  return fileDefs(sidecarPath(doc));
}
// read again only when the file moves: the underlines ask on every redraw
const defsCache = new Map(); // path -> { mtimeMs, size, defs }
function fileDefs(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { defsCache.delete(file); return new Map(); }
  const seen = defsCache.get(file);
  if (seen && seen.mtimeMs === stat.mtimeMs && seen.size === stat.size) return seen.defs;
  const defs = readDefs(file);
  defsCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, defs });
  return defs;
}
function readDefs(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return new Map(); }
  const out = new Map();
  const lines = text.split(/\r?\n/);
  lines.forEach((l, i) => {
    const m = /^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(l);
    if (!m) return;
    let docText = "";
    const first = (lines[i + 1] || "").trim();
    const q = /^[rRuU]?("""|''')/.exec(first);
    if (q) {
      const fence = q[1];
      const body = [first.slice(q[0].length)];
      let j = i + 1;
      while (!body[body.length - 1].includes(fence) && j + 1 < lines.length) body.push(lines[++j].trim());
      docText = body.join("\n").split(fence)[0].trim();
    }
    out.set(m[1], { line: i, signature: `${m[1]}(${m[2].trim()})`, doc: docText });
  });
  return out;
}

// The names a Python file takes from other modules with `from x import a,
// b as c` — name -> { module, name } — read off its text, so a derivation
// calling `load()` that the sidecar imports from helpers.py reaches helpers.py.
function fileImports(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return new Map(); }
  const out = new Map();
  for (const m of text.matchAll(/^from\s+([\w.]+)\s+import\s+\(?([^()#\r\n]+)\)?/gm)) {
    for (const part of m[2].split(",")) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (/^[A-Za-z_]\w*$/.test(name || "")) out.set((alias || name).trim(), { module: m[1], name });
    }
  }
  return out;
}

// Where a call in a derivation is defined: { file, def } — the sidecar's
// own function, one it imports, a repository module's, or the file an
// aot.use names — or null for anything else (the standard library, an
// installed package, a builtin), which has no file here to open.
function resolveCall(doc, call) {
  let file = null, name = call.name;
  if (call.used) file = usedFileOf(doc, call.used);
  else if (call.module) file = moduleFileOf(doc, call.module);
  else {
    const side = sidecarPath(doc);
    if (fileDefs(side).has(name)) file = side;
    else {
      const imported = fileImports(side).get(name);
      if (imported) { file = moduleFileOf(doc, imported.module); name = imported.name; }
    }
  }
  if (!file) return null;
  const def = fileDefs(file).get(name);
  return def ? { file, def } : null;
}

// Every call in the document's derivations that reaches a Python file of the
// repository: the callee's span and where its `def` is. Underlined, and a
// link — Ctrl+click opens the file at the function.
function pythonCallLinks(doc) {
  if (doc.languageId !== "aot") return [];
  const out = [];
  for (const h of pythonHostsIn(doc)) {
    if (h.line - 1 >= doc.lineCount) continue;
    const raw = doc.lineAt(h.line - 1).text;
    const at = raw.indexOf(h.source, h.startCol);
    if (at === -1) continue;
    for (const call of python.callSites(h.source)) {
      const target = resolveCall(doc, call);
      if (!target) continue;
      out.push({
        range: new vscode.Range(h.line - 1, at + call.start, h.line - 1, at + call.start + call.length),
        file: target.file, def: target.def,
      });
    }
  }
  return out;
}

const SIDECAR_HEADER = (root) => [
  `"""Python for ${root}.aot — the functions its \`=\` derivations call.`,
  "",
  `Every public name here can be called from a derivation in ${root}.aot, and`,
  "pd, np, plt, math, date, datetime, … and `aot` are available without being",
  "imported. Top-level code runs the moment this file is loaded, so keep it to",
  "definitions. The editor asks before running this file, and again after it",
  "changes.",
  '"""',
  "",
].join("\n");

// A Python file the editor itself wrote at the writer's asking — a stub, a
// moved expression — is allowed as written, so the writer is never asked to
// approve their own click. Only when what it replaced was allowed (or it is
// new): a file still unapproved stays so.
async function reconsentAfterWrite(file, before) {
  fileHashCache.delete(file);
  if (before === null) forgetPyIndex();
  if (before !== null && !isApproved(file, before)) return;
  const now = fileDigest(file);
  if (now) await approveFile(file, now);
}

// --- the gates --------------------------------------------------------------

// true when this document's formulas may run now; otherwise why not — "off" or
// "untrusted". `quiet` skips the explanations (the park key parks regardless).
// A calculation nobody pressed a key for (`auto`) offers to turn formulas on once
// and says nothing of an untrusted workspace, which is a choice already made. The
// files a run reaches are asked about as it reaches them (askToRun).
let offeredFormulas = false;
function offerFormulas() {
  const answer = vscode.window.showInformationMessage(
    "AOT: formulas are off. A formula is Python and runs with your permissions.", "Turn on formulas", "Not now");
  if (!answer || !answer.then) return;
  answer.then((pick) => {
    if (pick === "Turn on formulas") pyConfig().update("python.enabled", true, vscode.ConfigurationTarget.Global);
  }, () => {});
}
async function pythonGate(doc, opts) {
  const { quiet, auto } = opts || {};
  if (!pythonEnabled()) {
    if (!quiet && (!auto || !offeredFormulas)) {
      offeredFormulas = true;
      offerFormulas();
    }
    return "off";
  }
  if (!workspaceTrusted()) {
    if (!quiet && !auto) {
      const pick = await vscode.window.showWarningMessage(
        "AOT: this workspace is not trusted, so the formulas its files carry do not run.", "Manage Workspace Trust");
      if (pick) vscode.commands.executeCommand("workbench.trust.manage");
    }
    return "untrusted";
  }
  return true;
}

// Formulas need a Python on the machine. Said once when nobody asked; a key
// pressed always gets an answer.
let saidNoPython = false;
function sayNoPython(doc, message, auto) {
  if (auto && saidNoPython) return;
  saidNoPython = true;
  const missing = /was not found/.test(message);
  const answer = vscode.window.showErrorMessage(`AOT: ${message}`, ...(missing ? ["Get Python", "Set Up with uv"] : []));
  if (!missing || !answer || !answer.then) return;
  answer.then((pick) => {
    if (pick === "Get Python" && vscode.env && vscode.env.openExternal) vscode.env.openExternal(vscode.Uri.parse("https://www.python.org/downloads/"));
    else if (pick === "Set Up with uv") vscode.commands.executeCommand("aot.setUpPython");
  }, () => {});
}

// What the status bar says of the active document's formulas: nothing while all
// is well, how far along after half a second of working, and that they are waiting
// when they are. A click stops a run, or asks again what they are waiting for.
let calcStatus = null;
let checkStatus = null;
const verdicts = new Map();   // uri -> the violations last published (V)
const calcCounts = new Map(); // uri -> { failed, flagged, uncalculated }
const pyReplaced = new Map(); // uri -> Map(address -> { wrote, message })
const STATUS_AFTER_MS = 500;
function setCalcStatus(doc, state) {
  if (!calcStatus) return;
  const active = vscode.window.activeTextEditor;
  if (!active || active.document !== doc) return;
  if (state === "off" || state === "paused") {
    calcStatus.text = state === "off" ? "$(circle-slash) Formulas off" : "$(warning) Formulas paused";
    calcStatus.tooltip = state === "off" ? "Click to turn formulas on" : "Formulas from outside this editor are waiting. Click to look at them.";
    calcStatus.command = "aot.recomputeFormulas";
    calcStatus.show();
  } else calcStatus.hide();
}
// Starts the clock on a pass of `total` formulas; call with how many are done,
// and with null when it ends.
function startCalcProgress(doc, total) {
  let done = 0;
  let shown = false;
  const paint = () => {
    const active = vscode.window.activeTextEditor;
    if (!calcStatus || !active || active.document !== doc) return;
    shown = true;
    calcStatus.text = `$(sync~spin) Calculating ${done}/${total}`;
    calcStatus.tooltip = "Click to stop";
    calcStatus.command = "aot.stopCalculating";
    calcStatus.show();
  };
  const timer = setTimeout(paint, STATUS_AFTER_MS);
  if (timer.unref) timer.unref();
  return (n) => {
    if (n === null) {
      clearTimeout(timer);
      if (shown && calcStatus) calcStatus.hide();
      return;
    }
    done = n;
    if (shown) paint();
  };
}
function stopCalculating() {
  const editor = vscode.window.activeTextEditor;
  const entry = editor && pySessions.get(editor.document.uri.toString());
  if (!entry) return;
  entry.stopping = true;
  pyStop(editor.document.uri.toString(), "stopped");
}

// --- when a file calculates ----------------------------------------------------
// recalc.js says when; this is what it is told, and what a pass is for it. A
// file with no formulas costs nothing here. With aot.calculation set to manual,
// only F9 calculates.
const calcSchedulers = new Map(); // uri -> { scheduler, doc }
const calcManual = () => pyConfig().get("calculation", "automatic") === "manual";
function schedulerOf(doc) {
  const key = doc.uri.toString();
  if (!calcSchedulers.has(key)) {
    const scheduler = recalc.createScheduler({
      run: (reasons, isCancelled) => runPython(doc, { mode: "auto", reasons, isCancelled }),
    });
    calcSchedulers.set(key, { scheduler, doc });
  }
  return calcSchedulers.get(key).scheduler;
}
function commitCalc(doc, reason) {
  if (doc.languageId !== "aot" || !doc.fileName || !isRealDoc(doc) || calcManual() || !pythonWorkIn(doc)) return;
  schedulerOf(doc).commit(reason);
}
// Every other document on screen that has formulas, after one it may read from
// was saved or the settings changed.
function commitVisible(reason, except) {
  const seen = new Set();
  for (const e of vscode.window.visibleTextEditors || []) {
    if (e.document === except || seen.has(e.document)) continue;
    seen.add(e.document);
    commitCalc(e.document, reason);
  }
}
// A text change: typing waits for the cursor to leave its cell, and anything
// else commits. An undo commits too, and writes nothing unless a formula now
// says something different, so the redo it leaves stays good. The extension's own
// results set nothing off.
function trackCalc(event) {
  const doc = event.document;
  if (doc.languageId !== "aot" || !isRealDoc(doc) || !event.contentChanges.length || ownEdits > 0 || calcManual()) return;
  // from the text alone: a pass says for itself whether there is work in it,
  // and a keystroke is not the moment to read every formula to find out
  if (!mayCalculate(doc)) return;
  const reasons = vscode.TextDocumentChangeReason;
  const undone = !!reasons && (event.reason === reasons.Undo || event.reason === reasons.Redo);
  const active = vscode.window.activeTextEditor;
  if (!undone && active && active.document === doc && recalc.isTyping(event.contentChanges)) {
    schedulerOf(doc).typed(event.contentChanges.map((c) => cellAtPosition(doc, c.range.start)));
    return;
  }
  schedulerOf(doc).commit(undone ? "undo" : "edit");
}
// Whatever waits for a cursor to leave, when the writer has left altogether.
function commitWaiting(except) {
  for (const { scheduler, doc } of calcSchedulers.values()) {
    if (doc !== except && scheduler.isWaiting) scheduler.commit("left");
  }
}

// --- the interpreter ----------------------------------------------------------
// Which Python a document's derivations run in (aot.python.manager):
//   "auto"    aot.python.path when it is set, else the uv environment when
//             there is one, else `python` on PATH
//   "uv"      the uv environment only (AOT: Set Up Python Environment)
//   "python"  aot.python.path, else `python` on PATH
// Both paths are user settings only, so no repository can choose the
// program that runs.

const relToRepo = (doc, p) => path.relative(aotRoot(doc), p).split(path.sep).join("/") || ".";

// { exe, project } — project is the uv project when the interpreter is its
// environment's. Throws when "uv" is asked for and there is none yet.
function pythonCommand(doc) {
  const cfg = pyConfig();
  const manager = cfg.get("python.manager", "auto");
  const explicit = String(cfg.get("python.path", "") || "").trim();
  // no path set: the names PATH is searched for, in order — `python3` first
  // off Windows, since Debian, Ubuntu and WSL ship no bare `python`
  const onPath = () => {
    const names = python.defaultPythons(process.platform);
    return { exe: names[0], names, project: null };
  };
  if (manager === "python" || (manager !== "uv" && explicit)) return explicit ? { exe: explicit, project: null } : onPath();
  const project = uvenv.projectDir(aotRoot(doc), aotFilesDir(doc), fs.existsSync);
  // an environment is used only as it was set up here: a .venv a repository
  // arrived with — or one changed since — could hold a python of anyone's
  const exe = project && uvenv.venvPython(project, process.platform);
  const record = project && uvRecord(project);
  const ours = !!(exe && record && record.exe && fs.existsSync(exe) && fileDigest(exe) === record.exe);
  if (ours) return { exe, project };
  if (manager === "uv" || (record && fs.existsSync(exe || ""))) {
    throw new Error(!project ? "there is no uv environment here yet — run AOT: Set Up Python Environment"
      : record ? `the Python in ${relToRepo(doc, project)}/${path.basename(uvenv.venvDir(project, process.platform))} changed since it was set up here — run AOT: Set Up Python Environment to look at it again`
        : `the uv environment in ${relToRepo(doc, project)} was not set up here — run AOT: Set Up Python Environment`);
  }
  return onPath();
}

// --- setting up the environment with uv ---------------------------------------
// AOT: Set Up Python Environment. uv resolves the project into uv.lock, the
// writer is shown what the lock would install — every package, and anything
// from outside PyPI — and only then does `uv sync --locked --no-build`
// install exactly that, from built wheels alone, so nothing is compiled or
// run to install it. The digest of what was reviewed is kept (workspace
// state, as every consent is), so an unchanged project installs without
// asking again, and one changed by a pull asks first.

const uvPath = () => String(pyConfig().get("uv.path", "") || "").trim() || "uv";
let pyOutputChannel = null;
function pyOutput() {
  if (!pyOutputChannel && vscode.window.createOutputChannel) pyOutputChannel = vscode.window.createOutputChannel("AOT Python");
  return pyOutputChannel || { append() {}, appendLine() {}, show() {} };
}
const readText = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const uvDigestOf = (project) =>
  uvenv.projectDigest(readText(path.join(project, "pyproject.toml")), readText(path.join(project, "uv.lock")));
const uvSynced = () => pyMemento().get(UV_SYNCED_KEY, {}) || {};
// what was installed here for a project: { digest, exe } — the project as
// reviewed, and its environment's interpreter as uv made it
const uvRecord = (project) => uvSynced()[fileKey(project)] || null;

// One uv command, logged to the AOT Python output. `environment` (optional)
// is the folder the project's environment lives in, this OS's own.
function uv(args, cwd, environment) {
  const out = pyOutput();
  out.appendLine(`> uv ${args.join(" ")}`);
  const exe = pyResolve(uvPath(), cwd);
  if (!exe) return Promise.resolve({ code: null, stdout: "", stderr: "", missing: true });
  return uvenv.runUv(pySpawn, exe, args, { cwd, environment, onOutput: (s) => out.append(s) });
}

// { ok, project?, message } — the setup, start to finish. Asks what a new
// project should hold, and before anything is installed.
async function setUpPython() {
  const editor = vscode.window.activeTextEditor;
  const doc = editor && editor.document;
  if (!doc || doc.languageId !== "aot" || !doc.fileName) {
    vscode.window.showInformationMessage("AOT: open an .aot file to set up the Python its derivations run in.");
    return { ok: false, message: "no .aot file" };
  }
  if (!workspaceTrusted()) {
    vscode.window.showWarningMessage("AOT: this workspace is not trusted, so nothing is installed for it.");
    return { ok: false, message: "untrusted" };
  }
  const version = await uv(["--version"], aotRoot(doc));
  if (version.code !== 0) {
    const pick = await vscode.window.showErrorMessage(version.missing
      ? `AOT: '${uvPath()}' was not found. Install uv — https://docs.astral.sh/uv/ — or set aot.uv.path to it.`
      : `AOT: uv did not start — ${uvenv.lastWords(version)}`, "Install uv");
    if (pick === "Install uv" && vscode.env && vscode.env.openExternal) vscode.env.openExternal(vscode.Uri.parse("https://docs.astral.sh/uv/getting-started/installation/"));
    return { ok: false, message: "no uv" };
  }

  // the project: the one there is, or a new one in aot.files holding the
  // libraries the writer picks
  let project = uvenv.projectDir(aotRoot(doc), aotFilesDir(doc), fs.existsSync);
  if (!project) {
    const picked = vscode.window.showQuickPick
      ? await vscode.window.showQuickPick(
        uvenv.LIBRARIES.map((l) => ({ label: l.name, description: l.why, picked: !!l.picked })),
        { canPickMany: true, title: "AOT: Python libraries for this repository", placeHolder: "Written to aot.files/pyproject.toml — add more there later" })
      : uvenv.LIBRARIES.filter((l) => l.picked).map((l) => ({ label: l.name }));
    if (!picked) return { ok: false, message: "cancelled" };
    project = aotFilesDir(doc);
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "pyproject.toml"), uvenv.pyprojectText(picked.map((p) => p.label)));
  }
  const rel = relToRepo(doc, project);
  const fail = (what, r) => {
    const message = `${what} — ${uvenv.lastWords(r)}`;
    vscode.window.showErrorMessage(`AOT: ${message}`, "Show Output").then((p) => { if (p) pyOutput().show(); });
    return { ok: false, project, message };
  };

  // the lock: made, or brought up to the project, from built wheels alone
  const check = await uv(["lock", "--project", project, "--check"], project);
  if (check.code !== 0) {
    const locked = await uv(["lock", "--project", project, "--no-build"], project);
    if (locked.code !== 0) return fail(`uv could not resolve ${rel}/pyproject.toml`, locked);
  }

  // the review: what would be installed, unless it is exactly what was
  // installed before
  const digest = uvDigestOf(project);
  // this OS's own environment: a repository opened from Windows and from
  // WSL keeps one of each, and neither setup touches the other's
  const venvDir = uvenv.venvDir(project, process.platform);
  const venvName = path.basename(venvDir);
  const venv = uvenv.venvPython(project, process.platform);
  const key = fileKey(project);
  const record = uvRecord(project);
  // a .venv that was not set up here — or whose interpreter changed since —
  // is not trusted to hold what it says, and is made again rather than
  // taken over
  const foreign = fs.existsSync(venvDir)
    && (!record || (fs.existsSync(venv) && fileDigest(venv) !== record.exe));
  if (!record || foreign || record.digest !== digest || !fs.existsSync(venv)) {
    const review = uvenv.lockReview(uvenv.parseLock(readText(path.join(project, "uv.lock"))));
    const shown = review.packages.slice(0, 12).join(", ") + (review.count > 12 ? `, and ${review.count - 12} more` : "");
    const outside = review.outside.length
      ? ` ${review.outside.length} of them come from outside PyPI — ${review.outside.map((o) => `${o.name} (${o.from})`).join("; ")} — read those before you install.`
      : "";
    const before = record && record.digest !== digest ? `${rel}/pyproject.toml or uv.lock has changed since it was last installed here. ` : "";
    const replaced = foreign ? ` The .venv already in ${rel} was not set up here${record ? " as it is now" : ""}, so it is replaced.` : "";
    const pick = await vscode.window.showWarningMessage(
      `AOT: install ${review.count} Python package${review.count === 1 ? "" : "s"} into ${rel}/${venvName}? ${before}${shown}.${outside}${replaced} Only built wheels are installed, so nothing is compiled or run to install them — but every installed package runs whenever the derivations' Python starts.`,
      { modal: true }, "Install", "Open uv.lock");
    if (pick === "Open uv.lock" && vscode.window.showTextDocument) vscode.window.showTextDocument(vscode.Uri.file(path.join(project, "uv.lock")));
    if (pick !== "Install") return { ok: false, project, message: "not installed" };
    if (foreign) fs.rmSync(venvDir, { recursive: true, force: true });
  }

  // exactly what the lock says, and nothing that has to be built — compiled
  // to bytecode as it installs: the runtime runs with -B and never writes a
  // .pyc, so without them every session would compile pandas from source
  // (40 s and more) before its first derivation could run
  const synced = await uv(["sync", "--project", project, "--locked", "--no-build", "--no-install-project", "--compile-bytecode"], project, venvDir);
  if (synced.code !== 0) return fail(`uv could not install ${rel}/uv.lock`, synced);
  // uv keeps an environment it makes out of git itself; one it did not
  // mark is marked here, so no platform's environment is ever committed
  try {
    if (fs.existsSync(venvDir) && !fs.existsSync(path.join(venvDir, ".gitignore"))) fs.writeFileSync(path.join(venvDir, ".gitignore"), "*\n");
  } catch { /* an unwritable folder is uv's to explain */ }
  fileHashCache.delete(venv);
  await pyMemento().update(UV_SYNCED_KEY, Object.assign({}, uvSynced(), { [key]: { digest, exe: fileDigest(venv) } }));
  // every session starts again, in the environment as it is now
  for (const k of [...pySessions.keys()]) pyStop(k, "the environment changed");
  forgetPyIndex();
  const message = `Python environment ready — ${rel}/${venvName}${fs.existsSync(venv) ? "" : " (its interpreter was not found where uv puts it)"}`;
  vscode.window.setStatusBarMessage(`AOT: ${message}`, 6000);
  return { ok: true, project, message };
}

// The uv project's lock changed since it was installed (a pull, a hand
// edit): the run goes on in the environment as it is, and says so, once.
const uvDriftSaid = new Set();
function uvDrift(doc, cmd) {
  if (!cmd || !cmd.project) return;
  const key = fileKey(cmd.project);
  const installed = uvRecord(cmd.project);
  if (!installed || installed.digest === uvDigestOf(cmd.project) || uvDriftSaid.has(key)) return;
  uvDriftSaid.add(key);
  vscode.window.showWarningMessage(
    `AOT: ${relToRepo(doc, cmd.project)}/pyproject.toml or uv.lock changed since the environment was set up — the derivations run with the packages as they were installed.`,
    "Set Up Python Environment").then((p) => { if (p) vscode.commands.executeCommand("aot.setUpPython"); });
}

// --- the session ------------------------------------------------------------

// What the derivations' Python is held to (user settings only): the
// runtime installs it at hello, once.
const pyGuards = () => {
  const cfg = pyConfig();
  const mb = Number(cfg.get("python.maxMemoryMb", 4096));
  return {
    memoryMb: Number.isFinite(mb) && mb > 0 ? Math.round(mb) : 0,
    subprocess: cfg.get("python.allowSubprocess", false) === true,
    network: cfg.get("python.allowNetwork", true) !== false,
    credentials: cfg.get("python.protectCredentials", true) !== false,
  };
};

function pySession(doc) {
  const key = doc.uri.toString();
  const hit = pySessions.get(key);
  if (hit && hit.session.alive) return hit;
  const cfg = pyConfig();
  let cwd = aotFilesDir(doc);
  if (!fs.existsSync(cwd)) cwd = aotRoot(doc);
  const cmd = pythonCommand(doc);
  const names = cmd.names || [cmd.exe];
  let exe = null;
  for (const name of names) if (!exe) exe = pyResolve(name, aotRoot(doc));
  if (!exe) throw new Error(python.spawnMessage({ code: "ENOENT" }, names.join("' or '")));
  const guards = pyGuards();
  // the credentials the editor's own environment carries are not handed on
  const scrubbed = guards.credentials ? python.scrubbedEnv(process.env) : { env: undefined, withheld: [] };
  const session = new python.Session(pySpawn, {
    python: exe,
    // a uv environment is the project's own, so Python is started isolated
    // from anything outside it: no PYTHON* variables, no user site-packages,
    // no current directory on the path
    isolated: !!cmd.project,
    runtime: path.join(__dirname, "aot_runtime.py"),
    cwd,
    env: scrubbed.env,
    timeoutMs: cfg.get("python.timeoutMs", 15000),
    maxResultBytes: cfg.get("python.maxResultBytes", 8000000),
  });
  const entry = { session, hello: null, live: new Set(), idle: null, starting: null, cmd, withheld: scrubbed.withheld };
  session.onExit = () => entry.live.clear();
  pySessions.set(key, entry);
  session.start();
  // the guards go in with the first request, before any code of the
  // repository's can run, and hold for the life of the process
  entry.starting = session.request({ op: "hello", guards }, 30000).then((h) => {
    if (h.protocol !== python.PROTOCOL) {
      throw new Error(`the Python runtime speaks protocol ${h.protocol} and the editor ${python.PROTOCOL} — reinstall the extension`);
    }
    entry.hello = h;
    return h;
  });
  entry.starting.catch(() => {});
  return entry;
}

// an idle session goes after aot.python.idleTimeoutMs; the next run starts afresh
function pyTouch(doc, entry) {
  clearTimeout(entry.idle);
  const ms = pyConfig().get("python.idleTimeoutMs", 300000);
  entry.idle = setTimeout(() => {
    // a file on screen keeps what it has computed: its next calculation should
    // not have to compute it all again
    if ((vscode.window.visibleTextEditors || []).some((e) => e.document === doc)) pyTouch(doc, entry);
    else pyStop(doc.uri.toString(), "idle");
  }, ms);
  if (entry.idle.unref) entry.idle.unref();
}

function pyStop(key, reason) {
  const entry = pySessions.get(key);
  if (!entry) return;
  clearTimeout(entry.idle);
  pySessions.delete(key);
  entry.session.kill(reason || "stopped");
}

// Start the interpreter and import pandas and numpy before the first run
// needs them. The sidecar is never loaded here, so no code the repository
// carries runs before it is asked to.
function pythonWarm(doc, hosts) {
  if (!hosts.length || !isRealDoc(doc) || !pythonEnabled() || !workspaceTrusted()) return;
  const key = doc.uri.toString();
  if (pySessions.has(key)) return;
  let entry;
  try { entry = pySession(doc); } catch { pySessions.delete(key); return; }
  entry.starting
    .then(() => entry.session.request({ op: "warm" }, 60000))
    .then(() => pyTouch(doc, entry))
    .catch(() => pyStop(key, "warm-up failed"));
}

const pyTree = python.treeOf;

function statusOf(doc) {
  const key = doc.uri.toString();
  if (!pyStatus.has(key)) pyStatus.set(key, new Map());
  return pyStatus.get(key);
}

const pyVersions = (hello) => {
  if (!hello) return "";
  const libs = Object.entries(hello.libraries || {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`);
  return [`python ${hello.python}`, ...libs.filter((l) => /^(pandas|numpy|matplotlib)\b/.test(l))].join(" · ");
};

// Read once for each version of the text (once): a keystroke asks from several
// places, and a calculation asks again when it plans, checks and reports.
function pythonHostsIn(doc) {
  return once(doc, "hosts", () => {
    try {
      const { nodes } = parsedDoc(doc);
      return python.hostsOf(nodes, linesOf(doc), docRootName(doc));
    } catch { return []; }
  }, calcStamp());
}

// The values a constraint holds, each with its chain — parked bounds too.
function constraintChecksIn(doc) {
  const store = parkedFormulas(doc); // a store that changed on disk is a new answer
  return once(doc, "checks", () => {
    try {
      const { nodes } = parsedDoc(doc);
      const parked = park.parkedConstraints(nodes, docRootName(doc), store);
      return python.constraintChecks(nodes, linesOf(doc), parked);
    } catch { return []; }
  }, calcStamp());
}

// Whether a document holds anything for Python to do: a derivation to run,
// or a constraint to check.
const pythonWorkIn = (doc) => pythonHostsIn(doc).length > 0 || constraintChecksIn(doc).length > 0;

// Whether it could: said from the text alone, for the question a keystroke
// asks. A formula opens with '=', and a rule with '=', '<' or '>'; a parked
// file keeps its rules in its store.
const mayCalculate = (doc) => once(doc, "mayCalculate", () => /[=<>]/.test(doc.getText()) || parkedFormulas(doc).length > 0);

// --- the calculation ----------------------------------------------------------

// Bumped when something a calculation rests on, other than the text, has moved:
// what a run recorded, a Python file, the parked store, a setting. What was read
// once for a version of the text is then read again.
let calcEpoch = 0;
const calcStamp = () => `${indexGeneration}|${calcEpoch}|${units.unitsGeneration()}`;

// Every calculation of a document, in the text as it stands.
function calcHostsOf(doc) {
  const store = parkedFormulas(doc);
  return once(doc, "calcHosts", () => {
    const { nodes } = parsedDoc(doc);
    return python.calcHosts(nodes, linesOf(doc), docRootName(doc), park.parkedConstraints(nodes, docRootName(doc), store));
  }, calcStamp());
}

// What a pass and the findings both need to know of a document's formulas: every
// calculation, what each reads, the order they run in, and each one's run hash.
// What the text alone decides is worked out once for a version of it; the Python
// files a formula names are asked about each time, so one changed on disk is
// seen whether or not anything said so.
function calcPlan(doc) {
  const base = once(doc, "plan", () => {
    const rootName = docRootName(doc);
    const { root, nodes } = parsedDoc(doc);
    const lines = linesOf(doc);
    const hosts = calcHostsOf(doc);
    let registry;
    try { registry = formulaRegistry(doc); } catch { registry = undefined; }
    const ctx = { lines, registry, rootName, index: pyHostIndex(doc, hosts) };
    const byAddress = new Map(hosts.map((h) => [h.address, h]));
    const resolved = new Map(hosts.map((h) => {
      try { return [h.address, python.resolveHost(h, ctx)]; }
      catch (e) { return [h.address, { code: "", targets: [], deps: [], errors: [e.message], spans: [] }]; }
    }));
    const depsOf = (a) => (resolved.get(a) || { deps: [] }).deps;
    const { order, cycles } = python.orderDerivations(hosts, depsOf);
    return { rootName, root, nodes, lines, hosts, ctx, byAddress, resolved, depsOf, order, cycles };
  }, calcStamp());
  // one reading of the code for each formula as written: a column of five
  // thousand cells with one definition names the same files five thousand times
  const index = pyIndex(doc);
  const defs = sidecarDefs(doc);
  const codeOf = new Map();
  for (const h of base.hosts) if (!codeOf.has(h.source)) codeOf.set(h.source, codeHash(doc, h, index, defs));
  const runHashes = once(doc, "runHashes", () => {
    const hashes = new Map();
    for (const a of base.order) {
      const h = base.byAddress.get(a);
      hashes.set(a, python.hostHash(h, base.resolved.get(a), codeOf.get(h.source), hashes));
    }
    return hashes;
  }, `${calcStamp()}|${[...codeOf.values()].join()}`);
  return Object.assign({}, base, { runHashes });
}

// The value a formula last wrote, as a reader reads it, so that a hand changing
// it is noticed: a value in front of a formula is the formula's.
const writtenByHand = (h, rec) => (h.kind === "value" || h.kind === "cell")
  && rec.wrote !== undefined && table.readValue(String(h.value || "")).trim() !== rec.wrote;

// Whether a calculation is out of date. A formula that failed is not, until what
// it reads or says changes: running it again would only fail again, and a slow
// one would hold everything behind it each time.
function outOfDate(h, rec, hash) {
  if (!rec) return true;
  if (rec.failed !== undefined) return rec.failed !== hash;
  return rec.run !== hash || writtenByHand(h, rec);
}

// The cell a position stands in, as recalc goes by it: the column on a table's
// row, -1 on any other line.
function cellAtPosition(doc, pos) {
  if (pos.line >= doc.lineCount) return { line: pos.line, cell: -1 };
  const text = doc.lineAt(pos.line).text;
  return { line: pos.line, cell: rowAt(doc, pos.line) ? table.colAt(text, pos.character) : -1 };
}
function cursorsOf(editor) {
  const all = editor.selections && editor.selections.length ? editor.selections : editor.selection ? [editor.selection] : [];
  return all.map((s) => cellAtPosition(editor.document, s.active));
}
// The visible editor a document stands in, if any.
const editorOf = (doc) => (vscode.window.visibleTextEditors || []).find((e) => e.document === doc) || null;

const BATCH = 64; // formulas sent at once; a new edit is noticed between batches
const FLUSH_MS = 250; // how often a long pass shows what it has so far

// One pass over a document, from an editor or from the document alone. opts.mode:
//   "auto"   what is out of date, and asks nothing that would stop the writer
//   "now"    F9: that, every formula that reads nothing in the file (a date, a
//            random number, a file it loads), and any that failed
//   "all"    every formula (the park key)
//   "fresh"  a new session first, then every formula (Ctrl+Alt+F9)
// Answers { ran, failed, broken, defined, blocked?, cancelled? }.
async function runPython(target, opts) {
  opts = opts || {};
  const doc = target.document || target;
  const editor = target.document ? target : editorOf(doc);
  if (doc.languageId !== "aot" || !doc.fileName || !isRealDoc(doc)) return { ran: 0, failed: 0 };
  refreshUnits(doc);
  const auto = opts.mode === "auto";
  const quietly = auto || opts.quiet;
  if (!pythonWorkIn(doc)) {
    if (!quietly) vscode.window.setStatusBarMessage("AOT: no formulas in this file.", 3000);
    return { ran: 0, failed: 0 };
  }
  const gate = await pythonGate(doc, { quiet: opts.quiet, auto });
  if (gate !== true) {
    setCalcStatus(doc, gate);
    return { ran: 0, failed: 0, blocked: gate };
  }

  // the Python this file carries that came from outside waits for a word;
  // what the writer wrote here runs without asking
  const code = codeConsent(doc);
  if (code.own.length) await approveCode(doc.fileName, code.own);
  if (code.asked.length) {
    if (auto) {
      askAboutCodeOnce(doc, code.asked);
      setCalcStatus(doc, "paused");
      return { ran: 0, failed: 0, blocked: "consent" };
    }
    if (!(await askToRunCode(doc, code.asked))) return { ran: 0, failed: 0, blocked: "refused" };
    await approveCode(doc.fileName, code.asked.map((a) => a.key));
  }

  const plan = calcPlan(doc);
  const { rootName, root, hosts, byAddress, resolved, depsOf, order, cycles, runHashes } = plan;
  const status = statusOf(doc);
  // every outcome keeps the moment it happened, which the hover shows
  const mark = (a, s) => status.set(a, Object.assign({ at: new Date() }, s));
  const srcOf = (a) => python.sourceHash(byAddress.get(a).source);
  for (const loop of cycles) {
    for (const a of loop) {
      mark(a, { state: "error", source: srcOf(a), message: `circular reference — ${[...loop, loop[0]].join(" → ")}: none of these can run first` });
    }
  }

  const records = Object.assign({}, runRecords(doc));
  const stale = (a) => outOfDate(byAddress.get(a), records[a], runHashes.get(a));
  // what failed stays failed until it changes, or F9 asks again: nothing is run to
  // find that out, however many things read it
  const stillFailed = (a) => !!records[a] && records[a].failed !== undefined && records[a].failed === runHashes.get(a);
  let seeds;
  if (opts.mode === "all" || opts.mode === "fresh") seeds = order;
  else if (opts.mode === "now") {
    seeds = order.filter((a) => stale(a) || (records[a] && records[a].failed !== undefined) || !resolved.get(a).targets.length);
  } else seeds = order.filter(stale);
  const checks = constraintChecksIn(doc);
  if (!seeds.length && !checks.length) {
    setCalcStatus(doc, null);
    pythonFindings(doc);
    if (!quietly) vscode.window.setStatusBarMessage("AOT: every formula is up to date.", 3000);
    return { ran: 0, failed: 0 };
  }

  let entry;
  try {
    entry = pySession(doc);
    await entry.starting;
  } catch (e) {
    pyStop(doc.uri.toString(), "failed to start");
    sayNoPython(doc, e.message, auto);
    return { ran: 0, failed: hosts.length, error: e.message };
  }
  const session = entry.session;
  pyTouch(doc, entry);
  uvDrift(doc, entry.cmd);
  if (opts.mode === "fresh") {
    await session.request({ op: "reset" });
    entry.live.clear();
    entry.checkMemo = new Map();
  }

  // a bound reads what a formula would, so what it reads must be there too
  const checkPlan = python.checkItems(checks, plan.ctx);
  const forChecks = [...new Set(checkPlan.flatMap((p) => (p.item ? p.item.targets.flatMap(python.targetDeps) : [])))]
    .filter((a) => !entry.live.has(a) && byAddress.has(a) && !stillFailed(a));
  const toRun = seeds.length || forChecks.length
    ? python.affected(hosts, depsOf, [...seeds, ...forChecks], (a) => !entry.live.has(a) && !stillFailed(a))
    : new Set();

  // a file the run reaches that has not been allowed waits for a word; asked for
  // with F9, the word is waited for, and once allowed the step is tried again
  const refused = new Set();
  const relOf = (file) => path.relative(aotRoot(doc), file).split(path.sep).join("/");
  const allow = async (consent) => {
    if (refused.has(fileKey(consent.path))) return false;
    if (auto) {
      refused.add(fileKey(consent.path));
      askAboutFileOnce(doc, consent);
      setCalcStatus(doc, "paused");
      return false;
    }
    if (!(await askToRun(doc, consent))) {
      refused.add(fileKey(consent.path));
      return false;
    }
    await session.request({ op: "approve", files: { [consent.path]: consent.digest } });
    return true;
  };

  // the tree, the repository's Python files and which of them may run, and the
  // sidecar — (re)loaded only when it moved. A tree the session already holds is
  // not sent again.
  const side = sidecarPath(doc);
  const index = pyIndex(doc);
  for (let attempt = 0; ; attempt++) {
    let sideMtime = null;
    try { sideMtime = fs.statSync(side).mtimeMs; } catch { /* no sidecar */ }
    const tree = entry.treeVersion === doc.version && typeof doc.version === "number" ? {} : { tree: pyTree(root) };
    try {
      await session.request(Object.assign({
        op: "open", file: doc.fileName, root: rootName, aotFiles: aotFilesDir(doc),
        sidecar: sideMtime === null ? null : side, sidecarMtime: sideMtime,
        repo: aotRoot(doc), pyFiles: index, approved: approvals(),
        units: units.definedUnits(),
        install: entry.cmd && entry.cmd.project ? uvenv.installHint(entry.cmd.project, relToRepo(doc, entry.cmd.project)) : null,
      }, tree));
      entry.treeVersion = doc.version;
      pyDiagnostics.delete(vscode.Uri.file(side));
      break;
    } catch (e) {
      if (e.consent && session.alive && attempt < 10) {
        if (await allow(e.consent)) continue;
        return { ran: 0, failed: 0, blocked: "refused" };
      }
      // the sidecar — or a module it imports — raised as it loaded: say
      // where, and run nothing that might call it
      const where = e.file || side;
      const at = Math.max(0, (e.line || 1) - 1);
      const d = new vscode.Diagnostic(new vscode.Range(at, 0, at, 400), `fix the error at this line — it failed to load: ${e.message}`, vscode.DiagnosticSeverity.Error);
      d.source = "formula";
      pyDiagnostics.set(vscode.Uri.file(where), [d]);
      vscode.window.showErrorMessage(`AOT: ${relOf(where)} failed to load — ${e.message}`);
      if (!session.alive) pySessions.delete(doc.uri.toString());
      return { ran: 0, failed: toRun.size, error: e.message };
    }
  }

  // what has been computed and not yet written, and what cannot be written yet
  const wasClean = !doc.isDirty;
  const results = new Map(); // address -> { out, source, run, record }
  const failed = new Set(cycles.flat());
  for (const a of order) if (!toRun.has(a) && stillFailed(a)) failed.add(a);
  const known = new Set(plan.nodes.filter((n) => n.kind === KIND.CONCEPT).map((n) => n.name.toLowerCase()));
  let wroteConcept = false;
  const held = [];
  let wroteAny = false;
  let definedCount = 0;
  const maxInline = pyConfig().get("python.maxInlineText", 120);
  const versions = pyVersions(entry.hello);
  const started = Date.now();
  let answered = 0;
  let done = 0;
  let lastFlush = started;
  const work = order.filter((a) => toRun.has(a));
  for (const a of work) status.set(a, Object.assign({}, status.get(a), { state: "running", source: srcOf(a) }));
  const progress = startCalcProgress(doc, work.length);

  // Each result is found again by its address in the text as it stands now, so a
  // writer who kept typing while it ran loses nothing. One whose formula has
  // changed since is dropped, and runs again. One with a cursor in its cell waits
  // for the cursor to leave, as a spreadsheet leaves a cell being edited alone.
  const flush = async () => {
    lastFlush = Date.now();
    if (!results.size) return;
    const now = calcPlanHosts(doc);
    const cursors = auto && editor ? cursorsOf(editor) : [];
    const ready = new Map();
    for (const [a, r] of results) {
      const h = now.get(a);
      if (!h || python.sourceHash(h.source) !== r.source) continue;
      const cell = { line: h.line - 1, cell: h.kind === "cell" ? h.cell.col : -1 };
      if ((h.kind === "cell" || h.kind === "value") && cursors.some((c) => c.line === cell.line && c.cell === cell.cell)) {
        held.push(cell);
        continue;
      }
      ready.set(a, r);
    }
    results.clear();
    if (!ready.size) return;
    const outs = new Map([...ready].map(([a, r]) => [a, r.out]));
    // a value somebody typed that this replaces, as opposed to one this formula
    // wrote last time: what a plug comes to, and the reader should hear of it
    const typedOver = new Map();
    for (const [a, r] of ready) {
      const h = now.get(a);
      if ((h.kind !== "value" && h.kind !== "cell") || r.out.text === undefined) continue;
      const was = table.readValue(String(h.value || "")).trim();
      if (!was || python.onlyAUnit(was) || python.sameResult(was, r.out.text, h.unit)) continue;
      const rec = records[a];
      if (rec && rec.wrote === was) continue;
      const wrote = table.readValue(String(r.out.text)).trim();
      typedOver.set(a, { wrote, message: `find out where '${was}' came from — its formula gives ${wrote}, so that is what the cell now says` });
    }
    const before = doc.getText().split(/\r?\n/);
    const written = pythonWrite(doc, [...now.values()], outs, status);
    for (const w of written.writes) {
      try {
        fs.mkdirSync(path.dirname(w.abs), { recursive: true });
        fs.writeFileSync(w.abs, w.data);
      } catch (e) {
        vscode.window.showErrorMessage(`AOT: could not write ${path.basename(w.abs)} — ${e.message}`);
      }
    }
    const next = aligned(doc, before, written.lines);
    const changed = next.join("\n") !== before.join("\n");
    if (changed) {
      for (const [a, r] of ready) if (now.get(a).defined && String(now.get(a).value).trim() !== r.record.wrote) definedCount++;
      const applied = await applyLines(doc, editor, next);
      if (applied === false) return; // the text moved under this edit: nothing is recorded, so it runs again
      wroteAny = true;
      if (typedOver.size) {
        const key = doc.uri.toString();
        if (!pyReplaced.has(key)) pyReplaced.set(key, new Map());
        for (const [a, r] of typedOver) pyReplaced.get(key).set(a, r);
      }
    }
    for (const [a, r] of ready) records[a] = r.record;
  };

  const recordFailure = (a, message, skipped) => {
    records[a] = Object.assign({}, records[a], { failed: runHashes.get(a), error: message, skipped: !!skipped });
  };
  const finishItem = (a, msg) => {
    const h = byAddress.get(a);
    const src = srcOf(a);
    progress(++answered);
    done++;
    entry.live.add(a);
    if (msg.many) { // a definition naming what a value may be: it writes nothing
      records[a] = { source: src, run: runHashes.get(a), at: new Date().toISOString(), ms: msg.ms };
      status.set(a, { state: "ok", source: src, ms: msg.ms, at: new Date(), versions });
      return;
    }
    let out;
    try { out = python.resultOf(h, msg.result, maxInline); } catch (e) {
      done--;
      failed.add(a);
      recordFailure(a, e.message);
      mark(a, { state: "error", source: src, message: e.message });
      return;
    }
    // the record outlasts the session: when it ran, how long it took, what it
    // wrote — for a bare `=` line, the Concepts, which is what lets `@Sales`
    // elsewhere read the live table and the rows be tinted as its
    const at = new Date();
    // (a Concept with a derivation of its own is that derivation's, never
    // the bare line's, even when the line returns its name: the line
    // leaves it alone — no failure, a warning that two places return it)
    const ownDerived = new Set(hosts.filter((x) => x.kind === "concept").map((x) => x.node.name.toLowerCase()));
    const returned = out.grids ? out.grids.map((g) => g.name) : undefined;
    const concepts = returned ? returned.filter((n) => !ownDerived.has(n.toLowerCase())) : undefined;
    if (concepts && concepts.some((n) => !known.has(n.toLowerCase()))) wroteConcept = true;
    const left = returned ? returned.filter((n) => ownDerived.has(n.toLowerCase())) : [];
    // the rows it wrote, not the rows of what it left alone
    const rows = out.grids
      ? out.grids.filter((g) => !ownDerived.has(g.name.toLowerCase())).reduce((n, g) => n + g.grid.rows.length, 0) : out.count;
    // a Concept it wrote last time and does not return now stays in the file: say so
    const dropped = returned && records[a] && Array.isArray(records[a].concepts)
      ? records[a].concepts.filter((n) => !returned.some((c) => c.toLowerCase() === n.toLowerCase())) : [];
    const shown = out.file ? `aot.files/${out.file}` : out.text;
    results.set(a, {
      out, source: src, run: runHashes.get(a),
      record: {
        source: src, run: runHashes.get(a), at: at.toISOString(), ms: msg.ms, rows,
        ...(out.kindOf ? { of: out.kindOf.of } : {}),
        ...(concepts ? { concepts } : {}),
        ...(shown !== undefined ? { wrote: table.readValue(String(shown)).trim() } : {}),
      },
    });
    status.set(a, {
      state: "ok", source: src, ms: msg.ms, rows, of: out.kindOf ? out.kindOf.of : undefined, stdout: msg.stdout, at, versions,
      columns: msg.result && msg.result.columns, concepts, dropped, left,
    });
  };
  const failItem = (a, msg) => {
    const src = srcOf(a);
    progress(++answered);
    entry.live.delete(a);
    failed.add(a);
    // a formula reading one that failed did not fail itself
    const blocker = (resolved.get(a).deps || []).find((d) => failed.has(d) && d !== a);
    if (blocker) {
      recordFailure(a, `not run — ${blocker} failed`, true);
      mark(a, { state: "skipped", source: src, message: `not run — ${blocker} failed` });
      return;
    }
    const message = python.plainError(msg.error || "the formula failed");
    recordFailure(a, message);
    mark(a, { state: "error", source: src, message, raw: msg.error, traceback: msg.traceback, line: msg.line });
  };

  // The formulas in the order they run, a batch at a time: each answer arrives
  // as it finishes, a table many of them read is sent once, and a new edit is
  // noticed between batches.
  let cancelled = false;
  let stopped = false;
  const runItems = async (addresses) => {
    const targets = [];
    const shared = new Map();
    const items = [];
    const sent = [];
    for (const a of addresses) {
      const r = resolved.get(a);
      const src = srcOf(a);
      // nothing more runs in this pass: it is still out of date, which is no failure
      if (stopped) {
        status.delete(a);
        continue;
      }
      if (r.errors.length) {
        failed.add(a);
        recordFailure(a, r.errors[0]);
        mark(a, { state: "error", source: src, message: r.errors[0] });
        continue;
      }
      const blocker = r.deps.find((d) => failed.has(d));
      if (blocker) {
        failed.add(a);
        recordFailure(a, `not run — ${blocker} failed`, true);
        mark(a, { state: "skipped", source: src, message: `not run — ${blocker} failed` });
        continue;
      }
      const h = byAddress.get(a);
      const refs = r.targets.map((t) => {
        if (!shared.has(t)) {
          shared.set(t, targets.length);
          targets.push(t);
        }
        return shared.get(t);
      });
      items.push(python.evalItem(h, r, refs));
      sent.push(a);
    }
    if (!items.length) return;
    const heard = new Set();
    const consents = [];
    const waiting = new Set();
    try {
      await session.request({ op: "evalBatch", targets, items }, undefined, (msg) => {
        const a = sent[msg.k];
        heard.add(a);
        if (msg.consent) {
          consents.push(msg.consent);
          waiting.add(a);
        } else if (msg.ok === false && resolved.get(a).deps.some((d) => waiting.has(d))) {
          waiting.add(a); // it reads one waiting on a word: it waits too
        } else if (msg.ok === false) failItem(a, msg);
        else finishItem(a, msg);
      });
    } catch (e) {
      // the process is gone (a timeout, a crash, a stop): nothing else runs in
      // it, and the next pass starts a fresh one
      const current = sent.find((a) => !heard.has(a));
      if (current && !entry.stopping) failItem(current, { error: e.message });
      else if (current) status.delete(current);
      if (!session.alive) {
        stopped = true;
        pySessions.delete(doc.uri.toString());
      }
      await runItems(sent.filter((a) => !heard.has(a) && a !== current));
      return;
    }
    if (consents.length) {
      const seen = new Set();
      let allowedAny = false;
      for (const c of consents) {
        if (seen.has(c.path)) continue;
        seen.add(c.path);
        if (await allow(c)) allowedAny = true;
      }
      const again = [...waiting];
      if (allowedAny && session.alive) await runItems(again);
      else {
        for (const a of again) {
          failed.add(a);
          mark(a, { state: "skipped", source: srcOf(a), message: `not run — ${[...seen].map(relOf).join(", ")} was not allowed to run` });
        }
      }
    }
  };
  for (let at = 0; at < work.length; at += BATCH) {
    if (opts.isCancelled && opts.isCancelled()) {
      cancelled = true;
      for (const a of work.slice(at)) if ((status.get(a) || {}).state === "running") status.delete(a);
      break;
    }
    await runItems(work.slice(at, at + BATCH));
    if (Date.now() - lastFlush >= FLUSH_MS) await flush();
  }
  await flush();
  progress(null);

  // a record for a calculation that no longer exists is only clutter
  for (const a of Object.keys(records)) if (!byAddress.has(a)) delete records[a];
  await saveRunRecords(doc, records);

  // the bounds, held to the values as they now stand
  const heldTo = session.alive ? await checkConstraints(doc, session, allow, entry) : { checked: 0, broken: 0, defined: 0, errors: 0 };
  pythonFindings(doc);
  chainHintsChanged.fire();
  setCalcStatus(doc, null);
  if (held.length && calcSchedulers.has(doc.uri.toString())) calcSchedulers.get(doc.uri.toString()).scheduler.typed(held);

  // Two things this pass could not finish, so another goes on straight away. A
  // formula that hung or crashed took its session with it: it now waits until it
  // changes, and the rest go on in a fresh one. And a bare `=` line wrote a Concept
  // nothing could see when this pass was planned: what reads it can now. A few at
  // most, so nothing goes round for ever: the next edit picks up anything left.
  if ((wroteConcept || (stopped && !entry.stopping)) && !cancelled && (opts.continued || 0) < 3) {
    const more = await runPython(target, Object.assign({}, opts, { mode: "auto", continued: (opts.continued || 0) + 1 }));
    return {
      ran: done + more.ran, failed: more.failed, broken: more.broken, defined: definedCount + (more.defined || 0),
      cancelled: more.cancelled, ...(more.blocked ? { blocked: more.blocked } : {}),
    };
  }

  // a save or a CSV arriving is what set this pass off: what it computed goes
  // to disk with them, unless the file holds work its writer has not saved
  if (wroteAny && wasClean && opts.reasons && doc.save) {
    if (opts.reasons.has("csv")) await saveForMirror(doc, "calculated");
    else if (opts.reasons.has("save")) await doc.save();
  }

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const parts = [];
  if (hosts.length) parts.push(`${done} formula${done === 1 ? "" : "s"} calculated${failed.size ? `, ${failed.size} did not` : ""}`);
  if (heldTo.checked) parts.push(`${heldTo.checked} constrained value${heldTo.checked === 1 ? "" : "s"} checked${heldTo.broken ? `, ${heldTo.broken} broken` : ""}`);
  if (definedCount) parts.push(`${definedCount} defined`);
  if (heldTo.errors) parts.push(`${heldTo.errors} bound${heldTo.errors === 1 ? "" : "s"} failed`);
  const trouble = failed.size || heldTo.broken || heldTo.errors;
  if (!auto) vscode.window.setStatusBarMessage(`AOT: ${parts.join("; ") || "nothing to calculate"}${trouble ? " — see the Problems panel." : ` in ${secs} s.`}`, 5000);
  return { ran: done, failed: failed.size, broken: heldTo.broken, defined: definedCount, cancelled };
}

// The calculations in the text as it stands now, by address.
function calcPlanHosts(doc) {
  return new Map(calcHostsOf(doc).map((h) => [h.address, h]));
}

// --- the constraints --------------------------------------------------------
// A constraint's bound is Python, run with the formulas and never otherwise:
// each value it holds is checked, and a value that breaks it is a warning. A
// definition (`vat =@price*0.2`) writes its values as a formula does, in its turn
// among them (python.calcHosts); here it only says whether a value is one of the
// values it allows. What a check found is remembered, keyed to the text it was
// about, so an edit to that text retires it until the next pass, and a check whose
// value and inputs have not changed keeps its answer without running again.

const pyChecks = new Map(); // uri -> [{ line, cell?, text?, needle?, message, severity }]

async function checkConstraints(doc, session, allow, entry) {
  const tally = { checked: 0, broken: 0, defined: 0, errors: 0 };
  const findings = [];
  pyChecks.set(doc.uri.toString(), findings);
  const checks = constraintChecksIn(doc);
  if (!checks.length) return tally;
  const plan = calcPlan(doc);
  const items = python.checkItems(checks, plan.ctx);
  const memo = entry.checkMemo || (entry.checkMemo = new Map());
  const keyOf = (p) => python.hostHash({ source: `${p.item.code}\0${p.item.rel}\0${p.item.value}` }, p.item, "", plan.runHashes);
  const asked = items.filter((p) => p.item);
  const keys = new Map(asked.map((p) => [p, keyOf(p)]));
  const toSend = asked.filter((p) => !memo.has(keys.get(p)));
  if (toSend.length) {
    let answers = [];
    for (let attempt = 0; ; attempt++) {
      try {
        answers = (await session.request({ op: "checks", items: toSend.map((p) => p.item) })).results || [];
        break;
      } catch (e) {
        if (e.consent && session.alive && attempt < 10 && (await allow(e.consent))) continue;
        answers = toSend.map(() => ({ ok: false, error: e.message }));
        break;
      }
    }
    toSend.forEach((p, k) => {
      const answer = answers[k] || { ok: false, error: "no answer" };
      if (answer.ok) memo.set(keys.get(p), answer);
      else p.failure = answer;
    });
  }

  // where a finding stands: on the value, or — for a bound that failed — on
  // the clause of the declaration that wrote it
  const onValue = (check, message, severity) => findings.push({
    line: check.host.line - 1, cell: check.host.cell ? check.host.cell.col : null, text: check.value, message, severity,
    // the declaration whose rule the value is held to
    declared: check.a && check.a.line ? check.a.line - 1 : null, rule: check.a ? check.a.name : "",
  });
  const failedBounds = new Set();
  const onBound = (p, message) => {
    const key = `${p.check.a.line}:${p.k}:${message}`;
    if (failedBounds.has(key)) return;
    failedBounds.add(key);
    tally.errors++;
    if (p.clause.parked) return onValue(p.check, message, vscode.DiagnosticSeverity.Error);
    // found on its line as written: `=` where the writer wrote one, though it means `==`
    findings.push({ line: p.check.a.line - 1, needle: (p.clause.opText || p.clause.op) + p.clause.formula, message, severity: vscode.DiagnosticSeverity.Error });
  };
  const said = python.boundSaid;
  const counted = new Set();
  for (const p of items) {
    const { check } = p;
    if (!counted.has(check)) { counted.add(check); if (!check.definesOnly) tally.checked++; }
    if (p.errors.length) { onBound(p, `fix the bound ${said(p)} — ${p.errors[0]}`); continue; }
    const r = p.failure || memo.get(keys.get(p));
    if (!r.ok) { onBound(p, `fix the bound ${said(p)} — it failed: ${python.plainError(r.error)}`); continue; }
    // one value: the attribute is defined by it, and the calculation wrote it
    if (r.define || r.holds) continue;
    tally.broken++;
    onValue(check, python.breachMessage(p, r), vscode.DiagnosticSeverity.Warning);
  }
  return tally;
}

// The findings the last check left that still describe the text: a value
// finding while its value reads as it did, a bound's while its clause is
// still written there.
function checkFindings(doc) {
  const out = [];
  for (const f of pyChecks.get(doc.uri.toString()) || []) {
    if (f.line >= doc.lineCount) continue;
    const raw = doc.lineAt(f.line).text;
    let start = -1, length = 0;
    if (f.needle !== undefined) {
      start = raw.indexOf(f.needle);
      length = f.needle.length;
    } else if (f.cell !== null) {
      // the value as written (escapes and all) is what stands on the line,
      // the value as read is what the finding names
      const cell = table.cells(raw)[f.cell];
      const written = cell ? table.splitCell(cell.text).value : "";
      if (cell && table.readValue(written) === f.text) { start = cell.col; length = Math.max(1, written.length); }
    } else {
      const d = python.valueDerivation(raw);
      const colon = raw.indexOf(":");
      const at = d ? d.valueStart : colon === -1 ? -1 : colon + 1 + (raw.slice(colon + 1).length - raw.slice(colon + 1).trimStart().length);
      const value = d ? d.value : raw.slice(at).trim();
      if (at !== -1 && table.readValue(value) === f.text) { start = at; length = Math.max(1, value.length); }
    }
    if (start === -1) continue;
    const d = new vscode.Diagnostic(new vscode.Range(f.line, start, f.line, start + length), f.message, f.severity);
    d.source = "formula";
    if (typeof f.declared === "number" && f.declared !== f.line && f.declared < doc.lineCount) {
      d.relatedInformation = [new vscode.DiagnosticRelatedInformation(
        new vscode.Location(doc.uri, doc.lineAt(f.declared).range), `the rule on '${f.rule}' is written here`)];
      linkFirst(d, doc);
    }
    out.push(d);
  }
  return out;
}

// What the results write, as fresh lines plus the files to write into
// aot.files. Values first — they never change the line count — then each
// Concept's table, from the bottom up so the lines above stay where the
// parse left them.
function pythonWrite(doc, hosts, results, status) {
  let lines = doc.getText().split(/\r?\n/);
  const writes = [];
  const dir = aotFilesDir(doc);
  for (const h of hosts) {
    if (h.kind === "concept" || h.kind === "generator" || !results.has(h.address)) continue;
    const out = results.get(h.address);
    let text = out.text;
    if (out.file) {
      const abs = path.resolve(dir, out.file);
      // the name is the address, reduced to safe characters — and checked
      // anyway: nothing a derivation returns writes outside aot.files
      if (!isInside(dir, abs)) {
        status.set(h.address, { state: "error", source: python.sourceHash(h.source), message: `refused to write '${out.file}' outside aot.files` });
        continue;
      }
      writes.push({ abs, data: out.bytes || out.body });
      text = "aot.files/" + out.file;
    }
    lines = python.writeValue(lines, h, text);
  }
  const concepts = hosts.filter((h) => h.kind === "concept" && results.has(h.address)).sort((a, b) => b.line - a.line);
  // (a kind writes nothing: its rows are the Concept's above, read where they stand)
  for (const h of concepts) if (results.get(h.address).grid) lines = python.writeGrid(lines, h.node, results.get(h.address).grid);
  // last, the bare `=` lines: each finds its Concepts afresh, by name, in the
  // lines as they now stand — a table written above moves everything below
  const generators = hosts.filter((h) => h.kind === "generator" && results.has(h.address));
  for (const h of generators) {
    const w = python.writeGenerated(lines, h, results.get(h.address).grids, docRootName(doc));
    lines = w.lines;
    if (w.errors.length) {
      status.set(h.address, Object.assign({}, status.get(h.address), {
        state: "error", source: python.sourceHash(h.source), message: w.errors.join("; "), at: new Date(),
      }));
    }
  }
  return { lines, writes };
}

// The lines with the tables a result touched re-aligned, so a column it widened
// is square in the same edit. Only those: a table being written in elsewhere
// is left as the writer has it. A rewrite that moved lines has drawn its own.
function aligned(doc, before, lines) {
  if (before.length !== lines.length) return lines;
  const out = lines.slice();
  const seen = new Set();
  for (let i = 0; i < out.length; i++) {
    if (before[i] === out[i] || seen.has(i) || !table.isRowAt(out, i)) continue;
    const block = table.blockAt(out, i);
    if (!block) continue;
    for (let l = block.start; l <= block.end; l++) seen.add(l);
    if (table.headerIndex(block) === -1) continue;
    const drawn = table.render(block);
    if (drawn.length === block.end - block.start + 1) out.splice(block.start, drawn.length, ...drawn);
  }
  return out;
}

// Land these lines in the document, touching only what they change, and moving
// no cursor (recalc.steady): a column a result widens is padded where a cursor may
// stand. In an editor the edit joins the writer's last step, so one Ctrl+Z takes
// a change back with what it calculated; a document with no editor takes a
// workspace edit. Answers false when the text moved under the edit, and it did
// not apply.
async function applyLines(doc, editor, next) {
  const before = doc.getText().split(/\r?\n/);
  const edits = recalc.steady(recalc.minimalEdits(before, next), caretsOf(editor), (l) => before[l]);
  if (!edits.length) return true;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const range = (e) => new vscode.Range(e.fromLine, e.fromCh, e.toLine, e.toCh);
  const text = (e) => (eol === "\n" ? e.text : e.text.replace(/\n/g, eol));
  ownEdits++;
  try {
    if (editor) {
      return await editor.edit((b) => { for (const e of edits) b.replace(range(e), text(e)); }, { undoStopBefore: false, undoStopAfter: false });
    }
    const edit = new vscode.WorkspaceEdit();
    edit.set(doc.uri, edits.map((e) => vscode.TextEdit.replace(range(e), text(e))));
    return await vscode.workspace.applyEdit(edit);
  } finally {
    ownEdits--;
  }
}

// --- what the editor shows --------------------------------------------------

// What a bare `=` line is told when it returned Concepts that a derivation
// of their own writes: no failure — it ran, and wrote the rest — but one
// Concept said in two places, which the writer settles by keeping one.
function leftAloneMessage(names) {
  const quoted = names.map((n) => `'${n}'`);
  const list = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
  return quoted.length === 1
    ? `return it from one place only — this line returns ${list}, which has a formula of its own: that one writes its rows, and this line leaves it alone`
    : `return each from one place only — this line returns ${list}, which have formulas of their own: those write their rows, and this line leaves them alone`;
}

// The formula findings for a document, into their own collection: a failed one,
// a reference naming nothing, a circular reference, a value that broke its
// constraint when last checked, a bound that failed. A formula out of date fades,
// and in automatic calculation that is all: it is about to be calculated. Where
// only a key will calculate it (formulas off, or manual) it also says so.
function pythonFindings(doc) {
  if (!pyDiagnostics || doc.languageId !== "aot") return;
  if (!isRealDoc(doc)) return pyDiagnostics.delete(doc.uri);
  const out = [];
  const dims = [];
  if (pythonHostsIn(doc).length || constraintChecksIn(doc).length) {
    const plan = calcPlan(doc);
    const { hosts, resolved, cycles, runHashes } = plan;
    const status = statusOf(doc);
    const records = runRecords(doc);
    const cyclic = new Map();
    for (const loop of cycles) for (const a of loop) cyclic.set(a, loop);
    const hostOf = new Map(hosts.map((x) => [x.address, x]));
    const off = !pythonEnabled();
    const asKey = off ? "turn on formulas to calculate it" : calcManual() ? "press F9 to calculate it" : null;
    for (const h of hosts) {
      const range = new vscode.Range(h.line - 1, h.startCol, h.line - 1, h.endCol);
      const src = python.sourceHash(h.source);
      const s = status.get(h.address);
      const r = resolved.get(h.address);
      // `partners`: the formulas a finding names, each a place to go
      const mk = (message, severity, partners) => {
        const d = new vscode.Diagnostic(range, message, severity);
        d.source = "formula";
        const others = (partners || []).filter((p) => p.host && p.host !== h).slice(0, 10);
        if (others.length) {
          d.relatedInformation = others.map((p) => new vscode.DiagnosticRelatedInformation(
            new vscode.Location(doc.uri, new vscode.Range(p.host.line - 1, p.host.startCol, p.host.line - 1, p.host.endCol)), p.message));
          linkFirst(d, doc);
        }
        return d;
      };
      // what this formula reads that did not calculate: the ones to fix first
      const blockers = () => [...((r && r.deps) || [])].map((a) => {
        const st = status.get(a);
        const bad = cyclic.has(a) || (st && (st.state === "error" || st.state === "skipped"))
          || (records[a] && records[a].error && records[a].failed !== undefined);
        return bad ? { host: hostOf.get(a), message: `${a} did not calculate` } : null;
      }).filter(Boolean);
      if (!h.source) continue; // the linter already says a bare '=' is empty
      if (cyclic.has(h.address)) {
        const loop = cyclic.get(h.address);
        out.push(mk(`remove one of these references — circular reference (${[...loop, loop[0]].join(" → ")}): none of these can run first`, vscode.DiagnosticSeverity.Error,
          loop.map((a) => ({ host: hostOf.get(a), message: `${a} is in the loop` }))));
        continue;
      }
      if (r.errors && r.errors.length) {
        out.push(mk(`fix this reference — ${r.errors[0]}`, vscode.DiagnosticSeverity.Error));
        continue;
      }
      if (s && s.source === src && s.state === "error") {
        out.push(mk(`fix this formula — ${s.message}`, vscode.DiagnosticSeverity.Error));
        continue;
      }
      if (s && s.source === src && s.state === "skipped") {
        out.push(mk(`fix what it reads — it did not calculate: ${s.message.replace(/^not run — /, "")}`, vscode.DiagnosticSeverity.Warning, blockers()));
        continue;
      }
      // a bare line that returned a Concept whose own derivation writes it
      // ran fine — the Concept just has two places saying what it holds
      if (s && s.source === src && s.state === "ok" && s.left && s.left.length) {
        out.push(mk(leftAloneMessage(s.left), vscode.DiagnosticSeverity.Warning));
        continue;
      }
      const rec = records[h.address];
      const hash = runHashes.get(h.address);
      // what failed when last calculated still says so after a reload
      if (rec && rec.failed !== undefined && rec.failed === hash && rec.error) {
        out.push(rec.skipped
          ? mk(`fix what it reads — it did not calculate: ${rec.error.replace(/^not run — /, "")}`, vscode.DiagnosticSeverity.Warning, blockers())
          : mk(`fix this formula — ${rec.error}`, vscode.DiagnosticSeverity.Error));
        continue;
      }
      if (h.defined) continue; // one definition, many cells: its value speaks for it
      if (!rec) {
        if (asKey) out.push(mk(`${asKey} — not calculated yet${off ? " (aot.python.enabled is off)" : ""}`, vscode.DiagnosticSeverity.Information));
        continue;
      }
      const why = rec.source !== src ? "edited since it last calculated"
        : rec.run !== hash ? "something it reads changed since it last calculated" : null;
      if (!why) continue;
      if (asKey) out.push(mk(`${asKey} — ${why}${off ? " (aot.python.enabled is off)" : ""}`, vscode.DiagnosticSeverity.Information));
      const span = pyValueSpan(doc, h);
      if (span) dims.push({ range: span, hoverMessage: `An older result: this formula was ${why}.` });
    }
  }
  out.push(...checkFindings(doc));
  // a value a formula replaced: said while the cell still reads what replaced it
  const replaced = pyReplaced.get(doc.uri.toString());
  if (replaced && replaced.size) {
    const now = calcPlanHosts(doc);
    for (const [address, r] of replaced) {
      const h = now.get(address);
      if (!h || table.readValue(String(h.value || "")).trim() !== r.wrote) {
        replaced.delete(address);
        continue;
      }
      const span = pyValueSpan(doc, h) || new vscode.Range(h.line - 1, h.startCol, h.line - 1, h.endCol);
      const d = new vscode.Diagnostic(span, r.message, vscode.DiagnosticSeverity.Warning);
      d.source = "formula";
      out.push(d);
    }
  }
  pyDiagnostics.set(doc.uri, rollUp(out, doc));
  pyDims.set(doc.uri.toString(), dims);
  calcCounts.set(doc.uri.toString(), {
    failed: out.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length,
    flagged: out.filter((d) => d.severity === vscode.DiagnosticSeverity.Warning).length,
    uncalculated: calcUnfinished(doc),
  });
  paintCheckStatus();
}

// Whether a file has formulas or rules that have not been calculated as it stands:
// formulas off or paused, or something out of date. A clean count over numbers
// nobody checked would be a false all-clear.
function calcUnfinished(doc) {
  if (!pythonWorkIn(doc)) return false;
  if (!pythonEnabled() || !workspaceTrusted()) return true;
  const plan = calcPlan(doc);
  const records = runRecords(doc);
  if (plan.order.some((a) => outOfDate(plan.byAddress.get(a), records[a], plan.runHashes.get(a)))) return true;
  return constraintChecksIn(doc).length > 0 && !pyChecks.has(doc.uri.toString());
}

// The master check: one count of everything wrong with the file in front of you,
// its violations and its calculation together.
function paintCheckStatus() {
  if (!checkStatus) return;
  const editor = vscode.window.activeTextEditor;
  const doc = editor && editor.document;
  if (!doc || doc.languageId !== "aot") {
    checkStatus.hide();
    return;
  }
  const key = doc.uri.toString();
  const v = verdicts.get(key) || 0;
  const calc = calcCounts.get(key) || { failed: 0, flagged: 0, uncalculated: false };
  const total = v + calc.failed + calc.flagged;
  const count = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  const tail = calc.uncalculated ? " · formulas not calculated" : "";
  checkStatus.text = total
    ? `$(error) ${count(total, "problem")}${tail}`
    : `$(${calc.uncalculated ? "warning" : "check"}) 0 problems${tail}`;
  checkStatus.tooltip = [
    `Violations (V): ${v}`,
    `Formulas that failed: ${calc.failed}`,
    `Broken rules and values to look at: ${calc.flagged}`,
    ...(calc.uncalculated ? ["Formulas not calculated: these counts say nothing about those numbers yet."] : []),
    "Click for the Problems panel.",
  ].join("\n");
  checkStatus.command = "workbench.actions.view.problems";
  checkStatus.show();
}

// Where a host's written value stands: the text in front of its derivation.
// A cell's is read off its own cell, so a row holding the same value twice
// fades the right one.
function pyValueSpan(doc, h) {
  if (h.kind === "concept" || !h.value) return null;
  const raw = doc.lineAt(h.line - 1).text;
  let start;
  if (h.kind === "cell") {
    const cell = table.cells(raw)[h.cell.col];
    if (!cell || !cell.text.startsWith(h.value)) return null;
    start = cell.col;
  } else {
    start = (python.valueDerivation(raw) || {}).valueStart;
  }
  if (start === undefined || start < 0) return null;
  return new vscode.Range(h.line - 1, start, h.line - 1, start + h.value.length);
}

// The rows of every table a Concept's inline derivation wrote, marked as
// computed — they are Python's, and a row typed into them is replaced on the
// next run. (A parked derivation's rows are marked by parkedMarks.)
function pythonMarks(doc) {
  if (doc.languageId !== "aot" || !pyConfig().get("parkedValueMarks", true)) return [];
  let parsed;
  try { parsed = parsedDoc(doc); } catch { return []; }
  const lines = doc.getText().split(/\r?\n/);
  const out = [];
  for (const node of parsed.nodes) {
    if (node.kind !== KIND.CONCEPT || node.formula === undefined) continue;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Calculated** — ${codeSpan("=" + node.formula)}\n\n`);
    md.appendMarkdown(`Every row of '${mdText(node.name)}' is this formula's: a row typed or changed here is replaced the next time it calculates. Change the formula instead.`);
    for (const r of park.ownedRows(lines, node)) {
      out.push({ range: new vscode.Range(r.line - 1, r.startCol, r.line - 1, r.endCol), hoverMessage: md });
    }
  }
  // the Concepts a bare `=` line wrote, while the line is there to own them
  const generated = generatedConcepts(doc);
  for (const h of pythonHostsIn(doc)) {
    if (h.kind !== "generator") continue;
    for (const name of generated.get(h.address) || []) {
      const node = parsed.nodes.find((n) => n.kind === KIND.CONCEPT && n.name.toLowerCase() === name.toLowerCase());
      if (!node || node.formula !== undefined) continue;
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**Calculated** — ${codeSpan("=" + h.source)}, the line on ${h.line}\n\n`);
      md.appendMarkdown(`Every row of '${mdText(node.name)}' is that line's: a row typed or changed here is replaced the next time it calculates. Change the formula instead.`);
      for (const r of park.ownedRows(lines, node)) {
        out.push({ range: new vscode.Range(r.line - 1, r.startCol, r.line - 1, r.endCol), hoverMessage: md });
      }
    }
  }
  return out;
}

// End-of-line notes on each derivation: running, how long it took, how many
// rows it wrote, what went wrong — or that it was edited since it ran.
// When a derivation ran, written the way the file writes a date: `16:04`
// today, `2026-09-23 16:04` on any other day — so a run that is not today's
// reads as old at a glance. Local time: it is the writer's own clock.
const pad2 = (n) => String(n).padStart(2, "0");
function ranAt(at, now) {
  const d = at instanceof Date ? at : new Date(at);
  if (!at || isNaN(d.getTime())) return "";
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return d.toDateString() === (now || new Date()).toDateString() ? time : `${ranDay(d)} ${time}`;
}
const ranDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
// ...and whole, to the second, where there is room for it: a tooltip, a hover
function ranStamp(at) {
  const d = at instanceof Date ? at : new Date(at);
  if (!at || isNaN(d.getTime())) return "";
  return `${ranDay(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// What a run found, as the end of a line says it: rows, then time taken.
const ranWhat = (rows, ms) =>
  [rows !== undefined && rows !== null ? `${rows} row${rows === 1 ? "" : "s"}` : "", ms !== undefined && ms !== null ? `${ms} ms` : ""]
    .filter(Boolean).join(" · ");

// What the end of a formula's line says of how it last ran: { state, label,
// tooltip, ms, rows, at, message }. A formula that calculated says nothing there,
// as a spreadsheet's cell says nothing; `label` is null and the hover has the
// details. Only what asks for attention has a label: a failure, one that did not
// run, and what a bare `=` line wrote or left. null when it has never run.
function pyRunNote(h, s, rec) {
  const src = python.sourceHash(h.source);
  const when = (at) => (ranAt(at) ? ` · ${ranAt(at)}` : "");
  if (s && s.source === src && s.state !== "ok") {
    if (s.state === "running") return { state: "running", label: null, tooltip: "" };
    if (s.state === "error") {
      return {
        state: "error", message: s.message, at: s.at,
        label: `✗ ${s.message.length > 60 ? s.message.slice(0, 57) + "…" : s.message}${when(s.at)}`,
        tooltip: [s.raw && s.raw !== s.message ? s.raw : s.message, s.traceback || "", s.at ? `failed ${ranStamp(s.at)}` : "", rec ? `last calculated ${ranStamp(rec.at)}` : ""].filter(Boolean).join("\n"),
      };
    }
    // skipped: the one state a run marks besides these and ok
    return {
      state: "skipped", message: s.message, at: s.at, label: `– did not calculate${when(s.at)}`,
      tooltip: [s.message, rec ? `last calculated ${ranStamp(rec.at)}` : ""].filter(Boolean).join("\n"),
    };
  }
  if (rec && rec.source === src) {
    // the last successful run — from this session, or from the run records,
    // which outlast it: a restart does not forget when a value was computed
    const fresh = s && s.source === src && s.state === "ok" ? s : null;
    const rows = fresh ? fresh.rows : rec.rows;
    const ms = fresh ? fresh.ms : rec.ms;
    // a bare `=` line names any Concept it wrote before and no longer does —
    // those stay in the file — and any it returned that a derivation of their
    // own writes, which it left alone
    const concepts = (fresh && fresh.concepts) || rec.concepts;
    const dropped = (fresh && fresh.dropped) || [];
    const left = (fresh && fresh.left) || [];
    const news = [dropped.length ? `'${dropped[0]}' no longer written` : "", left.length ? `'${left[0]}' left to its own formula` : ""].filter(Boolean);
    // a kind says how many of the Concept's rows it is
    const of = fresh ? fresh.of : rec.of;
    const share = typeof of === "number" && typeof rows === "number" ? `${rows.toLocaleString("en-US")} of ${of.toLocaleString("en-US")} rows` : null;
    const what = [concepts ? `${concepts.length} Concept${concepts.length === 1 ? "" : "s"}` : "", ranWhat(rows, ms)]
      .filter(Boolean).join(" · ");
    return {
      state: "ok", rows, ms, at: rec.at,
      label: news.length ? `ⓘ ${news.join(" · ")}` : share,
      tooltip: [`calculated ${ranStamp(rec.at)}${what ? ` · ${what}` : ""}`, concepts ? `wrote ${concepts.join(", ")}` : "",
        dropped.length ? `no longer written: ${dropped.join(", ")} — still in the file; delete ${dropped.length === 1 ? "it" : "them"} if gone` : "",
        left.length ? `left alone: ${left.join(", ")} — ${left.length === 1 ? "its own formula writes its" : "their own formulas write their"} rows` : "",
        fresh && fresh.versions, fresh && fresh.stdout ? `printed:\n${fresh.stdout}` : ""]
        .filter(Boolean).join("\n"),
    };
  }
  if (rec) return { state: "edited", at: rec.at, label: null, tooltip: `last calculated ${ranStamp(rec.at)}, before this edit` };
  return null;
}

// A table row may carry several formulas, one per cell. They share the row's one
// end, so they share one inlay, and it names the cells: the worst news first.
// With nothing to report there is no inlay at all.
function combinedRunNote(notes) {
  const named = (n) => `${n.cell}: `;
  const time = (at) => (ranAt(at) ? ` · ${ranAt(at)}` : "");
  const worst = ["error", "skipped"].map((state) => notes.find((n) => n.state === state)).find(Boolean);
  let label = null;
  if (worst && worst.state === "error") {
    const said = `${named(worst)}${worst.message}`;
    label = `✗ ${said.length > 60 ? said.slice(0, 57) + "…" : said}${time(worst.at)}`;
  } else if (worst) label = `– ${worst.cell} did not calculate${time(worst.at)}`;
  const tooltip = notes.map((n) => `${named(n)}${n.label || n.state}${n.tooltip ? `\n    ${n.tooltip.split("\n").join("\n    ")}` : ""}`).join("\n");
  return { label, tooltip };
}

function pythonInlays(doc, range) {
  const status = pyStatus.get(doc.uri.toString());
  const records = runRecords(doc);
  const byLine = new Map(); // line -> [note]
  for (const h of pythonHostsIn(doc)) {
    const line = h.line - 1;
    if (line < range.start.line || line > range.end.line || line >= doc.lineCount) continue;
    const note = pyRunNote(h, status && status.get(h.address), records[h.address]);
    if (!note) continue;
    // a cell is named by its column, the second part of its address
    note.cell = h.kind === "cell" ? String(h.address).split("@")[2] : "";
    if (!byLine.has(line)) byLine.set(line, []);
    byLine.get(line).push(note);
  }
  const out = [];
  for (const [line, notes] of byLine) {
    const { label, tooltip } = notes.length === 1 ? notes[0] : combinedRunNote(notes);
    if (!label) continue; // calculated, or calculating: a cell says nothing of that
    const hint = new vscode.InlayHint(doc.lineAt(line).range.end, label);
    hint.paddingLeft = true;
    if (tooltip) hint.tooltip = tooltip;
    out.push(hint);
  }
  return out;
}

// The Python host on a line and whether a position falls in its derivation.
function pyHostAt(doc, position) {
  return pythonHostsIn(doc).find((h) => h.line - 1 === position.line
    && position.character >= h.startCol && position.character <= h.endCol) || null;
}

// The identifier under the cursor on a line.
function wordAt(text, character) {
  const re = /[A-Za-z_][A-Za-z0-9_]*/g;
  let m;
  while ((m = re.exec(text))) {
    if (character >= m.index && character <= m.index + m[0].length) return { word: m[0], start: m.index };
  }
  return null;
}

// The repository file a dotted module name in a derivation reaches —
// `finance`, `tools.finance` — resolved as the runtime resolves it; for a
// package, its __init__. null when it names none of the repository's, or
// more than one.
function moduleFileOf(doc, dotted) {
  const parts = dotted.split(".");
  const root = aotRoot(doc), af = aotFilesDir(doc), index = pyIndex(doc);
  const listed = (f) => index.find((x) => fileKey(x) === fileKey(f)) || null;
  for (const base of [af, root]) {
    const hit = listed(path.join(base, ...parts) + ".py") || listed(path.join(base, ...parts, "__init__.py"));
    if (hit) return hit;
  }
  if (parts.length > 1) return null;
  const hits = python.moduleFiles(parts[0], index, root, af);
  return hits.length === 1 ? hits[0] : null;
}

// The file aot.use("…") loads: in aot.files, else from the repository's root.
function usedFileOf(doc, rel) {
  for (const base of [aotFilesDir(doc), aotRoot(doc)]) {
    const f = path.resolve(base, rel);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// The function under the cursor in a derivation and the file defining it: a
// module's (finance.revenue, tools.finance.revenue, aot.use("x.py").total),
// or the sidecar's for a bare name. { file, def, start, word } or null.
function pyFunctionAt(doc, position) {
  const line = doc.lineAt(position.line).text;
  const w = wordAt(line, position.character);
  if (!w) return null;
  const before = line.slice(0, w.start);
  let file = null;
  const used = /aot\.use\(\s*(["'])(.*?)\1\s*\)\.$/.exec(before);
  const dotted = /(?<![\w.@])([A-Za-z_][\w.]*)\.$/.exec(before);
  if (used) file = usedFileOf(doc, used[2]);
  else if (dotted) file = moduleFileOf(doc, dotted[1]);
  else if (!/\.\s*$/.test(before)) {
    // the sidecar's own, or one it imports from elsewhere in the repository
    const hit = resolveCall(doc, { module: "", name: w.word, used: null });
    return hit ? { file: hit.file, def: hit.def, start: w.start, word: w.word } : null;
  }
  if (!file) return null;
  const def = fileDefs(file).get(w.word);
  return def ? { file, def, start: w.start, word: w.word } : null;
}

const relToRoot = (doc, file) => path.relative(aotRoot(doc), file).split(path.sep).join("/");

// Ctrl+click on a function inside a derivation opens its `def` — in the
// sidecar, or in whichever repository file the module it is called on is.
function pythonDefinition(doc, position) {
  if (!pyHostAt(doc, position)) return null;
  const hit = pyFunctionAt(doc, position);
  return hit ? new vscode.Location(vscode.Uri.file(hit.file), new vscode.Range(hit.def.line, 0, hit.def.line, 0)) : null;
}

// Hover in a derivation: a function's signature, docstring and file; on a
// computed value, what computed it and when.
function pythonHover(doc, position) {
  // a table row may carry several derivations: the one whose code, or whose
  // value, the pointer is over
  const onLine = pythonHostsIn(doc).filter((x) => x.line - 1 === position.line);
  if (!onLine.length) return null;
  if (onLine.some((x) => position.character >= x.startCol && position.character <= x.endCol)) {
    const ref = referenceHover(doc, position);
    if (ref) return ref;
    const hit = pyFunctionAt(doc, position);
    if (!hit) return null;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`${codeSpan(hit.def.signature)} — defined in \`${relToRoot(doc, hit.file)}\` line ${hit.def.line + 1}`);
    if (hit.def.doc) md.appendMarkdown(`\n\n${hit.def.doc}`);
    return new vscode.Hover(md, new vscode.Range(position.line, hit.start, position.line, hit.start + hit.word.length));
  }
  let span = null;
  const h = onLine.find((x) => {
    span = pyValueSpan(doc, x);
    return span && span.contains(position);
  });
  if (!h) return null;
  const s = (pyStatus.get(doc.uri.toString()) || new Map()).get(h.address);
  const rec = runRecords(doc)[h.address];
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**Calculated** — ${codeSpan("=" + h.source)}\n\n`);
  if (s && s.state === "ok") {
    md.appendMarkdown(`Calculated ${ranStamp(s.at)} in ${s.ms} ms${s.versions ? ` · ${s.versions}` : ""}.`);
    if (s.stdout) md.appendMarkdown(`\n\nPrinted:\n\n${codeSpan(s.stdout.trim().slice(0, 400))}`);
  } else if (rec) {
    md.appendMarkdown(`Last calculated ${ranStamp(rec.at)}${rec.ms !== undefined ? ` in ${rec.ms} ms` : ""}.`);
  } else {
    md.appendMarkdown("Not calculated yet.");
  }
  return new vscode.Hover(md, span);
}

// The module names the repository's Python files answer to at the head of a
// derivation: each file's name, and each folder holding Python at the top of
// aot.files or the root — name -> the file or folder, relative to the root.
function repoModuleNames(doc) {
  const root = aotRoot(doc), af = aotFilesDir(doc);
  const out = new Map();
  for (const f of pyIndex(doc)) {
    const stem = path.basename(f, ".py");
    if (stem !== "__init__" && /^[A-Za-z_]\w*$/.test(stem) && !out.has(stem)) out.set(stem, relToRoot(doc, f));
    for (const base of [af, root]) {
      const rel = path.relative(base, f);
      const top = rel.split(path.sep)[0];
      if (!rel.startsWith("..") && rel.includes(path.sep) && /^[A-Za-z_]\w*$/.test(top) && !out.has(top)) {
        out.set(top, relToRoot(doc, path.join(base, top)) + "/");
      }
    }
  }
  return out;
}

// Completion inside Python: after '=' the sidecar's functions, the names
// every derivation has and the repository's modules; after `module.` that
// module's functions; after `@Name.` the columns of that table.
const PY_PRELOADED = ["pd", "np", "plt", "sns", "stats", "math", "statistics", "re", "json", "random",
  "itertools", "functools", "Path", "date", "datetime", "timedelta", "Decimal", "Counter", "defaultdict",
  "Image", "requests", "relativedelta", "aot"];
const pythonCompletion = {
  provideCompletionItems(doc, position) {
    const before = doc.lineAt(position.line).text.slice(0, position.character);
    const dot = /@([\p{L}\p{N}_ ]+?)\.([A-Za-z_]\w*)?$/u.exec(before);
    if (dot) {
      const name = dot[1].trim().toLowerCase();
      const cols = new Set();
      const status = pyStatus.get(doc.uri.toString()) || new Map();
      for (const h of pythonHostsIn(doc)) {
        const own = h.kind === "concept" ? h.node.name : h.node ? h.node.name : "";
        const s = status.get(h.address);
        if (own.toLowerCase() === name && s && s.columns) s.columns.forEach((c) => cols.add(c));
      }
      try {
        const scope = formulaRegistry(doc).scopes.get(name);
        if (scope) scope.columns.forEach((c) => cols.add(c));
      } catch { /* no registry: the run's columns are enough */ }
      return [...cols].map((c) => {
        const item = new vscode.CompletionItem(c.includes(" ") ? `["${c}"]` : c, vscode.CompletionItemKind.Field);
        item.detail = `a column of @${dot[1].trim()}`;
        return item;
      });
    }
    const fnItem = (name, def, file) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
      item.detail = `${def.signature} — ${relToRoot(doc, file)}`;
      if (def.doc) item.documentation = def.doc;
      return item;
    };
    // a module's functions, after its name and a dot — in a derivation only
    const member = /(?<![\w.@])((?:[A-Za-z_]\w*\.)+)\w*$/.exec(before);
    const used = /aot\.use\(\s*(["'])(.*?)\1\s*\)\.\w*$/.exec(before);
    if ((member || used) && /(^|\s)=/.test(before)) {
      const file = used ? usedFileOf(doc, used[2]) : moduleFileOf(doc, member[1].slice(0, -1));
      return file ? [...fileDefs(file)].map(([name, def]) => fnItem(name, def, file)) : [];
    }
    // the head of a derivation: '=' opening it, and at most the name being typed
    if (!/(^|\s)=\s*[A-Za-z_]?\w*$/.test(before)) return [];
    const items = [];
    for (const [name, def] of sidecarDefs(doc)) items.push(fnItem(name, def, sidecarPath(doc)));
    for (const name of PY_PRELOADED) {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Module);
      item.detail = "available in every formula";
      items.push(item);
    }
    for (const [name, where] of repoModuleNames(doc)) {
      if (PY_PRELOADED.includes(name)) continue;
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Module);
      item.detail = `${where} — a module of this repository`;
      items.push(item);
    }
    return items;
  },
};

// --- the commands -----------------------------------------------------------

async function showPythonEnvironment() {
  const editor = vscode.window.activeTextEditor;
  const doc = editor && editor.document;
  if (!doc || doc.languageId !== "aot") {
    return vscode.window.showInformationMessage("AOT: open an .aot file to see the Python it would run with.");
  }
  if (!pythonEnabled() || !workspaceTrusted()) return pythonGate(doc);
  const SET_UP = "Set Up Python Environment";
  const offerSetUp = (pick) => (pick === SET_UP ? vscode.commands.executeCommand("aot.setUpPython") : undefined);
  let entry;
  try {
    entry = pySession(doc);
    await entry.starting;
    pyTouch(doc, entry);
  } catch (e) {
    pyStop(doc.uri.toString(), "failed to start");
    return vscode.window.showErrorMessage(`AOT: ${e.message}`, SET_UP).then(offerSetUp);
  }
  const h = entry.hello;
  const project = entry.cmd && entry.cmd.project;
  const libs = Object.entries(h.libraries || {});
  const missing = libs.filter(([, v]) => !v).map(([k]) => k);
  const g = h.guards || {};
  const withheld = (entry.withheld || []).length;
  const detail = [
    project ? `uv environment: ${relToRepo(doc, project)}/${path.basename(uvenv.venvDir(project, process.platform))}` : `No uv environment — the interpreter aot.python.path names, else ${python.defaultPythons(process.platform).join(" or ")} on PATH`,
    h.executable, "",
    ...libs.map(([k, v]) => `${v ? "✓" : "✗"} ${k}${v ? " " + v : ""}`), "",
    "Held to:",
    `  memory — ${g.memory || "not limited"}`,
    `  other programs — ${g.subprocess || "allowed"}`,
    `  the network — ${g.network || "allowed"}`,
    `  credentials — ${g.credentials || "not protected"}${withheld ? `; ${withheld} environment variable${withheld === 1 ? "" : "s"} holding secrets withheld` : ""}`,
    "Python's own guards stop the ordinary calls, not code written to get round them.", "",
    !missing.length ? "Everything listed is installed."
      : project ? `Add what you need of the rest to ${relToRepo(doc, project)}/pyproject.toml, then run AOT: Set Up Python Environment.`
        : `Install the rest with:\n"${h.executable}" -m pip install ${missing.join(" ")}\n\nor give this repository an environment of its own with AOT: Set Up Python Environment (uv).`,
  ].join("\n");
  return vscode.window.showInformationMessage(`AOT: Python ${h.python}`, { modal: true, detail }, SET_UP).then(offerSetUp);
}

// A name the derivation calls that no one defines: the builtins, the
// preloaded names and Python's own words are everyone's.
const PY_BUILTINS = new Set([
  "abs", "all", "any", "ascii", "bin", "bool", "bytes", "callable", "chr", "complex", "dict", "dir",
  "divmod", "enumerate", "filter", "float", "format", "frozenset", "getattr", "hasattr", "hash", "hex",
  "id", "int", "isinstance", "issubclass", "iter", "len", "list", "map", "max", "min", "next", "object",
  "oct", "open", "ord", "pow", "print", "range", "repr", "reversed", "round", "set", "slice", "sorted",
  "str", "sum", "super", "tuple", "type", "vars", "zip", "exit", "quit", "_aot_ref",
  "if", "else", "for", "in", "not", "and", "or", "lambda", "is", "print",
]);
function undefinedCalls(doc, source) {
  const defs = sidecarDefs(doc);
  const out = [];
  for (const m of source.matchAll(/(?<![.\w@])([A-Za-z_]\w*)\s*\(/g)) {
    const name = m[1];
    if (defs.has(name) || PY_BUILTINS.has(name) || PY_PRELOADED.includes(name)) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

async function openSidecarAt(doc, line) {
  if (!vscode.window.showTextDocument) return;
  const shown = await vscode.window.showTextDocument(vscode.Uri.file(sidecarPath(doc)), { preview: false });
  if (shown && typeof line === "number") {
    const pos = new vscode.Position(line, 0);
    shown.selection = new vscode.Selection(pos, pos);
    shown.revealRange(new vscode.Range(line, 0, line, 0));
  }
}

function sidecarText(doc) {
  try { return fs.readFileSync(sidecarPath(doc), "utf8"); } catch { return ""; }
}

function writeSidecar(doc, text) {
  fs.mkdirSync(path.dirname(sidecarPath(doc)), { recursive: true });
  fs.writeFileSync(sidecarPath(doc), text);
  fileHashCache.delete(sidecarPath(doc));
  calcEpoch++;
  defsCache.delete(sidecarPath(doc));
}

// Lightbulb: a stub for a function a derivation calls and nobody defines.
async function createPythonFunction(uri, name) {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri);
  if (!doc || !/^[A-Za-z_]\w*$/.test(name || "")) return;
  const before = fs.existsSync(sidecarPath(doc)) ? fileDigest(sidecarPath(doc)) : null;
  let text = sidecarText(doc) || SIDECAR_HEADER(docRootName(doc));
  if (!new RegExp(`^def\\s+${name}\\s*\\(`, "m").test(text)) {
    text = text.replace(/\s*$/, "\n") + `\n\ndef ${name}():\n    """What ${name} computes."""\n    raise NotImplementedError("write ${name} in aot.files/${path.basename(sidecarPath(doc))}")\n`;
    writeSidecar(doc, text);
    await reconsentAfterWrite(sidecarPath(doc), before);
  }
  const def = sidecarDefs(doc).get(name);
  await openSidecarAt(doc, def ? def.line : 0);
}

const snake = (s) => {
  const out = String(s).trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return !out ? "value" : /^\d/.test(out) ? "_" + out : out;
};

// Lightbulb: the derivation's expression becomes a function in the sidecar,
// each `@` reference a parameter, and the line calls it with them.
async function movePythonToSidecar(uri, line) {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri);
  if (!doc) return;
  const h = pythonHostsIn(doc).find((x) => x.line - 1 === line);
  if (!h) return;
  const ctx = { lines: doc.getText().split(/\r?\n/), registry: formulaRegistry(doc), rootName: docRootName(doc), index: pyHostIndex(doc, pythonHostsIn(doc)) };
  const r = python.resolveHost(h, ctx);
  if (r.errors.length) return vscode.window.showWarningMessage(`AOT: fix the reference first — ${r.errors[0]}`);
  const defs = sidecarDefs(doc);
  const base = snake(h.kind === "concept" ? h.node.name : h.node ? h.node.name : h.address.split("@").pop());
  let name = base;
  for (let k = 2; defs.has(name) || PY_BUILTINS.has(name) || PY_PRELOADED.includes(name); k++) name = `${base}_${k}`;
  // one parameter per distinct reference, named after it
  const params = new Map(); // reference text -> parameter
  for (const s of r.spans) {
    if (params.has(s.text)) continue;
    let p = snake(s.text.replace(/^@/, "").replace(/@/g, " "));
    while ([...params.values()].includes(p) || p === name) p += "_";
    params.set(s.text, p);
  }
  let body = "";
  let last = 0;
  for (const s of r.spans) {
    body += h.source.slice(last, s.start) + params.get(s.text);
    last = s.start + s.length;
  }
  body += h.source.slice(last);
  const before = fs.existsSync(sidecarPath(doc)) ? fileDigest(sidecarPath(doc)) : null;
  const text = (sidecarText(doc) || SIDECAR_HEADER(docRootName(doc))).replace(/\s*$/, "\n")
    + `\n\ndef ${name}(${[...params.values()].join(", ")}):\n    return ${body}\n`;
  writeSidecar(doc, text);
  await reconsentAfterWrite(sidecarPath(doc), before);
  const call = `${name}(${[...params.keys()].join(", ")})`;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(doc.uri, new vscode.Range(h.line - 1, h.startCol + 1, h.line - 1, h.endCol), call);
  await vscode.workspace.applyEdit(edit);
  const def = sidecarDefs(doc).get(name);
  await openSidecarAt(doc, def ? def.line : 0);
}

// The Python lightbulbs on a derivation's line.
function pythonActions(doc, range) {
  const h = pythonHostsIn(doc).find((x) => x.line - 1 === range.start.line);
  if (!h || !h.source) return [];
  const actions = [];
  const run = new vscode.CodeAction("Calculate now (F9)", vscode.CodeActionKind.QuickFix);
  run.command = { command: "aot.recomputeFormulas", title: "Calculate now" };
  actions.push(run);
  const file = `aot.files/${path.basename(sidecarPath(doc))}`;
  for (const name of undefinedCalls(doc, h.source)) {
    const create = new vscode.CodeAction(`Create '${name}()' in ${file}`, vscode.CodeActionKind.QuickFix);
    create.command = { command: "aot.createPythonFunction", title: `Create '${name}()'`, arguments: [doc.uri.toString(), name] };
    actions.push(create);
  }
  const move = new vscode.CodeAction(`Move this formula into ${file}`, vscode.CodeActionKind.RefactorRewrite);
  move.command = { command: "aot.movePythonToSidecar", title: "Move this formula into the sidecar", arguments: [doc.uri.toString(), h.line - 1] };
  actions.push(move);
  return actions;
}

// --- flipping a Concept between its two forms --------------------------------
// A table is pure shorthand for the '- Example' lines it parses to, so one
// Concept has two spellings and the choice between them is about how the
// data reads, not about what it says. This key writes the Concept under the
// cursor out in the other one. The conversion itself is pure (derive.js);
// what lives here is finding the Concept the cursor is standing in and
// putting the edit — and the cursor — where the writer expects them.

// The Concept the cursor is in: the nearest one at or above the cursor's
// line, so standing on a row, a cell, an attribute, a value, or the
// Concept's own line all name the same Concept. A separator row carries no
// node, so a cursor on one is read from its table's header line instead.
function conceptAtCursor(root, nodes, lines, line) {
  let at = line + 1; // the parse counts lines from 1
  if (!nodes.some((n) => n.line === at)) {
    const block = table.blockAt(lines, line);
    if (block) at = block.start + 1;
  }
  const here = nodes.filter((n) => n.line === at);
  // a table header line holds the Concept it names and its columns: the
  // Concept is the one to take
  const start = here.find((n) => n.kind === KIND.CONCEPT) || here[0];
  if (!start) return null;
  for (let n = start; n; n = n.parent) if (n.kind === KIND.CONCEPT && n.line > 0) return n;
  return null;
}

let flipDiagnostics = null; // the "aot-flip" collection: why a flip stopped

async function toggleTableForm(editor) {
  const doc = editor.document;
  if (doc.languageId !== "aot") return;
  const rootName = docRootName(doc);
  let tree;
  try { tree = lint(doc.getText(), rootName); }
  catch { return vscode.window.showWarningMessage("AOT: the file does not parse — fix it before flipping a Concept's form."); }
  const lines = doc.getText().split(/\r?\n/);
  const concept = conceptAtCursor(tree.root, tree.nodes, lines, editor.selection.active.line);
  if (!concept) {
    return vscode.window.showWarningMessage(
      "AOT: put the cursor on a Concept — its line, its table, or one of its Examples — to flip between a table and free text.");
  }
  // a shape a table has no place for stops the flip before it loses anything,
  // and says so on the lines that need the change; the next edit clears it
  const blocked = derive.flipBlockers(lines, concept, rootName);
  if (flipDiagnostics) {
    flipDiagnostics.set(doc.uri, blocked.map((b) => {
      const at = b.line - 1;
      const d = new vscode.Diagnostic(doc.lineAt(at).range, b.message, vscode.DiagnosticSeverity.Error);
      d.source = "aot-flip";
      return d;
    }));
  }
  if (blocked.length) {
    vscode.window.setStatusBarMessage(`AOT: '${concept.name}' stays as it is — see the Problems panel for what to change first.`, 6000);
    return;
  }
  const edit = derive.flipForm(lines, concept, rootName);
  if (!edit) {
    return vscode.window.showWarningMessage(`AOT: '${concept.name}' has no line of its own to flip.`);
  }
  // the idea the cursor is on — a cell, a value, an Example, a column — so
  // it stays on that idea in the other form, whatever line it moves to
  const idea = derive.ideaAt(lines, tree.nodes, concept, editor.selection.active);
  // the whole document is rewritten, every table in it re-aligned; it
  // computes nothing — a flip is a re-spelling, not a recalculation
  const next = lines.slice();
  next.splice(edit.from, edit.to - edit.from + 1, ...edit.block);
  await rewriteDocument(editor, next);
  // read back as it now stands, re-aligning included — a table above that
  // the re-align redrew may have moved every line under it
  let landed = null;
  try {
    const text = editor.document.getText();
    const after = lint(text, rootName);
    landed = derive.positionOf(text.split(/\r?\n/), after.root, after.nodes, idea, edit.from);
  } catch { /* the Concept's first line, below */ }
  const at = landed ? landed.line : Math.min(edit.from, editor.document.lineCount - 1);
  const character = landed ? landed.character : editor.document.lineAt(at).firstNonWhitespaceCharacterIndex;
  editor.selection = new vscode.Selection(at, character, at, character);
  editor.revealRange(new vscode.Range(at, character, at, character));
  vscode.window.setStatusBarMessage(
    edit.form === "table"
      ? `AOT: '${concept.name}' written as a table — the same key writes it back as free text.`
      : `AOT: '${concept.name}' written as free text — the same key writes it back as a table.`, 5000);
}

// AOT: Copy Formula to Sibling Examples — the line-form copy-down: the
// derivation under the cursor lands on the same attribute of every sibling
// Example (adding the line where the attribute is absent). The copies hold no
// value until they calculate.
async function copyFormulaToSiblings(editor) {
  const doc = editor.document;
  if (doc.languageId !== "aot") return;
  const rootName = path.basename(doc.fileName).replace(/\.[^.]*$/, "");
  const { root, nodes } = lint(doc.getText(), rootName);
  const lines = doc.getText().split(/\r?\n/);
  const ops = derive.copyToSiblings(root, nodes, lines, editor.selection.active.line);
  if (!ops) return;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  await editor.edit((b) => {
    for (const op of ops) {
      if (op.type === "replace") {
        b.replace(doc.lineAt(op.line - 1).range, op.text);
      } else if (op.afterLine >= doc.lineCount) {
        const last = doc.lineCount - 1;
        b.insert(new vscode.Position(last, doc.lineAt(last).text.length), eol + op.text);
      } else {
        b.insert(new vscode.Position(op.afterLine, 0), op.text + eol);
      }
    }
  });
}

// Append a word to aot.acceptedWords (user settings, case-insensitive). The
// configuration change re-lints every open document, so the finding clears.
async function acceptWord(word) {
  const config = vscode.workspace.getConfiguration("aot");
  const words = config.get("acceptedWords", []) || [];
  const low = String(word).toLowerCase();
  if (words.some((w) => String(w).toLowerCase() === low)) return;
  await config.update("acceptedWords", [...words, low], vscode.ConfigurationTarget.Global);
}

// Spelling checks on or off, from Ctrl+. (aot.spellingHints, user settings).
// The configuration change re-lints every open document.
async function toggleSpelling() {
  const config = vscode.workspace.getConfiguration("aot");
  await config.update("spellingHints", !config.get("spellingHints", true), vscode.ConfigurationTarget.Global);
}

// Record that two Concept names are two ideas (aot.distinctConcepts, user
// settings). The pair is stored order-free and lowercased, so it is dismissed
// whichever of the two the lightbulb was opened on. The configuration change
// re-lints every open document, so the warning clears on both sides at once.
async function acceptDistinct(a, b) {
  const config = vscode.workspace.getConfiguration("aot");
  const pairs = config.get("distinctConcepts", []) || [];
  const key = synonyms.pairKey(a, b);
  if (pairs.some((p) => {
    const [x, y] = String(p).split("|");
    return x && y && synonyms.pairKey(x.trim(), y.trim()) === key;
  })) return;
  await config.update("distinctConcepts", [...pairs, key], vscode.ConfigurationTarget.Global);
}

// Rename a Concept in the active document through the rename engine, so every
// reference to it follows exactly as F2 would move them. The lightbulb on a
// synonym warning uses it to fold one of the two names into the other.
async function renameConcept(from, to) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "aot") return;
  const doc = editor.document;
  const analysis = analysisByDoc.get(doc.uri.toString()) || analyse(doc);
  const low = String(from).toLowerCase();
  const node = (analysis.nodes || []).find(
    (n) => n.kind === KIND.CONCEPT && n.line && String(n.name).toLowerCase() === low);
  if (!node) return;
  const text = doc.lineAt(node.line - 1).text;
  const col = text.indexOf(node.name);
  if (col === -1) return;
  let edit;
  try {
    edit = renameProvider.provideRenameEdits(doc, new vscode.Position(node.line - 1, col), to);
  } catch (e) {
    vscode.window.showWarningMessage(`AOT: could not rename '${from}' — ${e.message}`);
    return;
  }
  if (edit) await vscode.workspace.applyEdit(edit);
}

// --- the CSV mirror -----------------------------------------------------------
// Every Concept with Examples lives twice: in its .aot, and as a CSV named
// after it in the repository's 'aot.files'. One rule keeps the two in step:
// the file saved last overrides the other (csvsync.js), even where the other
// was edited too. Their save times decide, so nothing needs remembering. Every
// sync point applies it: a .aot save, a .aot saved by another program, a CSV
// edit, the catch-up when the editor starts, and AOT: Sync CSVs Now (the only
// one, in manual mode). Both directions write only when the content genuinely
// differs, which is what stops the two from chasing each other. Saving also
// archives a CSV no Concept speaks for.

const syncEnabled = () => vscode.workspace.getConfiguration("aot").get("tableCsvSync", true);
// auto: every sync point; manual: AOT: Sync CSVs Now alone
const syncManual = () => vscode.workspace.getConfiguration("aot").get("tableCsvSyncMode", "auto") === "manual";

const csvName = (name) => name.replace(/[\\/:*?"<>|]/g, "-") + ".csv";

// Two CSV texts hold the same data when they differ only in line endings or
// a byte-order mark. The mirror writes LF on every platform, but a CSV is
// exactly the file a user opens in something else — Excel and Notepad write
// CRLF back on Windows (Excel's 'CSV UTF-8' a BOM too), and git hands out
// CRLF wherever these are committed with 'text=auto'. Compare the bytes and
// that round trip looks like an edit: the watcher folds a grid that never
// changed, and the next save rewrites the file, for a diff nobody made.
const csvTextOf = (t) => String(t).replace(/^﻿/, "").replace(/\r\n/g, "\n");
const sameCsvText = (a, b) => csvTextOf(a) === csvTextOf(b);

// The workspace root a document belongs to (or its own folder, standalone).
function workspaceRoot(doc) {
  const folder = vscode.workspace.getWorkspaceFolder && vscode.workspace.getWorkspaceFolder(doc.uri);
  const ws = folder || (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]);
  return ws ? ws.uri.fsPath : path.dirname(doc.fileName);
}

// The repository a path sits in: the nearest ancestor holding a '.git' — a
// directory in a clone, a *file* in a worktree or a submodule, so both are
// tested for existence rather than for being a folder. Null outside a
// repository, which is a real answer and not a failure.
function repoRootOf(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null; // the filesystem root: no repository above
    dir = up;
  }
}

// A repository has exactly one 'aot.files', at its root — the walk starts at
// the .aot's own folder and stops at the repository, so a file opened on its
// own, a repo opened as several workspace folders, and a folder opened below
// the root all answer with the same place, and a nested repo (a submodule)
// keeps its own. Only a file in no repository at all falls back to the
// workspace root, which is where every file used to go.
const aotRoot = (doc) =>
  (doc.fileName && repoRootOf(path.dirname(doc.fileName))) || workspaceRoot(doc);

// Set on activation: watchers for an 'aot.files' the workspace globs cannot
// see, because the repository root is above the folder that was opened.
let watchAotRoot = () => {};

// Set on activation: judge every open document again, for a change that
// lives outside any of them (the formula store's parked constraints).
let relintAll = () => {};

// One 'aot.files' folder holds every table's CSV. CSVs are named plainly
// after their Concept, so every .aot in the repo shares one folder; two
// files with a same-named table share one CSV (the repo-wide
// duplicate-Concept warning makes that visible).
const aotFilesDir = (doc) => path.join(aotRoot(doc), "aot.files");

// Every .aot file under a root, skipping heavy and generated folders.
function scanAotFiles(root) {
  const out = [];
  const skip = new Set(["node_modules", ".git", "aot.files"]);
  const walk = (d) => {
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!skip.has(e.name)) walk(p);
      } else if (e.isFile() && /\.aot$/i.test(e.name)) out.push(p);
    }
  };
  walk(root);
  return out;
}

// Every CSV name the repo claims — the shared folder means a CSV is an
// orphan only when *no* file speaks for it. Two things speak for one: a
// table that would write it, and a **file-path value that points at it** —
// a CSV copied in as evidence is referenced, not abandoned, and archiving it
// would break the very link that names it.
const AOT_FILES_REF = /aot\.files[\\/]([^\s|`"'<>]+)/g;
// What one .aot speaks for: the aot.files it cites by path, the Concepts it
// would mirror with the grid each would write, and — only when the file will
// not parse — the names of the complete tables it still speaks for.
function mirrorFacts(fsPath, text) {
  const rootName = path.basename(fsPath).replace(/\.[^.]*$/, "");
  const refs = [];
  for (const m of text.matchAll(AOT_FILES_REF)) refs.push(path.basename(m[1]).toLowerCase());
  // a value that is a path and nothing else is read whole, the spaces in its
  // name and all: 'aot.files/Q3 data.csv'
  for (const f of urls.findFiles(text.split(/\r?\n/), (t) => (/(?:^|[\\/])aot\.files[\\/]/.test(t) ? t : null))) {
    refs.push(path.basename(f.path.replace(/\\/g, "/")).toLowerCase());
  }
  try {
    const { root: r, nodes } = lint(text, rootName);
    const grids = [];
    for (const g of derive.mirrorGrids(r, nodes)) {
      if (g.rows.length) grids.push({ name: g.name, grid: [g.header, ...g.rows] });
    }
    return { refs, grids, fallback: null };
  } catch {
    // an unparseable file still speaks for its complete tables — though it
    // owns nothing, which is why the two readings are kept apart here
    return { refs, grids: [], fallback: table.tablesOf(text.split(/\r?\n/), rootName).map((t) => t.name) };
  }
}

// The same, cached against the file's text — every save asks what every .aot
// in the repo speaks for, and every hand edit of a CSV asks which file owns
// it; without this both re-lint the whole repository each time. Reading a
// file is cheap beside linting it, and the text is the one test that cannot
// be fooled: a file rewritten within one tick of the clock to the same size
// (`100` becoming `110`, by a pull or a script) keeps its mtime and size. A
// file open in the editor is read from its live text instead, so it is
// computed fresh and never cached here.
const mirrorCache = new Map(); // fsPath -> { text, refs, grids, fallback }

function mirrorFactsOf(fsPath, currentDoc) {
  if (currentDoc && fileKey(fsPath) === fileKey(currentDoc.fileName)) {
    return mirrorFacts(fsPath, currentDoc.getText());
  }
  let text;
  try { text = fs.readFileSync(fsPath, "utf8"); } catch { mirrorCache.delete(fsPath); return null; }
  const hit = mirrorCache.get(fsPath);
  if (hit && hit.text === text) return hit;
  const entry = { text, ...mirrorFacts(fsPath, text) };
  mirrorCache.set(fsPath, entry);
  return entry;
}

function globalCsvNames(root, currentDoc) {
  const names = new Set();
  for (const f of scanAotFiles(root)) {
    const facts = mirrorFactsOf(f, currentDoc);
    if (!facts) continue;
    for (const ref of facts.refs) names.add(ref);
    // every Concept with Examples in its scope speaks for its CSV — tables
    // and line form alike, one union file per Concept
    for (const g of facts.grids) names.add(csvName(g.name).toLowerCase());
    for (const name of facts.fallback || []) names.add(csvName(name).toLowerCase());
  }
  return names;
}

// Every Concept the repo mirrors, indexed by its lowercased name: the .aot
// files that own it — written as a table, line form, or both, one idea, one
// CSV — each with the grid that file would write. Built in one pass, because
// a whole-folder import would otherwise re-scan and re-lint every .aot once
// per CSV.
function ownerIndex(root) {
  const index = new Map();
  for (const f of scanAotFiles(root)) {
    const facts = mirrorFactsOf(f);
    if (!facts) continue;
    // an unparseable file owns nothing, so only the grids count here
    for (const g of facts.grids) {
      const low = g.name.toLowerCase();
      if (!index.has(low)) index.set(low, []);
      index.get(low).push({ file: f, grid: g.grid });
    }
  }
  return index;
}

// A CSV whose Concept no table anywhere still has is not deleted — it is
// prefixed with '_' so it is kept as an archive and skipped by the fold-back
// watcher. Only .csv files, only in this folder, never recursive.
function cleanupOrphans(dir, expected) {
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    if (!/\.csv$/i.test(entry) || entry.startsWith("_")) continue;
    if (expected.has(entry.toLowerCase())) continue;
    const from = path.join(dir, entry), to = path.join(dir, "_" + entry);
    try { fs.renameSync(from, to); } catch { /* a held lock loses this round; the next save retries */ }
  }
}

// The .aot files a Concept lives in — one, or several that each spell part
// of it — each with the grid it mirrors and its document when one is open.
// Read as last saved, except `current` (the document being saved, its
// mirrorFacts already read as `currentFacts`), and with `live` every open
// document as it stands in the editor, unsaved edits and all.
function ownersFrom(index, name, { live, current, currentFacts } = {}) {
  const out = [];
  const low = String(name).toLowerCase();
  for (const e of index.get(low) || []) {
    const open = openDocFor(e.file);
    const isCurrent = current && fileKey(current.fileName) === fileKey(e.file);
    const doc = isCurrent ? current : live ? open : null;
    if (!doc) { out.push({ file: e.file, doc: open, grid: e.grid }); continue; }
    const facts = isCurrent && currentFacts ? currentFacts : mirrorFacts(e.file, doc.getText());
    const g = facts.grids.find((x) => x.name.toLowerCase() === low);
    if (g) out.push({ file: e.file, doc: open || doc, grid: g.grid });
  }
  return out;
}

// Does a file's grid list the Example `row` (case aside)?
const listsRow = (owner, row) => owner.grid.slice(1).some((r) => String(r[0]).trim().toLowerCase() === String(row).trim().toLowerCase());

// Write a CSV. Never over a CSV open here with unsaved edits, and never in
// silence when another program holds it locked (Excel does, with the workbook
// open): either is said, and the next sync tries again.
function writeCsvFile(csvPath, grid) {
  const csv = table.toCsv(grid);
  let onDisk = null;
  try { onDisk = fs.readFileSync(csvPath, "utf8"); } catch { /* none yet */ }
  if (onDisk !== null && sameCsvText(onDisk, csv)) {
    mirrorWrote.set(fileKey(csvPath), csv);
    return true;
  }
  const openCsv = openDocFor(csvPath);
  if (openCsv && openCsv.isDirty) {
    vscode.window.showWarningMessage(`'${path.basename(csvPath)}' has unsaved edits — save or revert it, then save the .aot again to re-mirror.`);
    return false;
  }
  try {
    fs.mkdirSync(path.dirname(csvPath), { recursive: true });
    fs.writeFileSync(csvPath, csv);
  } catch {
    vscode.window.showWarningMessage(`'${path.basename(csvPath)}' is open in another program — close it and save the .aot again to re-mirror.`);
    return false;
  }
  mirrorWrote.set(fileKey(csvPath), csv);
  return true;
}

// A Concept's CSV, written as its .aot files say it — once every one of them
// is saved: a file with unsaved edits writes it on its own save.
function writeMirror(root, name) {
  const index = ownerIndex(root);
  if (sharersOfCsv(index, name).length) return false;
  const owners = ownersFrom(index, name);
  if (!owners.length || owners.some((o) => o.doc && o.doc.isDirty)) return false;
  const grid = csvsync.unionGrids(owners.map((o) => o.grid));
  return grid ? writeCsvFile(path.join(root, "aot.files", csvName(name)), grid) : false;
}

// Saving a .aot makes it the file saved last: each Concept it mirrors is
// written out, over whatever its CSV says.
//
// Unless that save is the mirror's own. A CSV folding in saves the .aot it
// folded into, and that says nothing about the other CSVs of the file: they
// were edited too, perhaps with the editor closed, and writing over them here
// would lose those edits before their turn came. So a fold's save settles them
// by the rule instead (csvSavedLast, which does not count it).
function syncAotToCsv(doc) {
  if (doc.languageId !== "aot" || !isRealDoc(doc) || !syncEnabled() || syncManual()) return;
  if (!/\.aot$/i.test(doc.fileName)) return;
  const dir = aotFilesDir(doc);
  const root = path.dirname(dir);
  watchAotRoot(root);
  if (fs.existsSync(dir)) cleanupOrphans(dir, globalCsvNames(root, doc));
  // every Concept with Examples in its scope — a table, line form, or both,
  // one idea, one CSV — read once for the whole save
  const facts = mirrorFacts(doc.fileName, doc.getText());
  const names = [...new Map(facts.grids.map((g) => [csvName(g.name).toLowerCase(), g.name])).values()];
  const index = ownerIndex(root);
  // a Concept this file spoke for until this save: its CSV still lists this
  // file's rows, and would hand them to the file that spells the rest of it
  const key = fileKey(doc.fileName);
  const owned = ownedBeforeSave.get(key);
  ownedBeforeSave.delete(key);
  const speaks = new Set(facts.grids.map((g) => g.name.toLowerCase()));
  for (const name of owned || []) if (!speaks.has(name.toLowerCase())) writeMirror(root, name);
  const foldSave = foldSaving.has(key);
  for (const name of names) {
    if (foldSave) {
      settleSoon(root, name);
      continue;
    }
    // two Concepts writing one file: neither may write over the other
    if (sharersOfCsv(index, name).length) {
      warnSharedCsv(index, name);
      continue;
    }
    const csvPath = path.join(dir, csvName(name));
    // a Concept several files spell is mirrored whole, every file's rows —
    // the file being saved among them, whatever the index has read of it
    const owners = ownersFrom(index, name, { current: doc, currentFacts: facts });
    if (!owners.some((o) => fileKey(o.file) === fileKey(doc.fileName))) {
      const own = facts.grids.find((g) => g.name.toLowerCase() === name.toLowerCase());
      if (own) owners.unshift({ file: doc.fileName, doc, grid: own.grid });
    }
    const grid = csvsync.unionGrids(owners.map((o) => o.grid));
    if (grid) writeCsvFile(csvPath, grid);
  }
}

// A .aot saved by something other than this editor — another program, a pull —
// is a save like any other, though no save event says so: each Concept whose
// CSV no longer says what it says is settled, which writes the CSV out.
function syncAotSavedElsewhere(uri) {
  const fsPath = uri.fsPath;
  if (!syncEnabled() || syncManual() || !/\.aot$/i.test(fsPath)) return;
  const before = mirrorCache.get(fsPath);
  const facts = mirrorFactsOf(fsPath);
  const root = aotRoot({ fileName: fsPath, uri });
  writeMirrorsItLeft(root, before, facts);
  if (!facts || !facts.grids.length) return;
  const index = ownerIndex(root);
  for (const { name } of facts.grids) {
    if (sharersOfCsv(index, name).length) continue;
    const grid = csvsync.unionGrids(ownersFrom(index, name).map((o) => o.grid));
    if (!grid) continue;
    let onDisk = null;
    try { onDisk = fs.readFileSync(path.join(root, "aot.files", csvName(name)), "utf8"); } catch { /* none yet */ }
    if (onDisk === null || !sameCsvText(onDisk, table.toCsv(grid))) settleSoon(root, name);
  }
}

// A Concept a file no longer speaks for, or a file gone altogether: its CSV is
// written from the files that still spell the Concept, so the rows that went
// are not handed to them at the next catch-up. Answers nothing; a Concept no
// file speaks for any more is archived by the next save (cleanupOrphans).
function writeMirrorsItLeft(root, before, after) {
  if (!before || !before.grids) return;
  const speaks = new Set(((after && after.grids) || []).map((g) => g.name.toLowerCase()));
  for (const g of before.grids) if (!speaks.has(g.name.toLowerCase())) writeMirror(root, g.name);
}

// One settle at a time per repository: a save and the watcher hearing the write
// it causes must never fold the same cells at once, and two CSVs of one .aot
// must never edit that file at once.
const settling = new Map(); // repository root -> the settle in flight
function settleSoon(root, name, opts) {
  const k = fileKey(root);
  const next = (settling.get(k) || Promise.resolve()).then(() => settleCsv(root, name, opts)).catch(() => false);
  settling.set(k, next);
  next.then(() => { if (settling.get(k) === next) settling.delete(k); });
  return next;
}

// The saves the mirror itself made of a .aot, for a CSV folding in. Such a save
// moves the file's time without anyone having saved anything, so the rule must
// not count it: another CSV edited before it is still newer than the file as its
// writer last saved it. Held in memory only, and only while the file's time is
// still that save's: any later save is a real one again.
const foldSaves = new Map(); // fileKey -> { before, after }, the times either side
const foldSaving = new Set(); // fileKey while a fold's save is under way
const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
function savedAt(file) {
  const now = mtimeOf(file);
  const own = foldSaves.get(fileKey(file));
  return own && own.after === now ? own.before : now;
}

// What the mirror itself last wrote to each CSV. A CSV still saying exactly that
// was saved by nobody, whatever its time says, so it overrides nothing: the
// mirror's write is always later than the .aot it came from, and a calculation may
// have moved that .aot on since. Held in memory only.
const mirrorWrote = new Map(); // fileKey of the CSV -> the text written

// Whether the CSV was saved after every .aot it mirrors. Only saves count, so
// a document's unsaved edits say nothing here: its file's time is what stands
// against the CSV's. Two saves in one tick of the clock are a tie, which goes
// to the .aot unless the CSV is what was just heard saving (`heard`).
function csvSavedLast(csvPath, owners, heard) {
  const csvTime = mtimeOf(csvPath);
  if (csvTime === null) return false;
  for (const o of owners) {
    const aotTime = savedAt(o.file);
    if (aotTime === null) continue; // gone
    if (aotTime > csvTime || (aotTime === csvTime && !heard)) return false;
  }
  return true;
}

// The Concept a CSV file speaks for, as a name the index answers to. A file
// name cannot hold `\ / : * ? " < > |`, so `Input/Output` lives in
// `Input-Output.csv`, and the file's name alone may not be a Concept's: the
// Concept is the one that would write this file. Where two would (`Input/Output`
// and `Input-Output`), the first cell of the CSV's header says which. null when
// no Concept speaks for it.
function conceptOfCsv(index, stem, csvPath) {
  const file = `${stem}.csv`.toLowerCase();
  const hits = [...index.keys()].filter((k) => csvName(k).toLowerCase() === file);
  if (!hits.length) return null;
  let low = hits[0];
  if (hits.length > 1) {
    let raw = "";
    try { raw = fs.readFileSync(csvPath, "utf8"); } catch { /* none to read */ }
    const head = ((table.fromCsv(raw)[0] || [])[0] || "").trim().toLowerCase();
    if (!hits.includes(head)) return null;
    low = head;
  }
  return String(index.get(low)[0].grid[0][0]);
}

// The other Concepts that would write this one's CSV file.
function sharersOfCsv(index, name) {
  const file = csvName(name).toLowerCase();
  const low = String(name).toLowerCase();
  return [...index.keys()].filter((k) => k !== low && csvName(k).toLowerCase() === file);
}

const sharedCsvSaid = new Set();
function warnSharedCsv(index, name) {
  const file = csvName(name);
  if (sharedCsvSaid.has(file.toLowerCase())) return;
  sharedCsvSaid.add(file.toLowerCase());
  const names = [name, ...sharersOfCsv(index, name).map((k) => index.get(k)[0].grid[0][0])].map((n) => `'${n}'`).join(" and ");
  vscode.window.showWarningMessage(`AOT: rename one — ${names} would both write ${file}, so neither is mirrored until one has a name of its own.`);
}

// One CSV settled by the one rule (csvsync.js): saved last, the .aot files
// write it out; saved last itself, it overrides them: unsaved edits and all,
// each row into the file that lists it, and a row it lacks deleted. A CSV saying
// what the saved .aot says has nothing to say, which is what keeps the mirror's
// own write, always the later of the two, from wiping unsaved edits made since.
// `heard` says the watcher has just heard the CSV save. Answers whether a .aot
// changed.
async function settleCsv(root, name, opts = {}) {
  const csvPath = path.join(root, "aot.files", csvName(name));
  const index = ownerIndex(root);
  const owners = ownersFrom(index, name, { live: true });
  if (!owners.length) return false;
  const live = csvsync.unionGrids(owners.map((o) => o.grid));
  const raw = await readCsvSettled(csvPath);
  if (raw === null) { writeMirror(root, name); return false; }
  const saved = csvsync.unionGrids(ownersFrom(index, name).map((o) => o.grid));
  if (sameCsvText(raw, table.toCsv(saved)) || sameCsvText(raw, table.toCsv(live))) return false;
  // re-saved by a spreadsheet, long numbers shortened and nothing else: left as it
  // is, so a workbook still open is not fought over it, until the .aot's next save
  const csv = table.fromCsv(raw);
  if (csvsync.saysTheSame(csv, saved) || csvsync.saysTheSame(csv, live)) return false;
  const untouched = mirrorWrote.has(fileKey(csvPath)) && sameCsvText(raw, mirrorWrote.get(fileKey(csvPath)));
  if (untouched || !csvSavedLast(csvPath, owners, opts.heard)) { writeMirror(root, name); return false; }
  if (!csv.length) return false;
  // a name only a spreadsheet could write reads as the row the .aot holds it as
  const listed = new Set(live.slice(1).map((r) => String(r[0]).trim().toLowerCase()));
  for (const r of csv.slice(1)) if (!listed.has(String(r[0]).trim().toLowerCase())) r[0] = table.rowName(r[0]);
  const plan = csvsync.csvOverrides(csv, live);
  const folded = await applyFold(name, owners, plan);
  const deleted = plan.deletions.length ? await deleteRows(root, name, plan.deletions) : false;
  // written back as the .aot files now have it; a buffer with other unsaved
  // edits writes it on its own save
  writeMirror(root, name);
  if (folded || deleted) foldCounts.set(fileKey(root), (foldCounts.get(fileKey(root)) || 0) + 1);
  return folded || deleted;
}
const foldCounts = new Map(); // repository root -> CSVs that have changed a .aot there

// A plan's folds and erasures, each row into the files that list it — a new
// row into the first. One edit, one undo, per file; a file with no unsaved
// edits is saved after, one with them is left for its writer to save, so a
// fold never saves somebody's work in progress. Answers whether any changed.
async function applyFold(name, owners, plan) {
  if (!plan.fold && !plan.erase.length) return false;
  const header = plan.fold ? plan.fold[0] : [name];
  const rows = plan.fold ? plan.fold.slice(1) : [];
  let changed = false;
  for (let i = 0; i < owners.length; i++) {
    const o = owners[i];
    const mine = rows.filter((r) => listsRow(o, r[0]) || (i === 0 && !owners.some((x) => listsRow(x, r[0]))));
    const erase = plan.erase.filter((e) => listsRow(o, e.row));
    if (!mine.length && !erase.length) continue;
    let doc;
    try { doc = o.doc || await vscode.workspace.openTextDocument(o.file); } catch { continue; }
    let parsed;
    try { parsed = lint(doc.getText(), docRootName(doc)); } catch { continue; }
    const low = String(name).toLowerCase();
    const concept = [parsed.root, ...parsed.nodes].find((n) => n && n.kind === KIND.CONCEPT && n.name.toLowerCase() === low);
    if (!concept) continue;
    const ops = derive.updateScope(doc.getText().split(/\r?\n/), parsed.root, parsed.nodes, concept, header, mine, docRootName(doc), { erase });
    if (await applyOpsToDoc(doc, ops, `folded '${csvName(name)}' into`)) changed = true;
  }
  return changed;
}

// Ops (derive's shape) onto a document as one edit; saved after unless it
// held unsaved edits already. Answers whether anything was applied.
async function applyOpsToDoc(doc, ops, what) {
  if (!ops.length) return false;
  const wasDirty = !!doc.isDirty;
  const beforeText = doc.getText();
  const edit = new vscode.WorkspaceEdit();
  edit.set(doc.uri, opsToTextEdits(doc, ops));
  await vscode.workspace.applyEdit(edit);
  markBroughtIn(doc, beforeText); // a CSV is written by whoever edited it
  if (!wasDirty) await saveForMirror(doc, what);
  return true;
}

// The mirror's own save of a .aot, which the rule does not count (foldSaves).
async function saveForMirror(doc, what) {
  const key = fileKey(doc.fileName);
  const before = savedAt(doc.fileName);
  foldSaving.add(key);
  let saved;
  try { saved = await doc.save(); } finally { foldSaving.delete(key); }
  if (saved === false) vscode.window.showWarningMessage(`AOT: ${what} ${path.basename(doc.fileName)}, but could not save it.`);
  const after = mtimeOf(doc.fileName);
  if (before !== null && after !== null) foldSaves.set(key, { before, after });
}

// The rows a CSV saved last no longer lists go from the files that list them, a
// row's sub-rows too when the CSV dropped those as well. A row whose sub-row the
// CSV still lists stays, since deleting it would take that sub-row's parent, and
// that is said. Answers whether any file changed.
async function deleteRows(root, name, names) {
  const kept = [];
  let changed = false;
  for (const o of ownersFrom(ownerIndex(root), name, { live: true })) {
    if (!names.some((n) => listsRow(o, n))) continue;
    let doc;
    try { doc = o.doc || await vscode.workspace.openTextDocument(o.file); } catch { continue; }
    let parsed;
    try { parsed = lint(doc.getText(), docRootName(doc)); } catch { continue; }
    const low = String(name).toLowerCase();
    const concept = [parsed.root, ...parsed.nodes].find((n) => n && n.kind === KIND.CONCEPT && n.name.toLowerCase() === low);
    if (!concept) continue;
    const { ops, kept: stay } = derive.deleteExamples(doc.getText().split(/\r?\n/), parsed.root, parsed.nodes, concept, names);
    kept.push(...stay);
    if (await applyOpsToDoc(doc, ops, `deleted rows of '${csvName(name)}' from`)) changed = true;
  }
  if (kept.length) {
    vscode.window.showInformationMessage(`AOT: kept ${kept.map((n) => `'${n}'`).join(", ")} — ${kept.length === 1 ? "a row under it is" : "rows under them are"} still in ${csvName(name)}.`);
  }
  writeMirror(root, name);
  return changed;
}

// Excel does not write a CSV in place: it writes a temp file and renames it
// over the target, so a watcher event can land in the instant the name has
// nothing behind it — and a workbook still open holds a lock besides.
// Neither lasts long, so read again a few times before giving the edit up
// rather than dropping it in silence.
const csvWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CSV_READ_TRIES = 3, CSV_READ_PAUSE_MS = 150;
async function readCsvSettled(csvPath) {
  for (let attempt = 1; ; attempt++) {
    try { return fs.readFileSync(csvPath, "utf8"); } catch {
      if (attempt >= CSV_READ_TRIES) return null;
      await csvWait(CSV_READ_PAUSE_MS);
    }
  }
}

// A CSV in an 'aot.files' changed on disk: settled against the .aot files
// that own its Concept. Our own write echoing back says what the .aot says
// already, and settles nothing. Answers whether a .aot changed.
async function syncCsvIntoAot(uri) {
  if (!syncEnabled() || syncManual()) return false;
  const csvPath = uri.fsPath;
  const dir = path.dirname(csvPath);
  if (path.basename(dir) !== "aot.files") return false;
  if (path.basename(csvPath).startsWith("_")) return false; // an archived orphan, not synced
  const root = path.dirname(dir);
  const name = conceptOfCsv(ownerIndex(root), path.basename(csvPath).replace(/\.csv$/i, ""), csvPath);
  return name ? settleSoon(root, name, { heard: true }) : false;
}

// One save from Excel is several events — the temp file's rename shows up
// as a delete, a create and a change within a few milliseconds — and two
// folds of one CSV running at once would both measure the same lines and
// then both edit them. So the burst settles into a single fold. The promise
// is the fold's, so awaiting the event still awaits the result.
const csvPending = new Map(); // csv path -> the settling fold
const CSV_SETTLE_MS = 80;
function onCsvFsEvent(uri) {
  const key = fileKey(uri.fsPath);
  let entry = csvPending.get(key);
  if (entry) clearTimeout(entry.timer);
  else {
    entry = {};
    entry.promise = new Promise((resolve) => { entry.resolve = resolve; });
    csvPending.set(key, entry);
  }
  entry.timer = setTimeout(() => {
    csvPending.delete(key);
    entry.resolve(syncCsvIntoAot(uri));
  }, CSV_SETTLE_MS);
  return entry.promise;
}

// Settle every CSV in a repository's aot.files with the .aot files that own
// it. The watcher only hears an edit made while the editor is running, so a
// CSV changed in Excel with the window closed — or a .aot changed by a pull —
// would otherwise wait for the next save to be found. Catching the folder up
// once on activation closes that window, and an unchanged folder costs
// nothing. AOT: Sync CSVs Now (`manual`) does the same by hand, and writes
// the CSV of every Concept that has none yet besides — the only sync there
// is in manual mode. Answers how many CSVs changed a .aot.
async function importCsvFolder(root, opts) {
  const manual = !!(opts && opts.manual);
  if (!syncEnabled() || (syncManual() && !manual)) return 0;
  const dir = path.join(root, "aot.files");
  const index = ownerIndex(root);
  const names = new Map(); // lowercased -> the name a CSV is written under
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { /* no folder yet */ }
  for (const entry of entries) {
    if (!/\.csv$/i.test(entry) || entry.startsWith("_")) continue;
    const name = conceptOfCsv(index, entry.replace(/\.csv$/i, ""), path.join(dir, entry));
    if (name) names.set(name.toLowerCase(), name); // an orphan waits for a save to archive it
  }
  if (manual) {
    for (const [low, owners] of index) if (!names.has(low)) names.set(low, String(owners[0].grid[0][0]));
  }
  // one at a time, never in parallel: two CSVs can fold into one .aot, and
  // each fold edits and saves that document. A save a fold makes may settle
  // the file's other CSVs before their turn here, so the count is of what
  // happened rather than of the turns that did it.
  const already = foldCounts.get(fileKey(root)) || 0;
  for (const name of names.values()) await settleSoon(root, name);
  const folded = (foldCounts.get(fileKey(root)) || 0) - already;
  if (folded && !(opts && opts.silent)) {
    vscode.window.setStatusBarMessage(`AOT: ${folded} CSV file${folded === 1 ? "" : "s"} folded into the .aot`, 4000);
  }
  return folded;
}

// Every repository root the CSV watchers cover, so the catch-up reaches
// exactly the folders the live sync does — the workspace folders, and the
// repo root above a folder opened by one of its subfolders.
async function importAllCsvFolders(opts) {
  const roots = new Map();
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const root = repoRootOf(folder.uri.fsPath) || folder.uri.fsPath;
    roots.set(fileKey(root), root);
  }
  let folded = 0;
  for (const root of roots.values()) folded += await importCsvFolder(root, { ...opts, silent: true });
  if (!(opts && opts.silent)) {
    vscode.window.setStatusBarMessage(
      folded ? `AOT: ${folded} CSV file${folded === 1 ? "" : "s"} folded into the .aot` : "AOT: every CSV is in step with its .aot", 4000);
  }
  return folded;
}

// --- table cell colouring ---------------------------------------------------
// The grammar colours whole lines by shape, which is right everywhere but
// inside a table, where one line holds several kinds of idea. Semantic
// tokens overlay the parsed cells so a table is coloured exactly as its
// written-out form would be: header cells as attributes, name cells as
// Examples, value cells as Attribute Values. package.json maps each token
// type back to the grammar's own scopes, so themes use identical colours.
// Custom token types, not the built-in property/enumMember/string/macro:
// a theme colours those with its own palette, so a table Example would
// differ from a '- ' Example. Custom types no theme defines fall through to
// the grammar scope (semanticTokenScopes), so a cell colours identically to
// its written-out line form.
// An alias written without brackets — the trailing words of an attribute's name
// that name a Concept, `mm` of `length mm` — has no shape the grammar can see,
// so it is coloured here, as the grammar colours `(mm)`; and so is a table
// header's `(alias)`, which the attribute's colour would otherwise cover.
const TOKEN_TYPES = ["aotAttribute", "aotExample", "aotValue", "aotPython", "aotAlias"];
const ATTR_TOKEN = 0, EXAMPLE_TOKEN = 1, VALUE_TOKEN = 2, PYTHON_TOKEN = 3, ALIAS_TOKEN = 4;
const semanticLegend = new vscode.SemanticTokensLegend(TOKEN_TYPES, []);
// The colours of a run of lines. VS Code asks for the lines on screen first in
// a long file (the range provider), so a 50,000-row table is coloured where you
// are looking before the rest is read; and the whole of a long file is coloured
// a slice at a time, the editor's other work let in between the slices, so that
// colouring never holds a keystroke back.

// The index of the first node on or after a line (1-based). The nodes stand in
// the order the file is written, so a run of lines is found without walking
// every node before it.
function firstNodeAt(nodes, line) {
  let lo = 0, hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid].line < line) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// The Python on the lines `from`..`to` (0-based, inclusive), read off those
// lines alone: each formula from its '=' to its end — a value's, a cell's, a
// Concept's, a bare line's — and each rule's bound. What codeSpans answers for
// the whole file, without reading every formula of it to colour a screen.
function codeSpansIn(doc, parsed, from, to) {
  const out = [];
  const all = parsed.nodes;
  const textAt = (i) => (i >= 0 && i < doc.lineCount ? doc.lineAt(i).text : "");
  for (let i = firstNodeAt(all, from + 1); i < all.length && all[i].line - 1 <= to; i++) {
    const n = all[i];
    if (n.kind === KIND.ATTRIBUTE && n.constraints) {
      const raw = textAt(n.line - 1);
      n.constraints.forEach((con, k) => {
        const s = derive.constraintSpanOf({ [n.line - 1]: raw }, n, k);
        out.push({ line: n.line, startCol: s.startCol, endCol: s.endCol });
      });
    } else if (n.kind === KIND.DEFAULT && !n.cell && n.formula !== undefined) {
      const d = python.valueDerivation(textAt(n.line - 1));
      if (d) out.push({ line: n.line, startCol: d.startCol, endCol: d.endCol });
    } else if (n.kind === KIND.CONCEPT && n.formula !== undefined && n.formulaCol !== undefined) {
      out.push({ line: n.line, startCol: n.formulaCol, endCol: n.formulaEnd });
    }
  }
  for (const g of all.generators || []) {
    if (g.formula && g.line - 1 >= from && g.line - 1 <= to) out.push({ line: g.line, startCol: g.col, endCol: g.end });
  }
  // a table's cells: each one carrying a formula, from its '=' to its end
  for (let line = Math.max(0, from); line <= to && line < doc.lineCount; line++) {
    if (!rowAt(doc, line)) continue;
    const raw = textAt(line);
    if (table.isSeparator(raw.trim()) || isHeaderRow(doc, line)) continue;
    const cs = table.cells(raw);
    for (let k = 1; k < cs.length; k++) {
      const split = table.splitCell(cs[k].text);
      if (split.eq !== -1) out.push({ line: line + 1, startCol: cs[k].col + split.eq, endCol: cs[k].col + cs[k].text.length });
    }
  }
  return out.sort((a, b) => (a.line - b.line) || (a.startCol - b.startCol));
}

// Push the tokens of the lines `from`..`to` (0-based, inclusive).
function colourLines(builder, doc, parsed, from, to) {
  const all = parsed.nodes;
  const inRun = (line) => line - 1 >= from && line - 1 <= to;
  // a value as it stands on its line — escapes and all — which is what the
  // token must cover, though the model reads it shorter
  const writtenLength = (node) => {
    const raw = node.line - 1 < doc.lineCount ? doc.lineAt(node.line - 1).text : "";
    const cell = table.cells(raw).find((c) => c.col === node.valueCol);
    // a data cell holds its value whole; a header default's value starts
    // after its colon and runs to the cell's divider
    const text = cell ? cell.text : raw.slice(node.valueCol).split("|")[0].trim();
    return table.splitCell(text).value.length || node.value.length;
  };
  // the Concepts a name's trailing words may name, this file's and the other
  // files', found once for the tree and again when another file changes
  const concepts = aliasConcepts(doc, parsed);
  // a header cell's attribute: its name, the trailing words that are its alias
  // in the alias's colour, then a bracketed alias
  const attributeCell = (node) => {
    const bare = trailingAlias(node, concepts);
    if (bare) {
      if (bare.start) builder.push(node.line - 1, node.nameCol, bare.start, ATTR_TOKEN);
      builder.push(node.line - 1, node.nameCol + bare.start, bare.text.length, ALIAS_TOKEN);
    } else builder.push(node.line - 1, node.nameCol, node.name.length, ATTR_TOKEN);
    if (node.alias && node.aliasCol !== undefined) {
      builder.push(node.line - 1, node.aliasCol, node.alias.length, ALIAS_TOKEN);
    }
  };
  for (let i = firstNodeAt(all, from + 1); i < all.length && all[i].line - 1 <= to; i++) {
    const node = all[i];
    if (node.kind === KIND.INDIVIDUAL && node.parentCell) {
      builder.push(node.line - 1, node.parentCell.col, node.parentCell.text.length, EXAMPLE_TOKEN);
    }
    if (node.kind === KIND.ATTRIBUTE && node.cell) {
      attributeCell(node);
    } else if (node.kind === KIND.INDIVIDUAL && node.nameCol !== undefined && node.name) {
      builder.push(node.line - 1, node.nameCol, node.name.length, EXAMPLE_TOKEN);
    } else if (node.kind === KIND.DEFAULT && node.cell && node.value) {
      builder.push(node.line - 1, node.valueCol, writtenLength(node), VALUE_TOKEN);
    } else if (node.kind === KIND.DEFAULT && node.header) {
      // a header cell stating its column's default: the attribute, then its value
      attributeCell(node);
      if (node.value) builder.push(node.line - 1, node.valueCol, writtenLength(node), VALUE_TOKEN);
    } else if ((node.kind === KIND.ATTRIBUTE || node.kind === KIND.DEFAULT) && !node.cell) {
      // a line's attribute is the grammar's to colour, all but an alias written
      // without brackets, which it cannot tell from the name
      const bare = trailingAlias(node, concepts);
      if (bare) {
        const raw = node.line - 1 < doc.lineCount ? doc.lineAt(node.line - 1).text : "";
        const at = raw.indexOf(node.name, raw.length - raw.trimStart().length);
        if (at !== -1) builder.push(node.line - 1, at + bare.start, bare.text.length, ALIAS_TOKEN);
      }
    }
  }
  // a table's parent column is headed as an attribute is. It is kept on the
  // Concept the table fills in, whose own line may stand above the header, so
  // these are found from every Concept rather than from the run's own nodes
  for (const col of parsed.parentColumns || (parsed.parentColumns = parentColumnsOf(parsed))) {
    if (!inRun(col.line)) continue;
    builder.push(col.line - 1, col.nameCol, table.PARENT_TERM.length, ATTR_TOKEN);
    if (col.alias && col.aliasCol !== undefined) builder.push(col.line - 1, col.aliasCol, col.alias.length, ATTR_TOKEN);
  }
  // everything from an operator to its end is Python — a derivation on a
  // value, a cell or a Concept, or a constraint's bound — in its own
  // colour, so code reads apart from the data at a glance. A Concept's own
  // derivation is painted here too: the grammar cannot tell it from the
  // Concept's name.
  for (const f of codeSpansIn(doc, parsed, from, to)) {
    builder.push(f.line - 1, f.startCol, f.endCol - f.startCol, PYTHON_TOKEN);
  }
}
// The Concepts an attribute's trailing words may name, for the colours: the
// index the links are made by, kept on the tree until the other files change.
function aliasConcepts(doc, parsed) {
  const external = underWorkspace(doc) ? externalFor() : null;
  if (!parsed.aliasIndex || parsed.aliasIndex.external !== external) {
    parsed.aliasIndex = { external, concepts: conceptIndex(parsed.root, parsed.nodes, external || undefined) };
  }
  return parsed.aliasIndex.concepts;
}

// Every parent column of a tree's tables, found once for the tree.
function parentColumnsOf(parsed) {
  const out = [];
  for (const node of [parsed.root, ...parsed.nodes]) {
    for (const col of (node && node.parentColumns) || []) out.push(col);
  }
  return out;
}

const COLOUR_SLICE = 2000; // lines coloured between two looks at what else waits
const semanticRangeProvider = {
  provideDocumentRangeSemanticTokens(doc, range) {
    return semanticProvider.colour(doc, range);
  },
};
const semanticProvider = {
  // VS Code calls this as (document, cancellation token): its second
  // argument is never a range, and read as one it threw on every call
  provideDocumentSemanticTokens(doc, token) {
    if (doc.lineCount <= LONG_FILE) return semanticProvider.colour(doc);
    const parsed = parsedDoc(doc);
    const builder = new vscode.SemanticTokensBuilder(semanticLegend);
    const version = doc.version;
    const last = doc.lineCount - 1;
    const rest = () => new Promise((resolve) => setImmediate(resolve));
    return (async () => {
      for (let from = 0; from <= last; from += COLOUR_SLICE) {
        colourLines(builder, doc, parsed, from, Math.min(last, from + COLOUR_SLICE - 1));
        await rest();
        // the text moved on, or the editor no longer wants these: they would
        // colour lines that are no longer there
        if ((token && token.isCancellationRequested) || doc.version !== version) return null;
      }
      return builder.build();
    })();
  },
  // the colours of the lines a range covers, or of every line
  colour(doc, range) {
    const builder = new vscode.SemanticTokensBuilder(semanticLegend);
    const last = doc.lineCount - 1;
    colourLines(builder, doc, parsedDoc(doc), range ? Math.max(0, range.start.line) : 0, range ? Math.min(last, range.end.line) : last);
    return builder.build();
  },
};

// --- the org table editor ---------------------------------------------------
// Each command finds the table block under the cursor, applies one of the
// pure operations from table.js, redraws the whole block aligned, and lands
// the cursor at the start of the target cell — so every table keystroke
// re-aligns, exactly as org's TAB does. The Tab/Enter/Alt+Arrow keybindings
// are gated on the aot.inTable context so they only fire inside a table.

// A table key redraws its block, and what it writes is only what changed
// (recalc.minimalEdits): Tab through an aligned table edits nothing, and a cell
// that changed touches its own row unless a column's width moved. Replacing the
// whole block on every key put the whole table on the undo stack each time, and
// had the editor read every line of it again.
//
// `block` is the block as it stood (its start and end are the lines it took
// up), `drawn` its lines as they should now read. `carets`, when given, are the
// places that must not be carried along by a redraw nobody pressed a key for
// (recalc.steady). The edits come last first, so each stands where the text as
// it was put it.
function blockEdits(doc, lines, block, drawn, carets) {
  const before = lines.slice(block.start, block.end + 1);
  const edits = recalc.minimalEdits(before, drawn)
    .map((e) => ({ ...e, fromLine: block.start + e.fromLine, toLine: block.start + e.toLine }));
  return rangesOf(doc, carets ? recalc.steady(edits, carets, (l) => lines[l]) : edits);
}
// recalc's edits as the editor takes them.
function rangesOf(doc, edits) {
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  return edits
    .map((e) => ({
      range: new vscode.Range(e.fromLine, e.fromCh, e.toLine, e.toCh),
      text: eol === "\n" ? e.text : e.text.replace(/\n/g, eol),
    }))
    .sort((a, b) => (b.range.start.line - a.range.start.line) || (b.range.start.character - a.range.start.character));
}
// Where an editor's cursors stand, and both ends of what each has highlighted.
function caretsOf(editor) {
  const sels = !editor ? [] : editor.selections && editor.selections.length ? editor.selections : editor.selection ? [editor.selection] : [];
  return sels.flatMap((s) => [{ line: s.start.line, ch: s.start.character }, { line: s.end.line, ch: s.end.character }]);
}
// Draw a block where it stands. Answers the edit's promise; a block already
// drawn that way is no edit at all.
function redrawBlock(editor, lines, block, drawn, options) {
  const edits = blockEdits(editor.document, lines, block, drawn);
  if (!edits.length) return Promise.resolve(true);
  return Promise.resolve(editor.edit((b) => { for (const e of edits) b.replace(e.range, e.text); }, options));
}

// --- aligned as it is typed -------------------------------------------------------
// A character typed into a row is followed by that row drawn again (livealign):
// the dividers stand still while a cell fills, and no key has to be pressed to
// put the table back in line. The redraw joins the typing's own undo step. A
// table of up to LIVE_ALIGN_ROWS rows is drawn whole, so a column widens as its
// widest cell grows; a longer one has the typed row alone drawn to the columns
// as they stand, and is drawn whole once the cursor leaves a cell that outgrew
// its column. Off with aot.alignWhileTyping.
const LIVE_ALIGN_ROWS = 2000;
let aligning = 0; // > 0 while a redraw of this kind lands: padding, never a name or a value
const tableSpans = new Map(); // uri -> { start, end, lineCount }: the table last typed in
const outOfLine = new Map(); // uri -> { line, col }: a long table's cell wider than its column

// The table a line stands in, as its first and last line (0-based) — its first
// being its header — read as table.blockAt reads it, but kept while the file
// has as many lines as it had: typing in a row changes neither, so a long
// table is walked once and not once a key.
function tableSpanAt(doc, line) {
  const key = doc.uri.toString();
  const hit = tableSpans.get(key);
  if (hit && hit.lineCount === doc.lineCount && line >= hit.start && line <= hit.end) return hit;
  const isNote = (j) => /^ *\.\.\./.test(doc.lineAt(j).text);
  const inRun = (j) => j >= 0 && j < doc.lineCount && (rowAt(doc, j) || isNote(j));
  let start = line, end = line;
  while (inRun(start - 1)) start--;
  while (inRun(end + 1)) end++;
  // a row's own indent, or null for one with none to give: a divider, a `...`
  // line, a row still waiting for its name
  const leadOf = (j) => {
    const text = doc.lineAt(j).text;
    if (isNote(j) || table.isSeparator(text.trim()) || !(table.cells(text)[0] || {}).text) return null;
    return (text.match(/^ */)[0] || "").length;
  };
  // a row shallower than those above it opens a table of its own
  let head = null, first = start;
  for (let j = start; j <= line; j++) {
    const lead = leadOf(j);
    if (lead !== null && (head === null || lead < head)) { head = lead; first = j; }
  }
  for (let j = line + 1; j <= end; j++) {
    const lead = leadOf(j);
    if (lead !== null && head !== null && lead < head) { end = j - 1; break; }
  }
  const span = { start: first, end, lineCount: doc.lineCount };
  tableSpans.set(key, span);
  return span;
}

// A change that is typing in one table row: where it left the caret, or null.
function typedInRow(event) {
  const doc = event.document;
  if (doc.languageId !== "aot" || ownEdits > 0 || event.contentChanges.length !== 1) return null;
  const reasons = vscode.TextDocumentChangeReason;
  if (reasons && (event.reason === reasons.Undo || event.reason === reasons.Redo)) return null;
  const c = event.contentChanges[0];
  const line = c.range.start.line;
  // a divider typed or a line broken changes what the row is: the keys' business
  if (c.range.end.line !== line || /[\r\n|]/.test(c.text) || line >= doc.lineCount) return null;
  if (!rowAt(doc, line) || table.isSeparator(doc.lineAt(line).text.trim())) return null;
  return { line, caret: c.range.start.character + c.text.length };
}

function alignTyped(event) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== event.document) return;
  const typed = typedInRow(event);
  if (!typed || !vscode.workspace.getConfiguration("aot").get("alignWhileTyping", true)) return;
  const version = event.document.version;
  // once this change has been heard by everything else that listens for it;
  // a key typed meanwhile is aligned in its own turn
  setImmediate(() => { alignRow(editor, typed.line, typed.caret, version).catch(() => {}); });
}

async function alignRow(editor, line, caret, version) {
  const doc = editor.document;
  if (doc.version !== version || line >= doc.lineCount || !rowAt(doc, line)) return false;
  const span = tableSpanAt(doc, line);
  let edits = [];
  if (span.end - span.start < LIVE_ALIGN_ROWS) {
    const lines = linesOf(doc);
    const got = livealign.retype(lines, line, caret);
    if (got) edits = rangesOf(doc, livealign.retypeEdits(lines, line, caret, got));
  } else if (line !== span.start) {
    const text = doc.lineAt(line).text;
    const got = livealign.retypeRow(doc.lineAt(span.start).text, text, caret);
    if (!got) return false;
    if (got.overflow) outOfLine.set(doc.uri.toString(), { line, col: table.colAt(text, caret) });
    edits = rangesOf(doc, livealign.typedEdits(text, got.drawn, line, caret, got.caret));
  }
  return landAligned(editor, edits);
}

// Land a redraw's edits in the typing's own undo step, as nobody's edit: no
// calculation, no rename, no rectangle of cells ends on it.
async function landAligned(editor, edits) {
  if (!edits.length) return false;
  ownEdits++;
  aligning++;
  try {
    return await editor.edit((b) => { for (const e of edits) b.replace(e.range, e.text); }, { undoStopBefore: false, undoStopAfter: false });
  } finally {
    ownEdits--;
    aligning--;
  }
}

// The cursor left a cell of a long table that had outgrown its column: the
// table is drawn whole now, once.
function alignLeftCell(editor) {
  const doc = editor && editor.document;
  if (!doc) return;
  const key = doc.uri.toString();
  const was = outOfLine.get(key);
  if (!was) return;
  const at = editor.selection.active;
  if (at.line === was.line && at.line < doc.lineCount && table.colAt(doc.lineAt(at.line).text, at.character) === was.col) return;
  outOfLine.delete(key);
  if (was.line >= doc.lineCount || !rowAt(doc, was.line)) return;
  const lines = linesOf(doc);
  const block = table.blockAt(lines, was.line);
  if (!block || table.headerIndex(block) === -1) return;
  landAligned(editor, blockEdits(doc, lines, block, table.render(block), caretsOf(editor))).catch(() => {});
}

function runTableOp(editor, op) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const pos = editor.selection.active;
  const block = table.blockAt(lines, pos.line);
  if (!block) return;
  // a rectangle of cells (Ctrl+Shift+arrow, Shift+arrow) is one range; Tab,
  // Shift+Tab and Enter leave it from its active cell, and several separate
  // cursors move each in its own row
  const range = rangeOf(editor, lines, block);
  const fromRange = validRange(editor);
  if (MOVE_OPS.has(op) && editor.selections && editor.selections.length > 1 && !fromRange) return runTableMoves(editor, op, lines);
  const cursorRow = pos.line - block.start;
  const col = table.colAt(lines[pos.line], pos.character);
  // A selection travels as cells — its two ends' rows (clamped into the
  // block) and columns — for the operations that act on a range: the fills,
  // and the moves, inserts and deletes of rows and columns. Every other
  // operation takes the cursor's cell and ignores it.
  const sel = editor.selection;
  const span = MOVE_OPS.has(op) ? undefined : range || (sel.isEmpty ? undefined : {
    anchor: {
      row: Math.max(0, Math.min(sel.anchor.line - block.start, block.rows.length - 1)),
      col: table.colAt(lines[sel.anchor.line] || "", sel.anchor.character),
    },
    active: { row: cursorRow, col },
  });
  const target = op(block, cursorRow, col, span);
  if (!target || target.refused) {
    if (target && target.refused) vscode.window.setStatusBarMessage(`AOT: nothing moved — ${target.refused}`, 5000);
    // the column keys leave the first column alone: it names the Concept
    // and its Examples, and is no attribute to move, copy or delete
    if (col === 0 && [tableOps["aot.table.deleteColumn"], tableOps["aot.table.moveColumnRight"], tableOps["aot.table.copyColumnLeft"],
      tableOps["aot.table.copyColumnRight"]].includes(op)) {
      vscode.window.setStatusBarMessage("AOT: the first column names the Concept and its Examples — it is not an attribute column.", 4000);
    }
    return;
  }
  const drawnLines = table.render(block);
  const drawn = { start: block.start, lines: drawnLines, head: table.headerIndex(block), indent: block.indent.length };
  // a sort says what it sorted by, and which way: the rows alone do not
  if (target.sorted) {
    vscode.window.setStatusBarMessage(`AOT: sorted by ${target.sorted.join(", ")}${target.descending ? ", largest first" : ""} — press again to turn it round`, 8000);
  }
  return redrawBlock(editor, lines, block, drawnLines).then(() => {
    // a rectangle the key acted on stays selected where it now stands
    if (target.range) return reselectRange(editor, block.start, target.range);
    if (fromRange && span && target.anchor) return reselectRange(editor, block.start, { anchor: target.anchor, active: { row: target.row, col: target.col } });
    const line = block.start + target.row;
    const character = table.cellStart(block, target.col);
    // an operation that acted on a range hands its anchor back, so the
    // selection it filled stays selected, as a spreadsheet's does
    if (target.anchor && !(target.anchor.row === target.row && target.anchor.col === target.col)) {
      const from = { line: block.start + target.anchor.row, character: table.cellStart(block, target.anchor.col) };
      editor.selection = new vscode.Selection(from.line, from.character, line, character);
      editor.revealRange(new vscode.Range(line, character, line, character));
      return;
    }
    // the cell it lands in, selected: Ready
    landCell(editor, line, target.col, drawn);
  });
}

// Tab, Shift+Tab and Enter with several cursors: each cursor moves in its own
// row. One pass per table, the lowest cursor first, so a row grown for it moves
// no cursor above; every table is redrawn once, in one edit. With a cursor
// standing outside any table the key means what it means in any other file,
// since no one cell is "next" for a cursor that is in none.
const MOVE_OPS = new Set([table.nextCell, table.prevCell, table.nextRow]);
const MOVE_KEY = new Map([
  [table.nextCell, ["tab"]],
  [table.prevCell, ["outdent"]],
  [table.nextRow, ["type", { text: "\n" }]],
]);
function runTableMoves(editor, op, lines) {
  const doc = editor.document;
  const cursors = editor.selections.map((s, at) => ({ at, pos: s.active }));
  const blocks = new Map(); // block start -> { block, cursors }
  for (const c of cursors) {
    const block = table.blockAt(lines, c.pos.line);
    if (!block || block.rows[c.pos.line - block.start].note) return vscode.commands.executeCommand(...MOVE_KEY.get(op));
    if (!blocks.has(block.start)) blocks.set(block.start, { block, cursors: [] });
    blocks.get(block.start).cursors.push(c);
  }
  const replaced = [];
  const landed = new Array(cursors.length);
  let grown = 0; // lines the tables above this one have gained
  for (const { block, cursors: here } of [...blocks.values()].sort((a, b) => a.block.start - b.block.start)) {
    const end = block.end;
    const start = block.start;
    const lowestFirst = [...here].sort((a, b) => b.pos.line - a.pos.line);
    const targets = new Map();
    for (const c of lowestFirst) {
      const row = c.pos.line - start;
      targets.set(c.at, op(block, row, table.colAt(lines[c.pos.line], c.pos.character)) || { row, col: 0 });
    }
    replaced.push(...blockEdits(doc, lines, block, table.render(block)));
    for (const [at, target] of targets) {
      const character = table.cellStart(block, target.col);
      landed[at] = new vscode.Selection(start + grown + target.row, character, start + grown + target.row, character);
    }
    grown += block.rows.length - (end - start + 1);
  }
  // the lowest table's edits first, as each block's own already stand
  replaced.sort((a, b) => (b.range.start.line - a.range.start.line) || (b.range.start.character - a.range.start.character));
  const land = () => {
    editor.selections = landed;
    editor.revealRange(landed[landed.length - 1]);
  };
  if (!replaced.length) return Promise.resolve(land());
  return Promise.resolve(editor.edit((b) => { for (const r of replaced) b.replace(r.range, r.text); })).then(land);
}

const tableOps = {
  "aot.table.nextCell": table.nextCell,
  "aot.table.prevCell": table.prevCell,
  "aot.table.demoteRow": table.demoteRow,
  "aot.table.promoteRow": table.promoteRow,
  "aot.table.nextRow": table.nextRow,
  // over a selection the moves, inserts and deletes take every row or column
  // it covers, as a spreadsheet's do; over one cell, the cursor's
  "aot.table.moveColumnLeft": (b, r, c, s) => (s ? table.moveColumns(b, s, -1) : table.moveColumn(b, r, c, -1)),
  "aot.table.moveColumnRight": (b, r, c, s) => (s ? table.moveColumns(b, s, 1) : table.moveColumn(b, r, c, 1)),
  "aot.table.moveRowUp": (b, r, c, s) => (s ? table.moveRows(b, s, -1) : table.moveRow(b, r, c, -1)),
  "aot.table.moveRowDown": (b, r, c, s) => (s ? table.moveRows(b, s, 1) : table.moveRow(b, r, c, 1)),
  // Alt+Shift+→ puts the new columns on the right, and Alt+Shift+↓ the new rows
  // below, where the arrow points
  "aot.table.insertColumn": (b, r, c, s) => (s ? table.insertColumns(b, s, true) : table.insertColumn(b, r, c)),
  "aot.table.deleteColumn": (b, r, c, s) => (s ? table.deleteColumns(b, s) : table.deleteColumn(b, r, c)),
  "aot.table.insertRow": (b, r, c, s) => (s ? table.insertRows(b, s, true) : table.insertRow(b, r, c)),
  "aot.table.deleteRow": (b, r, c, s) => (s ? table.deleteRows(b, s) : table.deleteRow(b, r, c)),
  "aot.table.sortRows": table.sortRows,
  "aot.table.copyFormulaDown": table.copyFormulaDown,
  "aot.table.copyFormulaAcross": table.copyFormulaAcross,
  "aot.table.defineColumn": table.defineColumn,
  // copying and cutting the text itself, in each of the four directions —
  // the cell, the whole row, the whole column
  "aot.table.copyCellDown": (b, r, c) => table.copyCell(b, r, c, 1, 0),
  "aot.table.copyCellUp": (b, r, c) => table.copyCell(b, r, c, -1, 0),
  "aot.table.copyCellLeft": (b, r, c) => table.copyCell(b, r, c, 0, -1),
  "aot.table.copyCellRight": (b, r, c) => table.copyCell(b, r, c, 0, 1),
  "aot.table.moveCellDown": (b, r, c) => table.moveCell(b, r, c, 1, 0),
  "aot.table.moveCellUp": (b, r, c) => table.moveCell(b, r, c, -1, 0),
  "aot.table.moveCellLeft": (b, r, c) => table.moveCell(b, r, c, 0, -1),
  "aot.table.moveCellRight": (b, r, c) => table.moveCell(b, r, c, 0, 1),
  "aot.table.copyRowDown": (b, r, c) => table.copyRow(b, r, c, 1),
  "aot.table.copyRowUp": (b, r, c) => table.copyRow(b, r, c, -1),
  "aot.table.copyColumnLeft": (b, r, c) => table.copyColumn(b, r, c, -1),
  "aot.table.copyColumnRight": (b, r, c) => table.copyColumn(b, r, c, 1),
  // the spreadsheet's own editing keys: fill down / right over the cell or
  // the selection (Ctrl+D / Ctrl+R), and the derivation or the value from
  // the cell above (Ctrl+' / Ctrl+Shift+')
  "aot.table.fillDown": table.fillDown,
  "aot.table.fillRight": table.fillRight,
  "aot.table.copyFormulaFromAbove": table.copyFormulaFromAbove,
  "aot.table.copyValueFromAbove": table.copyValueFromAbove,
};

// --- the spreadsheet's movement keys ----------------------------------------
// Ctrl+arrow and Ctrl+Home/End move the cursor as a spreadsheet does, and
// with Shift they select; Ctrl+A takes the table before the file. Moving is
// not editing, so nothing is redrawn: the cursor lands on the target cell's
// text wherever it stands on its line, aligned or not.

// The table at the cursor, with the cursor's row and column in it; null off
// a table.
function tableAtCursor(editor) {
  const lines = editor.document.getText().split(/\r?\n/);
  const pos = editor.selection.active;
  const block = table.blockAt(lines, pos.line);
  if (!block) return null;
  return { lines, block, row: pos.line - block.start, col: table.colAt(lines[pos.line], pos.character) };
}

// Where a cell's text begins on its own line as written; a row too short to
// have the cell ends where its line does.
function cellPosition(here, target) {
  const line = here.block.start + target.row;
  const text = here.lines[line] || "";
  const cell = table.cells(text)[target.col];
  return { line, character: cell ? cell.col : text.length };
}

function placeCursor(editor, at, extend) {
  const from = extend ? editor.selection.anchor : at;
  editor.selection = new vscode.Selection(from.line, from.character, at.line, at.character);
  editor.revealRange(new vscode.Range(at.line, at.character, at.line, at.character));
}

function moveInTable(editor, here, target, extend) {
  if (extend) return placeCursor(editor, cellPosition(here, target), true);
  landCell(editor, here.block.start + target.row, target.col);
}

// --- Ready and Edit -------------------------------------------------------------
// A spreadsheet has two states for the cell you are on (src/cells.js): Ready,
// the cell selected, so what is typed replaces it and Ctrl+arrow travels the
// cells; Edit, a caret in the cell's text, where Ctrl+arrow steps a word. They
// are read off the selection alone: the whole of a value or a name selected —
// the formula alone, when the cell carries one — or the caret in a cell that
// holds nothing, is Ready. In a table a click on a value or an Example's name
// selects it, and a second click in the same cell leaves a caret where it lands;
// every table key lands on its cell selected. The header's cells name the
// Concept and its columns, and stay a plain caret: a name is typed over, never
// replaced whole by a stray key.

// Whether a table row is its table's header: the first row, over any `...`
// lines above it. A divider is a row, never a header.
function isHeaderRow(doc, line) {
  if (line < 0 || line >= doc.lineCount || table.isSeparator(doc.lineAt(line).text.trim())) return false;
  let j = line - 1;
  while (j >= 0 && /^ *\.\.\./.test(doc.lineAt(j).text)) j--;
  return !(j >= 0 && rowAt(doc, j));
}

// The cell a position stands in, as a span on its line — { start, end, kind }
// — when a click or a key may select it: a data row's cell (never the header's,
// never a divider), or a free-text Example's name or value. null elsewhere.
function selectableCell(doc, line, character) {
  if (line < 0 || line >= doc.lineCount) return null;
  const text = doc.lineAt(line).text;
  if (rowAt(doc, line)) {
    if (table.isSeparator(text.trim()) || isHeaderRow(doc, line)) return null;
    return rowSpanAt(doc, line, text, table.colAt(text, character));
  }
  if (!lineform.looksLikeCell((i) => (i >= 0 && i < doc.lineCount ? doc.lineAt(i).text : undefined), line)) return null;
  const span = cells.lineCellSpan(text);
  return span && character >= span.from ? span : null;
}

// The indent of the table a row stands in: that of its nearest row with a name,
// above it or else below. A row still waiting for its name is padded to its
// column, so its own leading spaces say nothing of it.
function tableIndentAt(doc, line) {
  const isNote = (j) => /^ *\.\.\./.test(doc.lineAt(j).text);
  const named = (j) => {
    const t = doc.lineAt(j).text;
    if (!rowAt(doc, j) || table.isSeparator(t.trim()) || !(table.cells(t)[0] || {}).text) return -1;
    return (t.match(/^ */)[0] || "").length;
  };
  for (let j = line; j >= 0 && (rowAt(doc, j) || isNote(j)); j--) {
    const at = named(j);
    if (at !== -1) return at;
  }
  for (let j = line + 1; j < doc.lineCount && (rowAt(doc, j) || isNote(j)); j++) {
    const at = named(j);
    if (at !== -1) return at;
  }
  return 0;
}

// A row's cell as a span on its line (cells.rowCellSpan). An empty name cell
// stands at its table's indent, which only the rows around it can say.
function rowSpanAt(doc, line, text, col, indent) {
  const span = cells.rowCellSpan(text, col);
  if (!span || span.kind !== "empty" || col !== 0) return span;
  return cells.rowCellSpan(text, col, indent !== undefined ? indent : tableIndentAt(doc, line));
}

// A cell selected whole: from its first character to its last, so the caret
// stands after the last one, as a spreadsheet shows the cell it is on. A cell
// with nothing in it is a caret where its text will start.
const cellSelection = (line, span) => (span.end > span.start
  ? new vscode.Selection(line, span.start, line, span.end)
  : new vscode.Selection(line, span.start, line, span.start));

// Land on a table cell after a key, Ready: the cell selected, the caret after
// its last character (typing replaces it), or on a header or an empty cell the
// caret at its start.
// `drawn`, when given, is the block as it was just drawn ({ start, lines, head,
// indent }), so the cell is read from what the key wrote whatever the document
// says yet.
function landCell(editor, line, col, drawn) {
  const doc = editor.document;
  const fromDrawn = drawn && line >= drawn.start && line < drawn.start + drawn.lines.length;
  if (!fromDrawn && (line < 0 || line >= doc.lineCount)) return;
  const text = fromDrawn ? drawn.lines[line - drawn.start] : doc.lineAt(line).text;
  const span = rowSpanAt(doc, line, text, col, fromDrawn && drawn.indent !== undefined ? drawn.indent : undefined);
  const start = span ? span.start : text.length;
  const header = fromDrawn ? line === drawn.start + drawn.head : isHeaderRow(doc, line);
  const whole = span && span.end > span.start && !header && !table.isSeparator(text.trim());
  editor.selection = whole ? cellSelection(line, span) : new vscode.Selection(line, start, line, start);
  editor.revealRange(new vscode.Range(line, start, line, whole ? span.end : start));
}

// The same on a free-text line: its name or value selected when the line is a
// cell, else the caret where lineform put it.
function landLine(editor, line, ch) {
  const doc = editor.document;
  const span = selectableCell(doc, line, Number.MAX_SAFE_INTEGER);
  if (span && span.end > span.start) editor.selection = cellSelection(line, span);
  else editor.selection = new vscode.Selection(line, ch, line, ch);
  editor.revealRange(new vscode.Range(line, ch, line, ch));
}

// The table cell a mouse click lands in is selected whole — Ready — and a second
// click in the cell it selected leaves the caret where it falls: Edit, as a
// spreadsheet's double click is. A drag, a double click (a word) and a click
// with Shift or Alt keep VS Code's own reading. A cell with nothing in it has
// one place for a caret, its start, and every click in it lands there.
//
// In free text a click is only a click, and it ends a rectangle of values there.
// A value selected as the button went down had its first character for an anchor,
// so a drag started there and not where the button did: one over the middle of a
// value took its beginning too, one back into the attribute took the attribute
// and not the value, and a double click took every word.
const lastClick = new WeakMap(); // editor -> { uri, line, start, end }: the cell a click selected
function clickSelects(editor, selections) {
  const doc = editor.document;
  if (doc.languageId !== "aot" || selections.length !== 1 || !selections[0].isEmpty) { lastClick.delete(editor); return; }
  const at = selections[0].active;
  if (!rowAt(doc, at.line)) {
    lastClick.delete(editor);
    if (rangeState.delete(editor)) paintRange(editor);
    return;
  }
  const span = selectableCell(doc, at.line, at.character);
  if (!span) { lastClick.delete(editor); return; }
  const was = lastClick.get(editor);
  const again = was && was.uri === doc.uri.toString() && was.line === at.line && was.start === span.start;
  if (again && span.end > span.start) return; // the second click
  lastClick.set(editor, { uri: doc.uri.toString(), line: at.line, start: span.start, end: span.end });
  if (span.end === span.start && at.character === span.start) return; // already there
  editor.selection = cellSelection(at.line, span);
}
// A selection that left the cell a click selected forgets it, so coming back
// selects it again.
function forgetClick(editor) {
  const was = lastClick.get(editor);
  if (!was) return;
  const s = editor.selection;
  if (s.active.line !== was.line || s.active.character < was.start || s.active.character > Math.max(was.end, was.start)) lastClick.delete(editor);
}

// --- F2 and Escape --------------------------------------------------------------
// F2 on a highlighted cell edits it: the highlight goes, and a caret stands
// after the cell's last character, as a spreadsheet's F2 leaves it. With a
// caret already in the text F2 is the editor's own key, which renames. Typing
// over a highlighted cell edits it too. While a cell is being edited, Escape
// puts back what it said and highlights it again.
const cellEdits = new WeakMap(); // editor -> the cell being edited, as readyCell read it
const lastReady = new WeakMap(); // editor -> the cell the selection last had whole

// The cell the editor's one selection has whole, or null: { uri, line, col
// (-1 in free text), start, end, before (a table cell's text), beforeLine }.
function readyCell(editor) {
  const doc = editor && editor.document;
  if (!doc || doc.languageId !== "aot") return null;
  const sels = editor.selections && editor.selections.length ? editor.selections : editor.selection ? [editor.selection] : [];
  if (sels.length !== 1) return null;
  const s = sels[0];
  const line = s.active.line;
  if (s.start.line !== s.end.line || line < 0 || line >= doc.lineCount) return null;
  const span = selectableCell(doc, line, s.active.character);
  if (!span || !cells.isWhole(span, s.anchor.character, s.active.character)) return null;
  const text = doc.lineAt(line).text;
  const col = rowAt(doc, line) ? table.colAt(text, s.active.character) : -1;
  const cell = col === -1 ? null : table.cells(text)[col];
  return { uri: doc.uri.toString(), line, col, start: span.start, end: span.end, before: cell ? cell.text : "", beforeLine: text };
}

// On every move of the selection: which cell is Ready, and whether the cell
// being edited still is.
function syncEdit(editor) {
  if (!editor) return;
  const ready = readyCell(editor);
  if (ready) lastReady.set(editor, ready); else lastReady.delete(editor);
  const e = cellEdits.get(editor);
  if (!e) return;
  const doc = editor.document;
  const s = editor.selection;
  const inCell = doc.uri.toString() === e.uri && e.line < doc.lineCount
    && s.active.line === e.line && s.anchor.line === e.line
    && (e.col === -1 || table.colAt(doc.lineAt(e.line).text, s.active.character) === e.col);
  // the whole cell selected again is Ready, not Edit
  if (!inCell || ready) cellEdits.delete(editor);
}

// Typing over a highlighted cell begins an edit of it.
function editBegan(event) {
  if (ownEdits > 0 || event.contentChanges.length !== 1) return;
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== event.document || cellEdits.has(editor)) return;
  const reasons = vscode.TextDocumentChangeReason;
  if (reasons && (event.reason === reasons.Undo || event.reason === reasons.Redo)) return;
  const was = lastReady.get(editor);
  const c = event.contentChanges[0];
  if (!was || was.uri !== event.document.uri.toString() || /[\r\n]/.test(c.text)) return;
  if (c.range.start.line !== was.line || c.range.end.line !== was.line) return;
  if (c.range.start.character !== was.start || c.range.end.character !== was.end) return;
  cellEdits.set(editor, was);
}

// F2: the highlighted cell, with a caret after its last character.
function editCell(editor) {
  const ready = readyCell(editor);
  const at = editor.selection.active;
  if (ready) cellEdits.set(editor, ready);
  rangeState.delete(editor);
  editor.selection = new vscode.Selection(at.line, at.character, at.line, at.character);
  paintRange(editor);
  updateTableContext();
}

// Escape: the marks of a copy come off, and a cell being edited says again what
// it said before, highlighted.
async function escapeCell(editor) {
  clearCopyMarks(editor);
  const e = cellEdits.get(editor);
  const doc = editor.document;
  if (!e || e.uri !== doc.uri.toString() || e.line >= doc.lineCount) return;
  cellEdits.delete(editor);
  const text = doc.lineAt(e.line).text;
  if (e.col === -1) {
    if (text !== e.beforeLine) await editor.edit((b) => b.replace(new vscode.Range(e.line, 0, e.line, text.length), e.beforeLine));
    landLine(editor, e.line, 0);
    return;
  }
  const lines = doc.getText().split(/\r?\n/);
  const block = table.blockAt(lines, e.line);
  const row = block && block.rows[e.line - block.start];
  if (row && !row.sep) {
    table.padRows(block);
    if ((row.cells[e.col] || "") !== e.before) {
      row.cells[e.col] = e.before;
      await redrawBlock(editor, lines, block, table.render(block));
    }
  }
  landCell(editor, e.line, e.col);
}

// --- the plain arrows -------------------------------------------------------------
// In a table the arrows travel the cells, as a spreadsheet's do: up and down
// change row and land on the cell there, selected; left and right change cell
// from a selected one, and move through the text of one being edited (the
// keybinding says which). Dividers, `...` lines and the rows a filter hides are
// stepped over. Off the table's edge the key is the editor's own, so the cursor
// leaves the table as it would leave any line.
function stepCell(editor, dr, dc) {
  const doc = editor.document;
  const pos = editor.selection.active;
  if (pos.line >= doc.lineCount || !rowAt(doc, pos.line)) return false;
  const here = doc.lineAt(pos.line).text;
  if (table.isSeparator(here.trim())) return false;
  const st = validRange(editor);
  const from = st && st.kind === "table" ? { line: st.line, col: st.col } : { line: pos.line, col: table.colAt(here, pos.character) };
  const land = (line, col) => {
    rangeState.delete(editor);
    landCell(editor, line, col);
    paintRange(editor);
    return true;
  };
  if (dc) {
    const col = from.col + dc;
    if (col < 0 || col > table.dividers(doc.lineAt(from.line).text).length) return true; // the row's end: stay
    return land(from.line, col);
  }
  let hidden = null;
  if (filters.has(doc.uri.toString())) {
    const lines = doc.getText().split(/\r?\n/);
    const block = table.blockAt(lines, from.line);
    hidden = block ? hiddenLines(doc, lines, block) : null;
  }
  for (let line = from.line + dr; line >= 0 && line < doc.lineCount; line += dr) {
    if (!rowAt(doc, line)) return false;
    const text = doc.lineAt(line).text;
    if (table.isSeparator(text.trim()) || (hidden && hidden.has(line))) continue;
    return land(line, Math.min(from.col, table.dividers(text).length));
  }
  return false;
}

// Home on a highlighted cell: the row's first cell, its name.
function rowStart(editor) {
  const doc = editor.document;
  const line = editor.selection.active.line;
  if (line >= doc.lineCount || !rowAt(doc, line) || table.isSeparator(doc.lineAt(line).text.trim())) return false;
  rangeState.delete(editor);
  landCell(editor, line, 0);
  paintRange(editor);
  return true;
}

// The cell a caret stands in, as the span Home and Ctrl+A work on: { line, start,
// end, from } — `start` to `end` is what a click highlights (the formula alone,
// when the cell carries one; a header's cell whole), and `from` the cell's first
// character. null off a table's rows, and on a divider.
function editedCell(doc, pos) {
  if (pos.line < 0 || pos.line >= doc.lineCount || !rowAt(doc, pos.line)) return null;
  const text = doc.lineAt(pos.line).text;
  if (table.isSeparator(text.trim())) return null;
  const col = table.colAt(text, pos.character);
  const cell = table.cells(text)[col];
  const span = rowSpanAt(doc, pos.line, text, col);
  if (!cell || !span) return null;
  if (!cell.text) return { line: pos.line, start: span.start, end: span.start, from: span.start };
  const end = cell.col + cell.text.length;
  return { line: pos.line, start: isHeaderRow(doc, pos.line) ? cell.col : span.start, end, from: cell.col };
}

// Home while a cell is edited: its first character. In a formula that is the
// formula's, its '=', and from there the first character of the value in front.
function cellStart(editor) {
  const at = editor.selection.active;
  const cell = editedCell(editor.document, at);
  if (!cell) return false;
  const to = at.character > cell.start ? cell.start : cell.from;
  editor.selection = new vscode.Selection(cell.line, to, cell.line, to);
  editor.revealRange(new vscode.Range(cell.line, to, cell.line, to));
  return true;
}

// Ctrl+A in a cell that is not highlighted: the cell, and nothing more. false
// where there is nothing left of it to highlight: it is already, it is empty, or
// the selection reaches past it.
function selectCell(editor) {
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length !== 1 || manyCells(validRange(editor))) return false;
  const s = sels[0];
  const cell = editedCell(editor.document, s.active);
  if (!cell || cell.start === cell.end || s.anchor.line !== cell.line) return false;
  const text = editor.document.lineAt(cell.line).text;
  if (table.colAt(text, s.anchor.character) !== table.colAt(text, s.active.character)) return false;
  if (cells.isWhole(cell, s.anchor.character, s.active.character)) return false;
  editor.selection = cellSelection(cell.line, cell);
  return true;
}

// --- a rectangle of cells ---------------------------------------------------------
// Ctrl+Shift+arrow selects to the edge of the data and Shift+arrow a cell
// further, as a spreadsheet's do. The rectangle is its anchor and its active
// cell, kept per editor. The editor's one selection is the active cell, so what
// is typed lands there, as in a spreadsheet, and the rest is a highlight drawn
// over the rows on screen (paintRange). It was one selection a cell once: a
// column of ten thousand cells was ten thousand cursors, and the editor stood
// still under them.
//
// The rectangle holds while that one selection stays inside the active cell:
// typing there keeps it (Ctrl+Enter then fills the rest), and a click, an arrow
// or an edit anywhere else ends it (rangeEdited).
const rangeState = new WeakMap(); // editor -> { uri, kind, at, state: { anchor, active }, line, col, grid, version }
function validRange(editor) {
  const st = rangeState.get(editor);
  const doc = editor.document;
  if (!st || !doc || st.uri !== doc.uri.toString()) return null;
  const sels = editor.selections && editor.selections.length ? editor.selections : editor.selection ? [editor.selection] : [];
  if (sels.length !== 1) return null;
  const s = sels[0];
  if (s.start.line !== st.line || s.end.line !== st.line || st.line >= doc.lineCount) return null;
  if (st.kind === "table") {
    const text = doc.lineAt(st.line).text;
    if (table.colAt(text, s.start.character) !== st.col || table.colAt(text, s.end.character) !== st.col) return null;
  }
  return st;
}
// A rectangle of more than one cell: what the range keys, the status bar's sum
// and the copy act on. One cell alone is only the cell.
const manyCells = (st) => !!st && !cells.sameCell(st.state.anchor, st.state.active);

// The grid a rectangle stands on, as the document reads now.
function rangeGrid(editor, st) {
  const doc = editor.document;
  if (st.grid && typeof doc.version === "number" && st.version === doc.version) return st.grid;
  const lines = doc.getText().split(/\r?\n/);
  let grid = null;
  if (st.kind === "table") {
    const block = table.blockAt(lines, st.at);
    if (block) grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
  } else {
    const here = gridAtCursor(editor, lines);
    grid = here && here.kind === "lines" ? here.grid : null;
  }
  st.grid = grid;
  st.version = doc.version;
  return grid;
}

// Draw the rectangle: a highlight over its rows on screen, and a little past.
let rangeDecoration = null; // created on activation
let copyDecoration = null;
const RANGE_MARGIN = 80; // lines either side of what is on screen
const onScreen = (editor) => {
  const visible = editor.visibleRanges;
  if (!visible || !visible.length) return null;
  return (line) => visible.some((r) => line >= r.start.line - RANGE_MARGIN && line <= r.end.line + RANGE_MARGIN);
};
function paintRange(editor) {
  if (!rangeDecoration || !editor || !editor.setDecorations) return;
  const st = validRange(editor);
  const grid = manyCells(st) ? rangeGrid(editor, st) : null;
  if (!grid) { editor.setDecorations(rangeDecoration, []); return; }
  const rect = cells.rectOf(st.state.anchor, st.state.active);
  editor.setDecorations(rangeDecoration, cells.rectExtents(grid, rect, onScreen(editor))
    .map((e) => new vscode.Range(e.line, e.start, e.line, e.end)));
}
// A selection that left the active cell ends the rectangle.
function syncRange(editor) {
  if (!editor || !rangeState.has(editor) || validRange(editor)) return;
  rangeState.delete(editor);
  paintRange(editor);
}
// An edit ends it too, unless it is typing in the active cell. The table keys
// that act on a rectangle select it again where it then stands.
function rangeEdited(event) {
  if (aligning > 0) return; // padding drawn again around what was typed
  for (const editor of vscode.window.visibleTextEditors || []) {
    if (editor.document !== event.document) continue;
    const marks = copyMarks.get(editor);
    if (marks && event.contentChanges.length) clearCopyMarks(editor);
    const st = rangeState.get(editor);
    if (!st) continue;
    const typing = event.contentChanges.every((c) => c.range.start.line === st.line && c.range.end.line === st.line && !/[\r\n|]/.test(c.text));
    const cols = st.line < event.document.lineCount ? table.dividers(event.document.lineAt(st.line).text).length : -1;
    if (typing && (st.dividers === undefined || st.dividers === cols)) continue;
    rangeState.delete(editor);
    paintRange(editor);
  }
}

// The grid the cursor stands in — a table's or a Concept's written as lines —
// with what names it ({ kind, at }: the table's first line, or the Concept's).
function gridAtCursor(editor, lines) {
  const doc = editor.document;
  lines = lines || doc.getText().split(/\r?\n/);
  const line = editor.selection.active.line;
  if (rowAt(doc, line)) {
    const block = table.blockAt(lines, line);
    if (!block || table.headerIndex(block) === -1) return null;
    return { lines, block, grid: cells.tableGrid(lines, block, hiddenLines(doc, lines, block)), kind: "table", at: block.start };
  }
  const here = lineGridAt(editor);
  if (!here) return null;
  return { lines: here.lines, grid: cells.lineGrid(here.grid), kind: "lines", at: here.grid.concept.line };
}

// Select a rectangle: the active cell selected, the rest of it highlighted.
function applyRange(editor, grid, state, kind, at) {
  const span = cells.activeSpan(grid, state);
  if (!span) return false;
  const doc = editor.document;
  editor.selection = cellSelection(span.line, span);
  const text = span.line < doc.lineCount ? doc.lineAt(span.line).text : "";
  rangeState.set(editor, {
    uri: doc.uri.toString(), kind, at, state, line: span.line,
    col: kind === "table" ? table.colAt(text, span.start) : -1,
    dividers: kind === "table" ? table.dividers(text).length : undefined,
    grid, version: doc.version,
  });
  paintRange(editor);
  editor.revealRange(new vscode.Range(span.line, span.start, span.line, span.end));
  updateTableContext();
  updateRangeStatus();
  return true;
}

// Shift+arrow (a cell further) and Ctrl+Shift+arrow (to the edge of the data),
// in a table or in free text. A table drawn out of line is drawn again first,
// so every cell has a place to stand. false when the cursor is in no grid.
async function selectRange(editor, dr, dc, toEdge) {
  const doc = editor.document;
  let here = gridAtCursor(editor);
  if (!here) return false;
  const st = validRange(editor);
  let state = st && st.kind === here.kind && st.at === here.at ? st.state : null;
  if (!state) {
    const pos = editor.selection.active;
    const cell = here.grid.at(pos.line, pos.character);
    if (!cell) return false;
    state = { anchor: cell, active: cell };
  }
  if (here.kind === "table") {
    const { block, lines } = here;
    const drawn = table.render(block);
    if (drawn.some((t, k) => t !== lines[block.start + k])) {
      await redrawBlock(editor, lines, block, drawn);
      const now = doc.getText().split(/\r?\n/);
      const again = table.blockAt(now, block.start);
      if (!again) return true;
      here = { ...here, lines: now, block: again, grid: cells.tableGrid(now, again, hiddenLines(doc, now, again)) };
    }
  }
  applyRange(editor, here.grid, cells.extend(here.grid, state, dr, dc, toEdge), here.kind, here.at);
  return true;
}

// The rectangle the selections cover in a table block, in block rows, for the
// keys that act on a range — { anchor, active } — or undefined when it is one
// caret, or not all of it stands in the table.
function rangeOf(editor, lines, block) {
  const grid = cells.tableGrid(lines, block, hiddenLines(editor.document, lines, block));
  const toBlock = (p) => ({ row: grid.lineOf(p.r) - block.start, col: p.c });
  const st = validRange(editor);
  if (st && st.kind === "table" && st.at === block.start) {
    const rect = cells.rectOf(st.state.anchor, st.state.active);
    return { anchor: toBlock({ r: rect.top, c: rect.left }), active: toBlock({ r: rect.bottom, c: rect.right }) };
  }
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length < 2) return undefined;
  const ends = [];
  for (const s of sels) {
    for (const p of [s.anchor, s.active]) {
      const at = grid.at(p.line, p.character);
      if (!at) return undefined;
      ends.push(at);
    }
  }
  const rect = ends.reduce((a, p) => ({ top: Math.min(a.top, p.r), bottom: Math.max(a.bottom, p.r), left: Math.min(a.left, p.c), right: Math.max(a.right, p.c) }),
    { top: Infinity, bottom: -1, left: Infinity, right: -1 });
  return { anchor: toBlock({ r: rect.top, c: rect.left }), active: toBlock({ r: rect.bottom, c: rect.right }) };
}

// After a key that acted on a range: the same rectangle selected where it now
// stands. `range` is in block rows.
function reselectRange(editor, blockStart, range) {
  const now = editor.document.getText().split(/\r?\n/);
  const block = table.blockAt(now, blockStart);
  if (!block) return;
  const grid = cells.tableGrid(now, block, hiddenLines(editor.document, now, block));
  const rowOf = (row) => grid.at(block.start + row, 0);
  const a = rowOf(range.anchor.row), b = rowOf(range.active.row);
  if (!a || !b) return landCell(editor, block.start + range.active.row, range.active.col);
  applyRange(editor, grid, { anchor: { r: a.r, c: range.anchor.col }, active: { r: b.r, c: range.active.col } }, "table", block.start);
}

// --- folding, and the filter --------------------------------------------------------
// A long table folds to its header, and a divider's group of rows to its
// divider, as any Concept folds to its line. Folding is also how a table is
// filtered, as a spreadsheet filters a column: Ctrl+Shift+L on a cell opens
// the column's list — its values with how many rows hold each, the cell's own
// ticked — and Enter shows only the rows holding what is ticked; a condition
// typed there (`>1000`, `contains acme`, `blank`) holds the column to it. A
// second column narrows it, and Ctrl+Shift+L on the header shows every row
// again. The rows are not touched: the ones the filter hides are folded away,
// each run under the row above it, and the status bar says how many show. The
// filter itself is written under its table, one `... showing …` line
// (filters.js), so the file opens as it was left. It is a view: formulas read
// every row, and the keys that select and add up cells step over hidden ones.
//
// The provider below answers every fold of the file, since a language's own
// folding replaces VS Code's folding by indent: the tree's (a node with lines
// under it), each divider's group, and the filter's.
const filters = new Map(); // uri -> { name (the table's Concept), conds: [{ col, label, values, tests }], starts: [lines folded], saved }
const foldingChanged = new vscode.EventEmitter();
let filterStatus = null;

// The rows a filter hides in its table, now: { block, headerLine, hidden: Set
// of 0-based lines, shown, total } — or null when the table is gone.
function filteredTable(lines, filter) {
  for (let i = 0; i < lines.length; i++) {
    const block = table.blockAt(lines, i);
    if (!block) continue;
    i = block.end;
    const head = table.headerIndex(block);
    if (head === -1) continue;
    const header = block.rows[head].cells;
    if (table.cleanName(header[0] || "").toLowerCase() !== filter.name.toLowerCase()) continue;
    const colOf = (key) => (key === "" ? 0 : header.findIndex((h, k) => k > 0 && table.columnTerm(h || "").toLowerCase() === key));
    const conds = filter.conds.map((c) => ({ k: colOf(c.col), cond: c }));
    const hidden = new Set();
    let total = 0;
    block.rows.forEach((r, j) => {
      if (j <= head || r.sep) return;
      total++;
      const keep = conds.every((c) => c.k !== -1 && filtersOf.keeps(cells.valueOf(r.cells[c.k] || ""), c.cond));
      if (!keep) hidden.add(block.start + j);
    });
    return { block, headerLine: block.start + head, hidden, shown: total - hidden.size, total };
  }
  return null;
}

// The 0-based lines a filter hides in this block, or null.
function hiddenLines(doc, lines, block) {
  const filter = filters.get(doc.uri.toString());
  if (!filter) return null;
  const f = filteredTable(lines, filter);
  return f && f.block.start === block.start ? f.hidden : null;
}

// Every fold of the file: [startLine, endLine] pairs, 0-based.
function foldingRanges(doc) {
  const out = [];
  let parsed;
  try { parsed = parsedDoc(doc); } catch { return out; }
  const lines = doc.getText().split(/\r?\n/);
  const filter = filters.get(doc.uri.toString());
  const filtered = filter ? filteredTable(lines, filter) : null;
  const inFiltered = (line) => filtered && line >= filtered.block.start && line <= filtered.block.end;
  // the tree: a node with lines of its own under it folds to its line; a
  // table's rows never nest by place, and a cell shares its row's line
  for (const n of parsed.nodes) {
    if (n.kind === KIND.MAP || !(n.line >= 1)) continue;
    if (n.kind === KIND.INDIVIDUAL && n.nameCol !== undefined) continue;
    if (n.parent && n.parent.line === n.line) continue;
    if (filtered && n.line - 1 === filtered.headerLine) continue; // the filter's folds are this table's
    const last = derive.lastLineOf(n);
    if (last > n.line) out.push([n.line - 1, last - 1]);
  }
  // each divider's group of rows, to the next divider or the table's end
  for (let i = 0; i < lines.length; i++) {
    const block = table.blockAt(lines, i);
    if (!block) continue;
    i = block.end;
    if (inFiltered(block.start)) continue;
    const seps = [];
    block.rows.forEach((r, j) => { if (r.sep && r.note === undefined) seps.push(block.start + j); });
    seps.forEach((s, k) => {
      const end = k + 1 < seps.length ? seps[k + 1] - 1 : block.end;
      if (end > s) out.push([s, end]);
    });
  }
  // the filter: each run of hidden rows folds under the line above it
  if (filtered) {
    let runStart = -1;
    for (let l = filtered.headerLine + 1; l <= filtered.block.end + 1; l++) {
      if (l <= filtered.block.end && filtered.hidden.has(l)) {
        if (runStart === -1) runStart = l;
      } else if (runStart !== -1) {
        out.push([runStart - 1, l - 1]);
        runStart = -1;
      }
    }
  }
  // one fold a start line: the first stands
  out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return out.filter((r, k) => k === 0 || r[0] !== out[k - 1][0]);
}

const foldingProvider = {
  onDidChangeFoldingRanges: foldingChanged.event,
  provideFoldingRanges(doc) {
    return foldingRanges(doc).map(([s, e]) => new vscode.FoldingRange(s, e));
  },
};

// The lines a filter's folds start on: the line above each run it hides.
function filterStarts(doc) {
  const filter = filters.get(doc.uri.toString());
  if (!filter) return [];
  const f = filteredTable(doc.getText().split(/\r?\n/), filter);
  if (!f) return [];
  const starts = [];
  for (const l of [...f.hidden].sort((a, b) => a - b)) if (!f.hidden.has(l - 1)) starts.push(l - 1);
  return starts;
}

function updateFilterStatus() {
  if (!filterStatus) return;
  const editor = vscode.window.activeTextEditor;
  const filter = editor && filters.get(editor.document.uri.toString());
  const f = filter && filteredTable(editor.document.getText().split(/\r?\n/), filter);
  if (!f) return filterStatus.hide();
  const said = filtersOf.describe(filter);
  filterStatus.text = `$(filter) ${f.shown.toLocaleString("en-US")} of ${f.total.toLocaleString("en-US")} rows`;
  filterStatus.tooltip = `${filter.name} showing ${said}. Formulas still read every row. Click, or Ctrl+Shift+L on the header, to show every row again.`;
  filterStatus.command = "aot.table.clearFilter";
  filterStatus.show();
}

async function refold(editor, unfoldFirst) {
  foldingChanged.fire();
  // the editor asks for the folds again; they are folded once it has them
  await new Promise((r) => setTimeout(r, 120));
  if (unfoldFirst && unfoldFirst.length) await vscode.commands.executeCommand("editor.unfold", { levels: 1, selectionLines: unfoldFirst });
  const filter = filters.get(editor.document.uri.toString());
  if (filter) {
    filter.starts = filterStarts(editor.document);
    if (filter.starts.length) await vscode.commands.executeCommand("editor.fold", { levels: 1, selectionLines: filter.starts });
  }
  updateFilterStatus();
}

// What a column holds over the rows the filter's other columns leave showing:
// the list Ctrl+Shift+L opens. { header, name, col, colKey, label, value,
// tallies } — or null off a table's data row.
function filterColumnAt(doc, lines, pos, filter) {
  const block = table.blockAt(lines, pos.line);
  if (!block) return null;
  const head = table.headerIndex(block);
  if (head === -1) return null;
  const row = block.rows[pos.line - block.start];
  const header = block.rows[head].cells;
  const name = table.cleanName(header[0] || "");
  if (pos.line - block.start === head || !row || row.sep) return { block, name, onHeader: true };
  const col = table.colAt(lines[pos.line], pos.character);
  const colKey = col === 0 ? "" : table.columnTerm(header[col] || "").toLowerCase();
  const label = col === 0 ? name : table.columnTerm(header[col] || "");
  const others = filter ? filter.conds.filter((c) => c.col !== colKey) : [];
  const at = (key) => (key === "" ? 0 : header.findIndex((h, k) => k > 0 && table.columnTerm(h || "").toLowerCase() === key));
  const values = [];
  block.rows.forEach((r, j) => {
    if (j <= head || r.sep) return;
    if (others.every((c) => at(c.col) !== -1 && filtersOf.keeps(cells.valueOf(r.cells[at(c.col)] || ""), c))) values.push(cells.valueOf(r.cells[col] || ""));
  });
  return { block, name, col, colKey, label, value: cells.valueOf(row.cells[col] || ""), tallies: filtersOf.tally(values) };
}

// The column's list: its values with how many rows hold each, the ones the
// filter holds to ticked (the cursor's, where it holds to none yet), so Enter
// alone filters to the cell's value. Typing a condition — `>1000`, `contains
// acme`, `blank`, `not blank` — adds it. Answers { values, tests }, or null
// when the list is dismissed.
function pickFilter(at, cond) {
  const ticked = cond && cond.values.length ? cond.values : cond && cond.tests.length ? [] : [at.value];
  const kept = cond ? cond.tests : [];
  const isTicked = (v) => ticked.some((x) => x.toLowerCase() === v.toLowerCase());
  if (!vscode.window.createQuickPick) return Promise.resolve({ values: ticked, tests: kept });
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick();
    const said = (t) => (t.op === "blank" || t.op === "not blank" ? `${at.label} ${t.op}` : `${at.label} ${t.op} ${t.value}`);
    const rows = (n) => `${n.toLocaleString("en-US")} row${n === 1 ? "" : "s"}`;
    const valueItems = at.tallies.map((t) => ({ label: t.value === "" ? "(blank)" : t.value, description: rows(t.count), value: t.value }));
    const testItems = kept.map((t) => ({ label: `$(filter) ${said(t)}`, description: "a condition: untick to drop it", test: t }));
    qp.canSelectMany = true;
    qp.matchOnDescription = false;
    qp.title = `Show the rows of ${at.name} where ${at.label} is…`;
    qp.placeholder = "Tick values, or type a condition: >1000, <=5, contains acme, blank, not blank";
    qp.items = [...testItems, ...valueItems];
    qp.selectedItems = [...testItems, ...valueItems.filter((i) => isTicked(i.value))];
    let typed = null;
    qp.onDidChangeValue((text) => {
      const test = filtersOf.parseTest(text);
      if (!test && !typed) return;
      typed = test;
      const selected = new Set(qp.selectedItems.filter((i) => !i.typed));
      const top = test ? [{ label: `$(add) ${said(test)}`, description: "Enter adds this condition", alwaysShow: true, typed: true }] : [];
      qp.items = [...top, ...testItems, ...valueItems];
      qp.selectedItems = [...top, ...[...testItems, ...valueItems].filter((i) => selected.has(i))];
    });
    // the cell's own value is ticked as a start: a condition typed with the
    // ticks left alone means the condition, not the two together
    let touched = false;
    if (qp.onDidChangeSelection) qp.onDidChangeSelection(() => { touched = true; });
    let done = false;
    qp.onDidAccept(() => {
      done = true;
      const sel = qp.selectedItems;
      const tests = sel.filter((i) => i.test).map((i) => i.test);
      if (typed) tests.push(typed);
      const values = typed && !cond && !touched ? [] : sel.filter((i) => !i.test && !i.typed).map((i) => i.value);
      resolve({ values, tests });
      qp.hide();
    });
    qp.onDidHide(() => { if (!done) resolve(null); qp.dispose(); });
    qp.show();
  });
}

// The line a table's filter is saved on, among the notes under it: its
// 0-based line, or -1.
function savedFilterLine(lines, block) {
  for (let l = block.end + 1; l < lines.length && /^\s*\.\.\./.test(lines[l]); l++) {
    if (filtersOf.isSavedLine(lines[l])) return l;
  }
  return -1;
}

// Write a table's filter under it as `... showing …`, or take the line away.
// The file then opens as it was left, and whoever pulls it sees the same rows.
function saveFilter(editor, block, filter) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const at = savedFilterLine(lines, block);
  const text = filter ? filtersOf.savedLine(filter, `${block.indent}${" ".repeat(INDENT)}`) : null;
  if (at === -1 && !text) return Promise.resolve(true);
  if (at !== -1 && text === lines[at]) return Promise.resolve(true);
  return editor.edit((b) => {
    if (at !== -1 && text) b.replace(doc.lineAt(at).range, text);
    else if (at !== -1) b.delete(at + 1 < doc.lineCount ? new vscode.Range(at, 0, at + 1, 0) : new vscode.Range(at - 1, doc.lineAt(at - 1).text.length, at, doc.lineAt(at).text.length));
    else {
      const end = doc.lineAt(Math.min(block.end, doc.lineCount - 1)).range.end;
      b.insert(end, `${doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n"}${text}`);
    }
  });
}

// The filter a file's text holds, read where the file is opened, edited by
// hand or pulled: the first `... showing` line and the table above it.
function savedFilterIn(doc) {
  if (!/\.\.\.\s+showing\s/i.test(doc.getText())) return null;
  const lines = linesOf(doc);
  for (let l = 0; l < lines.length; l++) {
    if (!filtersOf.isSavedLine(lines[l])) continue;
    let above = l - 1;
    while (above >= 0 && /^\s*\.\.\./.test(lines[above])) above--;
    const block = above >= 0 ? table.blockAt(lines, above) : null;
    const conds = filtersOf.parseSaved(lines[l]);
    if (!block || !conds || table.headerIndex(block) === -1) continue;
    const name = table.cleanName(block.rows[table.headerIndex(block)].cells[0] || "");
    // the name column is written by the Concept's name
    for (const c of conds) if (c.col === name.toLowerCase()) c.col = "";
    return { name, conds };
  }
  return null;
}

// Keep the open file's filter the one its text holds: called whenever the
// text is read again. A filter applied here and not yet written stands.
function syncSavedFilter(doc) {
  const key = doc.uri.toString();
  const now = filters.get(key);
  const held = savedFilterIn(doc);
  const same = (a, b) => !!a && !!b && a.name.toLowerCase() === b.name.toLowerCase() && filtersOf.describe(a) === filtersOf.describe(b);
  if (held && same(held, now)) { now.saved = true; return; }
  if (!held && !(now && now.saved)) return;
  const before = now ? now.starts || [] : [];
  if (held) filters.set(key, { name: held.name, conds: held.conds, starts: [], saved: true });
  else filters.delete(key);
  const editor = vscode.window.visibleTextEditors.find((e) => e.document === doc);
  if (editor) refold(editor, before).catch(() => { /* the folds follow on the next reading */ });
  else updateFilterStatus();
}

// Ctrl+Shift+L on a table cell: the column's list, and the rows it leaves.
async function filterTable(editor) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const key = doc.uri.toString();
  const was = filters.get(key);
  const at = filterColumnAt(doc, lines, editor.selection.active, was);
  if (!at) return;
  // on the header (or a divider): every row again
  if (at.onHeader) return clearFilter(editor);
  let filter = was && was.name.toLowerCase() === at.name.toLowerCase() ? was : null;
  const cond = filter ? filter.conds.find((c) => c.col === at.colKey) : null;
  // with no list to open, pressed on a cell the filter already holds to: every row again
  if (!vscode.window.createQuickPick && cond && cond.values.some((v) => v.toLowerCase() === at.value.toLowerCase())) return clearFilter(editor);
  const picked = await pickFilter(at, cond);
  if (!picked) return;
  // every value ticked is no condition on the values
  const everyValue = at.tallies.length > 0 && at.tallies.every((t) => picked.values.some((v) => v.toLowerCase() === t.value.toLowerCase()));
  const next = { col: at.colKey, label: at.label, values: everyValue ? [] : picked.values, tests: picked.tests };
  const conds = [...(filter ? filter.conds.filter((c) => c.col !== at.colKey) : []), ...(next.values.length || next.tests.length ? [next] : [])];
  if (!conds.length) return clearFilter(editor);
  const before = was ? was.starts || [] : [];
  filter = { name: at.name, conds, starts: [], saved: false };
  filters.set(key, filter);
  await saveFilter(editor, at.block, filter);
  await refold(editor, before);
}

async function clearFilter(editor) {
  editor = editor || vscode.window.activeTextEditor;
  if (!editor) return;
  const key = editor.document.uri.toString();
  const filter = filters.get(key);
  if (!filter) return updateFilterStatus();
  filters.delete(key);
  const lines = editor.document.getText().split(/\r?\n/);
  const f = filteredTable(lines, filter);
  if (f) await saveFilter(editor, f.block, null);
  await refold(editor, filter.starts || []);
}

// --- a column at a glance ----------------------------------------------------------
// Hovering a column's header — a table's header cell, or an attribute's own
// line over Examples written as lines — shows the column's profile: how many
// cells, how many blank, how many different values and the commonest, and its
// numbers added up. Read from the text on hover, nothing kept, nothing run.
function columnProfileHover(doc, position) {
  const lines = doc.getText().split(/\r?\n/);
  let name = null, texts = null;
  if (rowAt(doc, position.line)) {
    if (!isHeaderRow(doc, position.line)) return null;
    const block = table.blockAt(lines, position.line);
    if (!block) return null;
    const header = block.rows[table.headerIndex(block)].cells;
    const col = table.colAt(lines[position.line], position.character);
    if (col < 1 || col === table.parentColumnOf(header)) return null;
    name = table.columnTerm(header[col] || "");
    if (!name || name === "...") return null;
    const grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
    texts = [];
    for (let r = 1; r < grid.rows; r++) texts.push(grid.text(r, col));
  } else {
    let nodes;
    try { ({ nodes } = parsedDoc(doc)); } catch { return null; }
    const g = lineform.gridAt(lines, nodes, position.line, { header: true });
    if (!g || !g.header || !g.col) return null;
    name = g.columns[g.col - 1].label;
    texts = g.rows.map((r) => lineform.cellText(g, r, g.col));
  }
  if (!texts.length) return null;
  const p = cells.profile(texts);
  const n = (x) => Number(x).toLocaleString("en-US");
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${mdText(name)}** · ${n(p.cells)} row${p.cells === 1 ? "" : "s"}: ${n(p.cells - p.blanks)} with a value, ${n(p.blanks)} blank, ${n(p.distinct)} different\n\n`);
  if (p.mixed) md.appendMarkdown("Numbers in more than one unit: counted, not added up\n\n");
  else if (p.numbers) md.appendMarkdown(`Sum ${mdText(p.shown.sum)} · Average ${mdText(p.shown.average)} · Min ${mdText(p.shown.min)} · Max ${mdText(p.shown.max)}\n\n`);
  if (p.top.length) md.appendMarkdown(`Most common: ${p.top.map(([v, k]) => `${mdText(v)} ×${n(k)}`).join(", ")}\n`);
  return new vscode.Hover(md);
}

// --- copy, cut and paste over cells ------------------------------------------------
// A rectangle copied is its values as tab-separated rows, a spreadsheet's own
// shape, so it pastes into Excel cell for cell. The cells as written are kept
// beside it (cellClip): pasted back here, that same copy brings its formulas
// along, each without the value it had where it stood, as a fill carries one.
// Anything else pasted into a table — rows from a spreadsheet — is data: a
// leading '=' is written as data and a pipe bends to '¦', as from a CSV. A
// paste fills its cells from the cursor's, growing rows but never columns (a
// column needs a name); over a rectangle larger than what was copied it fills
// the rectangle, as a spreadsheet's does. Outside a table, a spreadsheet's rows
// are a table of their own (cellPaste).
let cellClip = null; // { text, rows: [[cell text as written]] }: the last copy made from cells
const clipText = (t) => String(t || "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
const copyMarks = new WeakMap(); // editor -> true while a dashed border marks what was copied
function clearCopyMarks(editor) {
  if (!editor || !copyMarks.has(editor)) return;
  copyMarks.delete(editor);
  if (copyDecoration && editor.setDecorations) editor.setDecorations(copyDecoration, []);
  updateTableContext();
}
function markCopied(editor, grid, rect) {
  if (!copyDecoration || !editor.setDecorations) return;
  editor.setDecorations(copyDecoration, cells.rectExtents(grid, rect, onScreen(editor))
    .map((e) => new vscode.Range(e.line, e.start, e.line, e.end)));
  copyMarks.set(editor, true);
  updateTableContext();
}

// The rectangle a key takes: the one the range keys made, or — a drag, a
// Shift+click — the cells between a selection's two ends in one table. Whole
// lines selected are lines, and stay the editor's own. { grid, rect, block }.
function cellRect(editor, lines) {
  const doc = editor.document;
  const st = validRange(editor);
  if (manyCells(st)) {
    const grid = rangeGrid(editor, st);
    return grid ? { grid, rect: cells.rectOf(st.state.anchor, st.state.active), block: st.kind === "table" ? grid.block : null } : null;
  }
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length !== 1 || !sels[0] || sels[0].isEmpty) return null;
  const sel = sels[0];
  if (!rowAt(doc, sel.anchor.line) || !rowAt(doc, sel.active.line)) return null;
  const block = table.blockAt(lines, sel.active.line);
  if (!block || table.headerIndex(block) === -1 || sel.anchor.line < block.start || sel.anchor.line > block.end) return null;
  if (sel.start.character === 0 && (sel.end.character === 0 || sel.end.character >= lines[sel.end.line].length)) return null;
  const grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
  const a = grid.at(sel.anchor.line, sel.anchor.character), b = grid.at(sel.active.line, sel.active.character);
  if (!a || !b || cells.sameCell(a, b)) return null;
  return { grid, rect: cells.rectOf(a, b), block };
}

// One cell copied while it is highlighted: the clipboard takes what is selected,
// as always, and the cell as written is kept for a paste over a range of cells.
function rememberCell(editor) {
  cellClip = null;
  const doc = editor.document;
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length !== 1 || !sels[0] || sels[0].isEmpty || sels[0].start.line !== sels[0].end.line) return;
  const s = sels[0], line = s.start.line;
  if (line >= doc.lineCount || !rowAt(doc, line)) return;
  const text = doc.lineAt(line).text;
  const col = table.colAt(text, s.start.character);
  const span = cells.rowCellSpan(text, col);
  if (col === 0 || !span || !cells.isWhole(span, s.start.character, s.end.character)) return;
  const cell = table.cells(text)[col];
  cellClip = { text: clipText(text.slice(s.start.character, s.end.character)), rows: [[cell ? cell.text : ""]] };
}

// Empty every cell of a rectangle: a table's values (its header and its names
// stay), or in free text the value lines, since an empty cell there is no line.
async function emptyCells(editor, lines, found) {
  const { grid, rect, block } = found;
  if (block) {
    table.padRows(block);
    for (let r = Math.max(rect.top, grid.header ? 1 : 0); r <= rect.bottom; r++) {
      const row = block.rows[grid.lineOf(r) - block.start];
      for (let c = Math.max(1, rect.left); c <= rect.right; c++) row.cells[c] = "";
    }
    await redrawBlock(editor, lines, block, table.render(block));
    return;
  }
  const gone = new Set();
  for (let r = rect.top; r <= rect.bottom; r++) {
    for (let c = Math.max(1, rect.left); c <= rect.right; c++) {
      const s = grid.span(r, c);
      if (s) gone.add(s.line);
    }
  }
  if (!gone.size) return;
  const next = lines.filter((_, i) => !gone.has(i));
  const edits = recalc.minimalEdits(lines, next)
    .sort((a, b) => (b.fromLine - a.fromLine) || (b.fromCh - a.fromCh));
  await editor.edit((b) => { for (const e of edits) b.replace(new vscode.Range(e.fromLine, e.fromCh, e.toLine, e.toCh), e.text); });
}

// In free text with nothing highlighted, the value the one caret stands in: what
// Ctrl+C copies there, where the editor's own copy would take the line, its
// attribute and all. null anywhere else.
function valueAtCaret(editor) {
  const doc = editor.document;
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length !== 1 || !sels[0].isEmpty) return null;
  const at = sels[0].active;
  if (at.line >= doc.lineCount || rowAt(doc, at.line)) return null;
  return cells.lineValue(doc.lineAt(at.line).text, at.character);
}

async function copyRange(editor, cut) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const found = cellRect(editor, lines);
  if (!found) {
    const value = cut ? null : valueAtCaret(editor);
    rememberCell(editor);
    clearCopyMarks(editor);
    if (value && vscode.env && vscode.env.clipboard) return vscode.env.clipboard.writeText(value);
    return vscode.commands.executeCommand(cut ? "editor.action.clipboardCutAction" : "editor.action.clipboardCopyAction");
  }
  const { grid, rect, block } = found;
  const raw = cells.rectTexts(grid, rect);
  const text = raw
    .map((row) => row.map((t) => cells.valueOf(t).replace(/¦/g, "|").replace(new RegExp(table.LINE_BREAK, "g"), " ")).join("\t"))
    .join(os.EOL);
  if (vscode.env && vscode.env.clipboard) await vscode.env.clipboard.writeText(text);
  cellClip = { text: clipText(text), rows: raw };
  clearCopyMarks(editor);
  if (!cut) { markCopied(editor, grid, rect); return; }
  await emptyCells(editor, lines, found);
  if (block) landCell(editor, grid.lineOf(Math.max(rect.top, 1)), Math.max(1, rect.left));
}

// Delete over a rectangle of cells empties them, and leaves them selected.
async function clearRange(editor) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const st = validRange(editor);
  const found = manyCells(st) ? cellRect(editor, lines) : null;
  if (!found) return vscode.commands.executeCommand("deleteRight");
  await emptyCells(editor, lines, found);
  if (found.block) {
    const now = doc.getText().split(/\r?\n/);
    const again = table.blockAt(now, found.block.start);
    if (again) applyRange(editor, cells.tableGrid(now, again, hiddenLines(doc, now, again)), st.state, "table", again.start);
  }
}

// Ctrl+Enter over a rectangle fills it with what the active cell says, as a
// spreadsheet's does: type into the active cell, and the rest take it. A
// formula goes alone, its value in each cell the next calculation's to write.
async function fillRange(editor) {
  const st = validRange(editor);
  if (!manyCells(st) || st.kind !== "table") return undefined;
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const block = table.blockAt(lines, st.at);
  if (!block) return undefined;
  const grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
  const rect = cells.rectOf(st.state.anchor, st.state.active);
  const { active } = st.state;
  const said = String(grid.text(active.r, active.c) || "").trim();
  table.padRows(block);
  for (let r = Math.max(rect.top, 1); r <= rect.bottom; r++) {
    const row = block.rows[grid.lineOf(r) - block.start];
    for (let c = Math.max(1, rect.left); c <= rect.right; c++) {
      if (r === active.r && c === active.c) continue;
      row.cells[c] = table.carried(said);
    }
  }
  await redrawBlock(editor, lines, block, table.render(block));
  const now = doc.getText().split(/\r?\n/);
  const again = table.blockAt(now, block.start);
  if (again) applyRange(editor, cells.tableGrid(now, again, hiddenLines(doc, now, again)), st.state, "table", again.start);
  return true;
}

// Rows of cells written into a table from a cell on, the table growing by the
// rows it has not got: a cell of our own copy as a fill carries it ({ raw }),
// anything else as data ({ data }).
function writeRows(block, grid, start, rows) {
  const written = (cell, c) => {
    if (cell.raw !== undefined) return c === 0 ? table.rowName(cells.valueOf(cell.raw)) : table.carried(cell.raw);
    return table.dataCell(cell.data, c);
  };
  table.padRows(block);
  rows.forEach((said, k) => {
    const r = start.r + k;
    let row;
    if (r < grid.rows) row = block.rows[grid.lineOf(r) - block.start];
    else { row = { sep: false, cells: Array.from({ length: grid.cols }, () => "") }; block.rows.push(row); }
    said.forEach((cell, j) => { row.cells[start.c + j] = written(cell, start.c + j); });
  });
}

// Whether the table has the columns for what is pasted from this cell on, and the
// word that it has not: a column needs a name.
function hasRoom(grid, start, rows) {
  const width = Math.max(...rows.map((r) => r.length));
  if (start.c + width <= grid.cols) return true;
  vscode.window.setStatusBarMessage(`AOT: the paste is ${width} cells wide, and from here the table has room for ${grid.cols - start.c} — add columns for the rest first`, 6000);
  return false;
}

// The edits that write such rows from the cell at `pos`, for a paste the editor
// makes itself (filePaste, cellPaste): none when they are too wide for the table.
// null on the header, whose cells are names.
function rowsPasted(doc, pos, rows) {
  const lines = doc.getText().split(/\r?\n/);
  const block = table.blockAt(lines, pos.line);
  if (!block || table.headerIndex(block) === -1) return null;
  const grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
  const start = grid.at(pos.line, pos.character);
  if (!start || start.r === 0) return null;
  if (!hasRoom(grid, start, rows)) return [];
  writeRows(block, grid, start, rows);
  return blockEdits(doc, lines, block, table.render(block)).map((e) => vscode.TextEdit.replace(e.range, e.text));
}

async function pasteCells(editor) {
  const clip = vscode.env && vscode.env.clipboard ? await vscode.env.clipboard.readText() : "";
  const native = () => vscode.commands.executeCommand("editor.action.clipboardPasteAction");
  // no text at all is a file or a picture, if anything: the editor's own paste,
  // which hands it to filePaste
  if (!clip) return native();
  const text = String(clip).replace(/(\r?\n)+$/, "");
  const own = cellClip && cellClip.text === clipText(text) ? cellClip : null;
  const doc = editor.document;
  const st = validRange(editor);
  const ranged = manyCells(st) && st.kind === "table";
  const single = own ? own.rows.length === 1 && own.rows[0].length === 1 : !/[\t\r\n]/.test(text);
  // one piece of text into one cell is the editor's own paste
  if (single && !ranged) return native();
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  // what arrives: the cells as written when the copy was made here, else the
  // clipboard's rows as data
  const source = own
    ? own.rows.map((row) => row.map((t) => ({ raw: String(t || "") })))
    : cellpaste.rowsOf(text).map((row) => row.map((t) => ({ data: t })));
  // one line for each of several cursors is VS Code's own spread
  if (!own && sels.length > 1 && source.length === sels.length && source.every((r) => r.length === 1)) return native();
  const lines = doc.getText().split(/\r?\n/);
  const block = table.blockAt(lines, editor.selection.active.line);
  if (!block || table.headerIndex(block) === -1) return native();
  const hidden = hiddenLines(doc, lines, block);
  const grid = cells.tableGrid(lines, block, hidden);
  const rect = ranged && st.at === block.start ? cells.rectOf(st.state.anchor, st.state.active) : null;
  const pos = editor.selection.active;
  const start = rect ? { r: rect.top, c: rect.left } : grid.at(pos.line, pos.character);
  if (!start) return undefined;
  let rows = source;
  if (rect) {
    // a rectangle that what was copied fits into a whole number of times is
    // filled with it: one cell into all of them, a row down every row
    const h = rect.bottom - rect.top + 1, w = rect.right - rect.left + 1;
    const sh = source.length, sw = Math.max(...source.map((r) => r.length));
    if (h % sh === 0 && w % sw === 0 && (h > sh || w > sw)) {
      rows = Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => source[i % sh][j % sw] || { data: "" }));
    }
  }
  if (!hasRoom(grid, start, rows)) return undefined;
  const width = Math.max(...rows.map((r) => r.length));
  writeRows(block, grid, start, rows);
  clearCopyMarks(editor);
  await redrawBlock(editor, lines, block, table.render(block));
  const now = doc.getText().split(/\r?\n/);
  const again = table.blockAt(now, block.start);
  if (again) {
    const g = cells.tableGrid(now, again, hiddenLines(doc, now, again));
    applyRange(editor, g, { anchor: start, active: { r: Math.min(start.r + rows.length - 1, g.rows - 1), c: start.c + width - 1 } }, "table", again.start);
  }
  return true;
}

// --- Ctrl+Plus and Ctrl+Minus: insert and delete, as a spreadsheet does --------
// Whole rows selected: as many rows, above them. Whole columns: as many columns,
// to their left. Anything else asks, as Excel's own dialog does: shift the cells
// down or right (on delete, up or left), or the entire rows or columns. In free
// text a cell is a line, so there is nothing to shift: a row is an Example and
// a column an attribute.
async function insertOrDeleteCells(editor, del) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  const line = editor.selection.active.line;
  const pick = async (items) => {
    if (!vscode.window.showQuickPick) return items[0];
    return vscode.window.showQuickPick(items, { placeHolder: del ? "Delete" : "Insert" });
  };
  if (!rowAt(doc, line)) {
    const choice = await pick(["Entire row", "Entire column"]);
    if (!choice) return;
    // a spreadsheet's insert puts the new row above the cursor's, and the new
    // column to its left
    const id = choice === "Entire row" ? (del ? "aot.table.deleteRow" : "aot.table.insertRowAbove") : (del ? "aot.table.deleteColumn" : "aot.table.insertColumnLeft");
    return runLineOp(editor, id);
  }
  const block = table.blockAt(lines, line);
  if (!block || table.headerIndex(block) === -1) return;
  const grid = cells.tableGrid(lines, block);
  const pos = editor.selection.active;
  const span = rangeOf(editor, lines, block)
    || { anchor: { row: pos.line - block.start, col: table.colAt(lines[pos.line], pos.character) }, active: { row: pos.line - block.start, col: table.colAt(lines[pos.line], pos.character) } };
  const toGrid = (p) => grid.at(block.start + p.row, 0);
  const a = toGrid(span.anchor), b = toGrid(span.active);
  if (!a || !b) return;
  const rect = { top: Math.min(a.r, b.r), bottom: Math.max(a.r, b.r), left: Math.min(span.anchor.col, span.active.col), right: Math.max(span.anchor.col, span.active.col) };
  const wholeRows = rect.top >= 1 && rect.left <= 1 && rect.right >= grid.cols - 1;
  const wholeCols = rect.left >= 1 && rect.top <= 1 && rect.bottom >= grid.rows - 1;
  let how;
  if (wholeRows && !wholeCols) how = "rows";
  else if (wholeCols && !wholeRows) how = "columns";
  else {
    const shiftA = del ? "Shift cells up" : "Shift cells down";
    const shiftB = del ? "Shift cells left" : "Shift cells right";
    const choice = await pick([shiftA, shiftB, "Entire row", "Entire column"]);
    if (!choice) return;
    how = choice === "Entire row" ? "rows" : choice === "Entire column" ? "columns"
      : choice === shiftA ? (del ? "up" : "down") : (del ? "left" : "right");
  }
  const target = how === "rows" ? (del ? table.deleteRows(block, span) : table.insertRows(block, span))
    : how === "columns" ? (del ? table.deleteColumns(block, span) : table.insertColumns(block, span))
    : table.shiftCells(block, span, how);
  if (!target) return;
  if (target.refused) {
    vscode.window.setStatusBarMessage(`AOT: nothing moved — ${target.refused}`, 5000);
    return;
  }
  await redrawBlock(editor, lines, block, table.render(block));
  landCell(editor, block.start + target.row, target.col);
}

// --- Tab on a whole table -------------------------------------------------------
// Ctrl+A selects the table, and Tab then indents it a level — Shift+Tab takes
// one off — and keeps it selected for the next press. A table that names its
// Concept takes the lines under it along, since what no row says stands one
// level under the table and is the Concept's: left behind, it would not be.
function wholeTableSelected(editor) {
  const sels = editor.selections || [editor.selection];
  if (sels.length !== 1) return null;
  const s = sels[0];
  const lines = editor.document.getText().split(/\r?\n/);
  const block = table.blockAt(lines, s.start.line);
  if (!block || s.start.line !== block.start || s.end.line !== block.end) return null;
  const lead = (lines[block.start].match(/^ */)[0] || "").length;
  return s.start.character <= lead && s.end.character === lines[block.end].length ? { lines, block } : null;
}

async function indentTable(editor, dir) {
  const whole = wholeTableSelected(editor);
  if (!whole) return;
  const { lines, block } = whole;
  const doc = editor.document;
  if (dir < 0 && block.indent.length < INDENT) return;
  let last = block.end;
  try {
    const { nodes } = parsedDoc(doc);
    const headerLine = block.start + table.headerIndex(block) + 1;
    const owner = nodes.find((n) => n.kind === KIND.CONCEPT && n.cell && n.line === headerLine);
    if (owner) last = Math.max(last, derive.lastLineOf(owner) - 1);
  } catch { /* the table alone */ }
  const out = [];
  for (let i = block.start; i <= last; i++) {
    const t = lines[i];
    if (!t.trim()) out.push(t);
    else out.push(dir > 0 ? " ".repeat(INDENT) + t : t.slice(Math.min(INDENT, t.match(/^ */)[0].length)));
  }
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  await editor.edit((b) => b.replace(new vscode.Range(block.start, 0, last, lines[last].length), out.join(eol)));
  editor.selection = new vscode.Selection(block.start, 0, block.end, doc.lineAt(block.end).text.length);
}

// --- the table keys in free text --------------------------------------------
// A Concept written as lines is a grid too — its Examples the rows, its
// attributes the columns, an Example's 'attribute: value' line a cell — so
// every table key but Enter works there as well (src/lineform.js). The
// aot.inGrid context says, from the text alone, when the cursor stands on
// an Example's line or one of its values; the parse has the last word when
// a key is pressed, and where it finds no grid after all the key does what
// VS Code does with it, so it is never dead.

// The line-form grid the cursor stands in, with the lines it was read from.
// `header`: a column's declaration line counts too (the column keys only).
function lineGridAt(editor, header) {
  const doc = editor.document;
  const lines = doc.getText().split(/\r?\n/);
  try {
    const { nodes } = parsedDoc(doc);
    const grid = lineform.gridAt(lines, nodes, editor.selection.active.line, { header: !!header });
    return grid ? { lines, grid } : null;
  } catch {
    return null; // an unparseable document is no grid
  }
}

// VS Code's own command for each key the table editor takes.
const OWN_KEY = {
  "aot.table.extendUp": "cursorUpSelect",
  "aot.table.extendDown": "cursorDownSelect",
  "aot.table.extendLeft": "cursorLeftSelect",
  "aot.table.extendRight": "cursorRightSelect",
  "aot.table.moveRowUp": "editor.action.moveLinesUpAction",
  "aot.table.moveRowDown": "editor.action.moveLinesDownAction",
  "aot.table.copyRowUp": "editor.action.insertCursorAbove",
  "aot.table.copyRowDown": "editor.action.insertCursorBelow",
  "aot.table.insertRow": "editor.action.copyLinesDownAction",
  "aot.table.deleteRow": "editor.action.copyLinesUpAction",
  "aot.table.insertColumn": "editor.action.smartSelect.expand",
  "aot.table.deleteColumn": "editor.action.smartSelect.shrink",
  "aot.table.fillDown": "editor.action.addSelectionToNextFindMatch",
  "aot.table.fillRight": "workbench.action.openRecent",
  "aot.table.jumpUp": "scrollLineUp",
  "aot.table.jumpDown": "scrollLineDown",
  "aot.table.jumpLeft": "cursorWordStartLeft",
  "aot.table.jumpRight": "cursorWordEndRight",
  "aot.table.selectToEdgeLeft": "cursorWordStartLeftSelect",
  "aot.table.selectToEdgeRight": "cursorWordEndRightSelect",
  "aot.table.firstCell": "cursorTop",
  "aot.table.lastCell": "cursorBottom",
  "aot.table.selectToFirstCell": "cursorTopSelect",
  "aot.table.selectToLastCell": "cursorBottomSelect",
  "aot.table.selectTable": "editor.action.selectAll",
  "aot.table.selectAll": "editor.action.selectAll",
  "aot.table.cellUp": "cursorUp",
  "aot.table.cellDown": "cursorDown",
  "aot.table.cellLeft": "cursorLeft",
  "aot.table.cellRight": "cursorRight",
  "aot.table.rowStart": "cursorHome",
  "aot.table.cellStart": "cursorHome",
};
const ownKey = (id) => (OWN_KEY[id] ? vscode.commands.executeCommand(OWN_KEY[id]) : undefined);

// The whole-line replacement that turns `lines` into the changed run
// lineform.changedLines found — a deletion takes its line break with it.
function lineChangeEdit(doc, lines, change) {
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const text = change.lines.join(eol);
  if (change.to >= change.from) {
    if (change.lines.length) return [new vscode.Range(change.from, 0, change.to, lines[change.to].length), text];
    if (change.to + 1 < lines.length) return [new vscode.Range(change.from, 0, change.to + 1, 0), ""];
    if (change.from > 0) {
      return [new vscode.Range(change.from - 1, lines[change.from - 1].length, change.to, lines[change.to].length), ""];
    }
    return [new vscode.Range(0, 0, change.to, lines[change.to].length), ""];
  }
  if (change.from < lines.length) return [new vscode.Range(change.from, 0, change.from, 0), text + eol];
  const last = lines.length - 1;
  return [new vscode.Range(last, lines[last].length, last, lines[last].length), eol + text];
}

// A table key pressed in free text: the operation lineform answers, applied
// in place as one edit, the cursor (and a filled selection) put back.
async function runLineOp(editor, id) {
  if (id === "aot.table.copyFormulaDown") return copyFormulaToSiblings(editor); // line form's own copy-down
  const name = id.replace("aot.table.", "");
  const here = lineGridAt(editor, lineform.COLUMN_OPS.has(name));
  if (!here) return ownKey(id);
  const op = lineform.ops[name];
  if (!op) return;
  const sel = editor.selection;
  const span = sel.isEmpty ? undefined : {
    anchor: { line: sel.anchor.line, ch: sel.anchor.character },
    active: { line: sel.active.line, ch: sel.active.character },
  };
  const answer = op(here.grid, span);
  if (!answer) return;
  const done = lineform.resolve(here.lines, answer);
  const change = lineform.changedLines(here.lines, done.lines);
  if (change) {
    const [range, text] = lineChangeEdit(editor.document, here.lines, change);
    await editor.edit((b) => b.replace(range, text));
  }
  if (!done.cursor) return;
  // a range filled stays selected; a key that lands on a cell selects it
  if (done.anchor) {
    editor.selection = new vscode.Selection(done.anchor.line, done.anchor.ch, done.cursor.line, done.cursor.ch);
    editor.revealRange(new vscode.Range(done.cursor.line, done.cursor.ch, done.cursor.line, done.cursor.ch));
    return;
  }
  landLine(editor, done.cursor.line, done.cursor.ch);
}

// A line-form move: the cursor to where lineform's answer puts it, the cell
// it lands on selected.
function moveInLines(editor, here, answer, extend) {
  const at = answer && lineform.resolve(here.lines, answer).cursor;
  if (!at) return;
  if (extend) placeCursor(editor, { line: at.line, character: at.ch }, true);
  else landLine(editor, at.line, at.ch);
}

// Each movement key answers false when the cursor is in no grid at all, and
// the key then does what VS Code does with it.

// Ctrl+arrow (Shift: select): to the edge of the data, table.jumpCell — or,
// in free text, lineform.jump. With Shift it selects the cells on the way, a
// rectangle of them (selectRange).
function jumpInTable(editor, dRow, dCol, extend) {
  if (extend) {
    if (!rowAt(editor.document, editor.selection.active.line) && !lineGridAt(editor)) return false;
    return selectRange(editor, dRow, dCol, true);
  }
  const here = tableAtCursor(editor);
  if (here) {
    const target = table.jumpCell(here.block, here.row, here.col, dRow, dCol);
    if (target) moveInTable(editor, here, target, extend);
    return true;
  }
  const lines = lineGridAt(editor);
  if (!lines) return false;
  moveInLines(editor, lines, lineform.jump(lines.grid, dRow, dCol), extend);
  return true;
}

// Ctrl+Home / Ctrl+End (Shift: select): the table's corner — and from the
// corner already, the file's, so a second press leaves the table as it
// would leave a sheet's data. In free text, the first Example's name and
// the last Example's last value.
function cornerOfTable(editor, which, extend) {
  const leave = () => {
    const move = which === "home" ? "cursorTop" : "cursorBottom";
    return vscode.commands.executeCommand(extend ? move + "Select" : move);
  };
  const here = tableAtCursor(editor);
  if (here) {
    const target = table.cornerCell(here.block, which);
    if (!target || (here.row === target.row && here.col === target.col)) return leave();
    if (extend) {
      // a rectangle from the cell the selection started in to the corner
      const grid = cells.tableGrid(here.lines, here.block, hiddenLines(editor.document, here.lines, here.block));
      const st = validRange(editor);
      const from = st && st.kind === "table" && st.at === here.block.start ? st.state.anchor : grid.at(editor.selection.active.line, editor.selection.active.character);
      const to = grid.at(here.block.start + target.row, 0);
      if (from && to) return applyRange(editor, grid, { anchor: from, active: { r: to.r, c: target.col } }, "table", here.block.start);
    }
    moveInTable(editor, here, target, extend);
    return true;
  }
  const lines = lineGridAt(editor);
  if (!lines) return false;
  const at = lineform.resolve(lines.lines, lineform.corner(lines.grid, which)).cursor;
  if (!at || at.line === editor.selection.active.line) return leave();
  placeCursor(editor, { line: at.line, character: at.ch }, extend);
  return true;
}

// Ctrl+A: in a table the cell being edited, and with that highlighted already
// the table (selectTable).
const selectAll = (editor) => selectCell(editor) || selectTable(editor);

// The table the cursor stands in — in free text, the Concept whose Examples it
// is among — and with that already selected, the whole file: a spreadsheet's
// current region, then everything.
function selectTable(editor) {
  let from, to, lines;
  const here = tableAtCursor(editor);
  if (here) {
    ({ lines } = here);
    from = here.block.start;
    to = here.block.end;
  } else {
    const grid = lineGridAt(editor);
    const span = grid && lineform.conceptSpan(grid.grid);
    if (!span) return false;
    ({ lines } = grid);
    ({ from, to } = span);
  }
  const start = { line: from, character: 0 };
  const end = { line: to, character: (lines[to] || "").length };
  const sel = editor.selection;
  const same = (a, b) => a.line === b.line && a.character === b.character;
  if (same(sel.start, start) && same(sel.end, end)) {
    return vscode.commands.executeCommand("editor.action.selectAll");
  }
  editor.selection = new vscode.Selection(start.line, start.character, end.line, end.character);
  return true;
}

const tableMoves = {
  "aot.table.jumpUp": (e) => jumpInTable(e, -1, 0, false),
  "aot.table.jumpDown": (e) => jumpInTable(e, 1, 0, false),
  "aot.table.jumpLeft": (e) => jumpInTable(e, 0, -1, false),
  "aot.table.jumpRight": (e) => jumpInTable(e, 0, 1, false),
  "aot.table.selectToEdgeUp": (e) => jumpInTable(e, -1, 0, true),
  "aot.table.selectToEdgeDown": (e) => jumpInTable(e, 1, 0, true),
  "aot.table.selectToEdgeLeft": (e) => jumpInTable(e, 0, -1, true),
  "aot.table.selectToEdgeRight": (e) => jumpInTable(e, 0, 1, true),
  "aot.table.firstCell": (e) => cornerOfTable(e, "home", false),
  "aot.table.lastCell": (e) => cornerOfTable(e, "end", false),
  "aot.table.selectToFirstCell": (e) => cornerOfTable(e, "home", true),
  "aot.table.selectToLastCell": (e) => cornerOfTable(e, "end", true),
  "aot.table.selectTable": selectTable,
  "aot.table.selectAll": selectAll,
  // Shift+arrow over cells: a cell further, the rectangle growing
  "aot.table.extendUp": (e) => selectRange(e, -1, 0, false),
  "aot.table.extendDown": (e) => selectRange(e, 1, 0, false),
  "aot.table.extendLeft": (e) => selectRange(e, 0, -1, false),
  "aot.table.extendRight": (e) => selectRange(e, 0, 1, false),
  // the plain arrows over a table's cells, and Home to the row's name, or while
  // a cell is edited to its first character
  "aot.table.cellUp": (e) => stepCell(e, -1, 0),
  "aot.table.cellDown": (e) => stepCell(e, 1, 0),
  "aot.table.cellLeft": (e) => stepCell(e, 0, -1),
  "aot.table.cellRight": (e) => stepCell(e, 0, 1),
  "aot.table.rowStart": rowStart,
  "aot.table.cellStart": cellStart,
};

// Ctrl+; / Ctrl+Shift+;: today's date, or the time now, at every cursor.
// The date is written YYYY-MM-DD, the one form every reader of a value — a
// formula's comparison, a date constraint, the CSV mirror — takes as a date.
function insertNow(editor, what) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const text = what === "date"
    ? `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
    : `${two(now.getHours())}:${two(now.getMinutes())}`;
  return editor.edit((b) => { for (const s of editor.selections) b.replace(s, text); });
}

// Turn the selected delimited lines (CSV, TSV, or multi-space columns) into
// an aligned table, org's C-c |: the first line is the header.
function fromSelection(editor) {
  const sel = editor.selection;
  if (sel.isEmpty) return;
  const endLine = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
  return tableFromLines(editor, sel.start.line, endLine);
}

// The same for lines named by number (0-based, inclusive): the Quick Fix on
// tab-separated lines pasted from a spreadsheet.
async function tableFromLinesCommand(uri, from, to) {
  const editor = (vscode.window.visibleTextEditors || []).find((e) => e.document.uri.toString() === uri)
    || vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.toString() !== uri) return;
  return tableFromLines(editor, from, to);
}

function tableFromLines(editor, startLine, endLine) {
  const doc = editor.document;
  const lines = [];
  for (let i = startLine; i <= endLine; i++) lines.push(doc.lineAt(i).text);
  const rendered = table.fromRegion(lines);
  if (!rendered) return;
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const range = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).text.length);
  return editor.edit((b) => b.replace(range, rendered.join(eol)));
}

// The cursor sits in a table when its line is a row: one divider is all a
// row has left to show for itself, and a separator rule counts too — even
// the half-typed '--' that Tab completes.
//
// Free text is a grid too, so aot.inGrid is set on an Example's '- ' line
// and on its value lines as well — every table key but Enter works there
// (src/lineform.js). A bare attribute line is neither, so Tab still indents
// it. Decided from the text alone: this runs on every cursor move.
//
// aot.inColumn is aot.inGrid plus an attribute's declaration line in free
// text (`age` under a Concept written as lines): that line is the column's
// header, so the column keys — Alt+←/→, Alt+Shift+←/→, Ctrl+Alt+←/→ — work
// there too, while Tab keeps indenting it.
function updateTableContext() {
  const editor = vscode.window.activeTextEditor;
  const doc = editor && editor.document;
  const line = editor ? editor.selection.active.line : -1;
  const ok = !!(doc && doc.languageId === "aot" && line >= 0 && line < doc.lineCount);
  const textOf = (i) => (i >= 0 && i < doc.lineCount ? doc.lineAt(i).text : undefined);
  const inTable = ok && rowAt(doc, line);
  const inGrid = inTable || (ok && lineform.looksLikeCell(textOf, line));
  const inColumn = inGrid || (ok && lineform.looksLikeDeclaration(textOf, line));
  // aot.cellRange: a rectangle of cells the selection keys made, still held.
  // aot.cellSelected: a cell is Ready — the whole of it selected, or the caret
  // in one with nothing in it — or a rectangle is. Ctrl+←/→ travel the cells
  // only then, and step a word while a caret edits the text; Shift+arrow grows
  // a rectangle then, in a table, and selects text otherwise.
  const cellRange = ok && manyCells(validRange(editor));
  let cellSelected = cellRange;
  if (!cellSelected && inGrid && (editor.selections || [editor.selection]).length === 1) {
    const sel = editor.selection;
    if (sel.start.line === sel.end.line) {
      const span = selectableCell(doc, line, sel.active.character);
      cellSelected = !!span && cells.isWhole(span, sel.anchor.character, sel.active.character);
    }
  }
  vscode.commands.executeCommand("setContext", "aot.inTable", inTable);
  vscode.commands.executeCommand("setContext", "aot.inGrid", inGrid);
  vscode.commands.executeCommand("setContext", "aot.inColumn", inColumn);
  vscode.commands.executeCommand("setContext", "aot.cellSelected", cellSelected);
  vscode.commands.executeCommand("setContext", "aot.cellRange", cellRange);
  // aot.cellEditing: a cell that was highlighted is being typed in, so Escape
  // can put it back. aot.copyMarks: a dashed border still marks what was copied.
  vscode.commands.executeCommand("setContext", "aot.cellEditing", ok && cellEdits.has(editor));
  vscode.commands.executeCommand("setContext", "aot.copyMarks", ok && copyMarks.has(editor));
  // aot.inValue: free text, nothing highlighted, the caret in a value, which is
  // what Ctrl+C copies there. aot.inIndent: the caret in the spaces in front of a
  // line's text, where the editor's own indent would leave it behind.
  vscode.commands.executeCommand("setContext", "aot.inValue", ok && valueAtCaret(editor) !== null);
  vscode.commands.executeCommand("setContext", "aot.inIndent", ok && !inTable && caretInIndent(editor));
}

// --- Tab in free text -------------------------------------------------------------
// Off a table Tab indents the line and Shift+Tab outdents it, and the cursor
// stays where it is in the text. The editor's own commands see to that from
// anywhere in the text, at once. In the spaces in front of it they leave the
// cursor at its column while the text moves from under it, so there the spaces
// are put in, or taken out, at the line's start, and the cursor moves with them.

// Whether the editor's one caret stands in the spaces in front of its line's text.
function caretInIndent(editor) {
  const sels = editor.selections && editor.selections.length ? editor.selections : [editor.selection];
  if (sels.length !== 1 || !sels[0].isEmpty) return false;
  const at = sels[0].active;
  return at.line < editor.document.lineCount && cells.inIndent(editor.document.lineAt(at.line).text, at.character);
}

// Tab (`dir` 1) and Shift+Tab (-1): to the next level of indent, or the last. A
// key typed in between has the text move on under the edit, which is then not
// made: it is tried once more, from where the cursor then stands.
async function shiftLine(editor, dir) {
  for (let tries = 0; tries < 2; tries++) {
    if (!caretInIndent(editor)) return vscode.commands.executeCommand(dir > 0 ? "editor.action.indentLines" : "editor.action.outdentLines");
    const line = editor.selection.active.line;
    const lead = /^ */.exec(editor.document.lineAt(line).text)[0].length;
    const n = dir > 0 ? INDENT - (lead % INDENT) : lead % INDENT || INDENT;
    const done = await editor.edit((b) => {
      if (dir > 0) b.insert(new vscode.Position(line, 0), " ".repeat(n));
      else b.delete(new vscode.Range(line, 0, line, n));
    });
    if (done) return true;
  }
  return false;
}

// --- the status bar's numbers ---------------------------------------------------
// Two cells or more selected, the status bar adds them up as a spreadsheet's
// does — `Sum · Average · Count` — from what the cells say, with nothing run
// and nothing written. A click writes the sum into the file as a formula under
// the table (AOT Table: Summarise Column), where it is checked and calculated
// like any other.
let rangeStatus = null;
function selectedTexts(editor) {
  const doc = editor.document;
  if (!doc || doc.languageId !== "aot") return null;
  const st = validRange(editor);
  // the cheap answers first: this runs on every cursor move
  if (!st) {
    const sel = editor.selection;
    if (sel.isEmpty) return null;
    if (sel.anchor.line === sel.active.line) {
      const t = doc.lineAt(sel.active.line).text;
      if (table.colAt(t, sel.anchor.character) === table.colAt(t, sel.active.character)) return null;
    }
  }
  const lines = doc.getText().split(/\r?\n/);
  if (st) {
    let grid = null;
    if (st.kind === "table") {
      const block = table.blockAt(lines, st.at);
      if (block) grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
    } else {
      const here = gridAtCursor(editor, lines);
      grid = here && here.grid;
    }
    if (!grid) return null;
    return cells.rectTexts(grid, cells.rectOf(st.state.anchor, st.state.active)).flat();
  }
  // a drag down a table, or across a row: the cells between its two ends
  const sel = editor.selection;
  if (sel.isEmpty || !rowAt(doc, sel.anchor.line) || !rowAt(doc, sel.active.line)) return null;
  const block = table.blockAt(lines, sel.active.line);
  if (!block || sel.anchor.line < block.start || sel.anchor.line > block.end) return null;
  const grid = cells.tableGrid(lines, block, hiddenLines(doc, lines, block));
  const a = grid.at(sel.anchor.line, sel.anchor.character), b = grid.at(sel.active.line, sel.active.character);
  if (!a || !b || cells.sameCell(a, b)) return null;
  const rect = cells.rectOf(a, b);
  if (rect.top === 0) rect.top = 1; // the header names the columns: no value to add
  return rect.top > rect.bottom ? null : cells.rectTexts(grid, rect).flat();
}
// AutoSum (Alt+=) and AOT Table: Summarise Column: a statistic of each
// selected column — or of the cursor's — written as a value under the
// Concept, `total price: =sum(@price)` — on a line the Concept owns, a
// column's name is the whole column — which the file then calculates like
// any formula. A line already saying so is gone to, not written twice.
const STATS = [
  { label: "Sum", word: "total", fn: "sum" },
  { label: "Average", word: "average", fn: "average" },
  { label: "Count", word: "count", fn: "count" },
  { label: "Min", word: "min", fn: "min" },
  { label: "Max", word: "max", fn: "max" },
  { label: "Median", word: "median", fn: "median" },
];
async function summarise(editor, statLabel) {
  const doc = editor.document;
  if (!doc || doc.languageId !== "aot") return;
  let stat = STATS.find((s) => s.label === statLabel);
  if (!stat) {
    const picked = vscode.window.showQuickPick
      ? await vscode.window.showQuickPick(STATS.map((s) => s.label), { placeHolder: "Summarise the column with" })
      : "Sum";
    stat = STATS.find((s) => s.label === picked);
    if (!stat) return;
  }
  const lines = doc.getText().split(/\r?\n/);
  let nodes;
  try { ({ nodes } = parsedDoc(doc)); } catch { return; }
  const pos = editor.selection.active;
  // the Concept and the columns: a table's own, or a Concept's written as lines
  let concept = null, names = [];
  const st = validRange(editor);
  if (rowAt(doc, pos.line)) {
    const block = table.blockAt(lines, pos.line);
    const head = block ? table.headerIndex(block) : -1;
    if (head === -1) return;
    const header = block.rows[head].cells;
    const headerLine = block.start + head + 1;
    concept = nodes.find((n) => n.kind === KIND.CONCEPT && n.cell && n.line === headerLine)
      || nodes.find((n) => n.kind === KIND.CONCEPT && n.name && table.cleanName(header[0] || "").toLowerCase() === n.name.toLowerCase());
    const grid = cells.tableGrid(lines, block);
    const at = grid.at(pos.line, pos.character);
    const cols = st && st.kind === "table" ? cells.rectOf(st.state.anchor, st.state.active) : { left: at ? at.c : 0, right: at ? at.c : 0 };
    for (let c = Math.max(1, cols.left); c <= cols.right; c++) {
      const name = table.columnTerm(header[c] || "");
      if (name && name !== "..." && c !== table.parentColumnOf(header)) names.push(name);
    }
  } else {
    const here = lineGridAt(editor);
    if (!here) return;
    concept = here.grid.concept;
    const grid = cells.lineGrid(here.grid);
    const at = grid.at(pos.line, pos.character);
    const cols = st && st.kind === "lines" ? cells.rectOf(st.state.anchor, st.state.active) : { left: at ? at.c : 0, right: at ? at.c : 0 };
    for (let c = Math.max(1, cols.left); c <= cols.right; c++) names.push(here.grid.columns[c - 1].label);
  }
  if (!concept || !(concept.line >= 1) || !names.length) {
    vscode.window.setStatusBarMessage("AOT: put the cursor in a column of values to summarise it.", 4000);
    return;
  }
  const indent = (lines[concept.line - 1].match(/^ */)[0] || "") + " ".repeat(INDENT);
  const wanted = names.map((n) => ({ key: `${stat.word} ${n}`, text: `${indent}${stat.word} ${n}: =${stat.fn}(@${n})` }));
  const have = (key) => concept.children.find((c) => (c.kind === KIND.DEFAULT || c.kind === KIND.ATTRIBUTE) && c.name.toLowerCase() === key.toLowerCase());
  const fresh = wanted.filter((w) => !have(w.key));
  const lastLine = derive.lastLineOf(concept); // 1-based
  if (fresh.length) {
    const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
    const at = Math.min(lastLine, lines.length) - 1;
    const end = new vscode.Range(at, lines[at].length, at, lines[at].length);
    await editor.edit((b) => b.replace(end, eol + fresh.map((w) => w.text).join(eol)));
    editor.selection = new vscode.Selection(at + 1, indent.length, at + 1, indent.length);
  } else {
    const line = have(wanted[0].key).line - 1;
    editor.selection = new vscode.Selection(line, indent.length, line, indent.length);
  }
  editor.revealRange(editor.selection);
}

function updateRangeStatus() {
  if (!rangeStatus) return;
  const editor = vscode.window.activeTextEditor;
  let texts = null;
  try { texts = editor ? selectedTexts(editor) : null; } catch { texts = null; }
  const said = texts && texts.length > 1 ? cells.statsText(cells.stats(texts)) : "";
  if (!said) return rangeStatus.hide();
  rangeStatus.text = said;
  rangeStatus.tooltip = "The cells selected, added up from what they say. Click to write it under the table as a formula.";
  rangeStatus.command = "aot.table.summarise";
  rangeStatus.show();
}

// --- keeping your place in a wide or long table -----------------------------
// A text editor cannot freeze a column the way a spreadsheet does: there is
// one scroll surface and it carries the whole line. Two things stand in for
// it, and between them they answer both directions.
//
// Down the table, the **document symbols** below make the header line the
// parent of its rows, so VS Code's own sticky scroll pins it to the top of
// the viewport exactly as it pins an enclosing Concept. That is the freeze,
// done by the editor rather than faked by the extension — and it costs
// nothing, because the tree is already parsed.
//
// Across the table, nothing can pin the name column, so the status bar says
// what the frozen column would have shown and then some: the Concept, the
// Example the cursor's row names, and the attribute its column declares.
// `Person ▸ Socrates ▸ occupation` reads the same however far right you are.

let cellStatus = null;

// The cell address at the cursor, or null when the cursor is not in a table
// with a readable header.
function cellAddress(editor) {
  const found = cellAtCursor(editor);
  return found ? found.address : null;
}

// The cell at the cursor: { address, header, row, col, headerLine } — the
// header's and the row's cells, the column, and the header's line — or null.
function cellAtCursor(editor) {
  const doc = editor.document;
  if (!doc || doc.languageId !== "aot") return null;
  const at = editor.selection.active;
  if (at.line >= doc.lineCount) return null;
  // The cursor's own table, found by walking out from the cursor rather than
  // by splitting the whole document. This runs on every cursor movement,
  // including every left/right arrow, so it must not cost the file's length —
  // and a block is bounded by what is not a row (table.blockAt), so the run
  // around the cursor is all there is to read.
  if (!rowAt(doc, at.line)) return null;
  let first = at.line, last = at.line;
  while (first > 0 && rowAt(doc, first - 1)) first--;
  while (last + 1 < doc.lineCount && rowAt(doc, last + 1)) last++;
  // one line of margin on each side where the document has one, so the block
  // meets its own edges exactly as it would inside the whole file
  const from = Math.max(0, first - 1);
  const to = Math.min(doc.lineCount - 1, last + 1);
  const lines = [];
  for (let l = from; l <= to; l++) lines.push(doc.lineAt(l).text);
  const block = table.blockAt(lines, at.line - from);
  if (!block) return null;
  const header = block.rows.find((r) => !r.sep);
  if (!header) return null;
  const row = block.rows[at.line - from - block.start];
  if (!row || row.sep) return null;
  const col = table.colAt(doc.lineAt(at.line).text, at.character);
  const concept = table.cleanName(header.cells[0] || "") || "";
  // the header row addresses its own column; a data row also names its Example
  const example = row === header ? null : (row.cells[0] || "").trim();
  const attribute = col > 0 ? table.cleanName(header.cells[col] || "") : null;
  const parts = [concept, example, col === 0 ? null : attribute].filter(Boolean);
  if (!parts.length) return null;
  const headerLine = from + block.start + block.rows.indexOf(header);
  return { address: parts.join(" ▸ "), header: header.cells, row: row.cells, col, isHeader: row === header, headerLine };
}

// The formula behind a cell that shows only its value: its column's
// definition on the header (`net =@price*@qty`), or its own, parked in
// aot.files. The status bar shows it as a spreadsheet's formula bar would, so
// a value that is calculated is never taken for one typed by hand.
const parkedSpansByDoc = new Map(); // uri -> { version, spans }
function parkedSpansOf(doc) {
  const key = doc.uri.toString();
  const hit = parkedSpansByDoc.get(key);
  if (hit && typeof doc.version === "number" && hit.version === doc.version) return hit.spans;
  let spans = [];
  try {
    const store = parkedFormulas(doc);
    if (store && store.length) {
      const { nodes } = parsedDoc(doc);
      spans = park.parkedSpans(doc.getText().split(/\r?\n/), nodes, docRootName(doc), store);
    }
  } catch { spans = []; }
  parkedSpansByDoc.set(key, { version: doc.version, spans });
  return spans;
}
// `fromCursor`: for a move of the cursor, which reads the parked store's spans
// only as the last reading of the text left them (readForCursor).
function hiddenFormula(editor, found, fromCursor) {
  if (!found || found.isHeader || found.col < 1) return null;
  const own = table.splitCell(String(found.row[found.col] || "").trim());
  if (own.eq !== -1) return null; // the formula is there to read
  const at = editor.selection.active;
  const spans = (fromCursor ? readForCursor(parkedSpansByDoc, editor.document, parkedSpansOf) : parkedSpansOf(editor.document)) || [];
  const parked = spans.find((s) => !s.constraint && s.line === at.line + 1
    && at.character >= s.startCol && at.character <= s.endCol);
  if (parked) return { formula: String(parked.formula).trim(), parked: true };
  const definition = table.splitConstraint(String(found.header[found.col] || "")).constraints.find((c) => c.op === "==");
  if (definition) return { formula: `=${definition.formula}`, parked: false, line: found.headerLine };
  return null;
}

function updateCellStatus(fromCursor) {
  if (!cellStatus) return;
  const editor = vscode.window.activeTextEditor;
  const found = editor ? cellAtCursor(editor) : null;
  if (!found) return cellStatus.hide();
  const hidden = hiddenFormula(editor, found, fromCursor);
  const shownFormula = hidden && (hidden.formula.length > 60 ? hidden.formula.slice(0, 57) + "…" : hidden.formula);
  cellStatus.text = `$(table) ${found.address}${hidden ? `  $(symbol-function) ${shownFormula}` : ""}`;
  cellStatus.tooltip = !hidden ? "The cell at the cursor: Concept ▸ Example ▸ attribute"
    : hidden.parked ? `The cell is calculated by ${hidden.formula}, parked in aot.files (Ctrl+Shift+\` brings it back). A value typed over it stays until the formula comes home.`
      : `The cell is calculated by its column's formula, ${hidden.formula}, on the header. Click to go to it.`;
  cellStatus.command = hidden && !hidden.parked
    ? { command: "aot.table.goToLine", title: "Go to the column's formula", arguments: [editor.document.uri.toString(), hidden.line] }
    : undefined;
  cellStatus.show();
}

// The status bar's formula: to the header line a column's formula stands on.
function goToLine(uri, line) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.toString() !== uri || line >= editor.document.lineCount) return;
  const text = editor.document.lineAt(line).text;
  const eq = text.search(/\s=(?!=)/);
  const ch = eq === -1 ? 0 : eq + 1;
  editor.selection = new vscode.Selection(line, ch, line, ch);
  editor.revealRange(new vscode.Range(line, ch, line, ch));
}

// The document's outline: the parsed tree as symbols, so breadcrumbs, the
// Outline view, and — the reason this exists — **sticky scroll** all follow
// the model rather than guessing from indentation. A node's range runs from
// its own line to the last line of its subtree, which is what makes a table's
// header the parent of its rows and pins it while you scroll them.
const SYMBOL_KIND = {
  [KIND.CONCEPT]: () => vscode.SymbolKind.Class,
  [KIND.INDIVIDUAL]: () => vscode.SymbolKind.Constant,
  [KIND.ATTRIBUTE]: () => vscode.SymbolKind.Property,
  [KIND.DEFAULT]: () => vscode.SymbolKind.Field,
};

const symbolProvider = {
  provideDocumentSymbols(doc) {
    let analysis;
    try { analysis = currentAnalysis(doc) || parsedDoc(doc); }
    catch { return []; }
    const { root, nodes } = analysis;
    if (!root) return [];
    // A table never nests its rows by place (1.13): a row may stand anywhere
    // in its grid, above the row it sits under or below it, so a row's
    // symbol could not contain its sub-rows' — and a symbol's range must
    // contain its children's. A grid's rows are listed flat under its
    // header, in the order they are written, as the table reads; the tree
    // is the parent column's to show. Everything else nests as written.
    const isRow = (n) => n.kind === KIND.INDIVIDUAL && n.nameCol !== undefined;
    const subRows = (n) => n.children.filter(isRow).flatMap((c) => [c, ...subRows(c)]);
    const lastLine = (node) => {
      let last = node.line || 0;
      for (const c of node.children) {
        if (isRow(node) && isRow(c)) continue; // a sub-row is listed beside it
        last = Math.max(last, lastLine(c), ...(isRow(c) && !isRow(node) ? subRows(c).map(lastLine) : []));
      }
      return last;
    };
    const clamp = (line) => Math.min(Math.max(line - 1, 0), doc.lineCount - 1);

    // The table block a line belongs to, with the line its header row sits
    // on — cached per block, since every row of a grid asks the same
    // question. Written as a table the Concept *is* the header cell and the
    // tree already nests the rows under it; written in the merge form the
    // Concept has its own line above the grid, and the header row is just
    // another line among the Concept's children. The wrapper below restores
    // the nesting in that case, so the header pins either way.
    const lines = doc.getText().split(/\r?\n/);
    const blocks = new Map(); // line index -> block info or null
    const blockOf = (at) => {
      if (blocks.has(at)) return blocks.get(at);
      const block = table.blockAt(lines, at);
      let info = null;
      if (block) {
        const headerAt = block.rows.findIndex((r) => !r.sep);
        if (headerAt !== -1) {
          const header = block.rows[headerAt];
          info = {
            start: block.start,
            end: block.end,
            headerLine: block.start + headerAt,
            name: table.cleanName(header.cells[0] || "") || "table",
          };
        }
      }
      for (let i = block ? block.start : at; i <= (block ? block.end : at); i++) blocks.set(i, info);
      return info;
    };
    const headerSymbol = (info) => new vscode.DocumentSymbol(
      info.name, "", vscode.SymbolKind.Class,
      new vscode.Range(info.headerLine, 0, info.end, doc.lineAt(info.end).text.length),
      new vscode.Range(info.headerLine, 0, info.headerLine, doc.lineAt(info.headerLine).text.length));

    // Anything sharing its parent's line is nothing to navigate *to*: a
    // table cell's value, the Example that rode in on a `Concept: value`
    // line. It is skipped, and whatever hangs off it is lifted to where it
    // was, so no branch of the tree is lost with it.
    const childrenOf = (node) => {
      const out = [];
      let open = null; // the header symbol currently collecting a grid's rows
      const own = node.line ? node.line - 1 : -1;
      // a row's sub-rows stand beside it, under the table, in written order
      const kids = [];
      for (const child of node.children) {
        if (isRow(node) && isRow(child)) continue;
        kids.push(child);
        if (isRow(child) && !isRow(node)) kids.push(...subRows(child));
      }
      if (kids.some(isRow)) kids.sort((a, b) => (a.line || 0) - (b.line || 0));
      for (const child of kids) {
        const built = build(child);
        for (const symbol of built ? [built] : childrenOf(child)) {
          const at = symbol.range.start.line;
          const info = blockOf(at);
          // a row of a grid whose header line is neither this node's own line
          // nor the row's own: the header row is a line of its own, so it
          // becomes the parent it reads as
          if (info && info.headerLine !== own && info.headerLine !== at) {
            if (!open || open.start !== info.start) {
              open = { start: info.start, symbol: headerSymbol(info) };
              out.push(open.symbol);
            }
            open.symbol.children.push(symbol);
            continue;
          }
          open = null;
          out.push(symbol);
        }
      }
      return out;
    };
    const build = (node) => {
      // a Map marks what is missing; it names nothing to navigate to
      if (node.kind === KIND.MAP || !node.line || !node.name) return null;
      if (node.parent && node.parent.line === node.line) return null;
      const kindOf = SYMBOL_KIND[node.kind];
      const at = clamp(node.line);
      const end = clamp(lastLine(node));
      const line = doc.lineAt(at);
      const symbol = new vscode.DocumentSymbol(
        node.name,
        node.kind === KIND.DEFAULT && node.value != null ? String(node.value) : "",
        kindOf ? kindOf() : vscode.SymbolKind.Variable,
        new vscode.Range(at, 0, end, doc.lineAt(end).text.length),
        // the selection range must sit inside the range, so it is this line
        new vscode.Range(at, line.firstNonWhitespaceCharacterIndex || 0, at, line.text.length));
      symbol.children = childrenOf(node);
      return symbol;
    };
    void nodes;
    return childrenOf(root);
  },
};

// Typing a first '|' on an otherwise empty line scaffolds a fresh table —
// header and an empty data row — with the cursor in the data row when
// the enclosing Concept has already named the first header cell:
//
//     |Otter|
//     |-----|
//     |     |     <- cursor lands here
//
// At the top level nothing names it, so the first cell is left empty and the
// cursor waits in the header instead.
//
// Attributes the enclosing line inherits from its ancestors arrive as
// ready-made columns (creation-time only — a table is never re-columned
// when attributes are declared later). The parent's own attribute lines
// are left out: they already declare, and a same-named column would be a
// duplicate. One Ctrl+Z undoes the whole thing (the edit merges with the
// keystroke). A '|' typed beside an existing table, or mid-line,
// scaffolds nothing.
let scaffolding = false;

// The columns a fresh table inherits: attribute names declared on the
// parent's ancestors, outermost first, deduped case-insensitively, minus
// the names the parent declares itself.
function inheritedColumns(parentNode) {
  const declares = (n) => n.children
    .filter((k) => k.kind === KIND.ATTRIBUTE || (k.kind === KIND.DEFAULT && !k.cell))
    .map((k) => k.name);
  const own = new Set(declares(parentNode).map((n) => n.toLowerCase()));
  const chain = [];
  for (let p = parentNode.parent; p; p = p.parent) chain.unshift(p);
  const out = [], seen = new Set(["name"]);
  for (const p of chain) {
    for (const name of declares(p)) {
      const key = name.toLowerCase();
      if (seen.has(key) || own.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

// The node of the line a new table at `at` (0-based) with `indentLen`
// leading spaces is filed under: the nearest shallower non-blank line,
// else the root.
function scaffoldParent(doc, at, indentLen, root, nodes) {
  for (let i = at - 1; i >= 0; i--) {
    const raw = doc.lineAt(i).text;
    if (!raw.trim()) continue;
    const ind = raw.match(/^ */)[0].length;
    if (ind >= indentLen) continue;
    const here = nodes.filter((n) => n.line === i + 1);
    if (!here.length) return root;
    return here.reduce((best, n) => (n.depth < best.depth ? n : best));
  }
  return root;
}

async function maybeScaffold(event) {
  if (scaffolding || event.document.languageId !== "aot") return;
  if (event.contentChanges.length !== 1) return;
  const c = event.contentChanges[0];
  if (c.text !== "|" || !c.range.isEmpty) return;
  const doc = event.document;
  const at = c.range.start.line;
  if (at >= doc.lineCount) return;
  const text = doc.lineAt(at).text;
  if (text.trim() !== "|") return;
  const near = (i) => i >= 0 && i < doc.lineCount && rowAt(doc, i);
  if (near(at - 1) || near(at + 1)) return;
  const editor = vscode.window.visibleTextEditors.find((e) => e.document === doc);
  if (!editor) return;
  const indent = text.slice(0, text.indexOf("|"));
  // the first header cell names the Concept the table describes (1.9): the
  // enclosing Concept when the table is filed under one (a merge-form grid),
  // else empty for the writer to name — and then the cursor waits there.
  let columns = [], first = "";
  try {
    const { root, nodes } = parsedDoc(doc);
    const parentNode = scaffoldParent(doc, at, indent.length, root, nodes);
    columns = inheritedColumns(parentNode);
    if (parentNode && parentNode !== root && parentNode.name) first = parentNode.name;
  } catch { /* an unparseable document scaffolds the plain skeleton */ }
  // a table is cells DIVIDED, so a skeleton with nothing inherited still
  // gets one empty column beside the Concept for the writer to name
  const header = [first, ...(columns.length ? columns : [""])];
  const block = {
    indent,
    rows: [
      { sep: false, cells: header },
      { sep: false, cells: header.map(() => "") },
    ],
  };
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  scaffolding = true;
  try {
    await editor.edit(
      (b) => b.replace(doc.lineAt(at).range, table.render(block).join(eol)),
      { undoStopBefore: false, undoStopAfter: true });
    // a named Concept: land in the data row to add Examples; an unnamed one:
    // land in the header's first cell to name the Concept first
    const ch = indent.length;
    const line = first ? at + 1 : at;
    editor.selection = new vscode.Selection(line, ch, line, ch);
  } finally {
    scaffolding = false;
  }
}

function activate(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection("aot");
  // A crosslink is a *state* (navigable) layered on a token that already has
  // its own *type* colour from the grammar. So we add only an underline and
  // leave the colour alone: the link inherits the token's colour (no
  // ThemeColor override), which means it can never collide with another
  // token's hue the way textLink.foreground did with examples. The two link
  // kinds are told apart by underline style, not by colour:
  //   solid  -> the target is a Concept
  //   dotted -> the target is an Example
  const decorationTypes = {
    concept: vscode.window.createTextEditorDecorationType({
      textDecoration: "underline",
    }),
    individual: vscode.window.createTextEditorDecorationType({
      textDecoration: "underline dotted",
    }),
    // a computed number's digits past the first useful ones: there in the file, and
    // out of the way on screen, the short form standing in for them (table.shortNumber)
    shortNumber: vscode.window.createTextEditorDecorationType({
      letterSpacing: "-1ch",
      opacity: "0",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    }),
    // a value whose derivation is parked: the inlay-hint colours, because
    // that is exactly what it is — a number the editor is showing you rather
    // than one you wrote. A tinted span, never added text, so a marked cell
    // stays the width its column aligned it to.
    parked: vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("editorInlayHint.background"),
      borderColor: new vscode.ThemeColor("editorInlayHint.foreground"),
      borderStyle: "none none dashed none",
      borderWidth: "0 0 1px 0",
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    }),
  };
  // a Python value older than its derivation (edited, or an input moved
  // since it ran): faded, so a number that is not current does not read as
  // one that is
  decorationTypes.stale = vscode.window.createTextEditorDecorationType({ opacity: "0.55" });
  decorationTypes.pyLink = vscode.window.createTextEditorDecorationType({ textDecoration: "underline" });
  // a rectangle of cells: the highlight behind the cells that are not the
  // active one (which the editor's own selection shows), and the dashed
  // border on what was copied
  rangeDecoration = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor("editor.inactiveSelectionBackground"),
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  copyDecoration = vscode.window.createTextEditorDecorationType({
    borderStyle: "dashed", borderWidth: "1px", borderColor: new vscode.ThemeColor("focusBorder"),
  });
  context.subscriptions.push(rangeDecoration, copyDecoration);
  // the F2 nudge's ghost text, in the editor's native ghost-text colour
  renameHintType = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor("editorGhostText.foreground"), margin: "0 0 0 2em" },
  });
  // Python's findings in a collection of their own: a failed run, or one
  // not yet made, is never a verdict on the model, so never in V
  pyDiagnostics = vscode.languages.createDiagnosticCollection("aot-python");
  // ...and so are the reasons a flip stopped: findings of the flip, not the file
  flipDiagnostics = vscode.languages.createDiagnosticCollection("aot-flip");
  pyState = context.workspaceState || null;
  // the allowed versions of the Python files, kept beside the workspace's
  // own state rather than in the repository
  const storage = context.storageUri || context.globalStorageUri;
  if (storage && storage.fsPath) pySnapshotRoot = path.join(storage.fsPath, "allowed-python");
  context.subscriptions.push(diagnostics, decorationTypes.concept, decorationTypes.individual,
    decorationTypes.parked, decorationTypes.shortNumber, decorationTypes.stale, decorationTypes.pyLink, renameHintType, pyDiagnostics, flipDiagnostics);

  const timers = new Map();
  // a file that takes long to read waits longer for the typing to pause — twice
  // what its last reading took, from DEBOUNCE_MS to two seconds — so a long
  // table never queues one reading behind another while you type
  const refreshSoon = (doc) => {
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    const wait = Math.min(2000, Math.max(DEBOUNCE_MS, 2 * (analysisCost.get(key) || 0)));
    timers.set(key, setTimeout(() => refresh(diagnostics, decorationTypes, doc), wait));
  };
  // Cross-file findings (duplicate Concepts, crosslinks) are computed from
  // the workspace index at each document's own analyse — so when one file's
  // entry changes, every *other* open .aot must re-analyse or its squiggles
  // go stale (a duplicate warning surviving the other definition's deletion).
  const refreshPeers = (changedFsPath) => {
    for (const d of vscode.workspace.textDocuments) {
      if (d.languageId !== "aot") continue;
      if (changedFsPath && fileKey(d.fileName) === fileKey(changedFsPath)) continue;
      refreshSoon(d);
    }
  };

  // an edit burst's findings (see hold.js and refresh): released when the
  // cursor leaves what is being edited, on save, and when another editor
  // takes over — what waited publishes then
  releaseHold = (doc) => {
    const state = holdState.get(doc.uri.toString());
    if (!state) return;
    holdState.delete(doc.uri.toString());
    // a first subtype written in the burst brings its `...` before what waited
    // shows, so the lone-subtype warning never flashes up (openMarkerOps)
    const marks = savingDocs.has(doc.uri.toString()) ? [] : openMarkerOps(doc, state.edited);
    if (marks.length) {
      const edit = new vscode.WorkspaceEdit();
      edit.set(doc.uri, opsToTextEdits(doc, marks));
      ownEdits++;
      Promise.resolve(vscode.workspace.applyEdit(edit)).finally(() => {
        ownEdits--;
        refresh(diagnostics, decorationTypes, doc);
        updateHoldStatus();
      });
      return;
    }
    refresh(diagnostics, decorationTypes, doc);
    updateHoldStatus();
  };
  const trackEdits = (event) => {
    const doc = event.document;
    if (doc.languageId !== "aot" || !event.contentChanges.length || ownEdits > 0) return;
    // a burst is the writer's, in the editor being written in: an edit made
    // to a document no one is typing in (a CSV folded in, a peer reconciled)
    // has no cursor to leave its family, and holds nothing
    const active = vscode.window.activeTextEditor;
    if (!active || active.document !== doc) return;
    const key = doc.uri.toString();
    let state = holdState.get(key);
    if (!state) {
      // the burst begins: what is on screen now keeps showing
      state = {
        baseline: new Set((diagnostics.get(doc.uri) || []).map(hold.keyOf)),
        edited: new Set(), lastLine: 0, family: null, held: [],
      };
      holdState.set(key, state);
    }
    // bottom up, so each change's lines are still the ones it names
    const changes = [...event.contentChanges].sort((a, b) => b.range.start.line - a.range.start.line);
    for (const c of changes) {
      const start = c.range.start.line, end = c.range.end.line;
      const written = String(c.text).split(/\r\n|\r|\n/);
      const added = written.length;
      // Enter at the end of a line (auto-indent and all) writes the lines
      // after it, and leaves that line — a parent's, typically — as it was:
      // the text's last line then stands alone on its line, nothing after it
      const atEnd = start === end && c.range.start.character === c.range.end.character && added > 1
        && written[0].trim() === "" && start + added - 1 < doc.lineCount
        && doc.lineAt(start + added - 1).text === written[added - 1];
      state.edited = hold.shiftLines(state.edited, { start, end, added, from: atEnd ? start + 1 : start });
      // the family's lines move with the text, as the edited ones do
      const delta = added - (end - start + 1);
      if (state.family && start + 1 <= state.family.to) {
        state.family.to += delta;
        if (start + 1 < state.family.from) state.family.from += delta;
      }
    }
    const first = event.contentChanges[0];
    state.lastLine = first.range.start.line + String(first.text).split(/\r\n|\r|\n/).length - 1;
  };

  relintAll = () => vscode.workspace.textDocuments.forEach((doc) => refresh(diagnostics, decorationTypes, doc));
  relintAll();
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      // what is on disk as the file opens: the Python a later save adds to it
      // is the writer's (approveSavedHere)
      if (doc.languageId === "aot" && !doc.isDirty) rememberDiskCode(doc);
      refresh(diagnostics, decorationTypes, doc);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === "aot") flipDiagnostics.delete(event.document.uri);
      // a change leaving the document clean is the file as it stands on disk:
      // a reload of what another tool wrote, or an undo back to the save
      if (event.document.languageId === "aot" && event.document.isDirty === false && event.contentChanges.length) rememberDiskCode(event.document);
      if (event.document.languageId === "aot") {
        guarded("on edit: cell edit", editBegan)(event); // typing over a highlighted cell edits it, and Escape can undo that
        guarded("on edit: cell range", rangeEdited)(event); // an edit outside the active cell ends a rectangle of cells
      }
      // each step guarded on its own: one that throws stops none of the others
      const step = (name, fn) => guarded(`on edit: ${name}`, fn)(event);
      step("calculation", trackCalc); // typing waits for its cell to be left; anything else calculates
      step("rename by typing", trackTypedRename); // a declared name typed over is a rename in progress
      step("new table", maybeScaffold); // a first '|' on an empty line grows a skeleton
      step("held findings", trackEdits); // a burst's new findings elsewhere wait (hold.js)
      step("alignment", alignTyped); // a row typed in is drawn again, so its dividers stand still
      refreshSoon(event.document);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      clearTimeout(timers.get(doc.uri.toString()));
      timers.delete(doc.uri.toString());
      holdState.delete(doc.uri.toString());
      textBefore.delete(doc.uri.toString());
      typedRenames.delete(doc.uri.toString());
      renameOffers.delete(doc.uri.toString());
      diagnostics.delete(doc.uri);
      flipDiagnostics.delete(doc.uri);
      analysisByDoc.delete(doc.uri.toString());
      analysisCost.delete(doc.uri.toString());
      parkedSpansByDoc.delete(doc.uri.toString());
      // a filter is the open file's view of it, and closes with it
      filters.delete(doc.uri.toString());
      diskCode.delete(fileKey(doc.fileName || ""));
      parsedByDoc.delete(doc.uri.toString());
      readByDoc.delete(doc.uri.toString());
      tableSpans.delete(doc.uri.toString());
      outOfLine.delete(doc.uri.toString());
      registryByDoc.delete(doc.uri.toString());
      // its Python session goes with it, and its place in the calculation
      pyStop(doc.uri.toString(), "closed");
      const calc = calcSchedulers.get(doc.uri.toString());
      if (calc) calc.scheduler.dispose();
      calcSchedulers.delete(doc.uri.toString());
      calcOpened.delete(doc.uri.toString());
      pyStatus.delete(doc.uri.toString());
      pyDims.delete(doc.uri.toString());
      pyDiagnostics.delete(doc.uri);
      pyReplaced.delete(doc.uri.toString());
      calcCounts.delete(doc.uri.toString());
      verdicts.delete(doc.uri.toString());
      paintCheckStatus();
    }),
    vscode.window.onDidChangeVisibleTextEditors((editors) => {
      for (const editor of editors) {
        decorate(editor, decorationTypes);
        calcOnOpen(editor.document);
      }
    }),
    // the short form is drawn for what is on screen, and just past it
    ...(vscode.window.onDidChangeTextEditorVisibleRanges
      ? [vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
        paintShortNumbers(event.textEditor, decorationTypes);
        paintRange(event.textEditor); // a rectangle of cells is drawn for the rows on screen
      })] : []),
    // leaving the window for another program commits, as leaving a cell does
    // and coming back to it is the moment to look for files that went away
    // while another program had the window
    vscode.window.onDidChangeWindowState((state) => {
      if (!state.focused) commitWaiting();
      else Promise.resolve(sweepIndex()).catch(() => {});
    }),
    vscode.languages.registerDefinitionProvider({ language: "aot" }, guardedProvider("definition", definitionProvider)),
    // hovering a Concept (or a crosslink to one) lists its dependency chains;
    // an Example (or a crosslink to one) shows its details and usages
    vscode.languages.registerHoverProvider({ language: "aot" }, guardedProvider("hover", hoverProvider)),
    // Shift+F12 lists a Concept's or Example's declaration and usages
    vscode.languages.registerReferenceProvider({ language: "aot" }, guardedProvider("references", referenceProvider)),
    // F2 renames a Concept, Example or attribute everywhere: declaration,
    // crosslinks, and every formula reference that resolves to it
    vscode.languages.registerRenameProvider({ language: "aot" }, renameProvider),
    // dependency chains in small print at the end of crosslinked lines
    vscode.languages.registerInlayHintsProvider({ language: "aot" }, guardedProvider("inlay", inlayProvider)),
    // typing '@' in a formula suggests the columns and Examples to reference
    vscode.languages.registerCompletionItemProvider({ language: "aot" }, guardedProvider("reference completion", referenceCompletion), "@"),
    // the values an attribute's Concept vouches for — '|' also triggers it, so
    // entering a fresh table cell pops the list
    vscode.languages.registerCompletionItemProvider({ language: "aot" }, guardedProvider("value completion", valueCompletion), "|", " "),
    // a file or a picture pasted is saved in aot.files and linked, and a spreadsheet's
    // cells are a table (VS Code 1.97 on). Cells have HTML beside their text, so a
    // paste of nothing but text never waits for the extension.
    ...(vscode.languages.registerDocumentPasteEditProvider && vscode.DocumentPasteEdit && vscode.DocumentDropOrPasteEditKind
      ? [vscode.languages.registerDocumentPasteEditProvider({ language: "aot" }, guardedProvider("paste", filePaste), {
        providedPasteEditKinds: [pasteKind()],
        pasteMimeTypes: ["files", "image/*", "text/uri-list"],
      }), vscode.languages.registerDocumentPasteEditProvider({ language: "aot" }, guardedProvider("paste cells", cellPaste), {
        providedPasteEditKinds: [cellsKind()],
        pasteMimeTypes: ["text/html"],
      })] : []),
    // URLs and file-path values are Ctrl+clickable — a URL opens externally
    // (hover fetches its metadata), a file opens in the editor. A file cited
    // by an outside path opens its aot.files copy when one of its name is
    // there: the copy is the one that travels with the repo.
    vscode.languages.registerDocumentLinkProvider({ language: "aot" }, {
      provideDocumentLinks(doc) {
        const links = urls.findUrls(doc.getText().split(/\r?\n/)).map((u) => new vscode.DocumentLink(
          new vscode.Range(u.line - 1, u.startCol, u.line - 1, u.endCol), vscode.Uri.parse(u.url)));
        for (const f of fileLinksIn(doc)) {
          links.push(new vscode.DocumentLink(
            new vscode.Range(f.line - 1, f.startCol, f.line - 1, f.endCol),
            vscode.Uri.file(repoCopyOf(doc, f.fsPath) || f.fsPath)));
        }
        // a function a derivation calls opens the Python file it is written
        // in, at its `def`
        for (const c of pythonCallLinks(doc)) {
          const link = new vscode.DocumentLink(c.range, vscode.Uri.file(c.file).with({ fragment: `L${c.def.line + 1}` }));
          link.tooltip = `${relToRoot(doc, c.file)} line ${c.def.line + 1} — def ${c.def.signature}`;
          links.push(link);
        }
        // every `file.aot:12` in a maintained `...` line opens that file at
        // that Concept, so a split extension is one click from the rest of
        // it — at the line the Concept stands on now, which a peer edited
        // since the note was written may have moved
        const analysis = analysisByDoc.get(doc.uri.toString());
        if (analysis) {
          for (const s of repo.noteSpans(doc.getText().split(/\r?\n/), analysis.root, analysis.nodes)) {
            const target = peerPathFor(doc, s.file);
            if (!target) continue;
            const line = conceptLineIn(target, s.concept) || s.target;
            const link = new vscode.DocumentLink(
              new vscode.Range(s.line - 1, s.startCol, s.line - 1, s.endCol),
              vscode.Uri.file(target).with({ fragment: `L${line}` }));
            link.tooltip = `${s.file} line ${line}`;
            links.push(link);
          }
        }
        return links;
      },
    }),
    // the Quick Fix that accepts a hinted word into aot.acceptedWords
    vscode.languages.registerCodeActionsProvider({ language: "aot" }, guardedProvider("code actions", codeActionProvider), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite],
    }),
    vscode.commands.registerCommand("aot.acceptWord", acceptWord),
    vscode.commands.registerCommand("aot.toggleSpelling", toggleSpelling),
    // the two lightbulbs on a synonym warning: fold one name into the other,
    // or record that the two names are two ideas and stop being asked
    vscode.commands.registerCommand("aot.renameConcept", renameConcept),
    vscode.commands.registerCommand("aot.acceptDistinct", acceptDistinct),
    vscode.commands.registerCommand("aot.hoistValue", hoistValue),
    vscode.commands.registerCommand("aot.setUpGitMerge", setUpGitMerge),
    // the Quick Fix that lists an unlisted value as an Example of its Concept
    vscode.commands.registerCommand("aot.addExample", addExample),
    // the Quick Fix on two rows carrying the same data: a `...` on one, or under them
    vscode.commands.registerCommand("aot.markOpen", markOpen),
    // the repo-wide sweep, and the lightbulb that settles a value two files
    // disagree about (src/repo.js)
    vscode.commands.registerCommand("aot.reconcileAcrossFiles", reconcileAcrossFiles),
    // a root may be named (the tests do, and a script may): without one the
    // command catches up every repository the watchers cover
    // AOT: Sync CSVs Now — both directions, by hand; in manual mode the only sync
    vscode.commands.registerCommand("aot.importCsvFiles", (root) => (root ? importCsvFolder(root, { manual: true }) : importAllCsvFolders({ manual: true }))),
    vscode.commands.registerCommand("aot.setValueEverywhere", setValueEverywhere),
    // the Quick Fix that brings a cited file into the repo's own file store
    vscode.commands.registerCommand("aot.copyFileIntoRepo", copyFileIntoRepo),
    // a settings change (accepted words, spelling toggle, ...) re-lints
    // every open document so the findings track it immediately
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("aot")) return;
      calcEpoch++; // what was read under the old settings is read again
      // a session holds the interpreter and the guards it started with; the
      // next run starts one under the settings as they are now
      if (event.affectsConfiguration("aot.python") || event.affectsConfiguration("aot.uv")) {
        for (const k of [...pySessions.keys()]) pyStop(k, "the Python settings changed");
      }
      vscode.workspace.textDocuments.forEach((doc) => refresh(diagnostics, decorationTypes, doc));
      // formulas turned on, or calculation back to automatic: catch up now
      if (event.affectsConfiguration("aot.python") || event.affectsConfiguration("aot.calculation")) commitVisible("settings");
    }),
    // Format Document re-aligns every table's columns, as org-mode's TAB
    // does — each column padded to its widest cell, leftover rules dropped —
    // and renumbers `N. ` Examples. It computes nothing.
    vscode.languages.registerDocumentFormattingEditProvider({ language: "aot" }, {
      provideDocumentFormattingEdits(doc) {
        const rootName = path.basename(doc.fileName).replace(/\.[^.]*$/, "");
        const reg = formulaRegistry(doc);
        const renumber = renumberEdits(doc);
        const renumbered = new Set(renumber.map((e) => e.line));
        const overlaps = (e) => {
          for (let l = e.line; l <= (e.to || e.line); l++) if (renumbered.has(l)) return true;
          return false;
        };
        return [
          ...table.align(doc.getText(), reg, rootName).filter((e) => !overlaps(e)),
          ...renumber,
        ].map((e) => vscode.TextEdit.replace(lineEditRange(doc, e), lineEditText(doc, e)));
      },
    }),
    // table cells coloured by their parsed kind, as their line forms are —
    // and in a long file, the lines on screen first
    vscode.languages.registerDocumentSemanticTokensProvider({ language: "aot" }, guardedProvider("colours", semanticProvider), semanticLegend),
    ...(vscode.languages.registerDocumentRangeSemanticTokensProvider
      ? [vscode.languages.registerDocumentRangeSemanticTokensProvider({ language: "aot" }, guardedProvider("colours on screen", semanticRangeProvider), semanticLegend)] : []),
    // the tree as symbols: breadcrumbs, the Outline view, and sticky scroll —
    // which is what pins a table's header line while you scroll its rows
    vscode.languages.registerDocumentSymbolProvider({ language: "aot" }, guardedProvider("outline", symbolProvider)),
    // the org table editor's commands and its aot.inTable keybinding gate
    ...Object.entries(tableOps).map(([id, op]) =>
      vscode.commands.registerTextEditorCommand(id, (editor) => {
        // Tab travels the cells from wherever in a row it is pressed, the
        // leading spaces included, and in a table it never indents — not
        // even with lines selected. A table nests through its `parent
        // (thing)` column (Nest Row Under the Row Above writes it), so there
        // is no indent there for a key to mean; a whole table is re-filed
        // under another parent with VS Code's own Ctrl+] / Ctrl+[.
        //
        // Off a table Tab and Shift+Tab indent and outdent the line (shiftLine):
        // the keybindings are gated on aot.inTable, and a call from anywhere
        // else (the Command Palette) answers the same way.
        const line = editor.selection.active.line;
        const onRow = line < editor.document.lineCount && rowAt(editor.document, line);
        const tabKey = id === "aot.table.nextCell" || id === "aot.table.prevCell";
        if (!onRow && tabKey) return shiftLine(editor, id === "aot.table.nextCell" ? 1 : -1);
        // the whole table selected (Ctrl+A): Tab indents it a level, and
        // Shift+Tab takes one off
        if (onRow && tabKey && wholeTableSelected(editor)) return indentTable(editor, id === "aot.table.nextCell" ? 1 : -1);
        // a table row takes the table's operation; anywhere else the same key
        // works on the Concept's Examples written as lines
        if (onRow) return runTableOp(editor, op);
        return runLineOp(editor, id);
      })),
    // the spreadsheet's movement keys, which move the cursor and edit nothing;
    // in no grid at all, a key does what VS Code does with it
    ...Object.entries(tableMoves).map(([id, move]) => vscode.commands.registerTextEditorCommand(id, (editor) => {
      const done = move(editor);
      if (done === false) return ownKey(id);
      if (done && typeof done.then === "function") return done.then((v) => (v === false ? ownKey(id) : v));
      return done;
    })),
    // Tab and Shift+Tab from the spaces in front of a line of free text
    vscode.commands.registerTextEditorCommand("aot.indentLine", (editor) => shiftLine(editor, 1)),
    vscode.commands.registerTextEditorCommand("aot.outdentLine", (editor) => shiftLine(editor, -1)),
    // a range of cells copied, cut and pasted as a spreadsheet's are
    vscode.commands.registerTextEditorCommand("aot.table.copyRange", (editor) => copyRange(editor, false)),
    vscode.commands.registerTextEditorCommand("aot.table.cutRange", (editor) => copyRange(editor, true)),
    vscode.commands.registerTextEditorCommand("aot.table.paste", pasteCells),
    // Delete empties a rectangle, Ctrl+Enter fills it with the active cell
    vscode.commands.registerTextEditorCommand("aot.table.clearRange", clearRange),
    vscode.commands.registerTextEditorCommand("aot.table.fillRange", fillRange),
    // F2 edits the highlighted cell, Escape puts it back
    vscode.commands.registerTextEditorCommand("aot.table.editCell", editCell),
    vscode.commands.registerTextEditorCommand("aot.table.escape", escapeCell),
    // Ctrl+Plus and Ctrl+Minus: insert and delete cells, rows and columns
    vscode.commands.registerTextEditorCommand("aot.table.insertCells", (editor) => insertOrDeleteCells(editor, false)),
    vscode.commands.registerTextEditorCommand("aot.table.deleteCells", (editor) => insertOrDeleteCells(editor, true)),
    // AutoSum (Alt+=), and the other statistics from the Command Palette and
    // the status bar's numbers
    vscode.commands.registerTextEditorCommand("aot.table.autoSum", (editor) => summarise(editor, "Sum")),
    vscode.commands.registerCommand("aot.table.goToLine", goToLine),
    // a long table folds to its header, a divider's group to its divider —
    // and a filter is folds: Ctrl+Shift+L shows the rows holding a cell's value
    ...(vscode.languages.registerFoldingRangeProvider
      ? [vscode.languages.registerFoldingRangeProvider({ language: "aot" }, guardedProvider("folding", foldingProvider))] : []),
    vscode.commands.registerTextEditorCommand("aot.table.filter", filterTable),
    vscode.commands.registerCommand("aot.table.clearFilter", () => clearFilter()),
    vscode.commands.registerCommand("aot.table.summarise", (statLabel) => {
      const editor = vscode.window.activeTextEditor;
      return editor ? summarise(editor, typeof statLabel === "string" ? statLabel : undefined) : undefined;
    }),
    vscode.commands.registerTextEditorCommand("aot.insertDate", (editor) => insertNow(editor, "date")),
    vscode.commands.registerTextEditorCommand("aot.insertTime", (editor) => insertNow(editor, "time")),
    vscode.commands.registerTextEditorCommand("aot.table.fromSelection", fromSelection),
    // the Quick Fix on tab-separated lines pasted from a spreadsheet
    vscode.commands.registerCommand("aot.table.fromLines", tableFromLinesCommand),
    // the formula commands: whole-document recompute, and the copy-downs
    vscode.commands.registerTextEditorCommand("aot.recomputeFormulas", recomputeFormulas),
    vscode.commands.registerTextEditorCommand("aot.copyFormulaToSiblings", copyFormulaToSiblings),
    // Ctrl+Shift+`: the derivations out of the data, and back
    vscode.commands.registerTextEditorCommand("aot.toggleFormulaPark", toggleFormulaPark),
    vscode.commands.registerTextEditorCommand("aot.runPythonFresh", (editor) => runPython(editor, { mode: "fresh" })),
    vscode.commands.registerCommand("aot.stopCalculating", stopCalculating),
    vscode.commands.registerCommand("aot.showPythonEnvironment", showPythonEnvironment),
    vscode.commands.registerCommand("aot.setUpPython", setUpPython),
    vscode.commands.registerCommand("aot.createPythonFunction", createPythonFunction),
    vscode.commands.registerCommand("aot.movePythonToSidecar", movePythonToSidecar),
    // inside Python: the sidecar's functions after '=', a table's columns after '@Name.'
    vscode.languages.registerCompletionItemProvider({ language: "aot" }, guardedProvider("formula completion", pythonCompletion), "=", "."),
    // Ctrl+Alt+T: the Concept at the cursor as a table, and back as lines
    vscode.commands.registerTextEditorCommand("aot.toggleTableForm", toggleTableForm),
    vscode.window.onDidChangeTextEditorSelection(guarded("on cursor move", (event) => {
      // a click on a table's value or name selects the cell (Ready); a second
      // click in it leaves the caret (Edit), as any click in free text does
      const kinds = vscode.TextEditorSelectionChangeKind;
      if (event && event.textEditor) {
        if (kinds && event.kind === kinds.Mouse) clickSelects(event.textEditor, event.selections || [event.textEditor.selection]);
        else forgetClick(event.textEditor);
        // a selection that left the active cell ends a rectangle, and one that
        // left the cell being edited ends the edit
        syncRange(event.textEditor);
        syncEdit(event.textEditor);
        // and one that left a cell too wide for its column has the table drawn
        alignLeftCell(event.textEditor);
      }
      updateTableContext();
      const doc = event && event.textEditor && event.textEditor.document;
      // What only draws — the cell's address, the selection's sum, the short
      // numbers, the rename nudge — is drawn at once in a file of ordinary
      // length. In a long one it waits until the cursor has rested a moment:
      // a cursor move is every keystroke, and each of these reads the table.
      const long = !!doc && doc.lineCount > LONG_FILE;
      const draw = () => {
        updateCellStatus(true);
        updateRangeStatus();
        if (!doc || doc.languageId !== "aot") return;
        // the cell the cursor stands in shows every digit; the one it left, the short form
        paintShortNumbers(event.textEditor, decorationTypes, true);
        // standing in a used name shows the F2 nudge; leaving it clears it
        renameHint(event.textEditor);
      };
      if (long) {
        clearTimeout(cursorRest);
        cursorRest = setTimeout(() => { try { draw(); } catch { /* drawn again on the next move */ } }, CURSOR_REST_MS);
      } else draw();
      if (!doc || doc.languageId !== "aot") return;
      // leaving what is being edited ends the burst: what waited shows
      const state = holdState.get(doc.uri.toString());
      if (state && state.family) {
        const line = event.textEditor.selection.active.line + 1;
        if (line < state.family.from || line > state.family.to) releaseHold(doc);
      }
      // leaving a name being typed over: the rename is done
      const typing = typedRenames.get(doc.uri.toString());
      if (typing) {
        const at = event.textEditor.selection.active;
        if (at.line !== typing.line || at.character < typing.start || at.character > typing.start + typing.length) closeTypedRename(doc);
      }
      // leaving a cell that was typed in calculates
      const calc = calcSchedulers.get(doc.uri.toString());
      if (calc) calc.scheduler.moved(cursorsOf(event.textEditor));
    })),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      updateTableContext();
      updateFilterStatus();
      // another editor taking over ends every other document's burst, and
      // any name being typed over there
      for (const d of vscode.workspace.textDocuments || []) {
        if (editor && editor.document === d) continue;
        if (holdState.has(d.uri.toString())) releaseHold(d);
        if (typedRenames.has(d.uri.toString())) closeTypedRename(d);
      }
      commitWaiting(editor ? editor.document : undefined);
      updateHoldStatus();
      paintCheckStatus();
    }),
    // the status item's click: what waits, shown now
    vscode.commands.registerCommand("aot.showHeldFindings", () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) releaseHold(editor.document);
    }),
    // a name typed over: its uses updated, from the notice or the lightbulb
    vscode.commands.registerCommand("aot.applyTypedRename", (key, line) => applyTypedRename(key, line)),
    // saving persists true numbering and agreement with the rest of the
    // repo: the renumber and reconcile edits ride the save itself, so the
    // file on disk carries sequential `N. ` Examples and whatever a shared
    // Concept says elsewhere.
    vscode.workspace.onWillSaveTextDocument((event) => {
      const doc = event.document;
      // a Python file about to be saved: what it held, so its new content can
      // be allowed if that was
      if (/\.py$/i.test(doc.fileName || "")) pyWillSave(doc);
      if (doc.languageId !== "aot") return;
      // a name being typed over is done once the file is saved; the save's
      // own edits (a renumber, a reconcile) are no typing
      closeTypedRename(doc);
      savingDocs.add(doc.uri.toString());
      // the Python written here since the last save is the writer's own —
      // taken now, before this save's own edits (a reconcile) land
      aotWillSave(doc);
      // a first subtype written since the burst began brings its `...` on save
      const burst = holdState.get(doc.uri.toString());
      const marks = burst ? openMarkerOps(doc, burst.edited) : [];
      event.waitUntil(Promise.resolve().then(() => {
        const renumber = renumberEdits(doc);
        // reconcile last and only where the renumber is not already
        // rewriting: two passes over one document must not land two edits
        // on one line
        const claimed = new Set(renumber.map((e) => e.line));
        const free = (op) => {
          if (op.type === "insert") return !claimed.has(op.afterLine) && !claimed.has(op.afterLine + 1);
          if (op.type === "block") {
            for (let l = op.from + 1; l <= op.to + 1; l++) if (claimed.has(l)) return false;
            return true;
          }
          return !claimed.has(op.line);
        };
        return [
          ...renumber.map((e) => vscode.TextEdit.replace(lineEditRange(doc, e), lineEditText(doc, e))),
          ...opsToTextEdits(doc, reconcileOpsFor(doc).filter(free)),
          ...opsToTextEdits(doc, marks.filter(free)),
        ];
      }));
    }),
    // the CSV mirror: .aot saves write the CSVs, CSV edits fold back in;
    // a save also releases any live hold — saving says "I am done here"
    vscode.workspace.onDidSaveTextDocument((doc) => {
      // a Python file saved here is the writer's own edit; and every Python
      // value that names it may be stale now
      if (/\.py$/i.test(doc.fileName || "")) {
        const after = () => {
          calcEpoch++;
          relintAll();
          commitVisible("code");
        };
        pyDidSave(doc).then(after, after);
        return;
      }
      releaseHold(doc);
      // the Python this save wrote is the writer's, even when the will-save
      // step never ran for it (approveSavedHere); and the disk holds it now
      if (doc.languageId === "aot" && doc.fileName) {
        if (!savingDocs.has(doc.uri.toString())) approveSavedHere(doc);
        rememberDiskCode(doc);
      }
      savingDocs.delete(doc.uri.toString());
      if (doc.languageId === "aot" && doc.fileName) {
        reindexAot(doc.fileName, doc.getText());
        refreshPeers(doc.fileName);
      }
      const byMirror = foldSaving.has(fileKey(doc.fileName || ""));
      syncAotToCsv(doc);
      // the stable Gödel numbers, grown by what this save added
      saveGodelRegistry(doc);
      // a save commits whatever was being typed, and other files on screen may
      // read this one
      commitCalc(doc, byMirror ? "csv" : "save");
      commitVisible("peer", doc);
    }),
  );
  const csvWatcher = vscode.workspace.createFileSystemWatcher("**/aot.files/*.csv");
  csvWatcher.onDidChange(onCsvFsEvent);
  csvWatcher.onDidCreate(onCsvFsEvent);
  context.subscriptions.push(csvWatcher);

  // the store's existence is the state, so a store edited, written or deleted
  // outside the editor changes which values are marked as computed. Parking
  // from the key already redraws (the document changes with it); this is for
  // the pull, the hand edit, and the delete.
  const parkWatcher = vscode.workspace.createFileSystemWatcher("**/aot.files/*.formulas");
  const onParkFsEvent = (uri) => {
    parkCache.delete(uri.fsPath);
    calcEpoch++;
    // the store's constraints bound the values, so the findings follow it too
    relintAll();
    for (const editor of vscode.window.visibleTextEditors) decorate(editor, decorationTypes);
  };
  parkWatcher.onDidChange(onParkFsEvent);
  parkWatcher.onDidCreate(onParkFsEvent);
  parkWatcher.onDidDelete(onParkFsEvent);
  context.subscriptions.push(parkWatcher);

  // the repository's Python files: one changed on disk (a pull, another
  // tool) makes stale every derivation that names it, and a new or deleted
  // one changes what a module name reaches
  const pyWatcher = vscode.workspace.createFileSystemWatcher("**/*.py");
  const onPyFsEvent = (listChanged) => (uri) => {
    // an environment being installed writes thousands of these, none of
    // them the repository's own code
    if (!isRepoPython(uri.fsPath)) return;
    fileHashCache.delete(uri.fsPath);
    calcEpoch++;
    if (listChanged) forgetPyIndex();
    relintAll();
    commitVisible("code");
  };
  pyWatcher.onDidChange(onPyFsEvent(false));
  pyWatcher.onDidCreate(onPyFsEvent(true));
  pyWatcher.onDidDelete(onPyFsEvent(true));
  context.subscriptions.push(pyWatcher);

  // Those two globs reach inside the workspace folders and nowhere else, so
  // a repository opened by one of its subfolders — its 'aot.files' at the
  // root, above the folder on screen — would be watched by neither. Such a
  // root gets watchers of its own, once, and the folder that is already
  // covered gets none, so no event is ever handled twice.
  const watchedRoots = new Set();
  watchAotRoot = (root) => {
    if (!root || watchedRoots.has(fileKey(root))) return;
    watchedRoots.add(fileKey(root));
    if (typeof vscode.RelativePattern !== "function") return;
    const dir = path.join(root, "aot.files");
    if ((vscode.workspace.workspaceFolders || []).some((f) => isInside(f.uri.fsPath, dir))) return;
    const watch = (glob) => vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(dir), glob));
    const csv = watch("*.csv"), park = watch("*.formulas");
    csv.onDidChange(onCsvFsEvent);
    csv.onDidCreate(onCsvFsEvent);
    park.onDidChange(onParkFsEvent);
    park.onDidCreate(onParkFsEvent);
    park.onDidDelete(onParkFsEvent);
    context.subscriptions.push(csv, park);
  };
  for (const folder of vscode.workspace.workspaceFolders || []) watchAotRoot(repoRootOf(folder.uri.fsPath));

  // the workspace index: every .aot parsed, so crosslinks resolve across
  // files and repo-wide duplicates surface. Built once, kept fresh by a
  // watcher for files edited outside the editor.
  buildWorkspaceIndex();

  // a CSV edited while the editor was closed has had no watcher to hear it,
  // and the next save of its .aot would overwrite it unread. Catch the
  // folder up once, in the background: an unchanged folder does nothing.
  importAllCsvFolders({ silent: true });

  // a merge driver set up by an older copy of this extension, pointed here
  try { repairGitMerge(); } catch { /* left as it was */ }

  const aotWatcher = vscode.workspace.createFileSystemWatcher("**/*.aot");
  const onAotFsEvent = (uri) => {
    // a model kept in aot.files is a file some value cites, and no part of this
    // repository's own: the scan that builds the index passes that folder over too
    if (isInside(aotFilesDir({ fileName: uri.fsPath, uri }), uri.fsPath)) return;
    try { reindexAot(uri.fsPath, fs.readFileSync(uri.fsPath, "utf8")); } catch { /* gone */ }
    refreshPeers(uri.fsPath);
    syncAotSavedElsewhere(uri);
  };
  aotWatcher.onDidChange(onAotFsEvent);
  aotWatcher.onDidCreate(onAotFsEvent);
  // A file that is gone, however the word arrives. The watcher hears a file
  // deleted in a folder it can watch; the editor's own delete and rename say so
  // for a folder it cannot (one opened by a network path), and for a folder
  // deleted whole, which the watcher's glob never matches; and coming back to
  // the window looks for the rest.
  const gone = (fsPath) => { if (forgetAot(fsPath)) refreshPeers(fsPath); };
  aotWatcher.onDidDelete((uri) => gone(uri.fsPath));
  context.subscriptions.push(aotWatcher);
  const arrived = (fsPath) => {
    let files = [];
    try { files = fs.statSync(fsPath).isDirectory() ? scanAotFiles(fsPath) : /\.aot$/i.test(fsPath) ? [fsPath] : []; } catch { /* gone again */ }
    for (const f of files) onAotFsEvent(vscode.Uri.file(f));
  };
  if (vscode.workspace.onDidDeleteFiles) {
    context.subscriptions.push(vscode.workspace.onDidDeleteFiles((event) => {
      for (const uri of event.files || []) gone(uri.fsPath);
    }));
  }
  if (vscode.workspace.onDidRenameFiles) {
    context.subscriptions.push(vscode.workspace.onDidRenameFiles((event) => {
      for (const f of event.files || []) {
        gone(f.oldUri.fsPath);
        arrived(f.newUri.fsPath);
      }
    }));
  }
  sweepIndex = async () => {
    if (Date.now() - lastSweep < SWEEP_EVERY_MS) return;
    lastSweep = Date.now();
    const missing = [];
    for (const entry of [...workspaceIndex.values()]) {
      try { await fs.promises.access(entry.fsPath); } catch { missing.push(entry.fsPath); }
    }
    let any = false;
    for (const fsPath of missing) any = forgetAot(fsPath) || any;
    if (any) refreshPeers();
  };

  // the cell address, for when the header row and the name column have both
  // scrolled out of sight
  if (vscode.window.createStatusBarItem) {
    // the one count of everything wrong with the file in front of you
    checkStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 51);
    context.subscriptions.push(checkStatus);
    // what waits while you write, and the click that shows it now
    calcStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
    context.subscriptions.push(calcStatus);
    holdStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    holdStatus.command = "aot.showHeldFindings";
    context.subscriptions.push(holdStatus);
    // the selected cells added up, beside the cell address
    rangeStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 101);
    context.subscriptions.push(rangeStatus);
    // how many rows a filter shows, and the click that shows them all
    filterStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 102);
    context.subscriptions.push(filterStatus);
    cellStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    context.subscriptions.push(cellStatus);
  }

  updateTableContext();
  updateCellStatus();
  for (const editor of vscode.window.visibleTextEditors || []) calcOnOpen(editor.document);
}

// A file coming on screen brings what is out of date up to date, once.
const calcOpened = new Set();
function calcOnOpen(doc) {
  const key = doc.uri && doc.uri.toString();
  if (!key || calcOpened.has(key) || doc.languageId !== "aot") return;
  calcOpened.add(key);
  commitCalc(doc, "open");
}

// Parse every .aot under the workspace root(s) into the index. Skipped when
// there is no workspace (a lone file, or the smoke test) — cross-file then
// simply does nothing.
function buildWorkspaceIndex() {
  const folders = vscode.workspace.workspaceFolders || [];
  for (const folder of folders) {
    const root = folder.uri.fsPath;
    for (const fsPath of scanAotFiles(root)) {
      try { reindexAot(fsPath, fs.readFileSync(fsPath, "utf8")); } catch { /* skip */ }
    }
  }
}

// Every Python session ends with the extension.
function deactivate() {
  clearTimeout(cursorRest);
  for (const { scheduler } of calcSchedulers.values()) scheduler.dispose();
  calcSchedulers.clear();
  for (const key of [...pySessions.keys()]) pyStop(key, "the extension stopped");
}

// The tests run the editor's Python half against a fake runtime: a spawn
// function of their own, and the live sessions to look at.
const _test = {
  // the master check as it stands for a document, after its findings are read again
  checkStatusOf: (doc) => {
    pythonFindings(doc);
    paintCheckStatus();
    return checkStatus;
  },
  setSpawn: (fn) => {
    pySpawn = fn || childProcess.spawn;
    pyResolve = fn ? (cmd) => cmd : (cmd, base) => python.resolveExecutable(cmd, { base });
  },
  sessions: pySessions,
  openDocFor,
  runPython,
  ranAt,
  // the first formula's offer, made once a session, made again for a test
  forgetOffer: () => { offeredFormulas = false; },
  // what an inlay says of a run, for every state, without staging each run
  pyRunNote,
  combinedRunNote,
  leftAloneMessage,
  // git, for the merge-driver setup: the tests record the calls instead
  setGit: (fn) => { gitRun = fn || defaultGitRun; },
  // the status item that counts what waits while you write
  holdStatus: () => holdStatus,
  // the status item that adds up the cells selected
  rangeStatus: () => rangeStatus,
  // the rectangle of cells an editor holds, in grid cells, or null
  rangeOf: (editor) => {
    const st = validRange(editor);
    return manyCells(st) ? { kind: st.kind, at: st.at, rect: cells.rectOf(st.state.anchor, st.state.active), active: st.state.active } : null;
  },
  // the decorations a rectangle and a copy are drawn with
  rangeDecorations: () => ({ range: rangeDecoration, copy: copyDecoration }),
  // what the log holds: a provider or a handler that threw, a call that was slow
  log: () => logLines.slice(),
  guarded,
  repairGitMerge,
};

module.exports = { activate, deactivate, _test };
