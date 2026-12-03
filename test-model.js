// Checks the CreateAI request against a local stand-in for the gateway: what
// is sent, how answers and failures come back, and that the key never leaks.
//
//   node test-model.js

import http from "http";

const KEY = "createai-key-canary-0123456789";
const PORT = 8098;

process.env.CREATEAI_API_KEY = KEY;
process.env.CREATEAI_BASE_URL = `http://127.0.0.1:${PORT}/v1/`;
process.env.VISION_MODEL = "aws/claude5_5_sonnet";

const { complete, explainFailure, provider } = await import("./model.js");

const results = [];
const check = (name, passed, detail) => {
  results.push(passed);
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
  if (detail && !passed) console.log(`        ${detail}`);
};

let reply = () => [200, {}];
const seen = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body) });
    const [status, json] = reply();
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(json));
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const jpeg = Buffer.from("not really a jpeg");
const request = { system: "SYSTEM PROMPT", image: { data: jpeg, type: "image/jpeg" }, texts: ["colors here", "What is this?"], effort: "low" };
const failure = async () => {
  try { await complete(request); return null; } catch (e) { return e; }
};

console.log("\n  CreateAI requests\n");

check("a CreateAI key selects CreateAI", provider === "createai");

reply = () => [200, {
  choices: [{ finish_reason: "stop", message: { role: "assistant", content: "  A bar chart of sales.  " } }],
  usage: { prompt_tokens: 1200, completion_tokens: 40 },
}];
const answer = await complete(request);
const sent = seen.at(-1);

check("posts to /v1/chat/completions", sent.method === "POST" && sent.url === "/v1/chat/completions", sent.url);
check("sends the key as a bearer token", sent.headers.authorization === `Bearer ${KEY}`);
check("names the configured model", sent.body.model === "aws/claude5_5_sonnet");
check("sends the system prompt first", sent.body.messages[0].role === "system" && sent.body.messages[0].content === "SYSTEM PROMPT");

const parts = sent.body.messages[1].content;
check("sends the image as a JPEG data URL", parts[0].type === "image_url" &&
  parts[0].image_url.url === `data:image/jpeg;base64,${jpeg.toString("base64")}`);
check("follows it with the texts in order", parts.slice(1).map((p) => p.text).join("|") === "colors here|What is this?");
check("doesn't send Anthropic-only settings", !("thinking" in sent.body) && !("output_config" in sent.body));
check("returns the trimmed answer", answer.text === "A bar chart of sales.");
check("reports usage in the server's terms",
  answer.usage.input_tokens === 1200 && answer.usage.output_tokens === 40, JSON.stringify(answer.usage));

reply = () => [200, { choices: [{ finish_reason: "stop", message: { content: [{ type: "text", text: "Part one." }] } }] }];
check("accepts content given as parts", (await complete(request)).text === "Part one.");

reply = () => [200, { choices: [{ finish_reason: "stop", message: { content: "" } }] }];
check("an empty answer is an error", (await failure())?.message === "The model returned nothing.");

reply = () => [200, { choices: [{ finish_reason: "content_filter", message: { content: null } }] }];
check("a filtered answer says the model declined", /declined/.test((await failure())?.message));

console.log("\n  Failures\n");

const echo = { error: { message: `bad request: ${KEY} What is this?`, type: "x", code: "invalid_api_key" } };
const cases = [
  [401, /rejected our credentials\. Check CREATEAI_API_KEY/],
  [403, /rejected our credentials/],
  [429, /usage limit was reached/],
  [400, /returned an error \(400\)/],
  [503, /returned an error \(503\)/],
];
for (const [status, expected] of cases) {
  reply = () => [status, echo];
  const error = await failure();
  const words = explainFailure(error);
  check(`${status} reads as "${words}"`, expected.test(words), words);
  check(`${status} keeps the key and the request out of the error`,
    ![error.message, words].some((s) => s.includes(KEY) || s.includes("What is this?")), error.message);
}

const before = seen.length;
const big = { ...request, image: { data: Buffer.alloc(4 * 1024 * 1024 + 1), type: "image/jpeg" } };
const tooBig = await complete(big).catch((e) => e);
check("an image over 4 MB is refused before sending", /too large/.test(tooBig?.message) && seen.length === before);

server.close();

const passed = results.filter(Boolean).length;
console.log(`\n  ${passed} of ${results.length} passed\n`);
process.exit(passed === results.length ? 0 : 1);
