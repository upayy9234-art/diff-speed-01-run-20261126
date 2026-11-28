// solve.js — a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns make.fun's own patch of input { old, new } as one JSON
// string: the header line "makefun-diff/1 old=N new=M hunks=H deleted=D
// inserted=I", then each hunk "@ os ol ns nl" and its lines prefixed
// "=", "-" or "+", with up to 3 kept lines of context around each run of
// changes and runs at most 6 kept lines apart sharing a hunk. A line that
// ends its text with no newline is written with one and followed by "%".
//
// The edit script is the one the rules name: the common prefix of lines is
// kept, then the common suffix of the lines left, and between them Myers's
// greedy search from the first lines — on each diagonal the path reaching
// furthest into the old text, a deletion winning over an insertion that
// reaches the same point, no move past either text's end, no edge diagonal
// pruned, every run of equal lines followed as far as it goes, and the
// first path to reach both ends is the script.
//
// Speed comes from representation, not from a different script: lines are
// interned to small integers by hashing their spans in place, the search
// runs banded on typed arrays inside a count-based bound on the edit
// distance (falling back to the full search when the bound is short),
// and the patch is assembled from parts.

/**
 * Line starts of a text cut after every "\n": starts[i] is where line i
 * begins and starts[count] is the text length, so line i is the span
 * [starts[i], starts[i + 1]) and a last bare line is kept too.
 */
function scanStarts(text) {
  const starts = [0];
  let at = 0;
  for (;;) {
    const nl = text.indexOf("\n", at);
    if (nl === -1) break;
    starts.push(nl + 1);
    at = nl + 1;
  }
  if (starts[starts.length - 1] !== text.length) starts.push(text.length);
  return Int32Array.from(starts);
}

/** FNV-1a over a span's code units, folded with its length. */
function hashSpan(text, start, end) {
  let h = 0x811c9dc5 ^ (end - start);
  for (let i = start; i < end; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}

/** Whether two spans hold the same code units. */
function spansEqual(textA, startA, textB, startB, len) {
  for (let i = 0; i < len; i++) {
    if (textA.charCodeAt(startA + i) !== textB.charCodeAt(startB + i)) return false;
  }
  return true;
}

/**
 * Intern both texts' lines to shared integer ids by hashing their spans
 * in place: no line string is allocated until the patch prints it.
 */
function internLines(oldText, oldStarts, newText, newStarts) {
  const oldCount = oldStarts.length - 1;
  const newCount = newStarts.length - 1;
  let cap = 1024;
  while (cap < (oldCount + newCount) * 4) cap <<= 1;
  const mask = cap - 1;
  const slotHash = new Int32Array(cap);
  const slotStart = new Int32Array(cap);
  const slotLen = new Int32Array(cap);
  const slotFromNew = new Uint8Array(cap);
  const slotId = new Int32Array(cap);
  const taken = new Uint8Array(cap);
  const oldIds = new Int32Array(oldCount);
  const newIds = new Int32Array(newCount);
  let nextId = 0;
  const intern = (text, starts, count, out, fromNew) => {
    for (let i = 0; i < count; i++) {
      const start = starts[i];
      const len = starts[i + 1] - start;
      const h = hashSpan(text, start, start + len);
      let slot = h & mask;
      for (;;) {
        if (!taken[slot]) {
          taken[slot] = 1;
          slotHash[slot] = h;
          slotStart[slot] = start;
          slotLen[slot] = len;
          slotFromNew[slot] = fromNew;
          slotId[slot] = nextId;
          out[i] = nextId;
          nextId++;
          break;
        }
        if (
          slotHash[slot] === h &&
          slotLen[slot] === len &&
          spansEqual(
            slotFromNew[slot] ? newText : oldText,
            slotStart[slot],
            text,
            start,
            len,
          )
        ) {
          out[i] = slotId[slot];
          break;
        }
        slot = (slot + 1) & mask;
      }
    }
  };
  intern(oldText, oldStarts, oldCount, oldIds, 0);
  intern(newText, newStarts, newCount, newIds, 1);
  return [oldIds, newIds, nextId];
}

/**
 * A lower bound on the edit distance from line counts alone: a common
 * subsequence keeps at most min(countA, countB) copies of each line, so
 * D >= sum |countA - countB|. The bound is cheap and close enough that
 * a search banded by a small multiple of it usually holds the whole
 * optimal path; when it does not, the search reports failure and the
 * caller reruns it unbanded, so the script is the same either way.
 */
function countBound(A, n, B, m, distinct) {
  const counts = new Int32Array(distinct);
  for (let i = 0; i < n; i++) counts[A[i]]++;
  for (let i = 0; i < m; i++) counts[B[i]]--;
  let bound = 0;
  for (let i = 0; i < distinct; i++) bound += counts[i] < 0 ? -counts[i] : counts[i];
  return bound;
}

/** The diagonal band at step d that can still finish within limit steps. */
function bandAt(d, limit, delta, n, m) {
  let lo = Math.max(-d, -m, delta - (limit - d));
  let hi = Math.min(d, n, delta + (limit - d));
  if ((lo - d) & 1) lo++;
  if ((hi - d) & 1) hi--;
  return [lo, hi];
}

/**
 * Myers's greedy search over A[0..n) and B[0..m) (integer line ids),
 * keeping only diagonals that can finish within `limit` steps. When
 * limit >= D every kept V value is the unbanded search's, so the
 * script is its own first path; when limit < D the search cannot
 * reach the end and returns null. Returns op codes in forward order:
 * 0 keep, 1 delete, 2 insert.
 */
function myersScript(A, n, B, m, limit) {
  const delta = n - m;
  const offset = m;
  const V = new Int32Array(n + m + 1).fill(-1);
  const trace = [];
  const traceLo = [];
  let D = -1;
  let touched = false;
  let prevLo = 0;
  let prevHi = 0;
  for (let d = 0; d <= limit; d++) {
    let lo = Math.max(-d, -m, delta - (limit - d));
    let hi = Math.min(d, n, delta + (limit - d));
    if ((lo - d) & 1) lo++;
    if ((hi - d) & 1) hi--;
    if (d === 0) {
      let x = 0;
      while (x < n && x < m && A[x] === B[x]) x++;
      V[offset] = x;
      if (x === n || x === m) touched = true;
      if (delta === 0 && x === n) D = 0;
    } else {
      const fast = !touched;
      for (let k = lo; k <= hi; k += 2) {
        let x;
        if (k > lo && k < hi) {
          // Interior: both predecessors lie in the previous band.
          const downX = V[offset + k + 1];
          const rightX = V[offset + k - 1];
          if (fast) {
            x = downX > rightX + 1 ? downX : rightX + 1;
          } else {
            const downOk = downX >= 0 && downX - (k + 1) < m;
            const rightOk = rightX >= 0 && rightX < n;
            if (downOk && rightOk) x = downX > rightX + 1 ? downX : rightX + 1;
            else if (downOk) x = downX;
            else if (rightOk) x = rightX + 1;
            else x = -1;
          }
        } else {
          const downExists = k + 1 <= prevHi;
          const rightExists = k - 1 >= prevLo;
          const downX = downExists ? V[offset + k + 1] : -1;
          const rightX = rightExists ? V[offset + k - 1] : -1;
          if (fast) {
            if (downExists && rightExists) x = downX > rightX + 1 ? downX : rightX + 1;
            else if (downExists) x = downX;
            else x = rightX + 1;
          } else {
            const downOk = downX >= 0 && downX - (k + 1) < m;
            const rightOk = rightX >= 0 && rightX < n;
            if (downOk && rightOk) x = downX > rightX + 1 ? downX : rightX + 1;
            else if (downOk) x = downX;
            else if (rightOk) x = rightX + 1;
            else x = -1;
          }
        }
        if (x >= 0) {
          let y = x - k;
          while (x < n && y < m && A[x] === B[y]) {
            x++;
            y++;
          }
          if (x === n || y === m) touched = true;
        }
        V[offset + k] = x;
      }
      if (d >= Math.abs(delta) && ((d - delta) & 1) === 0 && V[offset + delta] === n) {
        D = d;
      }
    }
    if (D >= 0) break;
    trace.push(V.slice(lo + offset, hi + offset + 1));
    traceLo.push(lo);
    prevLo = lo;
    prevHi = hi;
  }
  if (D < 0) return null;
  // Backtrack the recorded V windows, undoing the same choice the
  // search made at each step, so the script is its own first path.
  const rev = [];
  let x = n;
  let y = m;
  let k = delta;
  for (let d = D; d >= 1; d--) {
    const prev = trace[d - 1];
    const lo = traceLo[d - 1];
    const [, prevHi] = bandAt(d - 1, limit, delta, n, m);
    const at = (kk) => (kk >= lo && kk <= prevHi ? prev[kk - lo] : -1);
    const downX = at(k + 1);
    const rightX = at(k - 1);
    const downOk = downX >= 0 && downX - (k + 1) < m;
    const rightOk = rightX >= 0 && rightX < n;
    const down = downOk && (!rightOk || downX > rightX + 1);
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rev.push(0);
      x--;
      y--;
    }
    if (down) {
      rev.push(2);
      y--;
    } else {
      rev.push(1);
      x--;
    }
    k = prevK;
  }
  while (x > 0 && y > 0) {
    rev.push(0);
    x--;
    y--;
  }
  rev.reverse();
  return rev;
}

/** Append one patch line: its prefix, the line span, "%" when bare. */
function pushLine(parts, prefix, text, starts, i) {
  const start = starts[i];
  const end = starts[i + 1];
  parts.push(prefix, text.slice(start, end));
  if (text.charCodeAt(end - 1) !== 10) parts.push("\n%\n");
}

/**
 * Build the patch from the full op stream (prefix keeps, the middle
 * script, suffix keeps): group changes into runs, runs into hunks with
 * 3 lines of context, deletions before insertions in each run.
 */
function buildPatch(oldText, oldStarts, newText, newStarts, prefix, middle, suffix) {
  const N = oldStarts.length - 1;
  const M = newStarts.length - 1;
  // Segments: kept runs {eq} and change runs {del, ins} with line starts.
  const segs = [];
  let oi = 0;
  let ni = 0;
  let deleted = 0;
  let inserted = 0;
  const addEq = (count) => {
    if (count === 0) return;
    const last = segs[segs.length - 1];
    if (last && last.eq !== undefined) last.eq += count;
    else segs.push({ eq: count });
    oi += count;
    ni += count;
  };
  addEq(prefix);
  let i = 0;
  while (i < middle.length) {
    if (middle[i] === 0) {
      let count = 0;
      while (i < middle.length && middle[i] === 0) {
        count++;
        i++;
      }
      addEq(count);
    } else {
      const seg = { delStart: oi, del: 0, insStart: ni, ins: 0 };
      while (i < middle.length && middle[i] !== 0) {
        if (middle[i] === 1) {
          seg.del++;
          oi++;
        } else {
          seg.ins++;
          ni++;
        }
        i++;
      }
      deleted += seg.del;
      inserted += seg.ins;
      segs.push(seg);
    }
  }
  addEq(suffix);
  // Group change segments into hunks: a kept gap of at most 6 joins runs.
  const parts = [];
  let hunks = 0;
  let s = 0;
  while (s < segs.length) {
    if (segs[s].eq !== undefined) {
      s++;
      continue;
    }
    let e = s;
    while (
      e + 2 < segs.length &&
      segs[e + 1].eq !== undefined &&
      segs[e + 1].eq <= 6 &&
      segs[e + 2].eq === undefined
    ) {
      e += 2;
    }
    const first = segs[s];
    const last = segs[e];
    const eqBefore = s > 0 ? segs[s - 1].eq : 0;
    const eqAfter = e + 1 < segs.length ? segs[e + 1].eq : 0;
    const lead = Math.min(3, eqBefore);
    const trail = Math.min(3, eqAfter);
    const oldBefore = first.delStart - lead;
    const newBefore = first.insStart - lead;
    const ol = last.delStart + last.del + trail - oldBefore;
    const nl = last.insStart + last.ins + trail - newBefore;
    hunks++;
    parts.push(`@ ${oldBefore + 1} ${ol} ${newBefore + 1} ${nl}\n`);
    for (let t = 0; t < lead; t++) pushLine(parts, "=", oldText, oldStarts, oldBefore + t);
    for (let g = s; g <= e; g++) {
      const seg = segs[g];
      if (seg.eq !== undefined) {
        const gapOld = segs[g - 1].delStart + segs[g - 1].del;
        for (let t = 0; t < seg.eq; t++) pushLine(parts, "=", oldText, oldStarts, gapOld + t);
      } else {
        for (let t = 0; t < seg.del; t++) pushLine(parts, "-", oldText, oldStarts, seg.delStart + t);
        for (let t = 0; t < seg.ins; t++) pushLine(parts, "+", newText, newStarts, seg.insStart + t);
      }
    }
    const trailOld = last.delStart + last.del;
    for (let t = 0; t < trail; t++) pushLine(parts, "=", oldText, oldStarts, trailOld + t);
    s = e + 1;
  }
  const header = `makefun-diff/1 old=${N} new=${M} hunks=${hunks} deleted=${deleted} inserted=${inserted}\n`;
  return header + parts.join("");
}

/** make.fun's own patch of { old, new }, as one string. */
export function run(input) {
  const oldText = input.old;
  const newText = input.new;
  const oldStarts = scanStarts(oldText);
  const newStarts = scanStarts(newText);
  const N = oldStarts.length - 1;
  const M = newStarts.length - 1;
  if (oldText === newText) {
    return `makefun-diff/1 old=${N} new=${M} hunks=0 deleted=0 inserted=0\n`;
  }
  const [oldIds, newIds, distinct] = internLines(oldText, oldStarts, newText, newStarts);
  let prefix = 0;
  const minLen = Math.min(N, M);
  while (prefix < minLen && oldIds[prefix] === newIds[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldIds[N - 1 - suffix] === newIds[M - 1 - suffix]
  ) {
    suffix++;
  }
  const n = N - prefix - suffix;
  const m = M - prefix - suffix;
  let middle;
  if (n === 0 && m === 0) {
    return `makefun-diff/1 old=${N} new=${M} hunks=0 deleted=0 inserted=0\n`;
  } else if (n === 0) {
    middle = new Array(m).fill(2);
  } else if (m === 0) {
    middle = new Array(n).fill(1);
  } else {
    const A = oldIds.subarray(prefix, prefix + n);
    const B = newIds.subarray(prefix, prefix + m);
    const bound = countBound(A, n, B, m, distinct);
    middle =
      myersScript(A, n, B, m, Math.ceil(bound * 1.78) + 8) ??
      myersScript(A, n, B, m, Math.ceil(bound * 2.3) + 16) ??
      myersScript(A, n, B, m, n + m);
  }
  return buildPatch(oldText, oldStarts, newText, newStarts, prefix, middle, suffix);
}
