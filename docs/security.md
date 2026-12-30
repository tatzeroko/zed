# Files, processes and security

## What runs

The Tatzeroko language server and, inside Zed's vtsls, the Tatzeroko tsserver
plugin. Both are npm packages that `src/lib.rs` pins to exact versions. Their
transitive dependencies are not locked.

In a worktree without `sfdx-project.json` neither is installed or run. Instead
Zed's Node runs [`src/inactive_server.js`](../src/inactive_server.js), which
opens no file, socket or network connection. Zed sends it the protocol messages
it sends any server.

The two talk over a local channel: a Unix socket in a folder only your account
can read, or on Windows a named pipe on which both sides prove they hold one
secret. Salesforce declarations go over that channel and stay in memory.

## What is written

| By | What and where |
|---|---|
| The extension | The npm installs, one loader module per worktree and, on Windows, a `secret` file, all in its work folder |
| Tatzeroko server | A socket in `/tmp/tatzeroko-<uid>/` (not on Windows) |
| vtsls, Node.js, npm | Their own caches and cancellation files |
| Your project | Nothing |

"Nothing" is checked by the tests, which compare the test workspace before and
after.

## Logs

Zed's normal log holds neither declarations nor the Windows secret. Its `lsp`
trace logging records every message, the secret included on Windows.

## Limits

- On Windows another local user can delay or block the channel, and an account
  holding `SeImpersonatePrivilege` can take over a stopped server's pipe name
  (core's [decision 11](https://github.com/tatzeroko/tatzeroko/blob/main/docs/decisions/0011-typings-channel.md)).
- No human security review of the channel has been done.
- The Windows secret is as private as Zed's data folder. Keep that folder in
  your profile. Delete the `secret` file and restart Zed to replace it.
- Two windows on one worktree share a session, and so unsaved state.

Report a vulnerability privately (the repository's **Security** tab, **Report a
vulnerability**), not in a public issue.
