# Pi Herdsman Agent Comms

- Keep this a same-machine bridge. Herdsman owns Agent lifecycle, Agent Comms
  owns Notes, history, storage and context policy. No PCC or Board coupling.
- Preserve exact session and family verification. Only an absent endpoint
  permits saved reads. Never fall back on ambiguous state or failed authentication.
- Use the published integration APIs. Do not edit sibling repositories.
- Use the Node version in `.nvmrc` and `npm ci`. Before submitting run `npm run check`,
  `npm run check:install`, `npm run smoke:family` and `npm pack --dry-run`.
  For lifecycle changes also run `npm run smoke:family -- --reverse`.
- Use Conventional Commits and a PR against main. Report missing checks.
  Keep session logs, credentials and local profiles out of commits and PRs.
  Do not publish the package without explicit approval.
