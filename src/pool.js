// Several formulas at once.
//
// One Python process calculates one formula at a time, so a file whose formulas
// take a while used to take as long as all of them together. Here a pass over a
// file is shared out among several processes: a formula starts as soon as
// everything it reads is there, in whichever process is free. A file of quick
// formulas never needs a second process, and never starts one.
//
//   main      the document's own session, the first to be given work and the one
//             that keeps every result. When it dies the pass ends.
//   helpers   sessions started while a pass is slow. One that dies takes only the
//             formula it was running with it.
//
// What a formula reads of another's live result has to be where it runs. A result
// that others read comes back packed (aot_runtime.py, _packed), is kept here, and
// is put into a process before a formula that reads it. One that can't be packed
// (a generator, a huge table) stays where it was made, and so do the formulas
// that read it.
//
// Pure: no vscode, no processes of its own. A session is python.js's Session, or
// anything with `alive`, `request` and `kill`.

const CHUNK = 512;        // the most formulas a process is handed at once
const CHUNK_MS = 100;     // how long it keeps them: what it has not begun comes back
const SLOW_MS = 50;       // a formula that took this long last time goes alone
const HELPER_MS = 350;    // what starting a helper costs, pandas and all, so the work
                          // that has to be waiting for each one
const GROW_MS = 350;      // or how long one formula holds the rest up before one starts
const TICK_MS = 50;       // how often that is looked at
const KEEP = 64e6;        // the characters of packed results kept for one document
const HELPER_IDLE_MS = 60000; // how long helpers stay once nothing needs them

// Addresses, the one to run first on top.
function heap(before) {
  const a = [];
  const swap = (i, j) => { [a[i], a[j]] = [a[j], a[i]]; };
  return {
    get size() { return a.length; },
    items: a,
    peek: () => a[0],
    push(x) {
      let i = a.push(x) - 1;
      while (i > 0 && before(a[i], a[(i - 1) >> 1])) { swap(i, (i - 1) >> 1); i = (i - 1) >> 1; }
    },
    pop() {
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          let least = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && before(a[c], a[least])) least = c;
          if (least === i) break;
          swap(i, least);
          i = least;
        }
      }
      return top;
    },
  };
}

class Pool {
  // options: { max     the most processes, main among them
  //            start   (job) => a promise of another session, ready for a pass
  //            idleMs, timings   (for the tests) }
  constructor(session, options) {
    const o = options || {};
    this.max = Math.max(1, Math.floor(o.max) || 1);
    this.start = o.start || null;
    this.idleMs = o.idleMs || HELPER_IDLE_MS;
    this.timings = Object.assign({ grow: GROW_MS, helper: HELPER_MS, tick: TICK_MS }, o.timings);
    this.main = this.worker(session);
    this.workers = [this.main];
    this.kept = new Map(); // address -> { stamp, data }: the newest result of each formula
    this.stamp = 0;
    this.bytes = 0;
    this.starting = 0;
    this.ids = 0;          // the number the next table sent gets
    this.turn = Promise.resolve();
    this.wake = null;      // what a helper that is ready tells
    this.idle = null;
    this.closed = false;
  }

  // `holds`: address -> the stamp of the result this process has. `sent`: the
  // tables it has been sent this pass.
  worker(session) {
    return { session, holds: new Map(), sent: new Set(), busy: false, job: null, size: 1 };
  }

  // Whether main can read a formula's result: it has it, or it can be put there.
  has(address) {
    const k = this.kept.get(address);
    return !!k && (!!k.data || this.main.holds.get(address) === k.stamp);
  }

  // Whether a process can.
  reads(w, address) {
    const k = this.kept.get(address);
    return !k || !!k.data || w.holds.get(address) === k.stamp;
  }

  keep(w, address, data) {
    this.drop(address);
    const packed = data && this.bytes + data.length <= KEEP ? data : null;
    if (packed) this.bytes += packed.length;
    this.kept.set(address, { stamp: ++this.stamp, data: packed });
    w.holds.set(address, this.stamp);
  }

  drop(address) {
    const k = this.kept.get(address);
    if (k && k.data) this.bytes -= k.data.length;
    this.kept.delete(address);
  }

  // Start afresh: nothing computed so far stands, in main or anywhere else.
  // Waits its turn, as a pass does.
  fresh() {
    const mine = this.turn.then(async () => {
      await this.main.session.request({ op: "reset" });
      this.kept.clear();
      this.bytes = 0;
      this.main.holds.clear();
      this.dismiss();
    });
    this.turn = mine.then(() => {}, () => {});
    return mine;
  }

  // Nothing is under way: the helpers stay a while, in case something is soon.
  rest() {
    clearTimeout(this.idle);
    if (this.workers.length < 2) return;
    this.idle = setTimeout(() => this.dismiss(), this.idleMs);
    if (this.idle.unref) this.idle.unref();
  }

  // The helpers go, main stays.
  dismiss() {
    clearTimeout(this.idle);
    const helpers = this.workers.filter((w) => w !== this.main);
    this.workers = [this.main];
    for (const w of helpers) w.session.kill("stopped");
  }

  close() {
    this.closed = true;
    this.dismiss();
  }

  // Something every process is told.
  tell(msg) {
    return Promise.all(this.workers.filter((w) => w.session.alive).map((w) => w.session.request(msg).catch(() => {})));
  }

  // Put the results of these formulas into a process that has not got them.
  // Answers false when one could not be unpacked there: it is then read only
  // where it was made.
  async carry(w, addresses) {
    const items = [];
    const stamps = new Map();
    for (const a of new Set(addresses)) {
      const k = this.kept.get(a);
      if (!k || !k.data || w.holds.get(a) === k.stamp) continue;
      items.push({ address: a, data: k.data });
      stamps.set(a, k);
    }
    if (!items.length) return true;
    const r = await w.session.request({ op: "put", items });
    const failed = new Set(r.failed || []);
    for (const [a, k] of stamps) {
      if (!failed.has(a)) w.holds.set(a, k.stamp);
      else if (k.data) {
        this.bytes -= k.data.length;
        k.data = null;
      }
    }
    return !failed.size;
  }

  // The formulas main has to work out again before it can read these: results
  // that are in no process any more, or only in one that can't send them.
  redo(job, addresses, out = [], seen = new Set()) {
    for (const a of addresses) {
      if (seen.has(a) || this.reads(this.main, a)) continue;
      seen.add(a);
      this.redo(job, job.depsOf(a), out, seen);
      out.push(a);
    }
    return out;
  }

  // Bring what these formulas computed to main, for what reads it there.
  async bring(job, addresses) {
    const again = this.redo(job, addresses);
    await this.carry(this.main, [...addresses, ...again.flatMap((a) => job.depsOf(a))]);
    if (!again.length) return;
    const { targets, items, sent } = job.batch(again);
    if (!items.length) return;
    await this.main.session.request({ op: "evalBatch", targets, items }, undefined, (msg) => {
      if (msg.ok !== false) this.keep(this.main, sent[msg.k], null);
    });
  }

  // Run the formulas of `job`, as many at once as there are processes for:
  //   order             the addresses, what a formula reads before it
  //   depsOf(a)         the addresses a formula reads
  //   cost(a)           how long it took last time, in ms, where that is known
  //   shared(a)         whether anything reads its result
  //   batch(addresses)  { targets, items, sent }: what the runtime is asked for, and
  //                     which of the addresses that is. One left out is settled.
  //   open(session)     makes a helper ready for this pass
  //   began(a), answered(a, msg), lost(a, message)
  //   halted()          true when nothing more is to start
  // Answers the addresses that were not reached. One pass goes at a time.
  run(job) {
    const mine = this.turn.then(() => this.pass(job));
    this.turn = mine.then(() => {}, () => {});
    return mine;
  }

  pass(job) {
    clearTimeout(this.idle);
    const left = new Set(job.order);  // not answered yet
    const flying = new Set();         // handed to a process
    const unmet = new Map();          // address -> how many it reads are not answered yet
    const readers = new Map();
    const place = new Map(job.order.map((a, k) => [a, k]));
    const costs = new Map(job.order.map((a) => [a, job.cost(a)]));
    const cost = (a) => costs.get(a) || 0;
    // a table or a column, which may be long, goes to a process once a pass
    const numbers = new Map();
    const shipped = (w, t) => {
      if (t.kind !== "frame" && t.kind !== "column") return t;
      if (!numbers.has(t)) numbers.set(t, ++this.ids);
      const id = numbers.get(t);
      if (w.sent.has(id)) return { id };
      w.sent.add(id);
      return Object.assign({ id }, t);
    };
    for (const a of job.order) {
      let n = 0;
      for (const d of job.depsOf(a)) {
        if (d === a || !left.has(d)) continue;
        n++;
        if (!readers.has(d)) readers.set(d, []);
        readers.get(d).push(a);
      }
      unmet.set(a, n);
    }
    // what is behind a formula, itself included: the longest way goes first, so
    // the last thing to finish is begun as early as it can be
    const rank = new Map();
    for (let k = job.order.length - 1; k >= 0; k--) {
      const a = job.order[k];
      let most = 0;
      for (const r of readers.get(a) || []) most = Math.max(most, rank.get(r) || 0);
      rank.set(a, cost(a) + most);
    }
    const before = (a, b) => rank.get(a) - rank.get(b) > 0 || (rank.get(a) === rank.get(b) && place.get(a) < place.get(b));
    const open = heap(before);       // ready, for any process
    const own = new Map();           // ready, for the one process that can read what they read
    const { grow: growMs, helper: helperMs, tick } = this.timings;

    return new Promise((resolve) => {
      let busy = 0;
      let over = false;
      let refused = false;    // a helper would not start: no more are tried
      let step = 1;
      let heardAt = Date.now();
      let each = 0;           // what a formula took of late, in ms
      let settled = false;
      for (const w of this.workers) { w.size = 1; w.job = null; }
      this.main.job = job;    // whoever runs a pass has made main ready for it

      const settle = () => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        this.wake = null;
        for (const w of this.workers) {
          w.job = null;
          if (w.sent.size && w.session.alive) w.session.request({ op: "clear" }).catch(() => {});
          w.sent.clear();
        }
        this.rest();
        resolve([...left]);
      };

      // A formula with everything it reads there joins the line it belongs in.
      const ready = (a) => {
        let able = null; // the processes that can read it all; null for every one
        for (const d of job.depsOf(a)) {
          const k = this.kept.get(d);
          if (!k || k.data) continue;
          able = (able || this.workers).filter((w) => w.holds.get(d) === k.stamp);
        }
        if (!able) return open.push(a);
        const w = able[0] || this.main;
        if (!own.has(w)) own.set(w, heap(before));
        own.get(w).push(a);
      };
      const requeue = (a) => {
        flying.delete(a);
        if (left.has(a) && unmet.get(a) === 0) ready(a);
      };
      const finish = (a) => {
        if (!left.delete(a)) return;
        flying.delete(a);
        for (const r of readers.get(a) || []) {
          unmet.set(r, unmet.get(r) - 1);
          if (unmet.get(r) === 0 && left.has(r) && !flying.has(r)) ready(r);
        }
        pump();
      };
      // A process is gone, or no use: what only it could read is read elsewhere.
      const retire = (w) => {
        this.workers = this.workers.filter((x) => x !== w);
        w.session.kill("stopped");
        const orphans = own.get(w);
        own.delete(w);
        if (orphans) orphans.items.forEach(ready);
      };

      // What one process is handed: a slow formula alone, or a run of quick ones,
      // those that read only each other among them.
      const take = (w) => {
        const chunk = [], follow = [];
        const met = new Map();
        const mine = own.get(w);
        while (chunk.length < w.size) {
          const line = mine && mine.size && (!open.size || before(mine.peek(), open.peek())) ? mine : open.size ? open : null;
          const a = line ? line.peek() : follow[0];
          if (a === undefined) break;
          const slow = cost(a) >= SLOW_MS;
          if (slow && chunk.length) break;
          if (line) line.pop();
          else follow.shift();
          chunk.push(a);
          flying.add(a);
          if (slow) break;
          for (const r of readers.get(a) || []) {
            met.set(r, (met.get(r) || 0) + 1);
            if (met.get(r) === unmet.get(r) && cost(r) < SLOW_MS && job.depsOf(r).every((d) => this.reads(w, d))) follow.push(r);
          }
        }
        return chunk;
      };

      const give = async (w) => {
        const chunk = take(w);
        if (!chunk.length) return;
        busy++;
        w.busy = true;
        const heard = new Set();
        let sent = null;
        let again = [];
        try {
          await null; // off the caller's stack: a long line of failures is no deep recursion
          if (w.job !== job) {
            await job.open(w.session);
            w.job = job;
          }
          const inChunk = new Set(chunk);
          const reads = chunk.flatMap((a) => job.depsOf(a).filter((d) => !inChunk.has(d)));
          if (w === this.main) again = this.redo(job, reads);
          const first = new Set(again);
          if (!(await this.carry(w, [...reads, ...again.flatMap((a) => job.depsOf(a))].filter((d) => !first.has(d))))) return;
          const batch = job.batch([...again, ...chunk]);
          const going = new Set(batch.sent);
          for (const a of chunk) if (!going.has(a)) finish(a);
          if (!batch.items.length) return;
          sent = batch.sent;
          sent.forEach((a, k) => { if (job.shared(a)) batch.items[k].share = true; });
          const at = heardAt = Date.now();
          if (!first.has(sent[0])) job.began(sent[0]);
          await w.session.request({ op: "evalBatch", targets: batch.targets.map((t) => shipped(w, t)), items: batch.items, budget: CHUNK_MS }, undefined, (msg) => {
            const a = sent[msg.k];
            heard.add(a);
            heardAt = Date.now();
            if (msg.ok === false) this.drop(a);
            else this.keep(w, a, msg.data);
            const next = sent[msg.k + 1];
            if (next !== undefined && !first.has(next)) job.began(next);
            if (first.has(a)) return;
            job.answered(a, msg);
            finish(a);
          });
          const took = Date.now() - at;
          each = took / (heard.size || 1);
          if (heard.size < sent.length) w.size = Math.max(1, heard.size);
          else if (took < CHUNK_MS / 2) w.size = Math.min(CHUNK, w.size * 2);
        } catch (e) {
          // the process died under a formula (a timeout, a crash), and the rest of
          // what it held goes to another; or it never got as far as running one
          const current = sent ? sent.find((a) => !heard.has(a)) : w === this.main ? chunk[0] : undefined;
          if (w !== this.main) {
            if (!sent) refused = true;
            retire(w);
          } else if (!w.session.alive) over = true;
          if (current !== undefined && left.has(current)) {
            this.drop(current);
            job.lost(current, e.message);
            finish(current);
          }
        } finally {
          chunk.forEach((a) => { if (left.has(a)) requeue(a); });
          w.busy = false;
          busy--;
          pump();
        }
      };

      const pump = () => {
        if (settled) return;
        if (!this.main.session.alive || job.halted()) over = true;
        if (!over) {
          for (const w of this.workers.slice()) {
            if (w.busy) continue;
            if (w.session.alive) give(w);
            else retire(w);
          }
        }
        if (!busy && (over || !left.size || !this.starting)) settle();
      };

      // More hands: one for each share of the waiting work that is worth starting a
      // process for. How much work there is goes by how long each formula took last
      // time, or else by what the last few have taken; and where one is holding up
      // the rest there is no telling, so it is one, then two, then four.
      const growIfWorth = () => {
        if (over || refused || this.closed || !this.start || !open.size) return;
        const room = this.max - this.workers.length - this.starting;
        if (room <= 0 || this.workers.some((w) => !w.busy)) return;
        const guess = each < 1 ? 0 : each;
        const work = open.items.reduce((ms, a) => ms + (costs.get(a) === undefined ? guess : cost(a)), 0);
        let want = Math.floor(work / helperMs) - this.starting;
        if (want <= 0) {
          if (Date.now() - heardAt < growMs) return;
          want = step;
          step *= 2;
        }
        for (let n = Math.min(want, room, open.size); n > 0; n--) {
          this.starting++;
          Promise.resolve().then(() => this.start(job)).then((session) => {
            this.starting--;
            if (this.closed) return void session.kill("stopped");
            this.workers.push(this.worker(session));
            if (!this.wake) this.rest();
          }, () => {
            this.starting--;
            refused = true;
          }).then(() => { if (this.wake) this.wake(); });
        }
      };

      const timer = setInterval(growIfWorth, tick);
      if (timer.unref) timer.unref();
      this.wake = pump;
      for (const a of job.order) if (unmet.get(a) === 0) ready(a);
      pump();
      growIfWorth();
    });
  }
}

module.exports = { Pool, CHUNK, CHUNK_MS, SLOW_MS };
