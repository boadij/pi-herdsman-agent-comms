import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
  unlink,
  realpath,
} from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createConnection } from "node:net";

const packageDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
// Herdr nests its Unix socket under this profile; macOS TMPDIR is too long.
const root = await mkdtemp(join(await realpath("/tmp"), "nf-"));
const agentDir = join(root, "agent");
const cwd = join(root, "workspace");
const execute = promisify(execFile);
const evidence = { root, versions: {}, checks: [], cleanup: {} };
for (const key of Object.keys(process.env))
  if (/^(PI_HERDSMAN|HERDR|PI_SUBAGENT)_/.test(key)) delete process.env[key];
Object.assign(process.env, {
  PI_CODING_AGENT_DIR: agentDir,
  PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
  NOTES_FAMILY_ROOT: root,
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_STATE_HOME: join(root, "state"),
  HERDR_CONFIG_PATH: join(root, "herdr.toml"),
  HERDR_SESSION: "family",
});
await mkdir(agentDir, { recursive: true });
await mkdir(join(agentDir, "agents"));
await mkdir(join(agentDir, "pi-herdsman"));
await writeFile(
  join(agentDir, "pi-herdsman/config.json"),
  JSON.stringify({ contextRetirement: false, peerCommunicationEnabled: false }),
);
await mkdir(cwd);
await writeFile(join(root, "events.jsonl"), "");
await writeFile(
  join(root, "herdr.toml"),
  "[experimental]\nallow_nested = true\n",
);
await writeFile(
  join(agentDir, "pi-agent-comms.json"),
  JSON.stringify({
    notes: {
      storage: "local",
      active: "all",
      modelWhitelist: [],
      normalCompaction: false,
      noteSaveMarkers: false,
      rankedHistorySearch: false,
      shareSubagentContext: true,
      newWindowRequests: "unrestricted",
      taskCompletionRollover: false,
      idleMinutes: 0,
      taskBoundaryReminder: 0,
    },
  }),
);
const modules = join(packageDir, "node_modules");
const dependency = (name, entry) => join(modules, name, entry);
for (const [name, expected] of [
  ["@earendil-works/pi-coding-agent", "1.12.0"],
  ["@howaboua/pi-agent-comms", "0.3.0"],
  ["pi-herdsman", "0.61.0"],
]) {
  const metadata = JSON.parse(
    await readFile(dependency(name, "package.json"), "utf8"),
  );
  assert.equal(metadata.version, expected);
  evidence.versions[name] = metadata.version;
}
const extensions = [
  dependency("@howaboua/pi-agent-comms", "index.js"),
  join(packageDir, "index.ts"),
  dependency("pi-herdsman", "dist/index.js"),
];
if (process.argv.includes("--reverse")) extensions.reverse();
// Observe discovery and bootstrap before the adapter registers its listeners.
extensions.unshift(join(packageDir, "scripts/family-probe.mjs"));
for (const [name, children] of [
  ["family-child", ["family-leaf"]],
  ["family-leaf", []],
  ["family-sibling", []],
  ["family-foreign", []],
  ["family-bad", []],
])
  await writeFile(
    join(agentDir, "agents", name + ".md"),
    `---\nname: ${name}\nmodel: notes-family/probe\nthinking: off\nnoExtensions: true\nextensions: ${JSON.stringify(extensions)}\nnoSkills: true\ntools: [notes, history]\nagents: ${JSON.stringify(children)}\n---\nExecute the isolated acceptance task.\n`,
  );
const events = () =>
  readFileSync(join(root, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
async function wait(inspect, description, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await inspect();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timeout ${description}. Evidence ${root}`);
}
const herdr = async (args) => {
  const value = JSON.parse(
    (await execute("herdr", args, { env: process.env, cwd, timeout: 10000 }))
      .stdout,
  );
  return value.result ?? value;
};
const key = (owner) =>
  createHash("sha256")
    .update(JSON.stringify([owner.sessionId, owner.agentName]))
    .digest("hex");
let server;
let session;
let foreignSession;
let bus;
const extensionErrors = [];
const processes = [];
async function call(name, args, caller = session) {
  await wait(() => !caller.isStreaming, "root idle");
  let result;
  const unsubscribe = caller.subscribe((event) => {
    if (event.type === "tool_execution_end" && event.toolName === name)
      result = event;
  });
  try {
    await caller.prompt("FAMILY_CALL " + JSON.stringify({ name, args }));
    return await wait(() => result, name);
  } finally {
    unsubscribe();
  }
}
const request = (owner, params, namespace = "notes", callerBus = bus) =>
  new Promise((resolve, reject) =>
    callerBus.emit("notes-family:request", {
      request: {
        sessionId: owner.sessionId,
        agentName: owner.agentName,
        namespace,
        params,
      },
      resolve,
      reject,
    }),
  );
async function remotePi(file, mode) {
  const args = [
    "--mode",
    "rpc",
    "--no-extensions",
    "--no-skills",
    "--no-context-files",
    "--session",
    file,
    "--model",
    "notes-family/probe",
    ...extensions.flatMap((path) => ["--extension", path]),
  ];
  const child = spawn("pi", args, {
    cwd,
    env: process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const entry = { child, pid: child.pid, mode, output: "" };
  processes.push(entry);
  child.stdout.on("data", (chunk) => (entry.output += chunk));
  child.stderr.on("data", (chunk) => (entry.output += chunk));
  child.on("exit", (code, signal) => {
    entry.exit = { code, signal };
  });
  await wait(
    () =>
      events().some((e) => e.pid === child.pid && e.event === "started") ||
      entry.exit,
    mode + " starts",
  );
  child.stdin.write(
    JSON.stringify({
      id: mode,
      type: "prompt",
      message:
        "FAMILY_CALL " +
        JSON.stringify({
          name: "delegate_agent",
          args: {
            definition: "family-leaf",
            label: "rejected-clone",
            task: "must not arrive",
          },
        }),
    }) + "\n",
  );
  await wait(
    () => /"type":"agent_end"/.test(entry.output) || entry.exit,
    mode + " settles",
  );
  child.stdin.end();
  await wait(() => entry.exit, mode + " exits");
  await writeFile(join(root, mode + ".log"), entry.output);
  return entry;
}
try {
  await execute("herdr", ["integration", "install", "pi"], {
    env: process.env,
    timeout: 10000,
  });
  server = spawn("herdr", ["--session", "family", "server"], {
    env: process.env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  evidence.serverPid = server.pid;
  server.stderr.on("data", () => {});
  await wait(async () => {
    try {
      const status = await herdr(["status", "--json"]);
      if (status.server.running) return status;
    } catch {}
  }, "Herdr ready");
  const status = await herdr(["status", "--json"]);
  assert.equal(status.server.compatible, true);
  assert.equal(status.server.version, "0.9.5");
  evidence.herdr = status.server;
  process.env.HERDR_ENV = "1";
  process.env.HERDR_SOCKET_PATH = status.server.socket;
  const workspace = await herdr([
    "workspace",
    "create",
    "--cwd",
    cwd,
    "--label",
    "notes-family",
    "--no-focus",
  ]);
  evidence.workspace = workspace;
  process.env.HERDR_WORKSPACE_ID = workspace.workspace.workspace_id;
  process.env.HERDR_PANE_ID = workspace.root_pane.pane_id;
  process.env.HERDR_TAB_ID = workspace.tab.tab_id;
  const {
    createAgentSession,
    createEventBus,
    DefaultResourceLoader,
    SessionManager,
    SettingsManager,
  } = await import("@earendil-works/pi-coding-agent");
  async function createRoot(eventBus) {
    const settingsManager = SettingsManager.inMemory({
      compaction: { enabled: false },
    });
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      eventBus,
      additionalExtensionPaths: extensions,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    await loader.reload();
    assert.deepEqual(loader.getExtensions().errors, []);
    evidence.extensions ??= loader
      .getExtensions()
      .extensions.map((e) => e.path);
    const created = await createAgentSession({
      cwd,
      agentDir,
      resourceLoader: loader,
      settingsManager,
      sessionManager: SessionManager.create(cwd, join(root, "sessions")),
    });
    return created.session;
  }
  bus = createEventBus();
  session = await createRoot(bus);
  session.extensionRunner.onError((error) => extensionErrors.push(error));
  await session.bindExtensions({ mode: "rpc" });
  const model = session.modelRuntime.getModel("notes-family", "probe");
  assert.ok(model);
  await session.setModel(model);
  let result = await call("notes", {
    action: "write",
    path: "own",
    text: "parent durable",
  });
  assert.equal(result.isError, false, JSON.stringify(result));
  result = await call("delegate_agent", {
    definition: "family-child",
    label: "family-child",
    task: "FAMILY_CHILD native family acceptance",
  });
  assert.equal(result.result.details.ok, true, JSON.stringify(result));
  evidence.delegation = result;
  const child = await wait(
    () =>
      events().find(
        (e) => e.label === "family-child" && e.event === "live-ready",
      ),
    "child live",
    45000,
  );
  const leaf = await wait(
    () =>
      events().find(
        (e) => e.label === "family-leaf" && e.event === "live-ready",
      ),
    "nested leaf live",
    45000,
  );
  const owner = child.identity;
  const routing = owner.routing;
  result = await call("delegate_agent", {
    definition: "family-sibling",
    label: "family-sibling",
    task: "FAMILY_CHILD " + owner.agentName + "/notes/own",
  });
  assert.equal(result.result.details.ok, true, JSON.stringify(result));
  const sibling = await wait(
    () =>
      events().find(
        (e) => e.label === "family-sibling" && e.event === "live-ready",
      ),
    "sibling live",
  );
  assert.match(sibling.siblingRead, new RegExp("owner-" + owner.threadId));
  const liveAgents = [leaf, sibling, child];
  for (const live of liveAgents) {
    assert.equal(live.identity.agentName, "/" + live.identity.threadId);
    assert.equal(live.identity.sessionId, owner.sessionId);
    assert.ok(
      events().find(
        (e) =>
          e.event === "prepared" &&
          e.binding.agentName === live.identity.agentName,
      ),
    );
    const firstTask = events().findIndex(
      (e) => e.event === "task" && e.label === live.label,
    );
    const committed = events().findIndex(
      (e) => e.event === "bootstrap-commit" && e.agent === live.label,
    );
    assert.ok(committed >= 0 && committed < firstTask);
    assert.match(
      JSON.stringify(
        await request(live.identity, { action: "read_file", path: "own" }),
      ),
      new RegExp(live.identity.threadId),
    );
    await request(live.identity, {
      action: "write_file",
      path: "from-root",
      text: "root live write",
    });
    assert.match(
      JSON.stringify(
        await request(live.identity, {
          action: "read_file",
          path: "from-root",
        }),
      ),
      /root live write/,
    );
    assert.match(
      JSON.stringify(
        await request(
          { sessionId: owner.sessionId, agentName: "/" + owner.sessionId },
          { action: "read_file", path: "from-" + live.label },
        ),
      ),
      /reverse-/,
    );
    const pending = events().findIndex(
      (e) => e.event === "bootstrap-pending" && e.label === live.label,
    );
    assert.ok(pending >= 0 && pending < committed);
  }
  assert.equal(
    events().find((e) => e.label === "family-leaf" && e.event === "task").claim
      .parent.threadId,
    owner.threadId,
  );
  evidence.checks.push(
    "released native reservation and canonical child identities",
    "nested exact-parent admission",
    "pending before parent commit",
    "commit and activation before first assignment",
    "bidirectional live Notes reads and writes",
    "live sibling read through Notes tool",
  );
  const liveDescriptorFile = join(routing.directory, key(owner) + ".json");
  const liveDescriptor = JSON.parse(await readFile(liveDescriptorFile, "utf8"));
  const rootOwner = {
    sessionId: owner.sessionId,
    agentName: "/" + owner.sessionId,
  };
  const readParams = { action: "read_file", path: "own" };
  const direct = await request(rootOwner, readParams);
  const rootDescriptor = JSON.parse(
    await readFile(join(routing.directory, key(rootOwner) + ".json"), "utf8"),
  );
  const foreignBus = createEventBus();
  const paneVars = ["HERDR_WORKSPACE_ID", "HERDR_PANE_ID", "HERDR_TAB_ID"];
  const originalPane = paneVars.map((key) => process.env[key]);
  const foreignWorkspace = await herdr([
    "workspace",
    "create",
    "--cwd",
    cwd,
    "--label",
    "notes-foreign",
    "--no-focus",
  ]);
  const foreignPane = [
    foreignWorkspace.workspace.workspace_id,
    foreignWorkspace.root_pane.pane_id,
    foreignWorkspace.tab.tab_id,
  ];
  try {
    paneVars.forEach((key, index) => (process.env[key] = foreignPane[index]));
    foreignSession = await createRoot(foreignBus);
    foreignSession.extensionRunner.onError((error) =>
      extensionErrors.push(error),
    );
    await foreignSession.bindExtensions({ mode: "rpc" });
    await foreignSession.setModel(
      foreignSession.modelRuntime.getModel("notes-family", "probe"),
    );
    const seeded = await call(
      "notes",
      {
        action: "write",
        path: "own",
        text: "separate live family",
      },
      foreignSession,
    );
    assert.equal(seeded.isError, false, JSON.stringify(seeded));
    const delegated = await call(
      "delegate_agent",
      {
        definition: "family-foreign",
        label: "family-foreign",
        task: "FAMILY_CHILD second independent family",
      },
      foreignSession,
    );
    assert.equal(delegated.result.details.ok, true, JSON.stringify(delegated));
  } finally {
    paneVars.forEach((key, index) => (process.env[key] = originalPane[index]));
  }
  const foreign = await wait(
    () =>
      events().find(
        (e) => e.label === "family-foreign" && e.event === "live-ready",
      ),
    "foreign-family child live",
  );
  const foreignOwner = await new Promise((resolve) =>
    foreignBus.emit("notes-family:identity", { resolve }),
  );
  assert.notEqual(foreignOwner.sessionId, owner.sessionId);
  assert.equal(foreign.identity.sessionId, foreignOwner.sessionId);
  assert.match(
    JSON.stringify(
      await request(foreign.identity, readParams, "notes", foreignBus),
    ),
    new RegExp(foreign.identity.threadId),
  );
  assert.match(
    JSON.stringify(
      await request(foreignOwner, readParams, "notes", foreignBus),
    ),
    /separate live family/,
  );
  await assert.rejects(
    request(owner, readParams, "notes", foreignBus),
    /membership family mismatch/,
  );
  await assert.rejects(
    request(foreignOwner, readParams),
    /membership family mismatch/,
  );
  evidence.checks.push("live cross-family reads denied in both directions");

  const transported = await new Promise((resolve, reject) => {
    const socket = createConnection(rootDescriptor.address);
    let data = "";
    socket.setTimeout(6000, () =>
      socket.destroy(new Error("result transport deadline")),
    );
    socket.on("error", reject);
    socket.on("connect", () =>
      socket.write(
        JSON.stringify({
          kind: "execute",
          credential: rootDescriptor.nonce,
          caller: { agentName: owner.agentName, nonce: liveDescriptor.nonce },
          request: { ...rootOwner, namespace: "notes", params: readParams },
        }) + "\n",
      ),
    );
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch (error) {
        reject(error);
      }
    });
  });
  assert.equal(transported.kind, "result");
  assert.ok(direct.structuredContent);
  assert.deepEqual(transported.result, direct);
  evidence.checks.push(
    "full Notes result including structuredContent preserved by live transport",
  );
  liveAgents.push(foreign);
  for (const live of liveAgents)
    await writeFile(join(root, "release-" + live.label), "release");
  for (const live of liveAgents) {
    await wait(
      () =>
        events().some((e) => e.label === live.label && e.event === "shutdown"),
      live.label + " shutdown",
    );
    await wait(() => {
      try {
        process.kill(live.pid, 0);
        return false;
      } catch (error) {
        if (error.code === "ESRCH") return true;
        throw error;
      }
    }, live.label + " reaped");
  }
  const task = events().find(
    (e) => e.label === "family-child" && e.event === "task",
  );
  const sessionFile = task.claim.sessionFile;
  const descriptorFile = join(routing.directory, key(owner) + ".json");
  assert.equal(existsSync(descriptorFile), false);
  const savedHash = createHash("sha256")
    .update(await readFile(sessionFile))
    .digest("hex");
  assert.match(
    JSON.stringify(await request(owner, { action: "read_file", path: "own" })),
    new RegExp(owner.threadId),
  );
  await request(
    owner,
    { action: "list_items", agent_name: owner.agentName },
    "history",
  );
  await assert.rejects(
    request(owner, { action: "write_file", path: "stopped", text: "reject" }),
    /only.*reads/,
  );
  assert.equal(
    createHash("sha256")
      .update(await readFile(sessionFile))
      .digest("hex"),
    savedHash,
  );
  evidence.checks.push(
    "graceful stopped Notes and history reads are read-only",
  );
  await writeFile(descriptorFile, "{", { mode: 0o600 });
  await assert.rejects(
    request(owner, { action: "read_file", path: "own" }),
    /JSON|Unexpected|property/,
  );
  await unlink(descriptorFile);
  await writeFile(descriptorFile, JSON.stringify(liveDescriptor), {
    mode: 0o600,
  });
  await assert.rejects(
    request(owner, { action: "read_file", path: "own" }),
    /ENOENT|socket|endpoint/,
  );
  await unlink(descriptorFile);
  evidence.checks.push(
    "stale malformed and valid endpoint artifacts reject saved fallback",
  );
  const before = events().filter((e) =>
    e.event.startsWith("bootstrap-"),
  ).length;
  result = await call("resume_agent", {
    session: sessionFile,
    task: "FAMILY_CONTINUE original session without bootstrap",
  });
  assert.equal(result.result.details.ok, true, JSON.stringify(result));
  await wait(
    () =>
      events().some(
        (e) =>
          e.label === "family-child" && e.event === "live-ready" && e.continued,
      ),
    "continued assignment",
  );
  await wait(
    () =>
      events().filter(
        (e) => e.label === "family-child" && e.event === "shutdown",
      ).length === 2,
    "continuation shutdown",
  );
  assert.equal(
    events().filter((e) => e.event.startsWith("bootstrap-")).length,
    before,
  );
  assert.match(
    JSON.stringify(
      await request(owner, { action: "read_file", path: "continued" }),
    ),
    /original session continued/,
  );
  evidence.checks.push(
    "original native session and file restored by continuation without bootstrap",
  );
  result = await call("delegate_agent", {
    definition: "family-bad",
    label: "family-bad",
    task: "FAMILY_CHILD must not be delivered",
  });
  assert.equal(result.result.details.ok, false, JSON.stringify(result));
  assert.equal(result.result.details.error.details.stage, "bootstrap");
  evidence.rejectedBootstrap = result;
  assert.match(
    events().find(
      (e) => e.label === "family-bad" && e.event === "bootstrap-rejected",
    )?.error ?? "",
    /membership family mismatch/,
  );
  assert.equal(
    events().some(
      (e) =>
        e.label === "family-bad" &&
        ["task", "bind-attempt", "bound"].includes(e.event),
    ),
    false,
  );
  evidence.checks.push(
    "schema-valid wrong exact parent rejected before binding and task delivery",
  );
  const moved = join(root, "moved.jsonl");
  await copyFile(sessionFile, moved);
  const movedResult = await remotePi(moved, "moved");
  assert.match(
    movedResult.output,
    /original native session|continuity validation failed/,
  );
  assert.equal(
    events().some(
      (e) => e.pid === movedResult.pid && e.event === "bootstrap-prepare",
    ),
    false,
  );
  const fork = SessionManager.forkFrom(
    sessionFile,
    cwd,
    join(root, "forks"),
  ).getSessionFile();
  assert.ok(fork);
  evidence.sessions = { original: sessionFile, moved, fork };
  const forkResult = await remotePi(fork, "fork");
  assert.match(
    forkResult.output,
    /original native session|continuity validation failed/,
  );
  evidence.checks.push(
    "moved session and changed native identity reject admission and delegation",
  );
  assert.deepEqual(extensionErrors, []);
  await assert.rejects(
    new Promise((resolve, reject) =>
      bus.emit("notes-family:replace", { resolve, reject }),
    ),
    /service replacement/,
  );
  assert.equal(extensionErrors.length, 1);
  assert.equal(
    extensionErrors[0].event,
    "events:pi-notes-compaction:context-sharing:available",
  );
  assert.match(extensionErrors[0].error, /service replacement/);
  evidence.expectedReplacementError = extensionErrors[0];
  evidence.checks.push("service replacement reports error and fails closed");
  evidence.outcome = "passed";
} catch (error) {
  evidence.outcome = "failed";
  evidence.error = String(error.stack ?? error);
  evidence.extensionErrors = extensionErrors;
  process.exitCode = 1;
} finally {
  for (const activeSession of [foreignSession, session].filter(Boolean)) {
    try {
      await activeSession.extensionRunner.emit({
        type: "session_shutdown",
        reason: "quit",
      });
    } catch (error) {
      evidence.cleanup.sessionError = String(error);
    }
    activeSession.dispose();
  }
  for (const entry of processes) {
    if (!entry.exit) {
      entry.child.kill("SIGTERM");
      await wait(() => entry.exit, "auxiliary Pi cleanup", 5000).catch(() =>
        entry.child.kill("SIGKILL"),
      );
    }
    await writeFile(join(root, entry.mode + ".log"), entry.output);
  }
  if (server) {
    try {
      await execute("herdr", ["--session", "family", "server", "stop"], {
        env: process.env,
        timeout: 10000,
      });
    } catch (error) {
      evidence.cleanup.serverError = String(error);
      server.kill("SIGTERM");
    }
    await wait(
      () => server.exitCode !== null || server.signalCode !== null,
      "server stopped",
      5000,
    ).catch(() => server.kill("SIGKILL"));
    evidence.cleanup.server = {
      pid: server.pid,
      exitCode: server.exitCode,
      signal: server.signalCode,
    };
  }
  evidence.cleanup.managedPids = [
    ...new Set(
      events()
        .filter((e) => e.label !== "root")
        .map((e) => e.pid),
    ),
  ].map((pid) => {
    try {
      process.kill(pid, 0);
      return { pid, gone: false };
    } catch (error) {
      return { pid, gone: error.code === "ESRCH" };
    }
  });
  evidence.cleanup.auxiliaryPids = processes.map((entry) => ({
    pid: entry.pid,
    exit: entry.exit,
  }));
  if (
    evidence.cleanup.managedPids.some((entry) => !entry.gone) ||
    evidence.cleanup.serverError ||
    evidence.cleanup.sessionError
  ) {
    evidence.outcome = "failed";
    process.exitCode = 1;
  }
  await writeFile(
    join(root, "evidence.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(JSON.stringify(evidence, null, 2));
}
