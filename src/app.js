import { fetchBalance, coach, transcribe } from "./api.js";
import { connect as connectDevice, readKey, saveKey } from "./auth.js";
import {
  MELODY_MS,
  TARGET_MELODY,
  TARGET_PHRASES,
  compareWords,
  scoreContour,
  segmentPitches,
  semitoneDeltas,
} from "./logic.js";

const $ = (selector) => document.querySelector(selector);
const ui = {
  connect: $("#connect-button"),
  keyState: $("#key-state"),
  modeButtons: document.querySelectorAll(".mode"),
  phraseSelect: $("#phrase-select"),
  targetText: $("#target-text"),
  speakingTarget: $("#speaking-target"),
  singingTarget: $("#singing-target"),
  noteList: $("#note-list"),
  speakingResult: $("#speaking-result"),
  singingResult: $("#singing-result"),
  recordButton: $("#record-button"),
  recordLabel: $("#record-label"),
  recordStatus: $("#record-status"),
  micError: $("#mic-error"),
  timer: $("#timer"),
  meterFill: $("#meter-fill"),
  scoreCard: $("#score-card"),
  scoreValue: $("#score-value"),
  scoreLabel: $("#score-label"),
  scoreBar: $("#score-bar"),
  transcriptBlock: $("#transcript-block"),
  heardText: $("#heard-text"),
  wordChips: $("#word-chips"),
  missingDetail: $("#missing-detail"),
  pitchBlock: $("#pitch-block"),
  pitchChart: $("#pitch-chart"),
  pitchStats: $("#pitch-stats"),
  coachBlock: $("#coach-block"),
  coachText: $("#coach-text"),
  emptyState: $("#empty-state"),
  feedbackStatus: $("#feedback-status"),
  demoBadge: $("#demo-badge"),
};

const demo = new URLSearchParams(location.search).has("demo");
const state = {
  mode: "speaking",
  key: null,
  signing: false,
  recording: false,
  recorder: null,
  stream: null,
  audioContext: null,
  analyser: null,
  buffer: null,
  chunks: [],
  pitchSamples: [],
  startedAt: 0,
  meterFrame: 0,
  pitchTimer: 0,
  timerId: 0,
};

function setStatus(element, message, { error = false } = {}) {
  element.textContent = message;
  element.classList.toggle("error-message", error);
}

function requireKey() {
  if (!state.key) {
    throw new Error(
      "Connect with Pollinations first — your own Pollen pays for the review.",
    );
  }
}

function renderTarget() {
  const phrase =
    TARGET_PHRASES.find((item) => item.id === ui.phraseSelect.value) ??
    TARGET_PHRASES[0];
  ui.targetText.textContent = `“${phrase.text}”`;
}

for (const phrase of TARGET_PHRASES) {
  const option = document.createElement("option");
  option.value = phrase.id;
  option.textContent = phrase.text;
  ui.phraseSelect.append(option);
}
renderTarget();

for (const note of TARGET_MELODY) {
  const element = document.createElement("span");
  element.className = "note";
  element.textContent = note.label;
  ui.noteList.append(element);
}

ui.phraseSelect.addEventListener("change", renderTarget);

for (const button of ui.modeButtons) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}

function setMode(mode) {
  if (state.recording) return;
  state.mode = mode;
  for (const button of ui.modeButtons) {
    const selected = button.dataset.mode === mode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  }
  ui.speakingTarget.hidden = mode !== "speaking";
  ui.singingTarget.hidden = mode !== "singing";
  ui.speakingResult.hidden = mode !== "speaking";
  ui.singingResult.hidden = mode !== "singing";
  ui.recordStatus.textContent =
    mode === "singing"
      ? "About 4–5 seconds of audio: sing the seven notes, then stop."
      : "Your microphone audio is recorded locally and sent only when you ask for feedback.";
  resetResults();
}

function resetResults() {
  ui.scoreCard.hidden = true;
  ui.transcriptBlock.hidden = true;
  ui.pitchBlock.hidden = true;
  ui.coachBlock.hidden = true;
  ui.emptyState.hidden = false;
  ui.feedbackStatus.textContent = "";
}

async function applyKey(key) {
  state.key = key || null;
  if (!state.key) {
    setStatus(
      ui.keyState,
      "Connect with Pollinations to pay for each review from your own Pollen.",
    );
    return;
  }
  setStatus(ui.keyState, "Connected — your Pollen, your budget.");
  try {
    const balance = await fetchBalance(state.key);
    setStatus(
      ui.keyState,
      `Connected · ${balance.toFixed(3)} Pollen left in this budget`,
    );
  } catch {
    // Balance is a nicety; it must not block a review.
  }
}

ui.connect.addEventListener("click", () => void startConnect());

/** Restore a key that this tab already approved. */
void applyKey(readKey() || null);

async function startConnect() {
  if (state.signing) return;
  state.signing = true;
  ui.connect.disabled = true;
  setStatus(ui.keyState, "Opening the Pollinations sign-in page…");
  try {
    const { key } = await connectDevice(({ code, url }) => {
      window.open(url, "_blank", "noopener");
      setStatus(ui.keyState, `Approve code ${code} in the Pollinations tab.`);
    });
    saveKey(key);
    await applyKey(key);
  } catch (error) {
    setStatus(ui.keyState, error.message, { error: true });
  } finally {
    state.signing = false;
    ui.connect.disabled = false;
  }
}

ui.recordButton.addEventListener("click", () => {
  if (state.recording) stopRecording();
  else void startRecording();
});

function mimeType() {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return options.find((type) => MediaRecorder.isTypeSupported(type));
}

async function startRecording() {
  ui.micError.hidden = true;
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === "undefined"
  ) {
    ui.micError.textContent =
      "This browser cannot record microphone audio. Try a recent Chrome, Edge or Firefox over HTTPS or localhost.";
    ui.micError.hidden = false;
    return;
  }
  try {
    requireKey();
  } catch (error) {
    setStatus(ui.recordStatus, error.message, { error: true });
    return;
  }

  ui.recordButton.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    state.stream = stream;
    const type = mimeType();
    state.recorder = new MediaRecorder(
      stream,
      type ? { mimeType: type } : undefined,
    );
    state.chunks = [];
    state.recorder.ondataavailable = (event) => {
      if (event.data.size) state.chunks.push(event.data);
    };
    state.recorder.onstop = () => void finishRecording();
    state.recorder.start(250);

    state.audioContext = new (
      window.AudioContext || window.webkitAudioContext
    )();
    const source = state.audioContext.createMediaStreamSource(stream);
    const analyser = state.audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.7;
    source.connect(analyser);
    state.analyser = analyser;
    state.buffer = new Float32Array(analyser.fftSize);
    state.pitchSamples = [];
    state.startedAt = performance.now();

    state.recording = true;
    ui.recordButton.classList.add("recording");
    ui.recordLabel.textContent = "Stop recording";
    ui.recordButton.disabled = false;
    ui.timer.textContent = "0:00";
    setStatus(
      ui.recordStatus,
      state.mode === "singing"
        ? "Recording — sing the seven notes now."
        : "Recording — say the phrase now.",
    );
    state.timerId = setInterval(updateTimer, 250);
    updateMeter();
    if (state.mode === "singing")
      state.pitchTimer = setInterval(samplePitch, 80);
  } catch (error) {
    cleanupAudio();
    ui.recordButton.disabled = false;
    ui.micError.textContent =
      error?.name === "NotAllowedError"
        ? "Microphone permission was denied. Allow it in your browser settings, then try again."
        : `Microphone unavailable: ${error.message}`;
    ui.micError.hidden = false;
    setStatus(ui.recordStatus, "Recording did not start.");
  }
}

function stopRecording() {
  state.recording = false;
  ui.recordButton.classList.remove("recording");
  ui.recordButton.disabled = true;
  ui.recordLabel.textContent = "Reviewing…";
  if (state.recorder?.state !== "inactive") state.recorder?.stop();
  clearInterval(state.timerId);
  clearInterval(state.pitchTimer);
  cancelAnimationFrame(state.meterFrame);
  ui.meterFill.style.width = "0%";
}

function cleanupAudio() {
  clearInterval(state.timerId);
  clearInterval(state.pitchTimer);
  cancelAnimationFrame(state.meterFrame);
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  if (state.audioContext?.close) void state.audioContext.close();
  state.audioContext = null;
  state.analyser = null;
}

function updateTimer() {
  const seconds = Math.floor((performance.now() - state.startedAt) / 1000);
  ui.timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function updateMeter() {
  if (!state.recording || !state.analyser) return;
  state.analyser.getFloatTimeDomainData(state.buffer);
  let sum = 0;
  for (let i = 0; i < state.buffer.length; i += 1) sum += state.buffer[i] ** 2;
  const rms = Math.sqrt(sum / state.buffer.length);
  ui.meterFill.style.width = `${Math.min(100, rms * 450).toFixed(1)}%`;
  state.meterFrame = requestAnimationFrame(updateMeter);
}

/** Normalised autocorrelation pitch estimate; null below a level threshold. */
function detectPitch() {
  const buffer = state.buffer;
  const dataRate = state.audioContext.sampleRate;
  state.analyser.getFloatTimeDomainData(buffer);
  let energy = 0;
  for (let i = 0; i < buffer.length; i += 1) energy += buffer[i] ** 2;
  const rms = Math.sqrt(energy / buffer.length);
  if (rms < 0.012) return null;

  const minLag = Math.floor(dataRate / 1000);
  const maxLag = Math.min(buffer.length - 2, Math.floor(dataRate / 70));
  let bestLag = -1;
  let bestCorrelation = 0;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let product = 0;
    let norm = 0;
    for (let i = 0; i < buffer.length - lag; i += 1) {
      product += buffer[i] * buffer[i + lag];
      norm += buffer[i] ** 2;
    }
    const correlation = product / (norm || 1);
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  return bestLag > 0 && bestCorrelation > 0.75 ? dataRate / bestLag : null;
}

function samplePitch() {
  const hz = detectPitch();
  if (hz)
    state.pitchSamples.push({ t: performance.now() - state.startedAt, hz });
}

async function finishRecording() {
  cleanupAudio();
  const blob = new Blob(state.chunks, {
    type: state.recorder?.mimeType || "audio/webm",
  });
  try {
    if (!blob.size)
      throw new Error("The recording was empty. Please try again.");
    if (state.mode === "speaking") await reviewSpeaking(blob);
    else await reviewSinging();
  } catch (error) {
    setStatus(ui.feedbackStatus, error.message, { error: true });
  } finally {
    ui.recordButton.disabled = false;
    ui.recordLabel.textContent = "Start recording";
  }
}

function setScore(score, label) {
  ui.scoreCard.hidden = false;
  ui.scoreValue.textContent = String(score);
  ui.scoreLabel.textContent = label;
  ui.scoreBar.style.width = `${score}%`;
}

async function reviewSpeaking(blob) {
  requireKey();
  const phrase =
    TARGET_PHRASES.find((item) => item.id === ui.phraseSelect.value) ??
    TARGET_PHRASES[0];
  setStatus(ui.recordStatus, "Transcribing with Pollinations (Whisper)…");
  const heard = await transcribe({
    key: state.key,
    blob,
    filename: `${phrase.id}.webm`,
  });
  if (!heard)
    throw new Error(
      "No speech was detected. Move closer to the mic and try again.",
    );

  const comparison = compareWords(phrase.text, heard);
  ui.emptyState.hidden = true;
  ui.transcriptBlock.hidden = false;
  ui.heardText.textContent = `“${heard}”`;
  ui.wordChips.replaceChildren(
    ...comparison.words.map((word) => {
      const chip = document.createElement("span");
      chip.className = `chip ${word.status}`;
      chip.textContent = word.text;
      return chip;
    }),
  );
  const parts = [];
  if (comparison.missing.length)
    parts.push(`Missed: ${comparison.missing.join(", ")}`);
  if (comparison.extra.length)
    parts.push(`Added: ${comparison.extra.join(", ")}`);
  ui.missingDetail.textContent = parts.length
    ? parts.join(" · ")
    : `All ${comparison.total} words were recognised.`;
  setScore(comparison.score, scoreLabel(comparison.score, "speaking"));

  setStatus(ui.recordStatus, "Writing a coaching note…");
  const note = await coach({
    key: state.key,
    mode: "speaking",
    target: phrase.text,
    heard,
    metrics: {
      score: comparison.score,
      exact: comparison.exact,
      near: comparison.near,
      missing: comparison.missing,
      extra: comparison.extra,
    },
  });
  showCoach(
    note,
    "Transcribed by Whisper and coached by GLM through your Pollinations key.",
  );
  setStatus(ui.recordStatus, "Done — try another take.");
}

async function reviewSinging() {
  requireKey();
  const notes = segmentPitches(state.pitchSamples);
  if (state.pitchSamples.length < 5 || notes.every((note) => note === null)) {
    throw new Error(
      "No clear pitch was detected. Hum closer to the microphone and try again.",
    );
  }
  const targetDeltas = semitoneDeltas(TARGET_MELODY.map((note) => note.midi));
  const detectedDeltas = semitoneDeltas(notes);
  const result = scoreContour(targetDeltas, detectedDeltas);
  ui.emptyState.hidden = true;
  ui.pitchBlock.hidden = false;
  drawPitch(detectedDeltas);
  ui.pitchStats.textContent = `Shape match ${result.score}/100 · average ${result.averageError} semitones from the target · ${result.directionRate}% of direction changes correct.`;
  setScore(result.score, scoreLabel(result.score, "singing"));

  setStatus(ui.recordStatus, "Writing a coaching note…");
  const note = await coach({
    key: state.key,
    mode: "singing",
    target: TARGET_MELODY.map((item) => item.label).join(" "),
    heard: notes
      .map((note) => (note === null ? "rest" : note.toFixed(1)))
      .join(" "),
    metrics: {
      score: result.score,
      averageErrorSemitones: result.averageError,
      directionRate: result.directionRate,
    },
  });
  showCoach(
    note,
    "Pitch tracked locally in your browser; coaching by GLM through Pollinations.",
  );
  setStatus(ui.recordStatus, "Done — try another take.");
}

function scoreLabel(score, mode) {
  if (score >= 90)
    return mode === "speaking" ? "Crisp and clear" : "Melody shape nailed";
  if (score >= 70)
    return mode === "speaking" ? "Nearly there" : "Close to the melody";
  if (score >= 40)
    return mode === "speaking" ? "Good start" : "Keep shaping the contour";
  return mode === "speaking"
    ? "Worth another take"
    : "Listen to the target again";
}

function showCoach(note, status) {
  ui.coachBlock.hidden = false;
  ui.coachText.textContent = note || "No coaching note was returned this time.";
  setStatus(ui.feedbackStatus, status);
}

function drawPitch(detectedDeltas) {
  const canvas = ui.pitchChart;
  const width = canvas.getBoundingClientRect().width || 560;
  const height = 170;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);

  const pad = 18;
  const min = -1;
  const max = 7;
  const x = (index) => pad + (index / 6) * (width - pad * 2);
  const y = (delta) =>
    pad +
    ((max - Math.max(min, Math.min(max, delta))) / (max - min)) *
      (height - pad * 2);

  ctx.strokeStyle = "#25314a";
  ctx.lineWidth = 1;
  for (let level = 0; level <= 6; level += 2) {
    ctx.beginPath();
    ctx.moveTo(pad, y(level));
    ctx.lineTo(width - pad, y(level));
    ctx.stroke();
  }
  const plot = (deltas, color, dashed) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = dashed ? 2 : 3;
    ctx.setLineDash(dashed ? [5, 5] : []);
    ctx.beginPath();
    deltas.forEach((delta, index) => {
      if (index === 0) ctx.moveTo(x(index), y(delta));
      else ctx.lineTo(x(index), y(delta));
    });
    ctx.stroke();
    if (!dashed)
      deltas.forEach((delta, index) => {
        ctx.beginPath();
        ctx.arc(x(index), y(delta), 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
    ctx.setLineDash([]);
  };
  plot(semitoneDeltas(TARGET_MELODY.map((note) => note.midi)), "#43e0c0", true);
  plot(detectedDeltas, "#ffbe6b", false);
  ctx.font = "11px ui-sans-serif, system-ui";
  ctx.fillStyle = "#97a3bb";
  ctx.fillText("higher", 4, 14);
  ctx.fillText("start", 4, height - 4);
}

// Local preview hook: ?demo=1 fills the results with labelled sample data so
// the layout can be checked without a microphone or an API key.
if (demo) {
  ui.demoBadge.hidden = false;
  ui.emptyState.hidden = true;
  const phrase = TARGET_PHRASES[0];
  const heard = "the rain in sin falls mainly on the plain";
  const comparison = compareWords(phrase.text, heard);
  ui.heardText.textContent = `“${heard}”`;
  ui.wordChips.replaceChildren(
    ...comparison.words.map((word) => {
      const chip = document.createElement("span");
      chip.className = `chip ${word.status}`;
      chip.textContent = word.text;
      return chip;
    }),
  );
  ui.missingDetail.textContent = "Missed: rain · Nearly: Spain";
  setScore(comparison.score, scoreLabel(comparison.score, "speaking"));
  showCoach(
    "Slow down on the tricky words and give 'rain' a clean long vowel. Your rhythm through the ending already sounds natural.",
    "Sample results — connect and record to get your own feedback.",
  );
  setStatus(
    ui.recordStatus,
    "Demo preview with sample results. Connect and record for real feedback.",
  );
  state.demoPitch = semitoneDeltas([60, 63, 66, 68, 65, 62, 60]);
}

for (const button of ui.modeButtons) {
  button.addEventListener("click", () => {
    if (!demo || state.mode !== "singing") return;
    ui.pitchBlock.hidden = false;
    drawPitch(state.demoPitch);
    ui.pitchStats.textContent =
      "Sample contour — hummed a little sharp in the middle.";
    setScore(84, "Close to the melody");
  });
}
