/** Pure functions for phrase scoring and melody-contour scoring. No browser APIs. */

export const TARGET_PHRASES = [
  { id: "rain", text: "The rain in Spain falls mainly on the plain." },
  { id: "seashells", text: "She sells seashells by the seashore." },
  { id: "coffee", text: "I would like a cup of coffee, please." },
  { id: "today", text: "Today I learned something new and interesting." },
];

/** Lowercase, drop punctuation, keep words and apostrophes, collapse spaces. */
export function normalizePhrase(text) {
  return String(text ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘`]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text) {
  const normalized = normalizePhrase(text);
  return normalized ? normalized.split(" ") : [];
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j];
      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      previous = above;
    }
  }
  return row[b.length];
}

/** 0 for an exact word, 0.5 for a one-typo word, 1 for a different word. */
function substitutionCost(a, b) {
  if (a === b) return 0;
  if (Math.min(a.length, b.length) >= 4 && editDistance(a, b) === 1) return 0.5;
  return 1;
}

/**
 * Align target words with heard words. Extra words count against the score;
 * one-letter typos in longer words earn half credit.
 */
export function compareWords(target, heard) {
  const expected = tokenize(target);
  const actual = tokenize(heard);
  const rows = expected.length + 1;
  const cols = actual.length + 1;
  const cost = Array.from({ length: rows }, () => new Array(cols).fill(0));
  const back = Array.from({ length: rows }, () => new Array(cols).fill(null));

  for (let i = 0; i < rows; i += 1) {
    cost[i][0] = i;
    if (i > 0) back[i][0] = "delete";
  }
  for (let j = 0; j < cols; j += 1) {
    cost[0][j] = j;
    if (j > 0) back[0][j] = "insert";
  }

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const options = [
        { value: cost[i - 1][j] + 1, step: "delete" },
        { value: cost[i][j - 1] + 1, step: "insert" },
        {
          value:
            cost[i - 1][j - 1] +
            substitutionCost(expected[i - 1], actual[j - 1]),
          step: "replace",
        },
      ];
      const best = options.reduce((a, b) => (b.value < a.value ? b : a));
      cost[i][j] = best.value;
      back[i][j] = best.step;
    }
  }

  const missing = [];
  const extra = [];
  const words = [];
  let exact = 0;
  let near = 0;
  let i = expected.length;
  let j = actual.length;
  while (i > 0 || j > 0) {
    const step = back[i][j];
    if (step === "delete") {
      missing.unshift(expected[i - 1]);
      words.unshift({ text: expected[i - 1], status: "missed" });
      i -= 1;
    } else if (step === "insert") {
      extra.unshift(actual[j - 1]);
      j -= 1;
    } else {
      const distance = substitutionCost(expected[i - 1], actual[j - 1]);
      if (distance === 0) {
        exact += 1;
        words.unshift({ text: expected[i - 1], status: "correct" });
      } else if (distance < 1) {
        near += 1;
        words.unshift({ text: expected[i - 1], status: "near" });
      } else {
        missing.unshift(expected[i - 1]);
        extra.unshift(actual[j - 1]);
        words.unshift({ text: expected[i - 1], status: "missed" });
      }
      i -= 1;
      j -= 1;
    }
  }

  const score = expected.length
    ? Math.max(
        0,
        Math.min(
          100,
          Math.round(
            100 * (1 - cost[expected.length][actual.length] / expected.length),
          ),
        ),
      )
    : 0;
  return { score, total: expected.length, exact, near, missing, extra, words };
}

/** Relative melody: the shape matters more than the starting key. */
export const TARGET_MELODY = [
  { label: "C", midi: 60 },
  { label: "D", midi: 62 },
  { label: "E", midi: 64 },
  { label: "F", midi: 65 },
  { label: "E", midi: 64 },
  { label: "D", midi: 62 },
  { label: "C", midi: 60 },
];
export const NOTE_MS = 650;
export const MELODY_MS = TARGET_MELODY.length * NOTE_MS;

export function hzToMidi(hz) {
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function semitoneDeltas(midiNotes) {
  if (!midiNotes.length) return [];
  const base = midiNotes.find((note) => note !== null && Number.isFinite(note));
  if (base === undefined) return midiNotes.map(() => 0);
  return midiNotes.map((note) =>
    note === null || !Number.isFinite(note) ? 0 : Math.round(note - base),
  );
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Group timestamped pitch samples into one median pitch per target note. */
export function segmentPitches(
  samples,
  noteCount = TARGET_MELODY.length,
  durationMs = MELODY_MS,
) {
  const bins = Array.from({ length: noteCount }, () => []);
  for (const sample of samples) {
    const hz = Number(sample?.hz);
    if (!Number.isFinite(hz) || hz < 70 || hz > 1200) continue;
    const index = Math.floor((Number(sample.t) / durationMs) * noteCount);
    if (index >= 0 && index < noteCount) bins[index].push(hzToMidi(hz));
  }
  return bins.map(median);
}

/** Compare a sung contour with the target intervals, ignoring the chosen key. */
export function scoreContour(targetDeltas, detectedDeltas) {
  const expected = targetDeltas.slice();
  const detected = detectedDeltas.slice();
  while (detected.length < expected.length) detected.push(detected.at(-1) ?? 0);
  detected.length = expected.length;
  const errors = expected.map((note, index) =>
    Math.abs(note - detected[index]),
  );
  const averageError =
    errors.reduce((sum, error) => sum + error, 0) / (errors.length || 1);
  let directions = 0;
  for (let i = 1; i < expected.length; i += 1) {
    const wanted = Math.sign(expected[i] - expected[i - 1]);
    const sung = Math.sign(detected[i] - detected[i - 1]);
    if (wanted === sung) directions += 1;
  }
  const directionRate =
    expected.length > 1 ? directions / (expected.length - 1) : 1;
  return {
    score: Math.round(
      Math.max(0, 100 - averageError * 20) * 0.7 + directionRate * 30,
    ),
    averageError: Number(averageError.toFixed(2)),
    directionRate: Math.round(directionRate * 100),
  };
}
