# pi-herdsman-agent-comms

This bridge lets [Herdsman](https://github.com/boadij/pi-herdsman) Agents on
one machine share Notes and history through the existing Agent Comms tools.
Herdsman manages the Agents. Agent Comms manages the data. No PCC required.

## Install

On Linux or macOS with Pi and Herdr installed, run the following in the same
Pi profile. Skip packages you already have (`pi list`). The bridge installs
from Git. The npm commands install the latest releases. For the versions
tested together, see [package.json](package.json) (`dependencies` and
`peerDependencies`). Append `@<version>` to an npm package name to pin it.

```sh
pi install npm:pi-herdsman
pi install npm:@howaboua/pi-agent-comms
pi install git:github.com/boadij/pi-herdsman-agent-comms
herdr integration install pi
```

Start a fresh Pi session in a Herdr pane. Each participating session needs
all three extensions loaded once. If an Agent definition sets
`noExtensions: true`, list their absolute entry paths in `extensions`.
Allow the `notes` and `history` tools where needed.

## Share a note

In `/notes`, activate Notes, select **local storage** and enable **Share
subagent context** before delegating. This setting admits new children.
It does not enroll existing Agents or revoke earlier membership.

**Only enable sharing in a trusted family.** Siblings and nested Agents can
read history and edit each other's live Notes. Sharing grants no additional
Herdsman control rights.

Try this prompt with a parent that can delegate to at least one Agent:

> Save a random word in your note `challenge`. Delegate to a new Agent
> without telling it the word. Ask it to read your `challenge` note using
> the parent Notes path, write the word in its own `reply` note and finish.
> After it exits, read its `reply` note and compare the two words.

Use the announced Notes identity, not the Herdsman label. For example, the
child's reply is at `/<child-session-id>/notes/reply`.

**Local routing does not mean local storage.** The bridge uses Unix sockets
on one machine. We tested local storage, not server storage. If you select
server storage in Agent Comms, Notes may leave the machine.

## Update the bridge

Finish active Agent work, run the following, then restart Pi so the family
uses the same version throughout:

```sh
pi update git:github.com/boadij/pi-herdsman-agent-comms
```

## Continuity and limits

- After graceful exit the adapter only reads saved session data. It cannot
  recover server-only changes or data absent from the saved branch. It rejects
  changed, malformed or oversized (over 64 MiB) files, moved or forked sessions,
  ambiguous endpoint artifacts and writes to stopped owners.
- Resume the original session file through Herdsman. Continuation restores
  membership, never rebinds a used session or overrides retirement. Do not mix
  adapter versions in a running family. Restart after service replacement.
- Keep session directories private, canonical and free of symlink ancestors.
  Credentials and membership records rely on private filesystem permissions.
  They do not isolate untrusted processes running as your OS user. Routing
  restrictions do not govern independent access through an Agent Comms server.
- Agent Comms owns context windows, reminders and rollover. Unlike the
  [original import](https://github.com/boadij/pi-herdsman-agent-comms/blob/main/ASSESSMENT.md), this version does not block `new_context`.
  Configure that policy in Agent Comms.

## Development

To run from a checkout, use [the CI Node version](.github/workflows/ci.yml)
and its bundled npm. From the repository root:

```sh
npm ci
./node_modules/.bin/pi --no-extensions \
  -e ./node_modules/pi-herdsman/dist/index.js \
  -e ./node_modules/@howaboua/pi-agent-comms/index.js \
  -e ./index.ts
```

These flags apply to the parent only. For development, configure child
Agents to load the same checkout paths rather than the installed bridge.

```sh
npm run check
npm run check:install
npm pack --dry-run
npm run smoke:family
npm run smoke:family -- --reverse
```

`npm run check` checks formatting, TypeScript, lint and
startup (both load orders, sharing off and Notes inactive) on Linux and macOS.
Use `npm run format` to apply formatting. Linux CI also loads isolated Git
and packed installs using Pi's npm flags and runs the family check.

The family check needs the Herdr version pinned by Herdsman on PATH. It launches real processes with scripted responses and local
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
