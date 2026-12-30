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
- The extensions under [Other extensions](#other-extensions).
- The worktree root holds `sfdx-project.json` with a `packageDirectories` path.

### Other extensions

Zed cannot install an extension's companions for you. Install these from
**zed: extensions**:

| Extension | Gives Zed | Without it |
|---|---|---|
| [Salesforce](https://github.com/Damecek/zed-salesforce-extension) | the Apex language | `.cls` and `.trigger` files get nothing from Tatzeroko |
| XML | the XML language | metadata files get nothing from Tatzeroko |
| HTML | the HTML language | Zed installs it by default |

### Systems

| System | Activation without settings | With explicit settings (release 0.1.0) |
|---|---|---|
| Linux (arm64) | Checked in Zed 1.33.0, in a container under a virtual display | Scripted checks, the same way |
| Linux (x86-64) | Not checked | Scripted checks on a hosted runner under a virtual display |
| macOS (Apple silicon) | Protocol tests only, not in Zed | Scripted checks on a hosted runner |
| Windows | Not checked | Scripted checks on Windows Server |

A real Linux display, a client edition of Windows and remote (SSH) projects
have not been tried.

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

## Activation

Install the extension, open a Salesforce DX project at its root and trust it.
No Zed settings are needed: the server starts with the first Apex, JavaScript,
TypeScript, HTML or XML file you open, one per worktree.

In a folder without `sfdx-project.json`, Zed still starts a server for those
languages, because an extension cannot decline to without Zed showing a failure.
Tatzeroko then runs a few lines of JavaScript on Zed's Node
([`src/inactive_server.js`](src/inactive_server.js)) that offer no features,
and installs and writes nothing. It is listed as **Tatzeroko Language Server**
all the same. A `sfdx-project.json` that is not UTF-8 or valid JSON, or names no
`packageDirectories` path, is reported as a server failure.

To turn Tatzeroko off, for one project in `.zed/settings.json` or for all in
Zed's settings, exclude it from each language. Keep `"..."` for your other
servers:

```json
{
  "languages": {
    "Apex": { "language_servers": ["!tatzeroko-language-server", "..."] },
    "JavaScript": { "language_servers": ["!tatzeroko-language-server", "..."] },
    "TypeScript": { "language_servers": ["!tatzeroko-language-server", "..."] },
    "HTML": { "language_servers": ["!tatzeroko-language-server", "..."] },
    "XML": { "language_servers": ["!tatzeroko-language-server", "..."] }
  }
}
```

In a Salesforce DX project the extension still installs the TypeScript plugin and
adds it to vtsls, because an extension cannot read which servers are excluded.
Without a server the plugin does nothing.

A `language_servers` list without `"..."` runs only what it names, so add
`"tatzeroko-language-server"` to any list of yours that has none.

### Beside Salesforce's language servers

The Salesforce extension's own servers run too. Its 0.0.4 starts `apex-lsp`,
which needs a back end of its own (aer, or Jorje with Java): where that works,
Apex hover and completion are answered twice. To keep only one answer, turn its
servers off yourself:

```json
{
  "languages": {
    "Apex": { "language_servers": ["!apex-lsp", "!apex-language-server", "..."] },
    "JavaScript": { "language_servers": ["!lwc-language-server", "..."] },
    "HTML": { "language_servers": ["!lwc-language-server", "..."] }
  }
}
```

`apex-lsp` is the Apex server of its 0.0.4; `apex-language-server` and
`lwc-language-server` are those of 0.1.0, see [below](#with-salesforce-extension-010).
Settings from earlier versions of this README, which listed
`tatzeroko-language-server` first, keep working.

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
| Neither of its servers (turned off as above) | No duplicates, and nothing written to the project |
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

The extension ships no language server. The first time it is used in a
Salesforce DX project, Zed installs
the two pinned packages from npm into the extension's work folder, which needs
the registry. Later starts use that copy, offline too; a new extension version
installs its own pins over it. vtsls and Node.js are Zed's.

## Known limitations

- Outside Salesforce DX projects an idle Node process runs per worktree with a
  file of these languages (about 45 MB resident on Linux). It is a
  [workaround](docs/releasing.md#before-the-next-release) for Zed having no way
  to start a server only in some projects.
- Only the worktree's root is looked at. A DX project in a subfolder gets
  nothing, without a message: open its root as a worktree.
- A folder made into a DX project while open needs its language servers
  restarted, or Zed reopened.
- Nothing chooses between Tatzeroko and Salesforce's language servers for you,
  so hover and completion can be answered twice
  ([above](#beside-salesforces-language-servers)).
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

- No features? Check worktree trust, that the worktree's root holds
  `sfdx-project.json`, language associations and your `language_servers` lists,
  then run **editor: restart language server**.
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
