# Security policy

BedBooking-mcp holds the login to a BedBooking account, which gives full access to its reservations and guest data.
Security problems in it are taken seriously.

## Supported versions

Only the latest release gets security fixes. Upgrade before reporting, if you can.

## Reporting a vulnerability

Report it privately through
[GitHub security advisories](https://github.com/krzysztof-p5/bedbooking-mcp/security/advisories/new) (Security tab
→ *Report a vulnerability*). Don't open a public issue, pull request or discussion about it.

Please include:

- the version and how you run the server (`stdio` in a desktop client, or `serve` behind a reverse proxy);
- the steps to reproduce, and what an attacker gains;
- whether you have told anyone else.

Don't send real BedBooking credentials, tokens or guest data. If you need them to show the problem, describe them
instead.

This is a one-person project, maintained in spare time. You'll get a reply in the advisory, and a fix will be released
as soon as one is ready. You'll be credited in the advisory unless you'd rather not be.

## Scope

In scope: anything in this repository, for example:

- credentials or tokens leaking into logs, tool results, error messages or process arguments;
- a way around the access level (read-only, write, destructive) or the `--dry-run` mode;
- flaws in the built-in sign-in for remote access (OAuth, refresh tokens, TOTP) or in the HTTP server;
- a tool that reaches an API operation marked `excluded` in [docs/api/operation-policy.json](docs/api/operation-policy.json).

Out of scope:

- problems in the BedBooking API or the BedBooking service itself. BedBooking-mcp is an unofficial project, so report
  those to BedBooking;
- problems in a dependency, unless BedBooking-mcp uses it in an unsafe way. Report them to the dependency's maintainers;
- a deployment that ignores [docs/DEPLOY.md](docs/DEPLOY.md), for example a server reachable from the internet without
  TOTP.

How the server stores credentials and its threat model are described in [docs/SECURITY.md](docs/SECURITY.md)
(in Polish).
