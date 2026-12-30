# Agent instructions

The Zed extension for [Tatzeroko](https://github.com/tatzeroko/tatzeroko): a thin
adapter that runs the published language server and TypeScript plugin inside
Zed. It has no grammar, parser or index of its own; code intelligence belongs in
core, not here.

## Layout

| Path | Role |
|---|---|
| `src/lib.rs` | The extension, built to WASM: installs the pinned npm packages, starts the server with Zed's Node, configures vtsls. |
| `plugin/index.js.in` | Loader written per worktree into Zed's extension work folder, because Zed cannot pass plugin settings. |
| `extension.toml` | Extension ID, version and language-server registration. |
| `scripts/` | Package setup for tests, and a read-only check of a project. |
| `test/*.test.mjs` | Protocol tests of the server and vtsls, and release checks. |
| `test/acceptance/` | Drives real Zed before a release. |

## Commands

Rust comes from `rust-toolchain.toml` (rustup installs it). Node 24.
`actionlint` and `uv` must be on the PATH for the workflow checks.

```sh
npm ci
npm run validate       # everything below, in order
npm run lint           # Biome; lint:fix applies fixes
npm run lint:actions   # actionlint
npm run lint:zizmor    # zizmor, offline, at the version CI runs
npm run lint:commits   # commits since origin/main
npm run check:rust     # fmt, unit tests, clippy for WASM
npm run build:wasm
npm run packages       # fetch the pinned packages into .local/; npm test needs it
npm test               # server and vtsls, end to end
npm run verify         # read-only check of the test fixture
```

Run tools through a package script or `npx --no-install`, never plain `npx`.

The actionlint and zizmor versions and digests are written in
`.github/workflows/ci.yml`; `lint:zizmor` in `package.json` names zizmor's
version too. Move them together.

Never run `test/acceptance/zed.mjs` on a developer's machine: it types into the
focused window, stops Zed and removes logs. It is for the `Acceptance` workflow.

## Testing

- Changes to `src/` or `plugin/` need `check:rust`, `build:wasm` and `npm test`.
- Changes to the pins need the steps in [docs/releasing.md](docs/releasing.md).
- Test projects under `test/fixtures/` and `test/acceptance/project/` are data:
  tests find positions in their text, so Biome leaves them alone.
- Protocol tests do not run Zed. Say so when reporting a change to how Zed
  behaves.

## Constraints

- Never write to the user's workspace or change their or Zed's settings.
  Declarations stay in memory. The package installs, the loader and the Windows
  secret live in Zed's extension work folder.
- Runtime packages are pinned to exact published versions.
- The extension ID `tatzeroko-language-tools` cannot change.
- Activation is opt-in (`opt_in_languages`). Changing it is the follow-up below,
  not part of other work.
- Third-party actions are pinned to full commit SHAs.

## Git

- Do not commit, push, tag, publish or trigger remote CI unless asked.
- Commit messages follow Conventional Commits.
- Do not add AI co-author trailers, promotional footers or agent session links.
- Do not rewrite history or move a release tag.

## Follow-up, not started

**Zero-configuration activation** is a product requirement: Tatzeroko should
work after installation, without the user editing Zed's settings. It needs its
own design first, covering projects that are not Salesforce DX, coexistence with
Salesforce's language servers, and the constraints above.
