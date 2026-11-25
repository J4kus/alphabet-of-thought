// A file or a picture pasted into a model.
//
// A paste brings what the clipboard holds: files copied in a file manager, a
// picture with no file behind it (a screenshot, a browser's "Copy image"), text,
// or several of these at once. A file is saved in `aot.files` and the paste
// writes its path, `aot.files/report.pdf`, which is a link wherever a value is
// (urls.findFiles). What counts as a file, what it is called there and what is
// written where the caret stands are decided here; the extension reads the
// clipboard, copies the bytes and makes the edit.
//
// Pure: no vscode, no I/O.

const path = require("path");
const table = require("./table");
const urls = require("./urls");

const FOLDER = "aot.files";
const linkTo = (name) => `${FOLDER}/${name}`;

// --- what the clipboard holds ---------------------------------------------------

// A picture's file ending, by the type the clipboard gives it.
const PICTURE_EXT = { png: "png", jpeg: "jpg", jpg: "jpg", gif: "gif", webp: "webp", bmp: "bmp", "svg+xml": "svg", tiff: "tiff" };
function pictureExt(mime) {
  const m = /^image\/([a-z0-9.+-]+)/i.exec(String(mime || ""));
  return m ? PICTURE_EXT[m[1].toLowerCase()] || null : null;
}

// The name a browser or the system gives a picture that has none.
const NAMELESS = /^(?:image|unknown|blob)?(?:\.\w+)?$/i;

// The files a paste brings, of what the clipboard holds:
//   files  [{ mime, name, fsPath }] — fsPath the file's own, null for one with
//          no place on disk
//   paths  the files a list of addresses names: VS Code lists what a file manager
//          copied, and from its own file tree there is the list alone
//   text   whether there is text beside them
// Answers the ones to save, each with `nameless: true` when it is a picture that
// needs a name, or [] when the paste is something else's business.
//
// A file with a place on disk is always what was meant, and the list has the word
// on the place: among the files themselves VS Code reads a Windows path as if it
// were an address, and gets another. What came with a file stays with it, for a
// place that cannot be read from here. A picture without a place is meant only
// with no text beside it: cells copied from a spreadsheet, and text copied from a
// document, come with a picture of themselves.
function filesOf({ files = [], paths = [], text = false }) {
  if (paths.length) {
    const rest = [...files];
    return [...new Set(paths)].map((fsPath) => {
      const name = path.basename(fsPath);
      const k = rest.findIndex((f) => f.name === name);
      return { ...(k === -1 ? {} : rest.splice(k, 1)[0]), fsPath, name };
    });
  }
  const onDisk = files.filter((f) => f.fsPath);
  if (onDisk.length) {
    const seen = new Set();
    return onDisk.filter((f) => !seen.has(f.fsPath) && seen.add(f.fsPath));
  }
  if (text) return [];
  const named = files.filter((f) => f.name && !(pictureExt(f.mime) && NAMELESS.test(f.name)));
  if (named.length) return named;
  // one picture, in however many formats: the one that loses nothing
  const pictures = files.filter((f) => pictureExt(f.mime));
  const best = pictures.find((f) => pictureExt(f.mime) === "png") || pictures[0];
  return best ? [{ ...best, nameless: true }] : [];
}

// --- what it is called ------------------------------------------------------------

// A file's name as it is kept: its own, with what a cell or a value would read as
// its own business written as '-' — a pipe divides cells, an '=' after a space
// opens a formula — and what no file system takes.
function storedName(name) {
  const t = String(name || "").normalize("NFC")
    .replace(/[\u0000-\u001f\\/:*?"<>|¦`]/g, "-")
    .replace(/(^|\s)=+/g, "$1-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim();
  return t || "file";
}

// --- what is written ----------------------------------------------------------------

// What pasting these paths writes at column `ch` of a line of free text, the
// lines after its first without their indent, which is the line's own:
//
//   on an empty line        `picture: …` or `file: …`, so that it is a value
//   in an attribute's value the path; more of them a line each, `name: …`
//   on a bare attribute     `: ` and the path, and more the same way
//   on an Example's line    the path; more of them an Example each
//   anywhere else           the paths, one after the other
function place(text, ch, paths) {
  const t = String(text || "");
  const lead = /^ */.exec(t)[0].length;
  const body = t.slice(lead).trimEnd();
  if (!body) return paths.map((p) => `${urls.isImage(p) ? "picture" : "file"}: ${p}`).join("\n");
  const more = (opening) => paths.slice(1).map((p) => `\n${opening}${p}`).join("");
  if (body === "-" || body.startsWith("- ")) {
    if (ch <= lead) return paths.join(", ");
    return (t[ch - 1] === "-" && ch === lead + 1 ? " " : "") + paths[0] + more("- ");
  }
  const colon = t.indexOf(":");
  if (colon !== -1 && ch > colon) {
    const gap = t[ch - 1] === ":" ? " " : "";
    if (!table.startsLower(body)) return gap + paths.join(", ");
    return gap + paths[0] + more(`${t.slice(lead, colon).trim()}: `);
  }
  // a bare attribute: nothing on the line but its name, the caret behind it
  const bare = colon === -1 && table.startsLower(body) && !body.includes("|") && table.splitConstraint(body).eq === -1;
  if (bare && ch >= lead + body.length) return `: ${paths[0]}` + more(`${body}: `);
  return paths.join(", ");
}

// Several paths as a table's rows take them, one under another.
const asRows = (paths) => paths.map((p) => [{ data: p }]);

module.exports = { FOLDER, linkTo, pictureExt, filesOf, storedName, place, asRows };
