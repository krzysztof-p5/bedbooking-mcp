# Remote server: deployment and connecting clients

**English** | [Polski](DEPLOY_PL.md) · [README](../README.md)

`bedbooking-mcp serve` runs the server over MCP Streamable HTTP with OAuth 2.1 sign-in. One server of your own
serves all your devices: claude.ai in the browser, Claude Desktop, the Claude mobile apps, Claude Code and ChatGPT.
Nothing is installed on the devices. You sign in with your BedBooking login and password and, recommended, a code
from an authenticator app.

Each property owner runs **their own instance** for their own BedBooking account. Do not run one shared server for
several properties: guest data of other businesses would pass through it.

The design (tokens, sign-in protection, threat model) is described in [REMOTE.md](REMOTE.md) (in Polish). This guide
is the practical part.

```text
MCP client ──HTTPS :443──> reverse proxy (TLS) ──HTTP──> bedbooking-mcp serve (127.0.0.1:8787) ──HTTPS──> api.bed-booking.com
(claude.ai, ChatGPT,        Apache / Caddy /                ├─ /mcp        tools
 Claude Code…)              nginx, Cloudflare               ├─ /oauth/*    sign-in page and tokens
                                                            └─ /.well-known/*  OAuth metadata
```

## Contents

1. [What you need](#what-you-need)
2. [Get the code](#1-get-the-code)
3. [Configuration file](#2-configuration-file)
4. [Run the server](#3-run-the-server): [Docker](#option-a-docker) or [systemd](#option-b-systemd-without-docker)
5. [HTTPS reverse proxy](#4-https-reverse-proxy) and [Cloudflare](#cloudflare)
6. [Check the server](#5-check-the-server)
7. [Authenticator app](#6-authenticator-app-totp)
8. [Connect clients](#7-connect-clients): [Claude](#claude-claudeai-claude-desktop-mobile-apps), [Claude Code](#claude-code), [ChatGPT](#chatgpt)
9. [Everyday operation](#everyday-operation)
10. [Trying it without your own domain](#trying-it-without-your-own-domain)
11. [Configuration reference](#configuration-reference)
12. [Troubleshooting](#troubleshooting)

## What you need

- A Linux server reachable from the internet, with Docker (Compose v2) **or** Node.js 22.12+ and git.
- A host name used **only** by this server, for example `mcp.example.com` (the server answers at the root:
  `/oauth/*`, `/.well-known/*`), with a TLS certificate. Use your own domain or Cloudflare.
- **Port 443.** Claude connects only to the standard HTTPS port; a URL such as `https://example.com:8443/mcp` will
  not work.
- Your BedBooking login (premium plan with API access) and an authenticator app on your phone (Google Authenticator,
  Microsoft Authenticator, Aegis, 1Password, Bitwarden…).

claude.ai and ChatGPT connect to your server **from their own cloud**, not from your phone or computer. An address
in your local network, a VPN or Tailscale is not enough for them; it only works for clients that run on your own
devices (Claude Code).

## 1. Get the code

```sh
git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
```

## 2. Configuration file

The server reads its settings from a `.env` file. Start from [`deploy/bedbooking.env.example`](../deploy/bedbooking.env.example)
(where to put the file depends on how you run the server: see step 3). The minimum:

```sh
BEDBOOKING_MODE=read-write
BEDBOOKING_PUBLIC_URL=https://mcp.example.com/mcp
BEDBOOKING_SERVER_SECRET=...                  # output of: openssl rand -base64 32
BEDBOOKING_ALLOWED_USERS=your-login@example.com
BEDBOOKING_TOTP_REQUIRED=true
# Uncomment to allow ChatGPT (keep the Claude hosts):
#BEDBOOKING_OAUTH_REDIRECT_HOSTS=claude.ai,claude.com,chatgpt.com
```

- `BEDBOOKING_MODE` is the **most** a device can get; each device picks its own level when it signs in. Recommended
  remotely: `read-write` without `BEDBOOKING_ALLOW_DESTRUCTIVE`. Keep `read-only` if you only want to read.
- `BEDBOOKING_PUBLIC_URL` is the exact address clients will use, with the `/mcp` path. The server rejects requests
  whose `Host` header does not match it.
- `BEDBOOKING_SERVER_SECRET` protects all tokens: treat it like a password. Changing it signs out every device and
  changes the authenticator keys.
- `BEDBOOKING_ALLOWED_USERS`: the BedBooking logins that may sign in, separated by commas. Other logins are refused
  before anything is sent to BedBooking.
- `BEDBOOKING_TOTP_REQUIRED=true` is required in practice for a server on the internet: without it anyone who knows
  your login can try passwords against your BedBooking account (5 attempts per 15 minutes).
- `BEDBOOKING_OAUTH_REDIRECT_HOSTS`: where a sign-in may return. Default `claude.ai,claude.com` (localhost is always
  allowed, for Claude Code). Add `chatgpt.com` for ChatGPT.

The server **does not need** your BedBooking password in this file: each person signs in with their own
BedBooking login, and the tools run on their behalf. All settings: [Configuration reference](#configuration-reference).

The file must belong to the user the server runs as and have mode `600`. The server checks this, refuses unknown
keys and refuses to start on a missing or invalid value (exit code 2, the reason in the log).

## 3. Run the server

### Option A: Docker

[`deploy/compose.yaml`](../deploy/compose.yaml) runs the image as a non-root user (uid 1000) with a read-only file
system, no capabilities, memory and process limits, and the port published only on `127.0.0.1:8787` of the host.
The configuration is passed as a Docker secret, not as environment variables visible in `docker inspect`.

```sh
cp deploy/bedbooking.env.example deploy/bedbooking.env    # fill it in (git and Docker ignore *.env)
nano deploy/bedbooking.env
sudo chown 1000:1000 deploy/bedbooking.env && sudo chmod 600 deploy/bedbooking.env
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml logs -f            # expect "remote server started"
```

After the `chown`, edit the file with `sudo` (for example `sudo nano deploy/bedbooking.env`), then
`docker compose -f deploy/compose.yaml up -d` to apply changes.

### Option B: systemd (without Docker)

Check that Node.js is 22.12 or newer (`node --version`; Debian and Ubuntu packages are often older; use
NodeSource or the official binaries). The unit file expects `/usr/bin/node`; if `which node` shows another path,
change `ExecStart` in the unit.

```sh
# A system user without a login shell
sudo useradd --system --create-home --home-dir /home/bedbooking-mcp --shell /usr/sbin/nologin bedbooking-mcp

# Code and build, as that user (its home folder may be closed to others, so do not cd into it)
sudo -u bedbooking-mcp -H git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git /home/bedbooking-mcp/bedbooking-mcp
sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && npm ci && npm run build'

# Configuration: ~bedbooking-mcp/.config/bedbooking-mcp/.env, owned by bedbooking-mcp, mode 600
sudo -u bedbooking-mcp -H mkdir -p /home/bedbooking-mcp/.config/bedbooking-mcp
sudo install -o bedbooking-mcp -g bedbooking-mcp -m 600 /home/bedbooking-mcp/bedbooking-mcp/deploy/bedbooking.env.example /home/bedbooking-mcp/.config/bedbooking-mcp/.env
sudoedit /home/bedbooking-mcp/.config/bedbooking-mcp/.env

# Service
sudo cp /home/bedbooking-mcp/bedbooking-mcp/deploy/systemd/bedbooking-mcp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bedbooking-mcp
journalctl -u bedbooking-mcp -f                           # expect "remote server started"
```

The unit ([`deploy/systemd/bedbooking-mcp.service`](../deploy/systemd/bedbooking-mcp.service)) is hardened
(`ProtectSystem=strict`, `ProtectHome=read-only`, `NoNewPrivileges`, a system call filter). The server writes
nothing to disk.

## 4. HTTPS reverse proxy

The server listens only on `127.0.0.1:8787`; TLS ends at the reverse proxy. Requirements for any proxy:

- send the **whole host** to the server (do not limit it to `/mcp`: sign-in uses `/oauth/*` and `/.well-known/*`);
- **keep the original `Host` header**; otherwise every request gets `403`;
- a timeout above 120 s (the server's own request limit).

**Apache** (mod_proxy), ready file: [`deploy/apache/bedbooking-mcp.conf`](../deploy/apache/bedbooking-mcp.conf).
Change `ServerName` and the certificate paths, then:

```sh
sudo a2enmod ssl proxy proxy_http
sudo cp <repository>/deploy/apache/bedbooking-mcp.conf /etc/apache2/sites-available/
sudo a2ensite bedbooking-mcp && sudo apachectl configtest && sudo systemctl restart apache2
```

Recommended: also turn on HSTS, so that browsers use only HTTPS for this host. Run `sudo a2enmod headers`, uncomment
the `Header always set Strict-Transport-Security` line in the copied file and restart Apache.

**Caddy** (gets a Let's Encrypt certificate itself and keeps `Host` by default):

```caddy
mcp.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

**nginx:**

```nginx
server {
    listen 443 ssl;
    server_name mcp.example.com;
    ssl_certificate     /etc/ssl/mcp.example.com.pem;
    ssl_certificate_key /etc/ssl/mcp.example.com.key;
    add_header Strict-Transport-Security "max-age=31536000" always;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_read_timeout 130s;
    }
}
```

Open only ports 443 (and SSH) in the firewall. Port 8787 must not be reachable from outside.

### Cloudflare

Optional, but useful as a shield in front of the server:

- DNS record for `mcp` **proxied**; SSL/TLS mode **Full (strict)** with a Cloudflare *Origin CA* certificate on the
  server.
- Let only Cloudflare reach port 443: *Authenticated Origin Pulls* (commented-out lines in the Apache file) or a
  firewall that allows only Cloudflare IP ranges. Otherwise Cloudflare can be bypassed by connecting to the
  server's IP directly.
- **WAF exception for this host**: no *Bot Fight Mode*, no AI bot blocking and no challenges for `/mcp`,
  `/oauth/token`, `/oauth/register` and `/.well-known/*`. Anthropic's and OpenAI's servers call them and cannot
  pass a JavaScript challenge. The sign-in page (`/oauth/authorize`) opens in your own browser.
- A *rate limiting rule*, for example for `POST` requests to `/oauth/authorize`.
- Cloudflare ends a response after 100 s, before the server's limit (120 s); this is enough for the tools.

## 5. Check the server

From a computer outside the server, through the public address:

```sh
curl https://mcp.example.com/.well-known/oauth-protected-resource/mcp
# JSON with "resource" and "authorization_servers": ["https://mcp.example.com"]
curl https://mcp.example.com/.well-known/oauth-authorization-server
# metadata with /oauth/... endpoints
curl -i -X POST https://mcp.example.com/mcp
# 401 with a "WWW-Authenticate: Bearer resource_metadata=..." header
```

If something fails, the reason is in the server log (`request rejected` with the cause, for example a wrong
`Host`). Fix the configuration; do not weaken the checks.

## 6. Authenticator app (TOTP)

With `BEDBOOKING_TOTP_REQUIRED=true`, each allowed login needs a key in an authenticator app. The key is derived from
`BEDBOOKING_SERVER_SECRET`, so nothing is stored; this command shows it:

```sh
# Docker
docker compose -f deploy/compose.yaml run --rm bedbooking-mcp totp your-login@example.com --config-file /run/secrets/bedbooking_env
# systemd
sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && node dist/cli.js totp your-login@example.com'
```

Type the key into the app, or show the `otpauth://` address as a QR code (for example
`qrencode -t ansiutf8 "<address>"`) and scan it. The code is needed when a new device signs in, not on every use.
Changing `BEDBOOKING_SERVER_SECRET` changes the keys, so add them to the app again.

## 7. Connect clients

Whatever the client, signing in looks the same: the client opens your server's sign-in page (in Polish) in the
browser. It shows the app's name and **the address you will return to** (for example `claude.ai`). Enter:

- *Login BedBooking* and *Hasło BedBooking* (password),
- *Kod z aplikacji uwierzytelniającej* (the authenticator code),
- the access level for this device: *Tylko odczyt* (read only), *Odczyt i zmiany* (read and changes) or, if the
  server allows it, *Odczyt, zmiany i usuwanie* (also deletions),

then *Zaloguj i zezwól* (sign in and allow). The log shows `signed in`. A device stays signed in for up to 30 days;
after that it asks you to sign in again.

### Claude (claude.ai, Claude Desktop, mobile apps)

Checked against the Claude Help Center on 2026-12-17. Custom connectors are available on all plans (Free: one
custom connector).

**Pro, Max (personal account):**

1. In the browser or Claude Desktop, open *Customize → Connectors* (<https://claude.ai/customize/connectors>).
2. Click **+ Add** → **Add custom connector**.
3. Enter the URL `https://mcp.example.com/mcp` and click **Continue**.
4. Sign-in method: **OAuth**. OAuth client: **Automatic registration (DCR)** (*Register automatically*). Do not
   choose *Claude's OAuth client (CIMD)* or *Your own OAuth client*: this server supports only automatic
   registration.
5. Click **Add**, then **Connect**. Your server's sign-in page opens (see above).
6. In a chat, enable the connector with the **+** button → **Connectors**.

**Team and Enterprise:** only Owners and Primary Owners (on Enterprise also a custom role with *Manage access to
Libraries*) can add the connector: *Organization settings → Connectors*
(<https://claude.ai/admin-settings/connectors>) → **Add** → *Custom* → *Web*, with the same URL and automatic
registration. Members then find it in *Customize → Connectors* and click **Connect**. Each person signs in with
their own BedBooking login, which must be in `BEDBOOKING_ALLOWED_USERS`.

**Mobile apps (iOS, Android):** add the connector in the browser or in Claude Desktop. After that it is available in
the mobile app (adding connectors on mobile is still in beta).

**Claude Desktop** uses the connectors of your Claude account, so after the steps above it needs no configuration
file. (The local mode from [INSTALL.md](INSTALL.md) is a separate option.)

### Claude Code

```sh
claude mcp add --transport http --scope user bedbooking https://mcp.example.com/mcp
```

Then in a session: `/mcp` → `bedbooking` → **Authenticate**. The browser opens the sign-in page; after signing in it
returns to `http://localhost:…`, which the server always allows. `claude mcp list` shows the state.

Claude Code also works with a server in your local network or VPN (it connects from your computer), for example
`BEDBOOKING_PUBLIC_URL=http://localhost:8787/mcp` for a server on the same machine.

### ChatGPT

Checked against the OpenAI Help Center on 2026-12-17:

- Custom MCP servers are available only on **ChatGPT Business and Enterprise/Edu**, and only **on the web**
  (chatgpt.com), not in the mobile apps for adding. Plus and Pro are not listed.
- In a Business workspace only admins and owners can create and publish plugins for custom MCP servers. On
  Enterprise/Edu admins can give the *Create plugins with MCPs* permission to selected members.

Server side: add `chatgpt.com` to the allowed redirect hosts and restart the server:

```sh
BEDBOOKING_OAUTH_REDIRECT_HOSTS=claude.ai,claude.com,chatgpt.com
```

ChatGPT returns to `https://chatgpt.com/connector_platform_oauth_redirect` (the server announces RFC 9207 issuer
identification, so ChatGPT uses this fixed address). It registers through dynamic client registration (DCR), because
this server does not offer CIMD.

In ChatGPT:

1. Open **Plugins** (<https://chatgpt.com/plugins>), click **+** → **Add custom MCP server**.
2. Enter a name (for example *BedBooking*) and, optionally, a description.
3. Under **Connection**, enter `https://mcp.example.com/mcp`.
4. Authentication: **OAuth**.
5. Read the risk warning and select **I understand and want to continue**, then **Create as a plugin**.
6. Sign in on your server's sign-in page, review the tools that ChatGPT found, and install the plugin.
7. In a new conversation type `@` and select the plugin.

After an update that changes the tools, open the plugin on the Plugins page and click **Refresh**.

> Registration from ChatGPT (DCR) has been checked locally; a complete sign-in from ChatGPT has not been tested
> yet. If it fails, the server log shows why (for example `sign-in refused` or a rejected redirect address).
> Please report what you see.

### Other MCP clients

Any client that supports Streamable HTTP and MCP authorization (OAuth 2.1 with PKCE and dynamic client
registration) should work. Add the host the client returns to after sign-in to `BEDBOOKING_OAUTH_REDIRECT_HOSTS`
(clients on your own computer that return to `localhost` need nothing).

## Everyday operation

| Task | How |
| --- | --- |
| Logs | `docker compose -f deploy/compose.yaml logs -f` or `journalctl -u bedbooking-mcp -f`. Each tool call writes an `audit` line (who, client, tool, access level, result); passwords, tokens, tool arguments and guest data are never logged |
| Update (Docker) | `git fetch --tags && git checkout v<new> && docker compose -f deploy/compose.yaml up -d --build` |
| Update (systemd) | `sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && git fetch --tags && git checkout v<new> && npm ci && npm run build' && sudo systemctl restart bedbooking-mcp` |
| Restart | Devices stay signed in after a restart with the same `BEDBOOKING_SERVER_SECRET` |
| Remove a person | Remove the login from `BEDBOOKING_ALLOWED_USERS` and restart: they are cut off at once, even with a valid token |
| Sign out every device | Change `BEDBOOKING_SERVER_SECRET` (this also changes the authenticator keys) |
| Lost phone | Sign out every device as above; a single device cannot be revoked yet |
| Backup | Only the configuration file; the server keeps no other state |

## Trying it without your own domain

For a short test a temporary Cloudflare tunnel is enough (no account needed):

```sh
# 1. Start the server with BEDBOOKING_PUBLIC_URL=http://localhost:8787/mcp for now
node dist/cli.js serve --config-file bedbooking.env
# 2. In another terminal (Linux):
docker run --rm --network host cloudflare/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8787
#    Docker Desktop (Windows, macOS):
docker run --rm cloudflare/cloudflared tunnel --no-autoupdate --url http://host.docker.internal:8787
```

The tunnel prints an address `https://….trycloudflare.com`. Put it with `/mcp` into `BEDBOOKING_PUBLIC_URL` and
restart the server. Do not override the `Host` header in the tunnel (`--http-host-header`): the server checks that it
matches the public address. The tunnel has no guarantees: Cloudflare can close it after a few hours (clients get
`503`), and a new tunnel has a new address, so the connector must be added again. A new address may be unknown to
DNS for the first few minutes. During the test the sign-in page is on the internet, so keep the list of allowed
logins short, require TOTP, and stop the tunnel and the server afterwards.

## Configuration reference

General:

| Variable | Required | Meaning |
| --- | --- | --- |
| `BEDBOOKING_PUBLIC_URL` | yes | MCP endpoint address as clients see it, for example `https://mcp.example.com/mcp`. Must be `https` (except `localhost` / `127.0.0.1` for tests). Sets the endpoint path, the expected `Host` and the sign-in server address |
| `BEDBOOKING_HTTP_HOST` | no | Listen address; default `127.0.0.1` (the Docker image sets `0.0.0.0` inside the container) |
| `BEDBOOKING_HTTP_PORT` | no | Port; default `8787` |
| `BEDBOOKING_HTTP_ALLOWED_ORIGINS` | no | Allowed `Origin` headers of browser-based clients (exact values) |
| `BEDBOOKING_MODE` | no | Highest access a device can choose: `read-only` (default) or `read-write` |
| `BEDBOOKING_ALLOW_DESTRUCTIVE` | no | `true`: deletions can also be chosen; needs `read-write` |
| `BEDBOOKING_GROUPS`, `BEDBOOKING_DENY_TOOLS` | no | Limit tool groups or remove tools, as in [INSTALL.md](INSTALL.md#limiting-the-scope) |

Sign-in with BedBooking logins (default):

| Variable | Required | Meaning |
| --- | --- | --- |
| `BEDBOOKING_SERVER_SECRET` | yes | At least 32 random bytes in base64: `openssl rand -base64 32` |
| `BEDBOOKING_ALLOWED_USERS` | yes | BedBooking logins allowed to sign in, comma-separated (case-insensitive) |
| `BEDBOOKING_TOTP_REQUIRED` | no | `true`: an authenticator code is required at sign-in; default `false`. Set `true` for a server on the internet |
| `BEDBOOKING_OAUTH_REDIRECT_HOSTS` | no | Hosts a sign-in may return to; default `claude.ai,claude.com` (localhost always). ChatGPT: add `chatgpt.com` |

Instead of BedBooking sign-in you can use an external identity provider (WorkOS, Keycloak, Authentik, Auth0, Entra
ID…) with `BEDBOOKING_OAUTH_ISSUER`, `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` and the server's own BedBooking credentials.
This mode is described in [REMOTE.md](REMOTE.md#zewnętrzny-dostawca-tożsamości-opcjonalny) (in Polish). Settings of
both modes together stop the server from starting.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The server stops at start with exit code 2 | A missing or invalid setting; the log names it |
| "env file … must belong to the current user" / "can be read by other users" | Docker: `sudo chown 1000:1000` and `chmod 600` on `deploy/bedbooking.env`; systemd: the file must belong to `bedbooking-mcp` with mode `600` |
| Every request gets `403`, the log shows `request rejected` with `Host` | The proxy does not keep `Host` (Apache: `ProxyPreserveHost On`, nginx: `proxy_set_header Host $host`), or `BEDBOOKING_PUBLIC_URL` has another host |
| `404` on `/oauth/…` or `/.well-known/…` | The proxy forwards only `/mcp`; forward the whole host |
| Claude cannot connect at all | The URL has a port other than 443, the server is not reachable from the internet, or Cloudflare shows a challenge to Anthropic's servers (WAF exception) |
| Adding the connector fails with an error that mentions `BEDBOOKING_OAUTH_REDIRECT_HOSTS`, or the sign-in page says the app is unknown | The client's return host is not allowed (ChatGPT: add `chatgpt.com`). After changing the list and restarting, remove the connector and add it again |
| Sign-in refused although the password is right | The login is not in `BEDBOOKING_ALLOWED_USERS`, the authenticator code is wrong (check the phone's clock), or the login is locked for 15 minutes after 5 failed attempts. The log shows `sign-in refused` with the reason |
| After changing `BEDBOOKING_SERVER_SECRET` nothing works | Expected: every device must sign in again and the authenticator keys must be added again |
| `503` with a quick tunnel | Cloudflare closed the tunnel; start a new one and add the connector again |
