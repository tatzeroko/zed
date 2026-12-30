# Releasing

Nothing is published without the maintainer doing it.

## Releases

### 0.1.0

| | |
|---|---|
| Extension ID | `tatzeroko-language-tools` |
| Submitted commit | `5d99c42c82aa501a79f9c240e11b70b3c24224fc` (tag `v0.1.0`) |
| Packages | language server 0.5.1, TypeScript plugin 0.4.1 |
| Registry | [zed-industries/extensions#8814](https://github.com/zed-industries/extensions/pull/8814), open on 2026-12-30 |

The pull request's submodule points at that commit, so later commits here are
not part of the submission. What was checked in Zed, and under which extension
ID, is in the [acceptance record](acceptance.md), which does not name the commit
of each run.

## Before the next release

Activation without settings has not been released. Before it is:

- **Ask Zed's maintainers about the inactive server.** Zed's
  [publishing prerequisites](https://zed.dev/docs/extensions/publishing/prerequisites)
  say not to misuse the extension API to work around its limitations, and leave
  exceptions to the maintainers. The server is such a workaround: without it,
  removing `opt_in_languages` shows a failure in every other project. Do not
  publish until they have answered.
- Settle [#8814](https://github.com/zed-industries/extensions/pull/8814), then
  raise the version in `extension.toml`.
- Check activation without settings on macOS, Windows and Linux x86-64: the
  [acceptance](acceptance.md) script drives it, and has not been run since.

If Zed declines the workaround, restore `opt_in_languages` and keep the inactive
server: one global setting then enables Tatzeroko without failures elsewhere.

## Package releases

The extension runs the exact npm versions that `src/lib.rs` pins. To move them,
publish core first (its `docs/releasing.md`), then change both pins and the
README, run `node scripts/use-packages.mjs && npm test`, and repeat the
[acceptance checklist](acceptance.md) with the published packages.

To roll back, revert the pins and release a new extension version; Zed installs
the exact pinned versions over newer cached ones. Do not go back to server 0.5.0
or plugin 0.4.0: with them Zed logs generated declarations, and Windows has no
channel.

## Releasing the extension

1. Verify each exact pin in `src/lib.rs` with `npm view <package>@<version>`.
2. Run CI on a clean checkout, then the
   [`Acceptance` workflow](../test/acceptance/README.md), and read its
   screenshots.
3. Go through [manual acceptance](manual-acceptance.md). Delete any
   `dev_packages` file from the extension's work folder first: it overrides the
   pins.
4. Tag `vX.Y.Z` with the version in `extension.toml`. CI fails a tag whose
   version differs or whose pinned packages are not on npm.
5. Submit to Zed's registry, following its
   [prerequisites](https://zed.dev/docs/extensions/publishing/prerequisites),
   [publishing guide](https://zed.dev/docs/extensions/publishing/publishing-guide)
   and [AI policy](https://github.com/zed-industries/extensions/blob/main/AI_POLICY.md):
   the maintainer writes and opens the pull request.

The extension id, `tatzeroko-language-tools`, cannot change once published.

## Compatibility

A server and a plugin agree on a channel version (`CHANNEL_VERSION` in core). A
release that changes it needs both packages and both pins moved together.
