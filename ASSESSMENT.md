# Historical assessment of the imported baseline

> Pre-port findings, not current setup instructions. See the [README](README.md)
> for the implemented scope: local routing, Agent Comms-managed storage.

The import is a reproducible **legacy test baseline**, not a current release.
[Issue #637](https://github.com/boadij/pi-herdsman/issues/637) describes the
removed PCC API. [PR #951](https://github.com/boadij/pi-herdsman/pull/951)
provides the generic bootstrap boundary. Neither needs a core integration.

## Released contracts inspected

Inspected the npm latest tarballs on 2026-12-27, not repository main:

- [Pi 1.12.0](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.12.0):
  extension factories precede session startup; handlers run in load order.
  Session replacement invalidates captured contexts. Use the current session's
  context and close the previous endpoint on shutdown.
- [Herdsman 0.61.0](https://www.npmjs.com/package/pi-herdsman/v/0.61.0),
  `docs/reference/agent.md`: protocol 1 already fits. Register synchronously,
  reserve the shared UUID during prepare, bind after all child session-start
  handlers, then adopt and activate after readiness but before assignment.
  Failed validation must stop delivery. Continuation skips bootstrap entirely.
- [Agent Comms 0.3.0](https://www.npmjs.com/package/@howaboua/pi-agent-comms/v/0.3.0):
  the public `/context-sharing` module exports `connectNotesContextSharing`
  and `canonicalAgentName`. The service still exposes `describe`, `canCreateChild`,
  `createChild`, `bind`, `execute` and a single `registerRouter` slot.
  Its `verify()` is a no-op, not authentication. The settings file is now
  `<agentDir>/pi-agent-comms.json`, with settings under `notes`. Test with
  `storage: "local"` and `shareSubagentContext: true`. Identity storage
  `"session"` alone does not establish a local Notes backend. Confirm how to
  exclude server-backed reads and writes before claiming local-only support.

A temporary type probe mapped only the former Notes import to the new
context-sharing declarations. Without PCC it failed at the preflight import
and inferred callback type (TS2307/TS7006); with PCC 6.1.0 it passed. A native
ESM import confirmed the connector exports. Neither proves runtime compatibility.
The harness still assumes the former package, TypeScript entry, settings path
and versions. Agent Comms ships `index.js`; load one copy. Pi and Agent Comms
are MIT, Herdsman and this import Apache-2.0. No dependency source is vendored;
the source package has its own matching license and no separate NOTICE.

## What to keep and what to remove

**Read-only after exit.** The committed member's canonical file is authority.
`/saved-session-index`'s `findSavedNotesSessions` returns hints, not authority.
`/saved-session` exports `readSavedNotesSession` and `readBoundedSavedHistory`.
They filter the tree without preserving the complete header and session-wide
anchor evidence, and can accept append-only growth. Retention limits do not
cap bytes scanned. Do not reopen an authorized path with a second reader or
substitute a filtered branch for the original session.

Keep the single no-follow descriptor snapshot in `notes-saved-context.ts`:
safe ancestry, regular file, 64 MiB total, stable path and file, valid header,
tree, exact anchor and owner. Keep Pi's `SessionManager.inMemory` for branch
selection, never open a live writable session. Reuse Agent Comms snapshot
and history operations; compare `parseAttachmentNotes` on accepted records
with `exportAttachmentNotes` before deleting reconstruction. Test SQLite-only
notes, pruned history, branches and compaction against live results. Reject
incomplete evidence rather than return another owner's or misleading empty data.

**Routing and continuation.** Preserve `notes-local-membership.ts` and
`notes-local-endpoint.ts`: verify exact parent, family, native thread, canonical
file and committed claim, not labels. Retain private directories, socket and
credential validation, pending activation, bounded frames/concurrency,
deadlines, cancellation and cleanup. Only definite endpoint absence allows
unencrypted, owner-scoped, allowlisted saved reads; recheck absence after
reading. Deny writes, stale artifacts, malformed replies, authentication
failures, moved files, forks and resume races. Restore anchored continuations
without rebinding. Never bypass retirement.

**Lifecycle.** Request/available discovery works in either order, but
`src/notes/feature.js` starts Notes lazily during session startup and
`activation.js` gates availability. In `index.ts`, eager `describe` can
therefore reject a valid anchor. Register discovery immediately; defer restoration
until Notes is ready, before admitting any traffic or delegation. Test idle
resumed owners too, not just first prompts. Reject replacement and duplicate
routers. No adapter-before-Herdsman ordering should be needed for fresh bind.

**Context policy.** Remove PCC preflight, mailbox-based tool hiding, prompt
injection, tool blocking and role/reminder rewrites together. Agent Comms owns
rollover, tool exposure and persistence. Its `newWindowRequests: "off"` is
configuration, not a per-child guarantee. Document the loss of forced managed
reset denial. Verify authorized tool sets and continuity across rollover;
do not silently impose parent-wide settings.

## Baseline checks (macOS arm64, Node 26.8.1, npm 11.19.0, Herdr 0.9.5)

- Clean `npm ci`, typecheck, active/inactive startup and real family smoke
  passed with a canonical temporary directory. Default macOS temp ancestry
  failed the path guard. Do not relax it.
- Code-mode boundary assertions passed but emitted a stale-context diagnostic.
  Notebook failed before reset denial: nested exec reported
  `Export named 'findPackageJSON' not found in module 'node:module'`.
  Cause not established. Neither is clean proof of nested reset protection.
- CI runs install, types and both startup modes. No live model or current
  three-package end-to-end run. No remote routing or Board support.

## Original port plan

One PR, `port/agent-comms` - **feat: port local family sharing to Agent Comms**.
Estimate 150-300 added and 700-1,000 deleted lines excluding the lockfile.

1. Update manifest, lock, imports, settings and probe entry points together.
   Remove PCC policy. Prove a clean install, one Pi dependency graph, inactive
   opt-out and local-only admission without PCC.
2. Gate restoration on readiness. Exercise reversed load order, exact nested
   parent binding, rollback before first assignment, restart and continuation.
3. Compare real saved and live reads under the safeguards above. Delete only
   demonstrated duplication; retain the validated snapshot if parity fails.
4. Fold the wrong-parent case into the family smoke before removing duplicate
   boundary runners and reset-only probes. Keep real process exit, nested
   bidirectional reads/writes, saved write denial, stale endpoints, service
   replacement and moved/forked rejection. Run CI and the isolated family
   suite on the submitted revision; report residual gaps before review.
