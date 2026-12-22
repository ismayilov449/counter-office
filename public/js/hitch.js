// Hitch recorder: every frame that comes over 70 ms late is written down with where the time went (our code by
// section, drawing, network messages, or none of ours: garbage collection, the GPU, the browser), and so is every
// gap of over 200 ms between snapshots (Wi-Fi: the other players stop). The list goes to the server every 10 s,
// which keeps it in data/hitches.jsonl, so a freeze on a friend's laptop can be read after the game.
const HITCH_MS = 70, SNAP_GAP_MS = 200, MAX_KEEP = 60;
const marks = [];
let frameAt = 0;
let msg = { ms: 0, n: 0, max: 0, maxT: '' };
let lastSnap = 0, longMs = 0, heapAt = 0;
const pending = [];
const heap = () => performance.memory?.usedJSHeapSize || 0;
try {
  new PerformanceObserver(l => { for (const e of l.getEntries()) longMs += e.duration; }).observe({ type: 'longtask', buffered: false });
} catch { /* no long-task timing here: fine */ }
const push = e => { if (pending.length < MAX_KEEP) pending.push(e); };

// At the start of a frame: was the time since the last one a hitch? `ctx` says what was going on.
export function frameStart(now, ctx) {
  const gap = now - frameAt;
  if (frameAt && gap > HITCH_MS) {
    const parts = {};
    let work = 0;
    for (let i = 2; i < marks.length; i += 2) {
      const ms = marks[i + 1] - marks[i - 1];
      work += ms;
      if (ms >= 3) parts[marks[i]] = Math.round(ms);
    }
    const h = heap();
    push({
      k: 'frame', at: Math.round(now), gap: Math.round(gap), work: Math.round(work), parts,
      msg: Math.round(msg.ms), msgN: msg.n, msgMax: msg.maxT && `${msg.maxT} ${Math.round(msg.max)}`,
      other: Math.round(gap - work - msg.ms), long: Math.round(longMs),
      heapMB: h && heapAt ? Math.round((h - heapAt) / 1e5) / 10 : null, ...ctx(),
    });
  }
  frameAt = now;
  heapAt = heap();
  msg = { ms: 0, n: 0, max: 0, maxT: '' };
  longMs = 0;
  marks.length = 0;
  marks.push('start', now);
}

// After each part of the frame (the name of the part just done).
export function mark(name) { marks.push(name, performance.now()); }

// Every message from the server: its type and how long it took to parse and handle.
export function onMessage(t, ms, now) {
  msg.ms += ms; msg.n++;
  if (ms > msg.max) { msg.max = ms; msg.maxT = t; }
  if (t !== 's') return;
  if (lastSnap && now - lastSnap > SNAP_GAP_MS) push({ k: 'net', at: Math.round(now), gap: Math.round(now - lastSnap) });
  lastSnap = now;
}

// The list so far (emptied), or null.
export function take() { return pending.length ? pending.splice(0) : null; }
