/** Pollinations calls. Every request is paid by the key the visitor authorised. */

const BASE = "https://gen.pollinations.ai";
export const STT_MODEL = "openai/whisper-large-v3";
export const TEXT_MODEL = "z-ai/glm-5.3-flash";

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function readError(response) {
  try {
    const body = await response.json();
    return body?.error?.message || body?.message || response.statusText;
  } catch {
    return response.statusText;
  }
}

function auth(key) {
  return key ? { Authorization: `Bearer ${key}` } : {};
}

export async function transcribe({ key, blob, filename = "practice.webm" }) {
  const form = new FormData();
  form.append("file", blob, filename);
  form.append("model", STT_MODEL);
  form.append("response_format", "json");
  form.append("language", "en");
  form.append("temperature", "0");

  const response = await fetch(`${BASE}/v1/audio/transcriptions`, {
    method: "POST",
    headers: auth(key),
    body: form,
  });
  if (!response.ok)
    throw new ApiError(await readError(response), response.status);
  const body = await response.json();
  return String(body?.text ?? "").trim();
}

export async function coach({ key, mode, target, heard, metrics }) {
  const response = await fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    headers: { ...auth(key), "Content-Type": "application/json" },
    body: JSON.stringify({
      model: TEXT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are a warm, precise speaking and singing coach. Reply in at most 55 words of plain text, no markdown or bullets. Name one concrete thing to change next time.",
        },
        {
          role: "user",
          content: `Practice mode: ${mode}\nTarget: ${target}\nHeard: ${heard}\nMeasurements: ${JSON.stringify(metrics)}\nGive short, specific coaching.`,
        },
      ],
      max_tokens: 220,
      reasoning_effort: "low",
      temperature: 0.6,
    }),
  });
  if (!response.ok)
    throw new ApiError(await readError(response), response.status);
  const body = await response.json();
  return String(body?.choices?.[0]?.message?.content ?? "").trim();
}

export async function fetchBalance(key) {
  const response = await fetch(`${BASE}/account/balance`, {
    headers: auth(key),
  });
  if (!response.ok)
    throw new ApiError(await readError(response), response.status);
  const body = await response.json();
  return Number(body?.balance ?? 0);
}
