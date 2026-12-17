# Local installation

**English** | [Polski](INSTALL_PL.md) · [README](../README.md)

This guide covers local mode: the MCP client on your computer (Claude Desktop, Claude Code) starts the server.
Version 0.3.0 runs from a local copy of the repository; the package is not on npm yet (`npx bedbooking-mcp`).
By default the server is **read-only**; writes and deletions must be enabled explicitly
([Writes and deletions](#writes-and-deletions)).

claude.ai in the browser and on mobile, and ChatGPT, do not start local servers. They need the remote server
(one server for all devices, with sign-in using your BedBooking login): [DEPLOY.md](DEPLOY.md).

## Requirements

- Node.js 22.12 or newer (`node --version`)
- A BedBooking account with API access (premium plan)
- Windows, macOS or Linux; see [Notes per operating system](#notes-per-operating-system). The whole setup has been
  verified on Windows; macOS and Linux are supported but not yet verified live. The newest release and its notes:
  [Releases](https://github.com/krzysztof-p5/bedbooking-mcp/releases).

## 1. Download and build

```sh
git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
npm ci
npm run build
```

The commands are the same in PowerShell, the macOS Terminal and a Linux shell. You will enter the path to
`dist/cli.js` in this folder in the client configuration below. Always use the **full** path, for example
`C:\Users\jan\bedbooking-mcp\dist\cli.js`, `/Users/jan/bedbooking-mcp/dist/cli.js` or
`/home/jan/bedbooking-mcp/dist/cli.js`.

## 2. Save your BedBooking credentials

```sh
node dist/cli.js auth login     # asks for the BedBooking login and password
node dist/cli.js auth status    # checks that the credentials are saved
```

The login and the SHA-1 hash of the password go to the system credential store (Windows Credential Manager, macOS
Keychain, Secret Service on Linux). Do not put them in the MCP client's configuration file. Details (in Polish):
[SECURITY.md](SECURITY.md). If there is no system credential store (Linux without a desktop, a container),
`auth login` fails right away, before asking for the password; then see
[Linux without a desktop](#linux-without-a-desktop).

`auth logout` removes the saved credentials.

## 3a. Claude Desktop

Open the configuration file (in the app: *Settings → Developer → Edit Config*):

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

(Claude Desktop has no official Linux version; use Claude Code there.) Add the server:

```json
{
  "mcpServers": {
    "bedbooking": {
      "command": "node",
      "args": ["C:\\Users\\jan\\bedbooking-mcp\\dist\\cli.js"]
    }
  }
}
```

In JSON, backslashes must be doubled (`C:\\Users\\…`). On macOS the path looks normal
(`"/Users/jan/bedbooking-mcp/dist/cli.js"`), and `"command"` should be the **full path to node**; see
[macOS](#macos). Restart Claude Desktop. The `bedbooking_*` tools appear in the tool list.

## 3b. Claude Code

```sh
# macOS / Linux
claude mcp add bedbooking --scope user -- node /home/jan/bedbooking-mcp/dist/cli.js
# Windows (PowerShell)
claude mcp add bedbooking --scope user -- node C:\Users\jan\bedbooking-mcp\dist\cli.js

claude mcp list
```

`--scope user` makes the server available in all projects; without it, only in the current folder.

## 4. Check

Ask the assistant: *"Show the BedBooking server status"*. The `bedbooking_server_info` tool shows the version, the
mode (`read-only` by default), the enabled groups and whether the server is signed in. Then try, for example:
*"What reservations do I have next week?"*

## Notes per operating system

### Windows

- Credentials: Credential Manager (*Control Panel → Credential Manager → Windows Credentials*, entry
  `bedbooking-mcp`). It is always available, so an `.env` file is not needed and has no default location.
- `--config-file` works, but the server does not check the file's permissions (Windows uses ACLs, not `chmod`
  modes). Keep the file in your profile (`C:\Users\jan\…`), not in a shared folder.
- A server running in WSL is a separate Linux; see [Linux without a desktop](#linux-without-a-desktop). With Claude
  Desktop it is simpler to run it directly on Windows.

### macOS

- Credentials: the keychain (*Keychain Access* app, entry `bedbooking-mcp`). If macOS asks whether `node` may use
  the keychain item (for example after a Node update), choose *Always Allow*.
- **Claude Desktop does not see the Terminal's PATH**, so `node` installed with Homebrew or nvm may not be found
  ("spawn node ENOENT"). In `"command"`, put the output of `which node`, for example `"/opt/homebrew/bin/node"` or
  `"/Users/jan/.nvm/versions/node/v22.12.0/bin/node"` (the nvm path changes with the Node version).

### Linux with a desktop

- Credentials: Secret Service, i.e. GNOME Keyring, KWallet or KeePassXC with Secret Service integration enabled.
  The keyring must be unlocked (this usually happens when you log in to the desktop).
- The server requires Secret Service and does not use the kernel keyring: the entry would disappear after a reboot
  and would not be visible to a client running in another session.
- When you connect to this machine over SSH, the desktop session's keyring is usually not available; then see below.

### Linux without a desktop

On a server without a graphical session, over SSH, in a container or in WSL there is usually no Secret Service and
`auth login` ends with "the system credential store is unavailable". Keep the credentials in the file
`~/.config/bedbooking-mcp/.env` (or `$XDG_CONFIG_HOME/bedbooking-mcp/.env`), which the server reads itself:

```sh
mkdir -p ~/.config/bedbooking-mcp
umask 077
read -rs -p 'BedBooking password: ' P; echo
{
  echo 'BEDBOOKING_USERNAME=jan@example.com'
  printf 'BEDBOOKING_PASSWORD_SHA1=%s\n' "$(printf '%s' "$P" | sha1sum | cut -d' ' -f1)"
} > ~/.config/bedbooking-mcp/.env
unset P
chmod 600 ~/.config/bedbooking-mcp/.env
node dist/cli.js auth status    # "source: env file"
```

`read -s` neither shows the password nor saves it in the shell history. The file holds only the SHA-1 hash: the
server rejects `BEDBOOKING_PASSWORD` (a plain password). It also refuses to start when anyone else can read the file
(`chmod 600`) or when the file contains an unknown key. The file may also hold server options, for example
`BEDBOOKING_GROUPS` (see [Limiting the scope](#limiting-the-scope)); variables set in the process environment take
precedence.

Point to a file elsewhere with `--config-file`, for example `"args": ["/opt/bedbooking-mcp/dist/cli.js",
"--config-file", "/home/jan/bedbooking.env"]` (also `node dist/cli.js auth status --config-file …`).

## Writes and deletions

By default the server only reads. Write tools (reservations, prices, rooms, amenities, the object, dictionaries…)
are enabled with `--mode read-write`, and deletions and irreversible operations additionally with
`--allow-destructive`, for example `"args": ["…\\dist\\cli.js", "--mode", "read-write"]`. A BedBooking account is
usually production data: start with `--dry-run`, which shows the request instead of sending it.

## Limiting the scope

Arguments go after the path to `cli.js`, for example
`"args": ["…\\dist\\cli.js", "--groups", "reservations,rooms,calendars"]`. Each option has an environment variable
that can also be set in the `.env` file:

| Option | Variable | Meaning |
| --- | --- | --- |
| `--mode read-only\|read-write` | `BEDBOOKING_MODE` | Default `read-only` |
| `--allow-destructive` | `BEDBOOKING_ALLOW_DESTRUCTIVE` | Deletions and bulk overwrites; needs `read-write` |
| `--groups <list>` | `BEDBOOKING_GROUPS` | Only these groups, optionally with `:ro` / `:rw`, for example `reservations:rw,prices:ro` |
| `--deny-tools <list>` | `BEDBOOKING_DENY_TOOLS` | Tools to remove, for example `bedbooking_rooms_delete` |
| `--dry-run` | `BEDBOOKING_DRY_RUN` | Describe writes instead of sending them |

Groups: `reservations`, `calendars`, `rooms`, `amenities`, `objects`, `prices`, `invoices`, `notifications`,
`templates`, `dictionaries`, `account`. A group suffix never raises access above `--mode`. Full rules (in Polish):
[ACCESS-MODES.md](ACCESS-MODES.md).

## Starting and stopping

You do not start or stop the server by hand: the MCP client does it. The server is the client's child process (each
client and each session has its own instance), talks over stdin/stdout and exits by itself when the client closes
the connection. That is why there is no `npm stop`: the client would treat a killed process as a server crash.

| Client | Restarting the server (for example after an update or a configuration change) |
| --- | --- |
| Claude Desktop | Quit the app completely (closing the window leaves it in the system tray: on Windows the icon next to the clock → *Quit*; on macOS *Claude → Quit*, ⌘Q) and start it again |
| Claude Code | The `/mcp` command in a session (reconnects the server) or a new session |

To see running instances:

```sh
# Windows (PowerShell)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -match 'bedbooking-mcp' | Select-Object ProcessId, CommandLine
# macOS / Linux
pgrep -fl bedbooking-mcp
```

Use `Stop-Process -Id <pid>` / `kill <pid>` only as a last resort, when the client hangs.

## Updating

First **quit the MCP clients** that use the server. On Windows a running instance keeps the credential store's
native module (`node_modules\@napi-rs\keyring-win32-x64-msvc\*.node`) open, and `npm ci` stops with an `EPERM` error,
leaving `node_modules` incomplete (then quit the client and run `npm ci` again).

```sh
git fetch --tags
git checkout v<new version>
npm ci
npm run build
```

Then start the MCP client again. You do not need to save the credentials again.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "BedBooking credentials are not configured. Run "bedbooking-mcp auth login"…" | No saved credentials: step 2 (`bedbooking-mcp` in messages means `node <path>/dist/cli.js`) |
| "BedBooking rejected the login or password…" | Wrong login or password. The server does not retry until you change them (to avoid locking the account). Run `auth login` again |
| "the system credential store is unavailable…" (Linux) | No Secret Service: [Linux without a desktop](#linux-without-a-desktop) |
| "env file … can be read by other users" | `chmod 600` on the `.env` file |
| HTTP 403 from the price list tools | Your BedBooking subscription plan does not include this feature |
| "spawn node ENOENT" (macOS) | Claude Desktop did not find `node`: use the full path in `"command"`, see [macOS](#macos) |
| `npm ci` fails with `EPERM … keyring….node` (Windows) | The server still runs in an MCP client: quit the client and repeat `npm ci`, see [Updating](#updating) |
| The client does not see the server | Check the full path to `dist/cli.js` and that `npm run build` was run. Server logs go to stderr (Claude Desktop: *Settings → Developer*; Claude Code: `claude mcp list`) |
