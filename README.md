# Tatzeroko for Zed

Code intelligence for Salesforce DX projects in [Zed](https://zed.dev): Apex,
Lightning web components and metadata. It runs the
[Tatzeroko](https://tatzeroko.dev) language server and, through Zed's own
TypeScript server (vtsls), types `@salesforce/...` imports in components.

It adds no grammar, parser or index of its own.

| Pinned package | Version |
|---|---|
| `@tatzeroko/language-server` | 0.5.1 |
| `@tatzeroko/typescript-plugin` | 0.4.1 |

Both pins are published on npm. Zed installs them in its extension work folder.
The extension is not yet in Zed's registry.

## Requirements

- Zed 1.33.0 (tested), its default vtsls for script types, and Node.js 18+
  for the server (this repository's tests run on 24). Zed resolves Node and npm.
- The [Salesforce extension](https://github.com/Damecek/zed-salesforce-extension),
  which gives Zed the Apex language.
- The HTML and XML extensions for templates and metadata.
- The worktree root holds `sfdx-project.json` with a `packageDirectories` path.

| System | State |
|---|---|
| macOS (Apple silicon) | Scripted checks in Zed 1.33.0 on a hosted runner, and protocol tests |
| Windows | The same, on Windows Server. A client edition of Windows has not been tried |
| Linux (x86-64) | The same, on a hosted runner under a virtual display. A real display has not been tried |
| Linux (arm64) | The same, in a container under a virtual display |

### Windows

The typings channel is a named pipe, which other users of the machine can open,
so both sides prove to each other that they hold one secret. The extension makes
a random secret per worktree, keeps it in its work folder in your profile and
gives it to the server and the plugin.

The secret is kept in two files of that folder: `plugins/<worktree>/secret` and
the loader beside it, `node_modules/tatzeroko-zed-plugin/index.js`. Both are as
private as the folder, so keep Zed's data folder in your profile and off shared
drives. The secret is not replaced on a schedule; to replace it, delete the
`secret` file and restart Zed. Uninstalling the extension removes the folder.
Zed's normal log does not hold the secret, but its `lsp` trace logging
(`ZED_LOG=lsp=trace`) and the RPC view of the language server logs show the
`initialize` request, secret included: remove it before sharing either.

## Install as a development extension

Install Rust via rustup and run `rustup target add wasm32-wasip2`. On Windows
rustup also needs the Visual Studio C++ build tools. First uninstall any other
copy of Tatzeroko: two extensions that name `tatzeroko-language-server` break
each other, and Apex imports lose their types. In Zed, run **zed: install dev extension** and select this repository. After
pulling changes, use **Rebuild** on the Extensions page.

## Enable it

Trust the project if appropriate. The server is opt-in. Prefer project settings
so unrelated worktrees avoid an activation error. Merge the following into
`.zed/settings.json` yourself, or use Zed settings for all worktrees.

```json
{
  "languages": {
    "Apex": {
      "language_servers": ["tatzeroko-language-server", "!apex-lsp", "!apex-language-server", "..."]
    },
    "JavaScript": {
      "language_servers": ["tatzeroko-language-server", "!lwc-language-server", "..."]
    },
    "TypeScript": { "language_servers": ["tatzeroko-language-server", "..."] },
    "HTML": {
      "language_servers": ["tatzeroko-language-server", "!lwc-language-server", "..."]
    },
    "XML": { "language_servers": ["tatzeroko-language-server", "..."] }
  }
}
```

- `Apex` gives Apex features. The `!` entries turn off the Salesforce
  extension's Apex server, so answers are not doubled: `apex-lsp` in its 0.0.4,
  `apex-language-server` from 0.1.0.
- `!lwc-language-server` turns off the LWC server that the Salesforce extension
  adds in 0.1.0. See below. It does nothing with 0.0.4.
- The others start the server when you open such a file without opening any Apex
  file, and give it their unsaved edits. `...` keeps vtsls and your other
  servers.

One server runs per worktree, whichever language starts it.

In a Salesforce DX project the extension installs the plugin and adds it to
vtsls whether or not the server is enabled. Without a server it does nothing.

If your Zed restricts extension capabilities, add these two entries to your
list, keeping the others:

```json
{
  "granted_extension_capabilities": [
    { "kind": "npm:install", "package": "@tatzeroko/language-server" },
    { "kind": "npm:install", "package": "@tatzeroko/typescript-plugin" }
  ]
}
```

## With Salesforce extension 0.1.0

Tried on Linux in Zed 1.33.0 with a build of its commit `b9b98af`, before it
reached Zed's registry.

| You run beside Tatzeroko | What happens |
|---|---|
| Neither of its servers (the settings above) | No duplicates, and nothing written to the project |
| Its LWC server | It writes `.forceignore`, `.sfdx/` and `lwc/jsconfig.json` into the project. Component completion in templates is listed twice and a component tag offers two definitions. You gain its template diagnostics and `lightning-*` completion. Salesforce types still follow unsaved Apex |
| Its Apex server as well, with the Jorje back end | Apex hover and completion are answered twice, and it writes the Apex standard library under `.sfdx/tools/` |

Its default back end, aer, was not tried.

## Local builds of Tatzeroko

Optional for package development. Skip this when testing the published pins.

Give the script a built core checkout with the typings channel, which it packs
with `pnpm`,
or a folder holding one prebuilt tarball of each package, which it installs as
they are:

```sh
node scripts/use-packages.mjs <core checkout | tarball folder>
```

Either way both are installed into `.local/packages`. To have Zed run them, write that
folder's absolute path to a file named `dev_packages` in the extension's work
folder (on macOS, as below), then restart Zed:

```sh
echo "$PWD/.local/packages" > "$HOME/Library/Application Support/Zed/extensions/work/tatzeroko-language-tools/dev_packages"
```

What the file names is run as code, which is why it is not a setting that a
project could bring. Delete it to go back to the pinned packages; while it is
there, Zed's log (`zed --foreground`) names the folder in use. On Windows the
folder is written as `/C:/...`.

## What you get

- **Apex:** definition, references, completion, signature help, outline, and
  hover on custom labels, SObjects, classes, methods, fields and local
  variables.
- **JavaScript and TypeScript:** types, hover, completion and definition for
  `@salesforce/...` imports, following unsaved Apex edits.
- **Templates:** definition and completion of child components and their `@api`
  properties. Names such as `{heading}`, `onclick={handleSave}` and `for:item`
  bindings lead to their declarations.
- **Metadata:** from permission sets, flows, Lightning pages and the like to the
  classes, fields and components they name, and the uses they make in **Find All
  References**.

Visualforce pages and components get controller and label navigation if you map
them to HTML: `"file_types": { "HTML": ["page", "component"] }`. Zed has no
Visualforce grammar.

Zed does not show type errors in plain JavaScript unless the file has
`// @ts-check` or the project enables `checkJs`. Types still appear in hovers
and completion.

## Installation behaviour

The extension ships no language server. The first time it is used, Zed installs
the two pinned packages from npm into the extension's work folder, which needs
the registry. Later starts use that copy, offline too; a new extension version
installs its own pins over it. vtsls and Node.js are Zed's.

## Known limitations

- With the plugin loaded, vtsls lists each TypeScript code action twice. It does
  so with any global tsserver plugin.
- Two windows on the same worktree share a session, unsaved edits included.
- Type errors in plain JavaScript need `// @ts-check` or `checkJs`.
- No template diagnostics or completion of template expressions; inherited
  members and scoped slots are not resolved.
- Native TypeScript 7 servers cannot load the plugin.
- Zed does not restart a server that crashed.
- Visualforce has controller and label navigation only, through HTML mode.
- On Windows, `lsp` trace logs hold the channel's secret (see [Windows](#windows)).
  Another local user can delay or block the channel, and no human has reviewed
  the transport.

## How scripts get their types

```text
Zed ──LSP── Tatzeroko server                      (one per worktree)
                 │ the typings channel: a Unix socket, or a named pipe on Windows
Zed ──LSP── vtsls ── tsserver + tatzeroko-zed-plugin
                                  └─ @tatzeroko/typescript-plugin/standalone
```

The server and the plugin are Tatzeroko's. The extension gives both one session
name per worktree: the server as an initialization option, the plugin in a
small loader module written from [`plugin/index.js.in`](plugin/index.js.in), since
Zed cannot pass settings to a tsserver plugin. Declarations stay in memory and
nothing is written to a project ([files and security](docs/security.md)).

Two windows on the same worktree share a session: each script then shows what
the server that spoke last holds, unsaved edits included.

## Development

Use Node 24. Rust is pinned in `rust-toolchain.toml`, which rustup follows, also
when Zed builds a development extension. The workflow checks need
[actionlint](https://github.com/rhysd/actionlint) and
[uv](https://docs.astral.sh/uv/).

```sh
npm ci
npm run validate                               # lint, Rust, WASM and end to end
node scripts/use-packages.mjs [source]         # without one: the pinned packages
npm test                                       # server and vtsls, end to end
node scripts/verify-project.mjs <workspace>    # read-only check of a project
```

The other commands are in [AGENTS.md](AGENTS.md). Commit messages follow
[Conventional Commits](https://www.conventionalcommits.org).

[`test/acceptance`](test/acceptance/README.md) drives real Zed before a release.

Close any editor that has `<workspace>` open before checking it, as it shares
the session. Releases: [docs/releasing.md](docs/releasing.md).

## Troubleshooting

- No server? Check worktree trust, root JSON, language associations and the
  server list. Open each DX root as a worktree. Do not enable two Apex providers
  unless you want overlapping answers.
- No script types? Check that vtsls and Tatzeroko both run, remove any stale
  developer override and restart both servers. A TypeScript 7 native server
  cannot load tsserver plugins.
- Check Zed's log for Node, npm capability or installation failures. First use
  and upgrades need registry access. Exact cached versions with intact entry
  points skip installation, and a package lacking one is installed again. If it
  still fails, close Zed, move the Tatzeroko work folder aside, and reopen
  online. Preserve intentional overrides separately. Avoid sharing logs
  containing private paths or code.
- Zed does not restart a server that crashed: run **editor: restart language
  server**.

## Verification

The [acceptance checklist](docs/acceptance.md) records what was checked in Zed
and what was not.

## Licence

[Apache 2.0](LICENSE).
