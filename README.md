# pi-herdsman-agent-comms

Share Notes and history across a [Herdsman](https://github.com/boadij/pi-herdsman)
family on one machine. Use the existing Agent Comms tools. No PCC dependency,
extra sharing setting, Board integration or changes to Herdsman.

**Local routing does not mean local storage.** This extension uses Unix sockets
on the same machine. Agent Comms controls storage. If you choose server storage,
Notes may leave the machine. Select local storage in `/notes` for local data.

## Try it from a checkout

Use a POSIX host with Herdr, Node 26 and npm 11. From the repository root,
install the locked dependencies and launch Pi with one copy of each extension:

```sh
npm ci
./node_modules/.bin/pi --no-extensions \
  -e ./node_modules/pi-herdsman/dist/index.js \
  -e ./node_modules/@howaboua/pi-agent-comms/index.js \
  -e ./index.ts
```

This uses Pi 1.12.0, Herdsman 0.61.0 and Agent Comms 0.3.0. The flags above
apply to the parent. In each participating Agent definition, load the same
extensions (use absolute paths in `extensions` if `noExtensions: true`).
Allow the `notes` and `history` tools where needed. Keep session directories
private, canonical and free of symlink ancestors.

1. Activate Notes and enable **Share subagent context** in `/notes` before
   delegating. The setting controls admission of new children, not revocation
   or retroactive enrollment. Without opt-in, fresh delegation skips sharing.
2. Delegate normally. Use the announced native Agent path, not the Herdsman
   label. For example, read `/<session-id>/notes/status.md` from a sibling.
3. All admitted members, including siblings and nested Agents, can read
   history and **edit each other's live Notes** through the router. This grants
   no additional Herdsman control rights. Only share within a trusted family.

## Continuity and limits

- After graceful exit the adapter only reads saved session data. It cannot
  recover server-only changes or data absent from the saved branch. It rejects
  changed, malformed or oversized (over 64 MiB) files, moved or forked sessions,
  ambiguous endpoint artifacts and writes to stopped owners.
- Resume the original session file through Herdsman. Continuation restores
  membership, never rebinds a used session or overrides retirement. Do not mix
  adapter versions in a running family. Restart after service replacement.
- Credentials and membership records rely on private filesystem permissions.
  They do not isolate untrusted processes running as your OS user. Routing
  restrictions do not govern independent access through an Agent Comms server.
- Agent Comms owns context windows, reminders and rollover. Unlike the
  [original import](ASSESSMENT.md), this version does not block `new_context`.
  Configure that policy in Agent Comms.

## Development

```sh
npm run typecheck
npm run smoke:startup
npm run smoke:startup -- --reverse
npm run smoke:startup -- --opt-out
npm run smoke:startup -- --inactive
npm run smoke:family
npm run smoke:family -- --reverse
```

CI runs the type and startup checks. The family check also needs Herdr
0.9.5 on PATH. It launches real processes with scripted responses and local
storage, leaves temporary evidence, and disables context retirement to exercise
continuation. It does not test a live model or a Notes server.

## Origin and license

[FireTheDevil's standalone implementation](https://github.com/FireTheDevil/pi-herdsman/tree/d17aac6e637c9bfb7b29891994ca149dcb3927c6/packages/pi-herdsman-notes-compaction)
was extracted from `port/notes-sharing-0.55` with git filter-repo. The sole
path commit, its authorship and original documentation are preserved at
[`import/notes-sharing-0.55`](https://github.com/boadij/pi-herdsman-agent-comms/tree/5ad98c3f45c7dbb5773da3f45f1d42a12e600043).
The tag's root tree matches the source subtree
`99ebee4f92a892c6d329b01e2089566a7a7740a8`. Standalone setup changed
package metadata, dependency locking, ignore rules, documentation and CI only.

[Apache-2.0](LICENSE), unchanged from the standalone package.
