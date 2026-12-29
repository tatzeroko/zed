# Acceptance in real Zed

`zed.mjs` drives [the checklist](../../docs/acceptance.md) by keystrokes: it
builds this checkout's extension, installs the Zed version it pins together with
the Salesforce and XML extensions, lets Zed install the pinned packages from
npm, and works through two copies of `project/`.

A run fails on a language server or TypeScript plugin that is not this
extension's, wrong installed versions, a `dev_packages` file, declarations in
a log, the Windows secret in the normal log, or a change to a project other than
the file item 9 creates. **Everything else is in the screenshots in `shots/`,
which a person must read**: a green run alone does not pass the checklist.

It is not part of CI. Start the `Acceptance` workflow by hand before a release:

```sh
gh workflow run acceptance.yml --ref <branch>
gh workflow run acceptance.yml --ref <branch> -f runners='["ubuntu-latest"]'
```

GitHub offers a manual workflow only once its file is on the default branch.

Run it only on a disposable machine, never on the one you work on: it types into
whatever has the focus, stops Zed processes, removes macOS Zed logs and adds
Windows firewall rules. It refuses to start without `CI=true`. On Linux it needs
an X display (Xvfb), a D-Bus session, `xdotool`, ImageMagick, git, curl and a
Vulkan driver (`mesa-vulkan-drivers`).
