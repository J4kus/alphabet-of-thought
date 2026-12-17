// Unit tests for a file or a picture pasted (src/filepaste.js): what of the
// clipboard is a file to save, what it is called in aot.files, and what is
// written where the caret stands. The bytes, and the editor's side of it, are in
// out/test-extension.js.
//
// Plain Node script, no framework — run with: node out/test-filepaste.js
const filepaste = require("../src/filepaste");
const urls = require("../src/urls");
const { lint, KIND } = require("../src/linter");

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  if (!ok) failures++;
}

// --- what the clipboard holds ------------------------------------------------------
{
  const png = { mime: "image/png", name: "image.png", fsPath: null };
  const bmp = { mime: "image/bmp", name: "image.bmp", fsPath: null };
  const pdf = { mime: "application/pdf", name: "Acme Q3.pdf", fsPath: "C:/Docs/Acme Q3.pdf" };
  const of = (clip) => filepaste.filesOf(clip);
  const said = (clip) => of(clip).map((f) => `${f.name}${f.nameless ? " (nameless)" : ""}`).join(", ");
  check("clipboard: a screenshot, or a browser's Copy Image, is a picture that needs a name", said({ files: [png] }) === "image.png (nameless)", of({ files: [png] }));
  check("clipboard: the same picture in several formats is one, the one that loses nothing", said({ files: [bmp, png] }) === "image.png (nameless)");
  check("clipboard: a picture with no name at all", of({ files: [{ mime: "image/jpeg", name: "", fsPath: null }] })[0].nameless === true);
  check("clipboard: cells copied from Excel are text, whatever picture comes with them", said({ files: [png], text: true }) === "");
  check("clipboard: text copied from a document is text", said({ text: true }) === "" && said({}) === "");
  check("clipboard: a file copied in a file manager", said({ files: [pdf], paths: ["C:/Docs/Acme Q3.pdf"] }) === "Acme Q3.pdf");
  check("clipboard: several of them, each once", said({ files: [pdf, { ...pdf, fsPath: "C:/Docs/b.pdf", name: "b.pdf" }, pdf] }) === "Acme Q3.pdf, b.pdf");
  check("clipboard: a file with a place on disk is meant, though its name is there as text (macOS)", said({ files: [pdf], text: true }) === "Acme Q3.pdf");
  check("clipboard: a picture file keeps its name", said({ files: [{ mime: "image/png", name: "ollie.png", fsPath: "C:/p/ollie.png" }] }) === "ollie.png");
  check("clipboard: one whose name is a screenshot's is still a file", said({ files: [{ mime: "image/png", name: "image.png", fsPath: "C:/p/image.png" }] }) === "image.png");
  check("clipboard: a file copied in VS Code's own Explorer, which is only an address", said({ paths: ["C:/repo/docs/plan.pdf", "C:/repo/docs/plan.pdf"] }) === "plan.pdf");
  check("clipboard: an attachment with a name and no place on disk", said({ files: [{ mime: "application/pdf", name: "offer.pdf", fsPath: null }] }) === "offer.pdf");
  // a file copied in Windows' File Explorer, as VS Code hands it on: the path
  // among the files is no path, or a wrong one, and the list has it right
  const read = () => "what came along";
  const listed = of({ files: [{ ...pdf, fsPath: "\\\\\\server\\docs\\Acme Q3.pdf", read }], paths: ["\\\\server\\docs\\Acme Q3.pdf"], text: true });
  check("clipboard: the list of addresses says where a file is, and what came with the file stays with it",
    listed.length === 1 && listed[0].fsPath === "\\\\server\\docs\\Acme Q3.pdf" && listed[0].read === read && !listed[0].nameless, listed);
  const same = (fsPath, says) => ({ mime: "text/plain", name: "same.txt", fsPath, read: () => says });
  check("clipboard: two of one name keep their own",
    of({ files: [same(null, "first"), same(null, "second")], paths: ["C:/a/same.txt", "C:/b/same.txt"] }).map((f) => `${f.fsPath} ${f.read && f.read()}`).join() === "C:/a/same.txt first,C:/b/same.txt second");
  check("clipboard: a picture file by its address keeps its name", said({ files: [{ mime: "image/png", name: "image.png", fsPath: null, read }], paths: ["C:/p/image.png"] }) === "image.png");
  check("pictureExt: by the type", filepaste.pictureExt("image/png") === "png" && filepaste.pictureExt("image/jpeg") === "jpg"
    && filepaste.pictureExt("image/svg+xml") === "svg" && filepaste.pictureExt("application/pdf") === null && filepaste.pictureExt("") === null);
}

// --- what it is called --------------------------------------------------------------
{
  const names = [
    ["Acme Q3.pdf", "Acme Q3.pdf"], ["ollie.jpg", "ollie.jpg"], ["Möbel 日本.png", "Möbel 日本.png"], ["report (2).pdf", "report (2).pdf"],
    ["a|b.png", "a-b.png"], ["cost =x.csv", "cost -x.csv"], ["==x.csv", "-x.csv"], ["a=b.png", "a=b.png"], ["what?.txt", "what-.txt"],
    ["two\tparts.pdf", "two-parts.pdf"], ["spaced   out.pdf", "spaced out.pdf"], ["trailing. ", "trailing"], ["", "file"], ["¦.png", "-.png"],
  ];
  for (const [from, to] of names) check(`storedName: '${from}' is '${to}'`, filepaste.storedName(from) === to, filepaste.storedName(from));
  // and whatever it is called, the value it makes is one value and one link
  const kept = names.map(([from]) => filepaste.linkTo(filepaste.storedName(from)));
  check("storedName: each reads back as one value, with no formula and no cell divided",
    kept.every((p) => {
      const line = lint(`Thing\n    - A\n        file: ${p}`).nodes.find((n) => n.kind === KIND.DEFAULT);
      const cell = lint(`Thing|file\nA|${p}`).nodes.find((n) => n.kind === KIND.DEFAULT);
      return line && line.value === p && cell && cell.value === p;
    }), kept);
  const found = (lines) => urls.findFiles(lines, (t) => (kept.includes(t) ? t : null)).map((f) => f.path);
  check("storedName: and is a link in a value, in a cell and on an Example's line",
    kept.every((p) => found([`    file: ${p}`])[0] === p && found(["Thing|file", `A|${p}`])[0] === p && found([`    - ${p}`])[0] === p));
}

// --- what is written ------------------------------------------------------------------
// `▮` is the caret; what lands is read back as the editor lands it, the lines
// after the first taking the indent in front of the caret.
{
  const put = (line, ...paths) => {
    const ch = line.indexOf("▮"), t = line.replace("▮", "");
    const [first, ...rest] = filepaste.place(t, ch, paths).split("\n");
    const indent = /^ */.exec(t.slice(0, ch))[0];
    return [t.slice(0, ch) + first, ...rest.map((l) => indent + l)].join("\n") + t.slice(ch);
  };
  const png = "aot.files/Otter.photo.Ollie.png", pdf = "aot.files/Acme Q3.pdf", b = "aot.files/b.pdf";
  const cases = [
    ["in a value with nothing in it", put("        photo: ▮", png), `        photo: ${png}`],
    ["right behind the colon", put("        photo:▮", png), `        photo: ${png}`],
    ["on a bare attribute, the colon written for it", put("        photo▮", png), `        photo: ${png}`],
    ["on a bare attribute with an alias", put("    photo (picture)▮", png), `    photo (picture): ${png}`],
    ["on an Example's line", put("    - ▮", pdf), `    - ${pdf}`],
    ["on an Example's line with no space yet", put("    -▮", pdf), `    - ${pdf}`],
    ["on an empty line, a picture", put("        ▮", png), `        picture: ${png}`],
    ["on an empty line, any other file", put("        ▮", pdf), `        file: ${pdf}`],
    ["on an empty line at the margin", put("▮", pdf), `file: ${pdf}`],
    ["in a Concept's default", put("Contract: ▮", pdf), `Contract: ${pdf}`],
    ["inside a value, at the caret", put("    note: see ▮ first", pdf), `    note: see ${pdf} first`],
    ["anywhere else, at the caret", put("... later ▮", pdf), `... later ${pdf}`],
    ["in a Concept's name, at the caret", put("Contract ▮", pdf), `Contract ${pdf}`],
    ["on an attribute with a rule, at the caret", put("    vat =@price*0.2 ▮", pdf), `    vat =@price*0.2 ${pdf}`],
    ["on an attribute whose name holds a comparison, the colon written for it", put("    age >=18▮", pdf), `    age >=18: ${pdf}`],
    ["several in a value, a line each", put("        document: ▮", pdf, b), `        document: ${pdf}\n        document: ${b}`],
    ["several on a bare attribute", put("        document▮", pdf, b), `        document: ${pdf}\n        document: ${b}`],
    ["several on an Example's line, an Example each", put("    - ▮", pdf, b), `    - ${pdf}\n    - ${b}`],
    ["several on an empty line, each by what it is", put("        ▮", png, pdf), `        picture: ${png}\n        file: ${pdf}`],
    ["several in a Concept's default, one after the other", put("Contract: ▮", pdf, b), `Contract: ${pdf}, ${b}`],
  ];
  for (const [name, got, want] of cases) check(`place: ${name}`, got === want, got);
  // what it writes on an empty line is a value, of the Example it stands under
  const model = lint(["Otter", "    - Ollie", put("        ▮", png)].join("\n"));
  const value = model.nodes.find((n) => n.kind === KIND.DEFAULT);
  check("place: on an empty line under an Example, it is that Example's value", value && value.name === "picture" && value.value === png && value.parent.name === "Ollie" && !model.errors.length);
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
