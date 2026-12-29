# Releasing

Nothing is published without the maintainer doing it.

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
