// main.ts — the program the harness runs: read every case from
// /input/cases.json, answer each with solve.js's run, and write
// /output/answers.json. V8's incremental marking is turned off before
// solve.js loads, as the house baseline is timed.

import { setFlagsFromString } from "node:v8";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

setFlagsFromString("--no-incremental-marking");

const { run } = await import("./solve.js");

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

const cases = JSON.parse(readFileSync(`${inputDir}/cases.json`, "utf8"));
const answers = cases.map((c) => run(c.input));

mkdirSync(outputDir, { recursive: true });
writeFileSync(`${outputDir}/answers.json`, JSON.stringify(answers));
