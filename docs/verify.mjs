// Reproduce the case study against the source in this checkout.
// Select only pure declarations. No DOM, AudioContext, network or player data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function readDeclarations(file, names) {
  const source = ts.createSourceFile(
    file, readFileSync(new URL("../app/" + file, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest, true,
  );
  const snippets = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && names.includes(statement.name?.text)) {
      snippets.push(statement.getText(source).replace(/^export /, ""));
    } else if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (names.includes(decl.name.getText(source))) {
          snippets.push("const " + decl.getText(source) + ";");
        }
      }
    }
  }
  assert.equal(snippets.length, names.length, "Check the selected declarations in " + file);
  const tsCode = [...snippets, "({" + names.join(",") + "})"].join("\n");
  const { outputText } = ts.transpileModule(tsCode, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  });
  return runInNewContext(outputText, {}, { filename: file });
}

const game = readDeclarations("page.tsx", [
  "RULESET", "VERDICT_BEATS", "COUNT_IN_BEATS", "PAD_TIMING_WINDOWS_MS",
  "hashSeed", "mulberry32", "makePhrases", "runBeatsFor", "timingValue", "valueLabel",
]);
const { BPM } = readDeclarations("audio-engine.ts", ["BPM"]);
const radio = readDeclarations("live-radio.ts", [
  "RADIO_STATIONS", "stationHour", "stationIsAfterDark", "hashSeed",
  "runMoodFor", "buildNightDialLineup",
]);

test("365 UTC dates × one daily chart and four After Hours attempts", () => {
  let charts = 0;
  let padTargets = 0;
  assert.equal(BPM, 112);
  assert.equal(game.COUNT_IN_BEATS, 4);
  for (let day = 0; day < 365; day++) {
    const key = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
    for (let take = 1; take <= 5; take++) {
      const chart = game.makePhrases(key, take);
      const label = key + " take " + take;
      assert.deepEqual(chart, game.makePhrases(key, take), label);
      assert.equal(chart.length, 8, label);
      assert.equal(chart.at(-1).kind, "drop", label);
      assert.equal(game.runBeatsFor(chart), 112, label);
      assert.equal(game.runBeatsFor(chart) * 60 / BPM, 60, label);
      for (const phrase of chart) {
        assert.equal(phrase.durationBeats - phrase.activeBeats, 3, label);
        if (!phrase.pattern) continue;
        const { cueBeats, actBeats, pattern } = phrase;
        assert.equal(cueBeats.length, pattern.length, label);
        assert.equal(actBeats.length, pattern.length, label);
        const offset = actBeats[0] - cueBeats[0];
        assert.ok(offset > 0, label);
        for (const [step, cue] of cueBeats.entries()) {
          assert.ok(Math.abs(actBeats[step] - cue - offset) < 1e-9, label);
          assert.ok(actBeats[step] < phrase.activeBeats, label);
          padTargets++;
        }
      }
      charts++;
    }
  }
  assert.equal(charts, 1825);
  assert.equal(padTargets, 16425);
});

test("pad timing grades change just outside 100, 190 and 300 ms", () => {
  const grade = ms => game.valueLabel(game.timingValue(ms, game.PAD_TIMING_WINDOWS_MS));
  assert.deepEqual([100, 101, 190, 191, 300, 301].map(grade),
    ["PERFECT", "GREAT", "GREAT", "GOOD", "GOOD", "MISS"]);
});

test("Night Dial changes mood with the run and ranks six distinct presets offline", () => {
  const run = { dayKey: "2026-08-12", attempt: 1, score: 8500, maxChain: 3, rarity: "common" };
  const time = new Date("2026-08-12T21:00:00Z");
  assert.equal(radio.runMoodFor(run), "peak");
  assert.equal(radio.runMoodFor({ ...run, rarity: "pirate" }), "leftfield");
  assert.equal(radio.runMoodFor({ ...run, score: 6000 }), "groove");
  assert.equal(radio.runMoodFor({ ...run, score: 5999 }), "decompress");
  const lineup = radio.buildNightDialLineup(run, time);
  assert.equal(lineup.length, 6);
  assert.equal(new Set(lineup.map(s => s.id)).size, 6);
  assert.deepEqual(lineup, radio.buildNightDialLineup(run, time));
  assert.ok(lineup[0].moods.includes("peak"));
  assert.equal(radio.stationIsAfterDark(lineup[0], time), true);
});
