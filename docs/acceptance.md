# Acceptance checklist

[`test/acceptance`](../test/acceptance/README.md) drives it by script; the
maintainer's shorter pass is [manual acceptance](manual-acceptance.md).

To run by hand (the script above drives the same steps), in Zed, on a Salesforce DX project, with no `languages` or `lsp` settings. Protocol tests cover a subset without the interface. Record Zed, OS, Node, vtsls and TypeScript versions.

Trust the worktree when Zed asks: until then it starts no language server.

| # | Do | Expect |
|---|---|---|
| 1 | Open the project and one `.cls` file | The Tatzeroko server starts; no error in the status bar |
| 2 | Go to definition on a call into another class | The other class, at the method |
| 3 | Find all references on an `@AuraEnabled` method | Apex callers and the components that import it |
| 4 | Type `OtherClass.` without saving | The members, once |
| 5 | Open a component script; hover an `@salesforce/apex` import | A typed function returning a `Promise` |
| 6 | Go to definition on that import | The Apex method |
| 7 | Change the method's parameter type in Apex, without saving | With `// @ts-check`, the script's error appears or clears |
| 8 | Hover and go to definition on a `@salesforce/label` import | The label's text; the labels XML |
| 9 | Code actions in a function that calls Apex; "Move to a new file" | No error; the new file imports by module name |
| 10 | Go to definition on the `data` of a `@wire` result | Nothing, and no new empty file |
| 11 | In a template, go to definition on `<c-child>` and its attribute | The child component |
| 12 | With the XML extension, go to definition on a class name in a permission set | The class |
| 13 | Restart the language servers | Types return |
| 14 | `git status` | No file was added to the project |
| 15 | Open a `.trigger` file and follow an Apex call | Apex mode and the class method |
| 16 | In LWC TypeScript complete an imported schema object | `objectApiName` appears alongside ordinary TS support |
| 17 | Edit a label and restore it, then reopen the project | Script types refresh without generated files |
| 18 | Open two independent DX roots, then a plain JS folder | No cross-root types; no warning, package install or Tatzeroko language server in the plain folder |
| 19 | Reopen with dependencies cached and network unavailable | Check both servers and a typed import |

## Run of 2026-12-30, activation without settings

Zed 1.33.0 on Linux arm64 in a container under a virtual display, Salesforce
extension 0.0.4 and XML 0.2.0, the pinned packages, and no `languages` settings
unless a row says so. Driven by a throwaway harness, not the script above, on a
smaller project. One run each; a person did not use the interface.

| Case | Result |
|---|---|
| First file a template; then import hover and definition, template definition, Apex hover, definition and completion, metadata definition | Passed |
| The same with a permission set as the first file | Passed |
| The same with the settings the 0.1.0 README documented | Passed |
| Two DX roots in one window, different signatures, one edited and not saved | Each root its own types |
| Plain `.js`, `.ts`, `.html` and `.xml` | No failure shown; the inactive server; no package installed; nothing written |
| A DX root and a plain folder in one window | One real and one inactive server |
| Untrusted DX and plain folders | No server, no package |
| `!tatzeroko-language-server` everywhere | No server; in the DX project the plugin is still installed |
| `sfdx-project.json` not UTF-8, not JSON or without a package directory | Server failure shown; no package |
| Parent folder of a DX project | Inactive server, no message |
| `sfdx-project.json` created while open, then language servers restarted | The real server |
| Jorje back end of the Salesforce extension | Apex hover and completion answered twice; it wrote `.sfdx/` |

Resident memory in Linux, and proportional: inactive server 43–45 MB and
11–16 MB, real server 71–80 MB and 31–77 MB (more when no other Node process
shares its pages). Both used no CPU while idle.

## Run of 2026-12-29, published packages

With explicit `language_servers` settings, as release 0.1.0 needs.

[`test/acceptance`](../test/acceptance/README.md): Zed 1.33.0 with
`@tatzeroko/language-server` 0.5.1 and `@tatzeroko/typescript-plugin` 0.4.1,
installed by Zed from npm, on hosted macOS (arm64), Windows Server and Ubuntu
(x86-64, virtual display) runners with Node 24. The automatic checks passed and
the screenshots were read.

| Items | macOS | Windows | Linux |
|---|---|---|---|
| 1–8, 10, 12, 13, 15, 16 | Passed | Passed | Passed |
| 9 | Passed: the new file imports by module name | Passed | Passed |
| 11: child tag, then its attribute | Passed | Passed | Passed |
| Template member definition, Apex method hover | Passed | Passed | Passed |
| 14 | Only the file made by item 9 | Same | Same |
| 17 | Hover followed the edit and the restore | Same | Same |
| 18: two windows | Each project its own types | Same | Same |
| 18: two roots in one window | Own types in each; an unsaved change in one did not reach the other; definition stayed in its root | Same | Same |
| 18: plain folder | vtsls only | Same | Same |
| 19 | Passed, registry unreachable through a dead proxy | Passed, Zed and Node blocked by the firewall | Passed, dead proxy |
| Normal log without declarations or secret | Passed, no secret exists | Passed | Passed, no secret exists |
| `ZED_LOG=lsp=trace` | Holds `initialize`, no declarations | Holds `initialize` and the secret, no declarations | Holds `initialize`, no declarations |

With global settings, Zed warns in a plain folder that the server failed to
start. An earlier run without the child-attribute and one-window cases also
passed on Linux arm64 in a container.

Beside Salesforce extension 0.1.0 (Linux only), the results are in the
[README](../README.md#with-salesforce-extension-010). Apex definition,
references, hover and completion, and `@salesforce` types that follow unsaved
Apex, worked in every combination tried.

## By hand, macOS, 2026-12-29

The maintainer, on the release candidate, after uninstalling an earlier
prototype extension that had been left beside it. Salesforce import types,
navigation from a component to Apex and Apex go to definition worked. The rest
of [manual acceptance](manual-acceptance.md) has not been done by hand.

The hosted runs above used the extension's earlier id. With the final id,
`tatzeroko-language-tools`, the script's automatic checks passed on Linux arm64
in a container, including the check that the server and the plugin are this
extension's, and the screenshots were read.

## Not covered

- A person using the interface for the whole
  [manual acceptance](manual-acceptance.md) list, on any system.
- Windows: a client edition, and another account signed in on the same machine
  (core's [decision 11](https://github.com/tatzeroko/tatzeroko/blob/main/docs/decisions/0011-typings-channel.md)
  records a second account on Windows Server, tried before the release).
- Linux with a real display.
- Zed versions other than 1.33.0. The Salesforce extension 0.1.0 on macOS and
  Windows, and its aer back end.
