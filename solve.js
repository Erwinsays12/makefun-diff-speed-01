// Fast drop-in for makefun-diff 1.0.0 (MIT, make.fun's own reference program).
//
// run(input) returns exactly what makefun-diff 1.0.0's diffPatch returns for
// { old, new }: make.fun's own patch of the two texts, as one string. The
// rule, per the reference's header: lines are cut after every "\n" (a "\r" is
// part of its line; a last line with no "\n" is a line too); the common prefix
// of lines is kept, then the common suffix of the lines left; between them
// Myers's greedy search from the first lines, keeping on each diagonal the
// path reaching furthest into the old text, taking the deletion when a
// deletion and an insertion reach the same point, never moving past either
// text's end, pruning no edge diagonal, and following every run of equal
// lines as far as it goes; the first path to reach both ends is the script.
// The patch is then rendered with 3 kept lines of context around each change
// run, runs at most 6 kept lines apart sharing a hunk, and a line that ends
// its text with no newline written with one and followed by a line "%".
//
// Speed: the reference keeps a persistent linked list of edit components per
// diagonal (one fresh object per diagonal per depth, plus one per snake), so
// its cost is dominated by allocation. This module instead stores, for every
// depth d, the furthest old-line count reached on each diagonal in a flat
// Int32Array row (the classic V-array form of the same greedy search, with
// the same tie-break and the same end guards), and rebuilds the one edit
// script afterwards by walking those rows back down. Line equality is by
// interned integer ids, so the inner snake loop is integer compares.
//
// Nothing here is copied from the reference: the search is re-derived from
// the rule in its header, and the renderer follows the same patch format.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

// A diagonal whose path is dead (no edit from it stays inside both texts).
// Stored x values are counts of old lines consumed, 0..n, so any value >= n+1
// can only be this sentinel; the end guards below then fail for it exactly
// as they do for an absent path, which lets the hot loop skip a separate
// validity test.
const DEAD = 0x3fffffff;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}

function diffPatch(oldText, newText) {
  // Tokenize without building suffixed line strings: split('\n') gives the
  // line bodies; every line but possibly the last ends with '\n'.
  const oldParts = oldText.split('\n');
  const newParts = newText.split('\n');
  const oldLast = oldParts.length - 1;
  const newLast = newParts.length - 1;
  const oldBare = oldParts[oldLast] !== '';
  const newBare = newParts[newLast] !== '';
  const n = oldBare ? oldParts.length : oldLast;
  const m = newBare ? newParts.length : newLast;

  // Intern line bodies to integer ids. A bare last line (no trailing '\n')
  // is a different line from the same body with '\n', so bare lines get
  // their ids from a second map sharing the same counter; a bare line in
  // the old text and the same bare line in the new text share one id.
  const ids = new Map();
  const bareIds = new Map();
  let nextId = 0;
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const bare = oldBare && i === n - 1;
    const map = bare ? bareIds : ids;
    const key = oldParts[i];
    let id = map.get(key);
    if (id === undefined) { id = nextId++; map.set(key, id); }
    a[i] = id;
  }
  const b = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    const bare = newBare && j === m - 1;
    const map = bare ? bareIds : ids;
    const key = newParts[j];
    let id = map.get(key);
    if (id === undefined) { id = nextId++; map.set(key, id); }
    b[j] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (n2 > 0 || m2 > 0) runs.push(...myersRuns(a.subarray(prefix, prefix + n2), b.subarray(prefix, prefix + m2), n2, m2));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (run.kind === KEEP) {
      o += run.count;
      p += run.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (run.kind === DELETE) {
      c.dels += run.count;
      o += run.count;
      deleted += run.count;
    } else {
      c.ins += run.count;
      p += run.count;
      inserted += run.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const oldBareAt = oldBare ? n - 1 : -1;
  const newBareAt = newBare ? m - 1 : -1;
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - CONTEXT > 0 ? first.o - CONTEXT : 0;
    const newStart = first.p - (first.o - oldStart);
    const after = n - (last.o + last.dels) < CONTEXT ? n - (last.o + last.dels) : CONTEXT;
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) {
        if (at === oldBareAt) out.push('=', oldParts[at], '\n%\n');
        else out.push('=', oldParts[at], '\n');
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        if (idx === oldBareAt) out.push('-', oldParts[idx], '\n%\n');
        else out.push('-', oldParts[idx], '\n');
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        if (idx === newBareAt) out.push('+', newParts[idx], '\n%\n');
        else out.push('+', newParts[idx], '\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      if (at === oldBareAt) out.push('=', oldParts[at], '\n%\n');
      else out.push('=', oldParts[at], '\n');
    }
  }
  return out.join('');
}

// The runs of the edit script of a[base .. base+n2) into b[base .. base+m2):
// [{ kind, count }], in order, by the header's rule.
//
// Forward pass: rows[d] is an Int32Array of length 2d+1; rows[d][k+d] is the
// furthest count of old lines any path of d edits reaches on diagonal k
// (x - y = k), after following every run of equal lines as far as it goes,
// or DEAD when no path of d edits reaches that diagonal inside both texts.
// One small array per row keeps the hot loop's loads on two stable typed
// arrays (a single flat store measured slower: the growth closure keeps the
// compiler from pinning the array). A path's next point is one old line
// past the (d-1)-point on diagonal k-1 (a deletion) or one new line past the
// (d-1)-point on diagonal k+1 (an insertion), whichever lies further into
// the old text, and the deletion when both reach the same point; a move past
// the end of either text is no candidate. (In counts: the deletion reaches
// vDown + 1 where vDown is the (d-1)-point on k-1, the insertion reaches
// vUp where vUp is the (d-1)-point on k+1; the reference's
// byDeletion/byInsertion are vDown and vUp - 1, so the deletion wins exactly
// when vDown >= vUp - 1. A deletion is possible only while vDown < n2, an
// insertion only while vUp - k <= m2, which are the reference's end guards
// in counts.)
//
// Backtrack: from the first depth D whose target diagonal (n2 - m2) reaches
// both ends, walk the rows back down; at each depth the same rule names the
// edit that was taken, the landing point after it, and the snake from there
// to the recorded point, so the rebuilt script is the search's own.
function myersRuns(a, b, n2, m2) {
  const rows = [];
  let x = 0;
  let y = 0;
  while (x < n2 && y < m2 && a[x] === b[y]) { x++; y++; }
  const row0 = new Int32Array(1);
  row0[0] = x;
  rows.push(row0);
  let D = 0;
  if (x !== n2 || y !== m2) {
    const targetK = n2 - m2;
    let found = false;
    outer:
    for (let d = 1; d <= n2 + m2; d++) {
      const row = new Int32Array(2 * d + 1);
      const prev = rows[d - 1];
      for (let k = -d, j = 0; k <= d; k += 2, j += 2) {
        const vDown = j > 0 ? prev[j - 2] : DEAD;
        const vUp = j < 2 * d ? prev[j] : DEAD;
        const canRemove = vDown < n2;
        const canAdd = vUp - k <= m2;
        if (!canRemove && !canAdd) { row[j] = DEAD; continue; }
        let xx = canRemove && (!canAdd || vDown >= vUp - 1) ? vDown + 1 : vUp;
        let yy = xx - k;
        while (xx < n2 && yy < m2 && a[xx] === b[yy]) { xx++; yy++; }
        row[j] = xx;
        if (k === targetK && xx === n2) { D = d; found = true; rows.push(row); break outer; }
      }
      rows.push(row);
    }
    if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');
  }

  // Backtrack: collect [kind, count] segments in reverse, then reverse them.
  const rev = [];
  let cx = n2;
  let ck = n2 - m2;
  for (let d = D; d >= 1; d--) {
    const prev = rows[d - 1];
    const j = ck + d;
    const vDown = j > 0 ? prev[j - 2] : DEAD;
    const vUp = j < 2 * d ? prev[j] : DEAD;
    const canRemove = vDown < n2;
    const canAdd = vUp - ck <= m2;
    const isDel = canRemove && (!canAdd || vDown >= vUp - 1);
    let px;
    let x0;
    if (isDel) {
      px = vDown;
      x0 = vDown + 1;
    } else {
      px = vUp;
      x0 = vUp;
    }
    // Walking back from the end, the snake of this depth comes first, then
    // the edit that led into it, then the path of the depth below.
    const snake = cx - x0;
    if (snake > 0) { rev.push(KEEP, snake); }
    rev.push(isDel ? DELETE : INSERT, 1);
    cx = px;
    ck = isDel ? ck - 1 : ck + 1;
  }
  if (cx > 0) { rev.push(KEEP, cx); }

  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}
