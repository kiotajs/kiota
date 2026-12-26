# Security policy

## Supported versions

kiota is before 1.0. Security fixes go into the latest release only, so
upgrade all `@kiotajs/*` packages to the newest version to get them. The
packages share one version number.

| Version        | Supported |
| -------------- | --------- |
| Latest release | Yes       |
| Anything older | No        |

## Reporting a vulnerability

Please report security issues privately, not in a public issue or pull
request:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability** and describe the issue: the affected
   package and version, what an attacker can do, and how to reproduce it.

You'll get a first reply within seven days. Once a fix is released, we'll
publish a security advisory and credit you, unless you'd rather not be named.

## Scope

In scope: `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/fastify`,
`@kiotajs/testing` and `@kiotajs/openapi` as published to npm, and this
repository's release workflow.

Not in scope: vulnerabilities in Express, Fastify, Node.js or other dependencies
themselves (report those to their maintainers), and issues that need a
malicious application developer, such as unsafe handler code.
