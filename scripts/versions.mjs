import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };

export const versions = {};
for (const name of [
  "@earendil-works/pi-coding-agent",
  "@howaboua/pi-agent-comms",
  "pi-herdsman",
]) {
  const file = new URL(`../node_modules/${name}/package.json`, import.meta.url);
  const { version } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(
    version,
    manifest.dependencies[name] ?? manifest.peerDependencies[name],
    name,
  );
  versions[name] = version;
}
