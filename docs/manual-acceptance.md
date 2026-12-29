# Maintainer acceptance: macOS and Windows 11

About 20 minutes per machine. The [scripted runs](acceptance.md) read
screenshots; this checks that the extension works for a person, and on a client
edition of Windows, which they cannot reach.

## Set up

1. Note the Zed version (tested: 1.33.0) and the system version.
2. Install Rust with rustup, then `rustup target add wasm32-wasip2`. On Windows
   accept the Visual Studio C++ build tools when rustup asks for them.
3. Clone this repository and check out the commit to be released.
4. In Zed: install the **Salesforce** and **XML** extensions, and uninstall
   every earlier development copy of Tatzeroko (`tatzeroko-apex-language-server`
   or `tatzeroko`). Left installed, it supplies the language server while the new
   one supplies the TypeScript plugin, and Apex imports have no hover. Then
   **zed: install dev extension**, choose the clone and restart Zed.
5. If you have used local builds before, delete `dev_packages` from the work
   folder:
   - macOS: `~/Library/Application Support/Zed/extensions/work/tatzeroko-language-tools`
   - Windows: `%LOCALAPPDATA%\Zed\extensions\work\tatzeroko-language-tools`
6. Copy `test/acceptance/project` to two folders outside the clone, `One` and
   `Two`. In `Two`, in `classes/Greeter.cls`, change `String name` to
   `Integer name`. Run `git init && git add -A && git commit -m start` in both.
7. Note the Salesforce extension's version. Add the settings under
   [Enable it](../README.md#enable-it) to Zed's user settings, then open `One`
   and trust it.

## Check

Paths are under `force-app/main/default`.

| # | Do | Pass |
|---|---|---|
| 1 | Open `classes/Caller.cls`, go to definition on `greet` | `Greeter.cls`, at the method |
| 2 | Find all references on `greet` | `Caller.cls`, `Greeter.cls`, the trigger and `hello.js` |
| 3 | In `lwc/hello/hello.js`, hover `greet`, then go to definition | `name: string`, returns a `Promise`; lands in Apex |
| 4 | In `Greeter.cls` change `String name` to `Integer name`, do not save, look at `hello.js`; then undo | A type error on `name: "LWC"`, gone after undo |
| 5 | Hover and go to definition on the `c.Welcome` import | `Welcome`; the labels XML |
| 6 | In `lwc/parent/parent.html`, go to definition on `c-list`, then on `caption` | The `list` component; its `caption` property |
| 7 | In `lwc/list/list.html`, go to definition on `handlePick` | The method in `list.js` |
| 8 | In `permissionsets/Board.permissionset-meta.xml`, go to definition on `BoardController` | The class |
| 9 | **editor: restart language server**, hover `greet` again | The type returns |
| 10 | Add `Two` to the same window (**workspace: add folder to project**); hover `greet` in each `hello.js` | `string` in `One`, `number` in `Two` |
| 11 | `git status --ignored` in `One` and `Two` | Clean: no `.sfdx`, `jsconfig.json` or `.forceignore` |
| 12 | Quit Zed, go offline, reopen `One`, hover `greet` | The type, with no install error |
| 13 | Use it for a few minutes in a real project of yours | Nothing wrong, slow or duplicated beyond the [known limitations](../README.md#known-limitations) |

## Logs and, on Windows, the pipe

With the normal log level, after the checks. Do not share these files.

macOS, both commands print `0`:

```sh
grep -cE 'declare (module|const|function|namespace|class)' ~/Library/Logs/Zed/Zed.log
ls ~/Library/Application\ Support/Zed/extensions/work/tatzeroko-language-tools/dev_packages 2>/dev/null | wc -l
```

Windows (PowerShell), with Zed open and `One` trusted:

```powershell
$work = "$env:LOCALAPPDATA\Zed\extensions\work\tatzeroko-language-tools"
$log = "$env:LOCALAPPDATA\Zed\logs\Zed.log"
# A pipe is listed.
(Get-ChildItem \\.\pipe\ | Where-Object Name -like 'tatzeroko-*').Count
# False: no declarations in the log.
[bool](Select-String -Path $log -Pattern 'declare (module|const|function|namespace|class)' -Quiet)
# False: no secret in the log. The secret itself is not printed.
Get-ChildItem "$work\plugins" -Recurse -Filter secret |
  ForEach-Object { [bool](Select-String -Path $log -SimpleMatch (Get-Content $_.FullName -Raw).Trim() -Quiet) }
# Only you, SYSTEM and Administrators.
Get-ChildItem "$work\plugins" -Recurse -Filter secret | ForEach-Object { icacls $_.FullName }
```

If another person signs in to the same Windows machine at the same time (fast
user switching), their account should not be able to open your `secret` file.

## Record

Zed, system and Node versions, the commit, and pass or fail per row. A failure in
1–12 or in the log checks blocks the release.
