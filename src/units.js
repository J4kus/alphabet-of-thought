// The units a repository writes. None is built in.
//
// A unit is a Concept, written like any other:
//
//     Length
//         format: # m
//         Kilometre (km)
//             factor: 1000
//     Temperature
//         format: # °C
//         Fahrenheit (°F)
//             factor: 5/9
//             offset: -160/9
//     Power
//         format: # W
//         Neper (Np)
//             exponent: 2
//
// A Concept is a unit once it states a `format` holding `#`, or a `factor`, an
// `offset` or an `exponent`, or a sub-Concept directly under it states one of
// those three. The topmost such Concept of a chain is *the first*: the unit
// the others are worth so many of. What each states is how it differs from
// the first; what it leaves out comes from the Concept above it, as any value
// does, and at the first the factor is 1, the offset 0, and there is no
// exponent.
//
//     no exponent    first = value × factor + offset
//     an exponent    first = factor × e^(exponent × value) + offset
//
// so `exponent` makes a unit a natural-log scale: 1 Np above is e² W. Units of
// one first convert into each other. Products and powers of units need no
// writing: `5 m × 3 m` is `15 m²` and `120 km / 2 h` is `60 km/h` by themselves.
//
// `format` is how a value in the unit is written: `#` stands for the number,
// the text before it is written in front (`CHF 1,200`, `R1,200`), the text
// after it behind (`120 km`, `3x`), and `.00` after the `#` fixes the
// decimals. A unit worth exactly what the Concept above it is worth takes that
// one's format; any other with none writes `<number> <its word>`.
//
// The word behind a number is the Concept's name or its alias, where that is
// one word, with case aside, one or many: `5 km`, `5 Kilometres`. A number
// followed by a word no Concept answers to still has that word as its unit
// (`46 clients`); it converts to nothing but itself.
//
// Three things stay notation and need no Concept: `%` is per hundred, a
// currency sign in front of a number is that number's unit (`$5`, `€5`, any
// currency sign), and seconds, minutes, hours, days and weeks move a date.
//
// crosslinks.unitsFromTree reads the units off a file; the extension and the
// command line hand every file's to defineUnits before a file is read, so all
// of a repository's files share them.
//
// Pure: no vscode, no requires. A leaf, so table.js may use it.

// A format as { prefix, prefixSpace, suffix, suffixSpace, decimals }.
function parseFormat(format, name) {
  const f = String(format || "").trim();
  const at = f.indexOf("#");
  if (at === -1) return { prefix: "", prefixSpace: false, suffix: name, suffixSpace: true, decimals: null };
  const before = f.slice(0, at), after = f.slice(at + 1);
  const dec = /^\.(0+)/.exec(after);
  const rest = dec ? after.slice(dec[0].length) : after;
  return {
    prefix: before.trim(), prefixSpace: /\s$/.test(before),
    suffix: rest.trim(), suffixSpace: /^\s/.test(rest),
    decimals: dec ? dec[1].length : null,
  };
}

// One word a unit can be written as: letters, a degree sign, a currency sign.
const ONE_WORD = /^(?:\p{L}|\p{Sc}|[°%])+$/u;
const CURRENCY = /^\p{Sc}$/u;
const fold = (word) => String(word || "").trim().toLowerCase();

// A word as one of it: `clients` and `client` are one unit. Longer than three
// letters, so a short word (`gas`, `bus`) is left as it is.
function singular(word) {
  const w = String(word);
  if ([...w].length > 3) {
    const low = w.toLowerCase();
    if (low.endsWith("ies")) return w.slice(0, -3) + "y";
    if (/(?:ches|shes|xes|sses|zes)$/.test(low)) return w.slice(0, -2);
    if (low.endsWith("s") && !low.endsWith("ss")) return w.slice(0, -1);
  }
  return w;
}

let byWord = new Map();   // a word, case aside -> unit
let byName = new Map();   // a unit's whole name, of however many words -> unit
let byMark = new Map();   // a format's mark as written (`CHF`, `R`, `x`) -> unit
let byConcept = new Map(); // a unit Concept's name or alias, case aside -> unit
let defined = [];         // what the formulas' runtime is handed
let generation = 0;       // bumped on every definition, so a reader can rebuild what it built from them

// The units every file now reads by, as crosslinks.unitsFromTree answers them:
// [{ name, alias, kind, factor, offset, exponent, format, first }].
let lastDefined = "[]";
function defineUnits(list) {
  // the same units handed again change nothing, and rebuild nothing
  const said = JSON.stringify((list || []).map((u) => [u.name, u.alias, u.kind, u.factor, u.offset, u.exponent, u.format, u.first]));
  if (said === lastDefined) return;
  lastDefined = said;
  byWord = new Map();
  byMark = new Map();
  byName = new Map();
  byConcept = new Map();
  defined = [];
  for (const u of list || []) {
    const name = String(u.name || "").trim();
    if (!name) continue;
    const alias = String(u.alias || "").trim();
    // its word: what stands behind a number when no format says otherwise
    const word = ONE_WORD.test(alias) ? alias : ONE_WORD.test(name) ? name : "";
    const format = parseFormat(u.format, word);
    const unit = {
      name, alias, word: word || name, kind: String(u.kind || name),
      factor: String(u.factor || "1").trim(), offset: String(u.offset || "0").trim(), exponent: String(u.exponent || "").trim(),
      format, first: !!u.first, own: true,
      // whether a format is written for it: with none, a value keeps the word
      // it was written with (`5 kilometres`, `5km`)
      formatted: String(u.format || "").includes("#"),
    };
    if (!byName.has(fold(name))) byName.set(fold(name), unit);
    for (const n of [name, alias]) if (n && !byConcept.has(fold(n))) byConcept.set(fold(n), unit);
    const words = new Set();
    for (const w of [name, alias]) {
      if (!ONE_WORD.test(w)) continue;
      words.add(fold(w));
      words.add(fold(singular(w)));
    }
    for (const mark of [format.prefix, format.suffix]) {
      if (!mark) continue;
      if (!byMark.has(mark)) byMark.set(mark, unit);
      if (ONE_WORD.test(mark)) words.add(fold(mark));
    }
    // the first to say a word keeps it: the linter says so where two do
    for (const w of words) if (w && !byWord.has(w)) byWord.set(w, unit);
    defined.push({
      name: unit.word, words: [...words], kind: fold(unit.kind), factor: unit.factor, offset: unit.offset, exponent: unit.exponent,
      prefix: format.prefix, prefixSpace: format.prefixSpace, suffix: format.suffix, decimals: format.decimals, first: unit.first,
    });
  }
  generation++;
}

// The repository's unit a word or a mark names, with its format, or null.
function ownUnit(word) {
  const w = String(word || "").trim();
  if (!w) return null;
  return byMark.get(w) || byWord.get(fold(w)) || byWord.get(fold(singular(w))) || byName.get(fold(w)) || null;
}

// The repository's unit whose Concept is called `text`, by its name or its
// alias, case aside, or null: what an attribute's trailing words link to when
// they name a unit (`mm` of `length mm`). A format's mark or a plural is no
// Concept's name, so `m` and `hours` name none.
function namedUnit(text) {
  const t = fold(text);
  return t ? byConcept.get(t) || null : null;
}

// What the notation alone makes a unit: a percent, and any currency sign.
const NOTATION = { percent: { name: "%", kind: "%", notation: true } };
function known(word) {
  const mine = ownUnit(word);
  if (mine) return mine;
  const w = String(word || "").trim();
  if (w === "%") return NOTATION.percent;
  if (CURRENCY.test(w)) return { name: w, kind: w, notation: true };
  return null;
}

// The marks a repository's units put in front of a number, longest first so
// `CHF` is never read as `C`. A currency sign needs no declaring.
const prefixes = () => [...byMark.entries()].filter(([m, u]) => u.format.prefix === m).map(([m]) => m)
  .sort((a, b) => b.length - a.length);

// What was defined, for the formulas' runtime.
const definedUnits = () => defined.slice();
const unitsGeneration = () => generation;

// The words of a unit as written: `km/h` is km and h, `kg*m/s^2` is kg, m and s,
// `m²` is m and `m2` is m. null when it is not written as a unit at all.
function wordsOf(text) {
  const out = [];
  const t = String(text || "").trim();
  if (!t) return null;
  const parts = t.split(/[/*·]/);
  for (let i = 0; i < parts.length; i++) {
    if (i === 0 && parts.length > 1 && (parts[0] === "" || parts[0] === "1")) continue;
    const m = /^((?:\p{L}|\p{Sc}|[°%])+)(?:\^-?\d+|[²³]|(\d))?$/u.exec(parts[i]);
    if (!m) return null;
    // a bare digit is a power only on a unit it knows: m2, never CO2
    if (m[2] && !known(m[1])) return null;
    out.push(m[1]);
  }
  return out.length ? out : null;
}

// Whether a text names a unit: every part of it reads as a unit word, and at
// least one is a unit the repository writes, a currency sign or a percent, so
// `km/h` and `$/client` do and `and/or` does not.
function isUnit(text) {
  const words = wordsOf(text);
  return !!words && words.some((w) => known(w));
}

// One unit in words, for a hover: where it sits and what it is worth.
// "Length ▸ Kilometre (km). 1 km = 1000 m."
function describe(word) {
  const u = known(word);
  if (!u) return null;
  if (u.notation) return u.name === "%" ? "A percent: per hundred." : `The currency sign ${u.name}: the unit of the number it stands in front of. It converts to no other.`;
  const shown = u.alias ? `${u.name} (${u.alias})` : u.name;
  if (u.first) return `${shown}, a unit this repository writes: the first of its kind, which the units under it are worth so many of.`;
  const first = [...byWord.values()].find((o) => o.first && fold(o.kind) === fold(u.kind));
  const path = first ? `${first.name} ▸ ${shown}` : shown;
  const base = first ? first.format.suffix || first.format.prefix || first.word : fold(u.kind);
  const off = Number(u.offset) === 0 || u.offset === "" ? "" : ` + ${u.offset}`;
  if (u.exponent) return `${path}. A natural-log scale: ${base} = ${u.factor} × e^(${u.exponent} × ${u.word})${off}.`;
  return off ? `${path}. ${base} = ${u.word} × ${u.factor}${off}.` : `${path}. 1 ${u.word} = ${u.factor} ${base}.`;
}

module.exports = {
  known, wordsOf, isUnit, describe, singular,
  parseFormat, defineUnits, definedUnits, ownUnit, namedUnit, prefixes, unitsGeneration, ONE_WORD,
};
