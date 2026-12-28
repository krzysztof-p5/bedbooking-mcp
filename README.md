# BedBooking-mcp

[![CI](https://github.com/krzysztof-p5/bedbooking-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/krzysztof-p5/bedbooking-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** | [Polski](README_PL.md)

An [MCP](https://modelcontextprotocol.io) server that gives AI assistants (Claude, ChatGPT and other MCP clients)
access to the [BedBooking API](https://api.bed-booking.com/docs/): reservations, calendars, rooms, price lists,
invoices and more. Ask in plain language, for example *"Which rooms are free next weekend?"* or *"Show the
reservations arriving tomorrow"*.

> **Unofficial project.** It is not affiliated with, endorsed or supported by BedBooking. The name "BedBooking"
> only identifies the API this server works with.

## Features

- **59 tools**: 34 read, 21 write and 4 destructive, covering reservations, rooms, calendars, prices, objects,
  invoices, notifications, templates and dictionaries ([full list](docs/API-CATALOG.md)).
- **Read-only by default.** Writes need `--mode read-write`; deletions also need `--allow-destructive`.
  `--dry-run` shows a write request instead of sending it.
- **Narrow scope on demand**: limit the server to some tool groups (for example only reservations and rooms) or
  deny single tools.
- **The model never sees your credentials.** Locally they live in the system credential store (Windows Credential
  Manager, macOS Keychain, Secret Service); there are no tools for passwords or account settings.
- **Two ways to run it:**
  - **local** (stdio): the MCP client on your computer starts the server (Claude Desktop, Claude Code);
  - **remote** (Streamable HTTP + OAuth 2.1): one server of your own for all devices, including claude.ai on the
    web and on your phone, and ChatGPT. You sign in with your BedBooking login, optionally with an
    authenticator app code.

## Requirements

- Node.js 22.12 or newer (or Docker for the remote server)
- A BedBooking account with API access (premium plan)

## Getting started

| I want to… | Guide |
|---|---|
| Use it on my computer with Claude Desktop or Claude Code | [docs/INSTALL.md](docs/INSTALL.md) |
| Run my own server and connect claude.ai (web, desktop, mobile), Claude Code or ChatGPT | [docs/DEPLOY.md](docs/DEPLOY.md) |

The current release is **[v0.3.0](https://github.com/krzysztof-p5/bedbooking-mcp/releases/latest)** ([all releases](https://github.com/krzysztof-p5/bedbooking-mcp/releases),
[changes](CHANGELOG.md)). Quick look at the local setup:

```sh
git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
npm ci && npm run build
node dist/cli.js auth login          # asks for the BedBooking login and password
claude mcp add bedbooking --scope user -- node "$(pwd)/dist/cli.js"
```

Then ask: *"Show the BedBooking server status."*

> **Production data.** A BedBooking account usually holds real reservations and guest data. Start read-only, and
> when you enable writes, try `--dry-run` first. Guest data that the assistant reads is sent to your AI provider.

## Which client supports what

| Client | Local (stdio) | Remote server |
|---|---|---|
| Claude Desktop | yes | yes (custom connector) |
| claude.ai in the browser | no | yes |
| Claude mobile apps | no | yes, using connectors added on the web or in Claude Desktop |
| Claude Code | yes | yes |
| ChatGPT | no | Business and Enterprise/Edu plans, web only (see [DEPLOY.md](docs/DEPLOY.md#chatgpt)) |

## Documentation

User guides (English, with Polish versions):

| Document | Contents |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | Local installation, Claude Desktop and Claude Code, access options, troubleshooting |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Remote server: Docker or systemd, reverse proxy, Cloudflare, connecting Claude and ChatGPT |
| [CHANGELOG.md](CHANGELOG.md) | Changes between versions (in Polish) |

Design and project documents (in Polish):

| Document | Contents |
|---|---|
| [docs/REMOTE.md](docs/REMOTE.md) | Remote access design: OAuth 2.1, tokens, sign-in protection, threat model |
| [docs/SECURITY.md](docs/SECURITY.md) | Credential storage and threat model |
| [docs/ACCESS-MODES.md](docs/ACCESS-MODES.md) | Access levels, modes, groups, enforcement |
| [docs/SCOPE.md](docs/SCOPE.md) | Goals and scope |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Technology stack, layers, API specifics |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Milestones and progress |
| [docs/RELEASE.md](docs/RELEASE.md) | Publishing a release to npm and the MCP Registry |
| [docs/API-CATALOG.md](docs/API-CATALOG.md) | Every API operation: tool, access level, status (generated) |

## Status

Version 0.3.0. Local mode is in daily use; the remote server (`serve`) has been tested with claude.ai through a
temporary tunnel. The full setup has been verified on Windows; macOS and Linux are supported but less tested. The
package is not published to npm yet: install from a release tag as the guides show.

## Development

```sh
npm ci
npm test               # unit tests (never touch the real API)
npm run test:live      # read-only tests against the live API, after `auth login` (not in CI)
npm run check          # lint, formatting, types, tests, catalog, build: the same as CI
npm run build          # compile to dist/
npm run catalog        # regenerate docs/API-CATALOG.md after editing docs/api/operation-policy.json
npm run spec:fetch     # local copy of the vendor's API specification (ignored by git)
```

Contributions are welcome. Every behaviour change needs a test that would catch it breaking
([docs/TESTING.md](docs/TESTING.md)). Report security problems privately through
[GitHub security advisories](https://github.com/krzysztof-p5/bedbooking-mcp/security/advisories/new), not in public
issues.

## License

The code is available under the [MIT](LICENSE) license.

- The API specification belongs to its vendor and is not part of this repository (`npm run spec:fetch` downloads
  it locally). `docs/api/operations-index.json` holds only the list of operations (method, path, short
  description) needed to work with the API.
- Dependencies have their own licenses (MIT, ISC, BSD); see `node_modules/*/LICENSE`.
