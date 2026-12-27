# pi-herdsman-agent-comms

An independent Pi extension for local Notes and history sharing between
[Herdsman](https://github.com/boadij/pi-herdsman) parents, children and nested Agents.

**Pre-port baseline.** This checkout still loads the former Notes package, not
[Agent Comms](https://github.com/IgorWarzocha/howaboua-agent-stuff).
It is not a supported installation for current Pi. See the [assessment and port plan](ASSESSMENT.md).

## Reproduce the baseline

Use Node 26 and npm 11 on Linux or macOS. Run from this checkout; npm scripts
use the locked local Pi binary, not a global installation. On macOS use a
canonical temporary directory (`export TMPDIR=/private/tmp`): the membership
checks reject symlink ancestors such as `/var` and `/tmp` there.

```sh
npm ci
npm run typecheck
npm run smoke:startup
npm run smoke:startup -- --inactive
```

The following scripted checks additionally require Herdr 0.9.5 on PATH.
They create temporary Pi profiles, workspaces and sessions, start real
processes and leave evidence in the printed temporary directories.

```sh
npm run smoke:family
npm run smoke:boundaries
npm run smoke:boundaries -- --notebook  # known failure, see assessment
```

The baseline pins Pi 1.6.1, Herdsman 0.55.0, Notes 0.0.19 and PCC 5.1.2.
Its probes load PCC when needed, then Notes, the probe, this adapter and
Herdsman. Continuation tests disable retirement, not a way to resume retired
sessions. Do not mix this profile with current packages.

## Origin and license

[FireTheDevil's standalone implementation](https://github.com/FireTheDevil/pi-herdsman/tree/d17aac6e637c9bfb7b29891994ca149dcb3927c6/packages/pi-herdsman-notes-compaction)
was extracted from `port/notes-sharing-0.55` with git filter-repo. The sole
path commit, its authorship and original documentation are preserved at
[`import/notes-sharing-0.55`](https://github.com/boadij/pi-herdsman-agent-comms/tree/5ad98c3f45c7dbb5773da3f45f1d42a12e600043).
The tag's root tree matches the source subtree
`99ebee4f92a892c6d329b01e2089566a7a7740a8`. Standalone setup changed
package metadata, dependency locking, ignore rules, documentation and CI only.

[Apache-2.0](LICENSE), unchanged from the standalone package.
