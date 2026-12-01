import assert from "node:assert/strict";
import test from "node:test";
import {
  TARGET_MELODY,
  TARGET_PHRASES,
  compareWords,
  hzToMidi,
  midiToHz,
  normalizePhrase,
  scoreContour,
  segmentPitches,
  semitoneDeltas,
} from "../src/logic.js";

test("target phrases are non-empty and normalized", () => {
  assert.ok(TARGET_PHRASES.length >= 3);
  for (const phrase of TARGET_PHRASES) {
    assert.equal(
      normalizePhrase(phrase.text),
      phrase.text
        .toLowerCase()
        .replace(/[^a-z0-9' ]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
});

test("normalizePhrase folds case, punctuation, whitespace and accents", () => {
  assert.equal(normalizePhrase("  The RAIN, in Spain!  "), "the rain in spain");
  assert.equal(normalizePhrase("well-known café"), "well known cafe");
  assert.equal(normalizePhrase("Don't stop—now"), "don't stop now");
  assert.equal(normalizePhrase(null), "");
});

test("compareWords gives full credit for an exact phrase", () => {
  const result = compareWords(
    "The rain in Spain falls mainly on the plain.",
    "the rain in spain falls mainly on the plain",
  );
  assert.equal(result.score, 100);
  assert.equal(result.total, 9);
  assert.equal(result.exact, 9);
  assert.deepEqual(result.missing, []);
  assert.ok(result.words.every((word) => word.status === "correct"));
});

test("compareWords reports missing words", () => {
  const result = compareWords(
    "The rain in Spain falls mainly on the plain.",
    "the rain in spain",
  );
  assert.equal(result.score, 44);
  assert.equal(result.exact, 4);
  assert.deepEqual(result.missing, ["falls", "mainly", "on", "the", "plain"]);
});

test("compareWords gives partial credit for a one-letter typo", () => {
  const result = compareWords("Hello world today", "Hello word today");
  assert.equal(result.score, 83);
  assert.equal(result.near, 1);
  assert.equal(result.exact, 2);
});

test("compareWords counts added words and handles empty input", () => {
  const extra = compareWords("one two three", "one two three four");
  assert.equal(extra.score, 67);
  assert.deepEqual(extra.extra, ["four"]);
  assert.deepEqual(compareWords("a b c", "x y z").missing, ["a", "b", "c"]);
  assert.equal(compareWords("a b c", "x y z").score, 0);
  assert.equal(compareWords("", "").score, 0);
});

test("pitch helpers convert between Hz and MIDI and ignore missing notes", () => {
  assert.equal(hzToMidi(440), 69);
  assert.equal(midiToHz(69), 440);
  assert.deepEqual(semitoneDeltas([60, 62, 64]), [0, 2, 4]);
  assert.deepEqual(semitoneDeltas([60, null, 64]), [0, 0, 4]);
});

test("segmentPitches buckets audio samples by note", () => {
  const samples = TARGET_MELODY.flatMap((note, index) => [
    { t: index * 650 + 50, hz: midiToHz(note.midi) },
    { t: index * 650 + 200, hz: midiToHz(note.midi) },
  ]);
  const notes = segmentPitches(samples);
  assert.equal(notes.length, 7);
  notes.forEach((note, index) =>
    assert.ok(Math.abs(note - TARGET_MELODY[index].midi) < 0.01),
  );
});

test("scoreContour ignores the starting key and rewards the right shape", () => {
  const target = semitoneDeltas(TARGET_MELODY.map((note) => note.midi));
  assert.deepEqual(target, [0, 2, 4, 5, 4, 2, 0]);
  assert.equal(scoreContour(target, target).score, 100);
  const flat = scoreContour(target, [0, 0, 0, 0, 0, 0, 0]);
  assert.ok(flat.score < 50);
  assert.ok(flat.averageError > 2);
});
