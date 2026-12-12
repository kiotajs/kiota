# Changesets

Every pull request that changes a published package adds a changeset: run
`pnpm changeset`, pick the packages and the bump (patch, minor or major), and
write one or two sentences for the changelog. Commit the file it writes here.

The packages share one version (`fixed` in `config.json`), so a release always
bumps them together. On `main`, the release workflow keeps a "Version
packages" pull request open; merging it publishes to npm.
