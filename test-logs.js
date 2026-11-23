// Checks that the server's log holds what the privacy policy says it does, by
// running the real server with made-up credentials and reading what it prints.
//
//   node test-logs.js

import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8097;
const TOKEN = "webhook-token-for-tests";
const MEETING = "Mtg4Test-full-meeting-id-0123456789==";
const STREAM = "Strm4Tst-full-stream-id-0123456789";

const results = [];
const check = (name, passed, detail) => {
  results.push(passed);
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
  if (detail) console.log(`        ${detail}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function post(text, { signed = true } = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { "content-type": "application/json" };
  if (signed) {
    headers["x-zm-request-timestamp"] = ts;
    headers["x-zm-signature"] = "v0=" + crypto.createHmac("sha256", TOKEN).update(`v0:${ts}:${text}`).digest("hex");
  }
  return fetch(`http://127.0.0.1:${PORT}/`, { method: "POST", headers, body: text });
}

const event = (name, extra = {}) => JSON.stringify({
  event: name,
  payload: {
    meeting_uuid: MEETING, rtms_stream_id: STREAM, operator_id: "OPERATOR-ID-CANARY",
    server_urls: "wss://127.0.0.1:9", operator_name: "NAME-CANARY", question: "QUESTION-CANARY", ...extra,
  },
});

console.log("\n" + "-".repeat(70));
console.log("  Prism, what the server writes to its log");
console.log("-".repeat(70) + "\n");

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "prism-logs-test-"));
const server = spawn(process.execPath, [path.join(HERE, "index.js")], {
  cwd,
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(PORT), ZM_RTMS_CLIENT: "c",
    ZM_RTMS_SECRET: "s", ZM_RTMS_SECRET_TOKEN: TOKEN, ANTHROPIC_API_KEY: "k", VISION_MODEL: "m",
  },
});
let out = "";
server.stdout.on("data", (d) => { out += d; });
server.stderr.on("data", (d) => { out += d; });

let up = false;
for (let i = 0; i < 100 && !up; i++) {
  up = await fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.ok, () => false);
  if (!up) await wait(100);
}
check("The server starts", up);

await post(event("meeting.rtms_started"));
await post(event("meeting.rtms_started", { again: 1 }));                       // a repeat of the same stream
await post(event("meeting.rtms_started", { rtms_stream_id: STREAM + "-2", server_urls: undefined }));   // can't be joined
await post(event("meeting.rtms_stopped", { rtms_stream_id: STREAM + "-3" }));  // never started
await post(event("meeting.rtms_stopped"));
const bad = await post('not json, "BODY-CANARY"', { signed: false });
const badText = await bad.text();
await wait(1500);

const stopped = new Promise((r) => server.once("exit", r));
server.kill();
await stopped;

check("The steps of a stream are still in the log",
      /RTMS STARTED/.test(out) && /repeated/.test(out) && /unknown stream/.test(out) && /ended \(Zoom stopped/.test(out));
check("A failed join is still reported", /Could not join stream|refused to join stream/.test(out));
check("A stream can still be followed by the start of its ID", out.includes(`${STREAM.slice(0, 8)}...`));
check("No full stream ID is logged", !out.includes(STREAM));
check("No full meeting ID is logged, by us or by Zoom's SDK", !out.includes(MEETING));
check("No names, questions or user IDs are logged", !/NAME-CANARY|QUESTION-CANARY|OPERATOR-ID-CANARY/.test(out));
check("A body that can't be read isn't quoted in the log", !out.includes("BODY-CANARY"));
check("It is refused as a bad request", bad.status === 400);
check("And the reply has no stack trace or body in it", !/BODY-CANARY|node_modules| at /.test(badText), badText);

fs.rmSync(cwd, { recursive: true, force: true });

const failed = results.filter((r) => !r).length;
console.log("\n" + "-".repeat(70));
console.log(`  ${results.length - failed} of ${results.length} cases passed.`);
console.log("-".repeat(70) + "\n");
process.exit(failed ? 1 : 0);
