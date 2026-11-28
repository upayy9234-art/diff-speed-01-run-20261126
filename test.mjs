// test.mjs — local checks for solve.js: every patch must rebuild the new
// text from the old, carry true header counts, keep hunks within the
// 3-line context / 6-line join rule, list deletions before insertions in
// each run, and be deterministic. Run: node test.mjs

import { run } from "./solve.js";

function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    if (nl === -1) break;
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

function checkPatch(oldText, newText, patch) {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const fail = (why) => {
    throw new Error(`${why}\nold=${JSON.stringify(oldText.slice(0, 200))}\nnew=${JSON.stringify(newText.slice(0, 200))}\npatch=${JSON.stringify(patch.slice(0, 400))}`);
  };
  if (!patch.endsWith("\n")) fail("patch does not end with a newline");
  const plines = splitLines(patch);
  const head = /^makefun-diff\/1 old=(\d+) new=(\d+) hunks=(\d+) deleted=(\d+) inserted=(\d+)\n$/.exec(plines[0]);
  if (!head) fail("bad header");
  const [, hOld, hNew, hHunks, hDel, hIns] = head.map(Number);
  if (hOld !== oldLines.length || hNew !== newLines.length) fail("header line counts wrong");
  if (oldText === newText) {
    if (plines.length !== 1 || hHunks !== 0 || hDel !== 0 || hIns !== 0) fail("identical texts must be the header alone");
    return;
  }
  const hunks = [];
  let cur = null;
  for (let i = 1; i < plines.length; i++) {
    const pl = plines[i];
    if (pl.startsWith("@ ")) {
      const m = /^@ (\d+) (\d+) (\d+) (\d+)\n$/.exec(pl);
      if (!m) fail("bad hunk header");
      cur = { os: +m[1], ol: +m[2], ns: +m[3], nl: +m[4], items: [] };
      hunks.push(cur);
    } else if (pl === "%\n") {
      if (!cur || cur.items.length === 0) fail("stray % line");
      cur.items[cur.items.length - 1].bare = true;
    } else {
      if (!cur) fail("content before first hunk");
      if (!"=+-".includes(pl[0])) fail("bad content prefix");
      cur.items.push({ op: pl[0], text: pl.slice(1), bare: false });
    }
  }
  if (hunks.length !== hHunks) fail("header hunk count wrong");
  let oi = 0;
  let ni = 0;
  let del = 0;
  let ins = 0;
  const rebuilt = [];
  for (const h of hunks) {
    while (oi < h.os - 1) {
      rebuilt.push(oldLines[oi]);
      oi++;
      ni++;
    }
    if (ni !== h.ns - 1) fail("hunk starts disagree");
    let ol = 0;
    let nl = 0;
    let lead = 0;
    let seenChange = false;
    let seenPlus = false;
    let gap = 0;
    for (const it of h.items) {
      const want = it.bare ? it.text.slice(0, -1) : it.text;
      if (it.bare && !it.text.endsWith("\n")) fail("bare line not written with a newline");
      if (it.op === "=") {
        if (want !== oldLines[oi] || want !== newLines[ni]) fail("kept line mismatch");
        if (it.bare !== !oldLines[oi].endsWith("\n")) fail("kept line % wrong");
        rebuilt.push(oldLines[oi]);
        oi++;
        ni++;
        ol++;
        nl++;
        if (!seenChange) lead++;
        else gap++;
        seenPlus = false;
      } else if (it.op === "-") {
        if (seenPlus) fail("insertion before deletion in a run");
        if (gap > 6) fail("kept gap over 6 inside a hunk");
        if (want !== oldLines[oi]) fail("deleted line mismatch");
        if (it.bare !== !oldLines[oi].endsWith("\n")) fail("deleted line % wrong");
        oi++;
        ol++;
        del++;
        seenChange = true;
        gap = 0;
      } else {
        if (gap > 6) fail("kept gap over 6 inside a hunk");
        if (want !== newLines[ni]) fail("inserted line mismatch");
        if (it.bare !== !newLines[ni].endsWith("\n")) fail("inserted line % wrong");
        rebuilt.push(newLines[ni]);
        ni++;
        nl++;
        ins++;
        seenChange = true;
        seenPlus = true;
        gap = 0;
      }
    }
    if (lead > 3) fail("more than 3 leading kept lines");
    if (gap > 3) fail("more than 3 trailing kept lines");
    if (ol !== h.ol || nl !== h.nl) fail("hunk counts wrong");
  }
  while (oi < oldLines.length) {
    rebuilt.push(oldLines[oi]);
    oi++;
    ni++;
  }
  if (ni !== newLines.length) fail("patch does not cover the new text");
  if (rebuilt.join("") !== newText) fail("patch does not rebuild the new text");
  if (del !== hDel || ins !== hIns) fail("header deleted/inserted counts wrong");
}

let passed = 0;
function t(name, oldText, newText) {
  const a = run({ old: oldText, new: newText });
  const b = run({ old: oldText, new: newText });
  if (a !== b) throw new Error(`${name}: not deterministic`);
  checkPatch(oldText, newText, a);
  passed++;
  console.log(`ok ${name}`);
}

t("identical", "a\nb\nc\n", "a\nb\nc\n");
t("identical bare", "a\nb", "a\nb");
t("both empty", "", "");
t("empty to text", "", "x\ny\n");
t("text to empty", "x\ny\n", "");
t("insert middle", "a\nb\nc\n", "a\nx\nb\nc\n");
t("delete middle", "a\nx\nb\nc\n", "a\nb\nc\n");
t("change middle", "a\nb\nc\n", "a\nB\nc\n");
t("change first", "a\nb\n", "z\nb\n");
t("change last bare", "a\nb", "a\nz");
t("newline only change", "a\nb\n", "a\nb");
t("repeated lines", "}\n}\n}\n}\n", "}\n}\n}\n}\n}\n}\n");
t("repeated shrink", "x\nx\nx\nx\nx\n", "x\nx\n");
t("swap neighbours", "a\nb\nc\nd\n", "a\nc\nb\nd\n");
t("crlf", "a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n");
t("crlf mixed", "a\r\nb\nc\r\n", "a\nb\nc\r\n");
t("blank lines", "\n\n\na\n\n", "\n\na\n\n\n");
t("no common lines", "a\nb\nc\n", "x\ny\nz\nw\n");
t("moved block", "1\n2\n3\n4\n5\n6\n7\n8\n", "5\n6\n1\n2\n3\n4\n7\n8\n");
t("context split", Array.from({ length: 30 }, (_, i) => `l${i}\n`).join(""), Array.from({ length: 30 }, (_, i) => (i === 2 ? "X\n" : i === 25 ? "Y\n" : `l${i}\n`)).join(""));

// Large structured pair: 20,000 lines with scattered edits, moved blocks
// and repeated runs, drawn from a fixed seed so the test is stable.
let seed = 0x2545f491;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed >>>= 0;
  return seed / 4294967296;
};
const pool = ["", "}", "  }", "end", "---", "    return;", "  break;", "#"];
const oldArr = [];
for (let i = 0; i < 20000; i++) {
  oldArr.push(rnd() < 0.25 ? pool[(rnd() * pool.length) | 0] : `line ${i} word${(rnd() * 500) | 0}`);
}
const newArr = [];
for (let i = 0; i < oldArr.length; i++) {
  const r = rnd();
  if (r < 0.03) newArr.push(`fresh ${(rnd() * 1000) | 0}`);
  else if (r < 0.05) continue;
  else if (r < 0.07) newArr.push(`ins ${(rnd() * 1000) | 0}`, oldArr[i]);
  else if (r < 0.08) newArr.push(oldArr[i], oldArr[i]);
  else newArr.push(oldArr[i]);
}
const block = newArr.splice(5000, 20);
newArr.splice(9000, 0, ...block);
const bigOld = oldArr.join("\n") + "\n";
const bigNew = newArr.join("\n");
const t0 = performance.now();
const bigPatch = run({ old: bigOld, new: bigNew });
const ms = performance.now() - t0;
checkPatch(bigOld, bigNew, bigPatch);
passed++;
console.log(`ok large structured (${ms.toFixed(1)} ms, patch ${bigPatch.length} chars)`);
console.log(`${passed} tests passed`);
