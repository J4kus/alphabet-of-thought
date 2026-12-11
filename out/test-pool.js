// Several formulas at once (src/pool.js): what runs together and what waits, how
// a result reaches the process that reads it, and what a process dying costs.
// Then the runtime's half of it, against a real Python where there is one.
//
// Plain Node script, no framework — run with: node out/test-pool.js
const os = require("os");
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const python = require("../src/python");
const { Pool, CHUNK } = require("../src/pool");

let failures = 0;
function check(name, ok, saw) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || saw === undefined ? "" : " — " + JSON.stringify(saw)}`);
  if (!ok) failures++;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A world of formulas: name -> { ms, reads, unpacked, fails, kills }. A session of
// it holds what it computed and what was put in it, and can't read anything else.
function world(formulas) {
  const w = { sessions: [], log: [], now: 0, most: 0, requests: 0 };
  w.session = (name) => {
    const s = { name: name || `p${w.sessions.length}`, alive: true, has: new Set(), tail: Promise.resolve(), asked: [], rejecters: new Set() };
    s.kill = () => {
      if (!s.alive) return;
      s.alive = false;
      for (const r of s.rejecters) r(new Error("the session was stopped"));
    };
    s.request = (msg, timeoutMs, onPartial) => {
      if (!s.alive) return Promise.reject(new Error("the Python session is not running"));
      w.requests++;
      s.asked.push(msg);
      const work = async () => {
        if (msg.op === "put") {
          const failed = msg.items.filter((i) => /^bad/.test(i.data)).map((i) => i.address);
          for (const i of msg.items) if (!failed.includes(i.address)) s.has.add(i.address);
          return { ok: true, failed };
        }
        if (msg.op === "reset") s.has.clear();
        if (msg.op !== "evalBatch") return { ok: true };
        const started = Date.now();
        let count = 0;
        for (let k = 0; k < msg.items.length; k++) {
          if (k && msg.budget && Date.now() - started >= msg.budget) break;
          const a = msg.items[k].address;
          const f = formulas[a];
          w.now++;
          w.most = Math.max(w.most, w.now);
          const entry = { a, in: s.name, from: Date.now(), to: 0 };
          w.log.push(entry);
          if (f.ms) await wait(f.ms);
          w.now--;
          if (!s.alive) return null;
          entry.to = Date.now();
          if (f.kills) {
            s.kill();
            return null;
          }
          count++;
          const missing = (f.reads || []).find((d) => !s.has.has(d));
          const ok = !missing && !f.fails;
          if (ok) s.has.add(a);
          else s.has.delete(a);
          onPartial(Object.assign({ k, ok }, ok ? {} : { error: missing ? `${missing} has not been computed in this session` : "boom" },
            ok && msg.items[k].share && !f.unpacked ? { data: (f.bad ? "bad " : "packed ") + a } : {}));
        }
        return { ok: true, count };
      };
      const answered = s.tail.then(() => new Promise((resolve, reject) => {
        s.rejecters.add(reject);
        work().then(resolve, reject).finally(() => s.rejecters.delete(reject));
      }));
      s.tail = answered.then(() => {}, () => {});
      return answered;
    };
    w.sessions.push(s);
    return s;
  };
  return w;
}

// A pass over those formulas, in the order they are written.
function jobOf(formulas, more) {
  const order = Object.keys(formulas);
  const read = new Set(order.flatMap((a) => formulas[a].reads || []));
  const said = { answered: [], lost: [], began: [], failed: new Set(), opened: [] };
  const job = Object.assign({
    order,
    depsOf: (a) => formulas[a].reads || [],
    cost: (a) => formulas[a].cost,
    shared: (a) => read.has(a),
    batch: (addresses) => {
      const sent = addresses.filter((a) => {
        if (!(formulas[a].reads || []).some((d) => said.failed.has(d))) return true;
        said.failed.add(a);
        return false;
      });
      return { targets: [], items: sent.map((address) => ({ address })), sent };
    },
    open: async (s) => { said.opened.push(s.name); },
    began: (a) => said.began.push(a),
    answered: (a, msg) => {
      said.answered.push(a);
      if (msg.ok === false) said.failed.add(a);
    },
    lost: (a, message) => {
      said.lost.push([a, message]);
      said.failed.add(a);
    },
    halted: () => false,
  }, more);
  return { job, said };
}
const names = (n, f) => Object.fromEntries(Array.from({ length: n }, (_, k) => [`f${k}`, f(k)]));
const poolOf = (w, max, more) => new Pool(w.session("main"), Object.assign({ max, start: async () => w.session(), timings: { helper: 40 } }, more));

(async () => {
  // --- what runs together -----------------------------------------------------
  {
    const formulas = names(8, () => ({ ms: 150, cost: 150 }));
    const w = world(formulas);
    const pool = poolOf(w, 4);
    const { job, said } = jobOf(formulas);
    const at = Date.now();
    const left = await pool.run(job);
    const took = Date.now() - at;
    check("slow formulas run at once, as many as there are processes for", w.most === 4 && !left.length && said.answered.length === 8, { most: w.most, left });
    check("...and take a share of the time", took < 8 * 150 * 0.6, took);
    check("a helper is made ready before it runs anything", said.opened.length === 3 && !said.opened.includes("main"), said.opened);
    const again = jobOf(formulas);
    await pool.run(again.job);
    check("the next pass uses the same helpers", w.sessions.length === 4 && again.said.opened.length === 3, w.sessions.length);
    pool.close();
    check("closing stops the helpers and leaves main", w.sessions[0].alive && w.sessions.slice(1).every((s) => !s.alive));
  }
  {
    // nothing known of them: one has to hold the others up first
    const formulas = names(4, () => ({ ms: 250 }));
    const w = world(formulas);
    const pool = poolOf(w, 4, { timings: {} });
    const { job, said } = jobOf(formulas);
    const at = Date.now();
    await pool.run(job);
    check("formulas never calculated before are shared out once one is slow", said.answered.length === 4 && w.most > 1 && Date.now() - at < 900, { most: w.most, took: Date.now() - at });
    pool.close();
  }
  {
    const formulas = names(300, () => ({}));
    const w = world(formulas);
    const pool = poolOf(w, 8, { timings: {} });
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("quick formulas start no other process", w.sessions.length === 1 && said.answered.length === 300);
    check("...and go in handfuls that grow", w.requests < 20 && w.sessions[0].asked.every((m) => m.items.length <= CHUNK), w.requests);
  }
  {
    // two formulas of 60 ms: over before another process could be up
    const formulas = names(3, () => ({ ms: 60, cost: 60 }));
    const w = world(formulas);
    const pool = poolOf(w, 8, { timings: {} });
    await pool.run(jobOf(formulas).job);
    check("a helper is not started for less work than it costs", w.sessions.length === 1, w.sessions.length);
  }
  {
    const formulas = names(3, () => ({ ms: 120, cost: 120 }));
    const w = world(formulas);
    const pool = poolOf(w, 1);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("with one process allowed, one formula at a time", w.most === 1 && w.sessions.length === 1 && said.answered.join() === "f0,f1,f2");
  }
  {
    const formulas = names(6, (k) => (k === 0 ? { ms: 600 } : {}));
    const w = world(formulas);
    const pool = poolOf(w, 2, { timings: {} });
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("quick formulas behind a slow one do not wait for it", said.answered[said.answered.length - 1] === "f0", said.answered);
    pool.close();
  }
  {
    // a and then b is a longer way than c
    const formulas = { c: { ms: 60, cost: 60 }, a: { ms: 60, cost: 60 }, b: { ms: 60, cost: 60, reads: ["a"] } };
    const w = world(formulas);
    const pool = poolOf(w, 1);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("the longest way goes first", said.answered.join() === "a,b,c" || said.answered.join() === "a,c,b", said.answered);
  }

  // --- what a formula reads is there before it runs ---------------------------
  {
    const formulas = { load: { ms: 80, cost: 80 }, ...names(6, () => ({ ms: 120, cost: 120, reads: ["load"] })), sum: { reads: ["f0", "f1", "f2", "f3", "f4", "f5"] } };
    const w = world(formulas);
    const pool = poolOf(w, 4);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    const loaded = w.log.find((e) => e.a === "load");
    const readers = w.log.filter((e) => /^f/.test(e.a));
    const sum = w.log.find((e) => e.a === "sum");
    check("readers of one result wait for it and then run at once", readers.every((e) => e.from >= loaded.to) && new Set(readers.map((e) => e.in)).size > 1 && !said.failed.size,
      { failed: [...said.failed], in: readers.map((e) => e.in) });
    check("...and what reads them all runs last", readers.every((e) => sum.from >= e.to));
    check("what main lacks of it can be brought there", pool.has("load") && pool.has("f3"));
    await pool.bring(job, ["load", "f0", "f1", "f2", "f3", "f4", "f5"]);
    check("...and is, when asked for", ["load", "f0", "f5"].every((a) => w.sessions[0].has.has(a)));
    check("no result is put where it is already", w.sessions.every((s) => {
      const put = s.asked.filter((m) => m.op === "put").flatMap((m) => m.items.map((i) => i.address));
      return new Set(put).size === put.length;
    }));
    // an older result a formula reads goes over in a later pass too
    const later = jobOf(formulas, { order: ["f0", "f1", "f2", "f3"] });
    await pool.run(later.job);
    check("a later pass reads what an earlier one computed", later.said.answered.length === 4 && !later.said.failed.size, [...later.said.failed]);
    pool.close();
  }
  {
    const formulas = { gen: { ms: 60, cost: 60, unpacked: true }, ...names(4, () => ({ ms: 80, cost: 80, reads: ["gen"] })), x: { ms: 80, cost: 80 }, y: { ms: 80, cost: 80 } };
    const w = world(formulas);
    const pool = poolOf(w, 3);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    const where = new Set(w.log.filter((e) => e.a === "gen" || /^f/.test(e.a)).map((e) => e.in));
    check("a result that can't be sent is read where it was made", where.size === 1 && !said.failed.size && said.answered.length === 7, { where: [...where], failed: [...said.failed] });
    pool.close();
  }
  {
    const formulas = {
      one: { ms: 100, cost: 100, unpacked: true }, two: { ms: 100, cost: 100, unpacked: true },
      three: { ms: 100, cost: 100, unpacked: true }, all: { reads: ["one", "two", "three"] },
    };
    const w = world(formulas);
    const pool = poolOf(w, 3);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("results that can't be sent, made in different places, are made again in main", !said.failed.size && said.answered.sort().join() === "all,one,three,two"
      && w.log.filter((e) => e.in === "main").map((e) => e.a).sort().join() === "all,one,three,two", w.log.map((e) => [e.a, e.in]));
    pool.close();
  }
  {
    const formulas = { v: { ms: 60, cost: 60, bad: true }, ...names(3, () => ({ ms: 80, cost: 80, reads: ["v"] })) };
    const w = world(formulas);
    const pool = poolOf(w, 3);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("a result that can't be unpacked is read where it was made", !said.failed.size && said.answered.length === 4, [...said.failed]);
    pool.close();
  }
  {
    const formulas = { a: { fails: true }, b: { reads: ["a"] }, c: { reads: ["b"] }, d: {} };
    const w = world(formulas);
    const pool = poolOf(w, 2);
    const { job, said } = jobOf(formulas);
    const left = await pool.run(job);
    check("what reads a failed formula is not run", w.log.map((e) => e.a).sort().join() === "a,d" && !left.length && [...said.failed].join() === "a,b,c");
    check("...and leaves nothing to read", !pool.has("a") && pool.has("d"));
  }
  {
    const formulas = names(5000, (k) => (k ? { reads: [`f${k - 1}`] } : {}));
    const w = world(formulas);
    const pool = poolOf(w, 8);
    const { job, said } = jobOf(formulas);
    await pool.run(job);
    check("a chain of 5,000 runs in its order, a handful at a time", said.answered.join() === job.order.join() && w.requests < 120 && w.sessions.length === 1, w.requests);
    const none = jobOf(formulas);
    none.said.failed.add("f0");
    const left = await pool.run(Object.assign(none.job, { order: job.order.slice(1) }));
    check("...and 5,000 in a row that can't run is no trouble", !left.length && !none.said.answered.length);
  }

  // --- a process that dies ----------------------------------------------------
  {
    const formulas = { ...names(6, () => ({ ms: 100, cost: 100 })), bomb: { ms: 100, cost: 900, kills: true } };
    // main is free only for a slow first formula, so the bomb goes to a helper
    formulas.first = { ms: 300, cost: 2000 };
    const w = world(formulas);
    const pool = poolOf(w, 3);
    const { job, said } = jobOf(formulas);
    const left = await pool.run(job);
    check("a helper that dies takes its own formula with it, and no other", said.lost.map((l) => l[0]).join() === "bomb" && !left.length && said.answered.length === 7 && w.sessions[0].alive,
      { lost: said.lost, left, answered: said.answered });
    pool.close();
  }
  {
    const formulas = { bomb: { ms: 60, cost: 900, kills: true }, ...names(5, () => ({ ms: 200, cost: 100 })) };
    const w = world(formulas);
    const pool = poolOf(w, 2);
    const { job, said } = jobOf(formulas);
    const left = await pool.run(job);
    check("main dying ends the pass, and what a helper was running finishes", said.lost.map((l) => l[0]).join() === "bomb"
      && said.answered.length + left.length === 5 && left.length >= 3, { lost: said.lost, answered: said.answered, left });
    pool.close();
  }
  {
    const formulas = names(4, () => ({ ms: 80, cost: 80 }));
    const w = world(formulas);
    let tried = 0;
    const pool = new Pool(w.session("main"), { max: 4, start: async () => { tried++; throw new Error("no more processes"); } });
    const { job, said } = jobOf(formulas);
    const left = await pool.run(job);
    check("a helper that will not start costs nothing: main does it all", said.answered.length === 4 && !left.length && !said.lost.length && tried <= 3, { tried, left });
  }
  {
    const formulas = names(4, () => ({ ms: 80, cost: 80 }));
    const w = world(formulas);
    const pool = poolOf(w, 4);
    const { job, said } = jobOf(formulas, { open: async () => { throw new Error("the sidecar holds a lock"); } });
    const left = await pool.run(job);
    check("a helper the sidecar won't load in is let go, and main does it all", said.answered.length === 4 && !left.length && !said.lost.length && w.sessions.slice(1).every((s) => !s.alive),
      { answered: said.answered, lost: said.lost, left });
  }

  // --- stopping ---------------------------------------------------------------
  {
    const formulas = names(10, () => ({ ms: 60, cost: 60 }));
    const w = world(formulas);
    const pool = poolOf(w, 2);
    let stop = false;
    const { job, said } = jobOf(formulas, { halted: () => stop });
    setTimeout(() => { stop = true; }, 150);
    const left = await pool.run(job);
    check("told to stop, it starts nothing more and says what it did not reach", left.length > 0 && left.length + said.answered.length === 10 && !said.lost.length && w.log.length === said.answered.length,
      { left: left.length, answered: said.answered.length });
    pool.close();
  }
  {
    const formulas = names(6, () => ({ ms: 40 }));
    const w = world(formulas);
    const pool = poolOf(w, 1);
    const a = jobOf(formulas, { order: ["f0", "f1", "f2"] }), b = jobOf(formulas, { order: ["f3", "f4", "f5"] });
    await Promise.all([pool.run(a.job), pool.run(b.job)]);
    check("two passes take turns", w.log.map((e) => e.a).join() === "f0,f1,f2,f3,f4,f5");
    const fresh = pool.fresh();
    await fresh;
    check("starting afresh forgets every result", !pool.has("f0") && w.sessions[0].has.size === 0);
  }
  {
    const formulas = names(4, () => ({ ms: 80, cost: 80 }));
    const w = world(formulas);
    const pool = poolOf(w, 3, { idleMs: 60 });
    await pool.run(jobOf(formulas).job);
    const during = pool.workers.length;
    await wait(150);
    check("helpers nobody needs are let go", during === 3 && pool.workers.length === 1 && w.sessions.slice(1).every((s) => !s.alive), during);
    pool.close();
  }

  await realRuntime();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.log("FAIL the test threw — " + (e && e.stack || e));
  process.exit(1);
});

// --- the runtime's half -------------------------------------------------------
async function realRuntime() {
  const interpreter = (process.platform === "win32" ? ["python"] : ["python3", "python"]).find((p) => {
    const probe = spawnSync(p, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8", timeout: 15000 });
    return probe.status === 0 && String(probe.stdout).trim() === "3";
  });
  if (!interpreter) return console.log("SKIP real runtime (no python on PATH)");
  const runtime = path.join(__dirname, "..", "src", "aot_runtime.py");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aot-pool-"));
  const aotFiles = path.join(dir, "aot.files");
  fs.mkdirSync(aotFiles);
  const side = path.join(aotFiles, "Pool.py");
  fs.writeFileSync(side, "class Model:\n    def __init__(self, n):\n        self.n = n\n    def score(self):\n        return self.n * 2\n\ndef count():\n    yield 1\n");
  const digest = require("crypto").createHash("sha256").update(fs.readFileSync(side)).digest("hex");
  const started = [];
  const start = async () => {
    const s = new python.Session(spawn, { python: interpreter, runtime, cwd: aotFiles, timeoutMs: 30000 }).start();
    started.push(s);
    await s.request({ op: "hello" }, 30000);
    await s.request({ op: "open", file: path.join(dir, "Pool.aot"), root: "Pool", aotFiles, sidecar: side, sidecarMtime: fs.statSync(side).mtimeMs, repo: dir, pyFiles: [side], approved: { [side]: digest }, tree: null, units: [] });
    return s;
  };
  try {
    const a = await start(), b = await start();
    const pandas = !!(await a.request({ op: "warm" }, 60000)).warmed.includes("pandas");
    const frame = { kind: "frame", header: ["Trip", "distance"], rows: [["x", "5 km"], ["y", "7 km"]] };
    const items = [
      { address: "@t@number", code: "7", refs: [] },
      { address: "@t@text", code: "'café ¦ ü'", refs: [] },
      { address: "@t@day", code: "date(2026, 12, 10)", refs: [] },
      { address: "@t@unit", code: "aot.quantity('5 km')", refs: [] },
      { address: "@t@model", code: "Model(21)", refs: [] },
      { address: "@t@table", code: "_aot_ref(0)", refs: [0] },
      { address: "@t@generator", code: "count()", refs: [] },
      { address: "@t@huge", code: "bytes(3_000_000)", refs: [] },
      { address: "@t@bad", code: "1/0", refs: [] },
    ].map((x) => Object.assign({ host: "value", share: true }, x));
    const heard = new Map();
    await a.request({ op: "evalBatch", targets: [frame], items }, undefined, (m) => heard.set(items[m.k].address, m));
    const sendable = ["@t@number", "@t@text", "@t@day", "@t@unit", "@t@model", "@t@table"];
    check("runtime: a result others read comes back packed", sendable.every((x) => heard.get(x).data), sendable.filter((x) => !heard.get(x).data));
    check("runtime: one that can't be packed, is too big, or failed does not", ["@t@generator", "@t@huge", "@t@bad"].every((x) => heard.get(x) && !heard.get(x).data));
    const put = await b.request({ op: "put", items: [...sendable.map((x) => ({ address: x, data: heard.get(x).data })), { address: "@t@junk", data: "bm9wZQ==" }] });
    check("runtime: what can't be unpacked is said, and the rest is there", put.failed.join() === "@t@junk", put.failed);
    const read = async (code, address) => {
      const r = await b.request({ op: "eval", address: "@t@r", code, targets: [{ kind: "object", address }], host: "value" }).then((x) => x.result, (e) => ({ error: e.message }));
      return r.text !== undefined ? String(r.text) : r.error || JSON.stringify(r);
    };
    check("runtime: a number, a text, a date and a unit read the same in another process", (await read("_aot_ref(0)+1", "@t@number")) === "8"
      && (await read("_aot_ref(0)", "@t@text")) === "café ¦ ü" && (await read("_aot_ref(0).year", "@t@day")) === "2026" && (await read("(_aot_ref(0)*2).value", "@t@unit")) === "10");
    check("runtime: so does an object of the sidecar's own class", (await read("_aot_ref(0).score()", "@t@model")) === "42", await read("_aot_ref(0).score()", "@t@model"));
    if (pandas) check("runtime: so does a table with units in it", (await read("_aot_ref(0).distance.sum().value", "@t@table")) === "12", await read("_aot_ref(0).distance.sum().value", "@t@table"));
    const column = { id: 1, kind: "column", name: "n", index: ["x", "y"], values: ["1", "2"] };
    const total = (address, targets) => {
      const out = [];
      return b.request({ op: "evalBatch", targets, items: [{ address, code: "_aot_ref(0).sum()", refs: [0], host: "value" }] }, undefined, (m) => out.push(m))
        .then(() => (out[0].result ? out[0].result.text : out[0].error));
    };
    const whole = await total("@t@c1", [column]), number = await total("@t@c2", [{ id: 1 }]);
    await b.request({ op: "clear" });
    const gone = await total("@t@c3", [{ id: 1 }]);
    check("runtime: a column comes whole once, and then as its number, until the pass is over", whole === "3" && number === "3" && /unknown reference/.test(gone), [whole, number, gone]);
    const slow = Array.from({ length: 5 }, (_, k) => ({ address: `@t@s${k}`, code: "__import__('time').sleep(0.06)", refs: [], host: "value" }));
    const got = [];
    const short = await a.request({ op: "evalBatch", targets: [], items: slow, budget: 100 }, undefined, (m) => got.push(m.k));
    check("runtime: what it has not begun when its time is up, it leaves", short.count === 2 && got.join() === "0,1", short);
  } finally {
    for (const s of started) s.kill("done");
    await wait(300);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the process lets go late */ }
  }
}
