// Checks that authorizing or refreshing without the RTMS event permissions says
// so. Both scripts are run for real, in a temporary folder, with Zoom's token
// endpoint replaced.
//
//   node test-scopes.js

import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { missingEventScopes } from "./scopes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STARTED = "rtms:read:rtms_started";
const STOPPED = "rtms:read:rtms_stopped";

const results = [];
const check = (name, passed, detail) => {
  results.push(passed);
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
  if (detail) console.log(`        ${detail}`);
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), "prism-scopes-test-"));

function run(script, args, scope) {
  const reply = JSON.stringify({ access_token: "a", refresh_token: "r", expires_in: 3599, scope });
  const stub = `globalThis.fetch = async () => new Response(${JSON.stringify(reply)}, { status: 200 });`;
  fs.writeFileSync(path.join(root, ".tokens.json"), JSON.stringify({ refresh_token: "old" }));
  const out = spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(stub)}`, path.join(HERE, script), ...args],
    {
      cwd: root, encoding: "utf8",
      env: { PATH: process.env.PATH, ZM_RTMS_CLIENT: "c", ZM_RTMS_SECRET: "s", ZOOM_LENS_PUBLIC_URL: "https://example.test" },
    },
  );
  const saved = JSON.parse(fs.readFileSync(path.join(root, ".tokens.json"), "utf8"));
  const warning = out.stderr.split("\n").find((l) => l.startsWith("WARNING")) ?? "";
  return { warning, saved: saved.access_token === "a", status: out.status };
}

console.log("\n" + "-".repeat(70));
console.log("  Prism, permissions for Zoom's events");
console.log("-".repeat(70) + "\n");

check("Nothing is missing when both are granted",
      missingEventScopes(`zoomapp:inmeeting ${STARTED} ${STOPPED}`).length === 0);
check("A grant with no scopes at all is missing both", missingEventScopes(undefined).length === 2);
check("A similar name doesn't count",
      missingEventScopes("rtms:read:zcc_voice_rtms_started rtms:read:zcc_voice_rtms_stopped").length === 2);

for (const [script, args] of [["zoom-auth.js", ["code"]], ["refresh-token.js", []]]) {
  const none = run(script, args, "zoomapp:inmeeting rtms:read:rtms_interrupted");
  check(`${script} warns when both are missing`,
        none.warning.includes(STARTED) && none.warning.includes(STOPPED), none.warning);
  check(`${script} still saves the token`, none.saved && none.status === 0);

  const half = run(script, args, `zoomapp:inmeeting ${STARTED}`);
  check(`${script} names only the one that is missing`,
        half.warning.includes(STOPPED) && !half.warning.includes(STARTED), half.warning);

  const both = run(script, args, `zoomapp:inmeeting ${STARTED} ${STOPPED}`);
  check(`${script} says nothing when both are granted`, both.warning === "" && both.saved);
}

fs.rmSync(root, { recursive: true, force: true });

const failed = results.filter((r) => !r).length;
console.log("\n" + "-".repeat(70));
console.log(`  ${results.length - failed} of ${results.length} cases passed.`);
console.log("-".repeat(70) + "\n");
process.exit(failed ? 1 : 0);
