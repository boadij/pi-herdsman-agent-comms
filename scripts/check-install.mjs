import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import manifest from "../package.json" with { type: "json" };

function npm(cwd, ...args) {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd,
    encoding: "utf8",
  });
}

// Pi skips peer resolution. Neither installation may rely on checkout dependencies.
for (const shape of ["git", "packed"]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "bridge-install-")));
  try {
    console.log(`Checking ${shape} installation`);
    const flags = ["--legacy-peer-deps", "--no-audit", "--no-fund"];
    const target = join(root, "package");
    mkdirSync(target);
    let installed = target;
    if (shape === "git") {
      for (const file of [
        "package.json",
        "package-lock.json",
        ...manifest.files,
      ])
        cpSync(file, join(target, file), { recursive: true });
      npm(target, "install", "--omit=dev", ...flags);
    } else {
      const [pack] = JSON.parse(
        npm(process.cwd(), "pack", "--json", "--pack-destination", root),
      );
      npm(
        target,
        "install",
        join(root, pack.filename),
        "--prefix",
        target,
        ...flags,
      );
      installed = join(target, "node_modules", manifest.name);
    }
    const entry = join(installed, manifest.pi.extensions[0]);
    const loader = new DefaultResourceLoader({
      cwd: root,
      agentDir: join(root, "agent"),
      noExtensions: true,
      noSkills: true,
      noContextFiles: true,
      additionalExtensionPaths: [entry],
    });
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    assert.deepEqual(errors, []);
    assert.deepEqual(
      extensions.map((extension) => extension.resolvedPath),
      [entry],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
