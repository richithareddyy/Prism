// The one place that talks to a vision model. CREATEAI_API_KEY selects ASU
// CreateAI's OpenAI-compatible gateway; without it, Anthropic is called directly.

import Anthropic from "@anthropic-ai/sdk";

const CREATEAI_URL = (process.env.CREATEAI_BASE_URL || "https://api-main.aiml.asu.edu/v1").replace(/\/+$/, "");

// CreateAI rejects images over 4 MB once decoded.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export const provider = process.env.CREATEAI_API_KEY ? "createai" : "anthropic";

export class ModelError extends Error {
  constructor(status, code) {
    super(`model request failed (${status}${code ? `, ${code}` : ""})`);
    this.status = status;
    this.code = code;
  }
}

let anthropic;

async function viaAnthropic({ model, system, image, texts, effort }) {
  // Created on first use: the SDK throws at construction when its key is missing.
  anthropic ??= new Anthropic();
  const response = await anthropic.messages.create({
    model,
    max_tokens: 16000,
    system,
    thinking: { type: "adaptive" },
    output_config: { effort },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: image.type, data: image.data.toString("base64") } },
        ...texts.map((text) => ({ type: "text", text })),
      ],
    }],
  });

  if (response.stop_reason === "refusal") throw new Error("The model declined to answer about this screen.");

  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  return { text, usage: response.usage };
}

async function viaCreateAI({ model, system, image, texts }) {
  if (image.data.length > MAX_IMAGE_BYTES) throw new Error("The screen image is too large to send.");

  const response = await fetch(`${CREATEAI_URL}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.CREATEAI_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:${image.type};base64,${image.data.toString("base64")}` } },
            ...texts.map((text) => ({ type: "text", text })),
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });

  // Only the status and error code are kept: the body can echo the request.
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ModelError(response.status, body?.error?.code);
  }

  const body = await response.json();
  const choice = body.choices?.[0];
  if (choice?.finish_reason === "content_filter") throw new Error("The model declined to answer about this screen.");

  const content = choice?.message?.content;
  const text = (Array.isArray(content) ? content.map((p) => p.text ?? "").join("\n") : content ?? "").trim();
  return {
    text,
    usage: { input_tokens: body.usage?.prompt_tokens ?? 0, output_tokens: body.usage?.completion_tokens ?? 0 },
  };
}

// image is { data: Buffer, type: "image/jpeg" | "image/png" }. effort only
// reaches Anthropic; CreateAI doesn't document thinking for Claude models.
export async function complete({ system, image, texts, effort }) {
  const model = process.env.VISION_MODEL;
  if (!model) throw new Error("VISION_MODEL is not set in .env");

  const started = Date.now();
  const call = provider === "createai" ? viaCreateAI : viaAnthropic;
  const { text, usage } = await call({ model, system, image, texts, effort });
  if (!text) throw new Error("The model returned nothing.");
  return { text, usage, ms: Date.now() - started };
}

// Failures in words a participant can act on. Never includes the key.
export function explainFailure(error) {
  const key = provider === "createai" ? "CREATEAI_API_KEY" : "ANTHROPIC_API_KEY";

  if (error instanceof ModelError) {
    if (error.status === 401 || error.status === 403) return `The AI service rejected our credentials. Check ${key}.`;
    if (error.status === 429) return "The AI service's usage limit was reached. Try again later.";
    return `The AI service returned an error (${error.status}). Try again.`;
  }
  if (error?.name === "TimeoutError") return "The AI service took too long to answer. Try again.";
  if (error instanceof Anthropic.AuthenticationError) return `The AI service rejected our credentials. Check ${key}.`;
  if (error instanceof Anthropic.RateLimitError) return "Too many requests to the AI service just now. Try again in a moment.";
  if (error instanceof Anthropic.APIError) return `The AI service returned an error (${error.status}). Try again.`;
  return error.message;
}
