// A minimal LSP client for the tests: stdio framing, server requests answered
// the way Zed answers them, and waiting for notifications.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Builds of both packages: by default those of `scripts/use-packages.mjs`. */
export const packages =
	process.env.TATZEROKO_PACKAGES ?? join(repo, ".local/packages");
export const serverScript =
	process.env.TATZEROKO_SERVER ??
	join(packages, "node_modules/@tatzeroko/language-server/bin/server.js");
export const vtslsScript = join(
	dirname(require.resolve("@vtsls/language-server/package.json")),
	"bin/vtsls.js",
);
const PLUGIN_NAME = "tatzeroko-zed-plugin";

/** The session the extension gives both sides for a worktree. */
export const session = (root) => `zed:${root}`;

/** On Windows the channel is a named pipe that both sides need a secret for. */
export const windows = process.platform === "win32";
const secret = windows ? randomBytes(32).toString("hex") : undefined;

/**
 * The sockets the servers of a worktree are listening on, or left behind.
 * Windows has named pipes instead, which leave nothing to list.
 */
export const sockets = (root) => {
	if (windows) return [];
	const prefix = createHash("sha256")
		.update(session(root))
		.digest("hex")
		.slice(0, 16);
	const folder = `/tmp/tatzeroko-${process.getuid()}`;
	return existsSync(folder)
		? readdirSync(folder).filter((name) => name.startsWith(`${prefix}.`))
		: [];
};

/** The worktree's plugin, written from the extension's own template. */
export const writePlugin = (root) => {
	const location = mkdtempSync(join(tmpdir(), "tz-zed-plugin-"));
	const folder = join(location, "node_modules", PLUGIN_NAME);
	mkdirSync(folder, { recursive: true });
	writeFileSync(
		join(folder, "package.json"),
		JSON.stringify({ name: PLUGIN_NAME, version: "0.0.0", main: "index.js" }),
	);
	writeFileSync(
		join(folder, "index.js"),
		readFileSync(join(repo, "plugin/index.js.in"), "utf8")
			.replace(
				"__SECRET__",
				secret ? `, secret: ${JSON.stringify(secret)}` : "",
			)
			.replace("__SESSION__", () => JSON.stringify(session(root)))
			.replace("__PACKAGES__", () =>
				JSON.stringify(join(packages, "package.json")),
			),
	);
	return { name: PLUGIN_NAME, location };
};

/** Whether two file URIs name one file. vtsls writes a Windows drive as `c%3A`. */
export const sameFile = (a, b) => {
	const path = (u) =>
		windows ? fileURLToPath(u).toLowerCase() : fileURLToPath(u);
	return path(a) === path(b);
};

// The server writes a Windows drive letter in lower case.
export const uri = (path) =>
	pathToFileURL(path).href.replace(
		/^file:\/\/\/([A-Z]):/,
		(_, drive) => `file:///${drive.toLowerCase()}:`,
	);

/** A throwaway copy of the fixture, at its real path (macOS symlinks /tmp). */
export const copyFixture = () => {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "tz-zed-")));
	cpSync(join(repo, "test/fixtures/workspace"), folder, { recursive: true });
	return folder;
};

/** Generated declarations or virtual files found on disk; must be empty. */
export const generatedFiles = (folder) =>
	readdirSync(folder, { recursive: true }).filter((path) =>
		/\.tatzeroko-virtual|\.d\.ts(\.map)?$|node_modules/.test(path),
	);

/** Every file and folder, with its content and time, to show nothing wrote. */
export const snapshot = (folder) =>
	readdirSync(folder, { recursive: true })
		.sort()
		.map((name) => {
			const path = join(folder, name);
			const stat = statSync(path);
			return `${name} ${stat.mtimeMs} ${
				stat.isFile()
					? createHash("sha256").update(readFileSync(path)).digest("hex")
					: "-"
			}`;
		});

/** The position just inside the `occurrence`th match of `needle`. */
export const positionOf = (text, needle, occurrence = 1, into = 1) => {
	let offset = -1;
	for (let i = 0; i < occurrence; i++) {
		offset = text.indexOf(needle, offset + 1);
		if (offset < 0) throw new Error(`not found: ${needle}`);
	}
	const before = text.slice(0, offset + into).split("\n");
	return { line: before.length - 1, character: before.at(-1).length };
};

export const startClient = (args, { cwd, env, configuration } = {}) => {
	const child = spawn(process.execPath, args, {
		cwd,
		env: { ...process.env, ...env },
		stdio: ["pipe", "pipe", "pipe"],
	});
	const pending = new Map();
	const notifications = [];
	const waiters = new Set();
	const requestsFromServer = [];
	let stderr = "";
	let buffer = Buffer.alloc(0);
	let id = 0;

	const send = (message) => {
		const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
		child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
		child.stdin.write(body);
	};
	const handle = (message) => {
		if (message.method && message.id !== undefined) {
			requestsFromServer.push(message);
			const result =
				message.method === "workspace/configuration"
					? message.params.items.map(
							({ section }) => configuration?.(section) ?? null,
						)
					: null;
			send({ id: message.id, result });
		} else if (message.method) {
			notifications.push(message);
			for (const waiter of waiters) waiter(message);
		} else {
			const { resolve, reject } = pending.get(message.id) ?? {};
			pending.delete(message.id);
			if (message.error) reject?.(new Error(message.error.message));
			else resolve?.(message.result);
		}
	};

	child.stderr.on("data", (data) => {
		stderr += data;
	});
	child.stdout.on("data", (data) => {
		buffer = Buffer.concat([buffer, data]);
		for (;;) {
			const headerEnd = buffer.indexOf("\r\n\r\n");
			if (headerEnd < 0) return;
			const length = Number(
				/Content-Length: (\d+)/.exec(buffer.toString("ascii", 0, headerEnd))[1],
			);
			const end = headerEnd + 4 + length;
			if (buffer.length < end) return;
			const body = buffer.toString("utf8", headerEnd + 4, end);
			buffer = buffer.subarray(end);
			handle(JSON.parse(body));
		}
	});

	const request = (method, params, timeout = 30_000) =>
		new Promise((resolve, reject) => {
			const requestId = ++id;
			const timer = setTimeout(
				() => reject(new Error(`${method} timed out\n${stderr}`)),
				timeout,
			);
			pending.set(requestId, {
				resolve: (value) => {
					clearTimeout(timer);
					resolve(value);
				},
				reject: (error) => {
					clearTimeout(timer);
					reject(error);
				},
			});
			send({ id: requestId, method, params });
		});
	const notify = (method, params) => send({ method, params });

	return {
		child,
		request,
		notify,
		notifications,
		requestsFromServer,
		stderr: () => stderr,
		/** The next, or an already received, notification matching. */
		waitFor: (method, matches = () => true, timeout = 30_000) =>
			new Promise((resolve, reject) => {
				const test = (message) =>
					message.method === method && matches(message.params);
				const found = notifications.find(test);
				if (found) return resolve(found.params);
				const timer = setTimeout(() => {
					waiters.delete(waiter);
					reject(new Error(`no ${method} in ${timeout} ms\n${stderr}`));
				}, timeout);
				const waiter = (message) => {
					if (!test(message)) return;
					clearTimeout(timer);
					waiters.delete(waiter);
					resolve(message.params);
				};
				waiters.add(waiter);
			}),
		open(path, languageId, text) {
			notify("textDocument/didOpen", {
				textDocument: { uri: uri(path), languageId, version: 1, text },
			});
		},
		change(path, version, text) {
			notify("textDocument/didChange", {
				textDocument: { uri: uri(path), version },
				contentChanges: [{ text }],
			});
		},
		/** LSP shutdown and exit; resolves with the exit code. */
		async close() {
			if (child.exitCode !== null) return child.exitCode;
			const exited = new Promise((resolve) => child.once("exit", resolve));
			await request("shutdown", null).catch(() => {});
			notify("exit");
			const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
			const code = await exited;
			clearTimeout(timer);
			return code;
		},
	};
};

/** The capabilities of Zed's that change what either server does. */
const capabilities = {
	workspace: {
		workspaceFolders: true,
		configuration: true,
		didChangeWatchedFiles: { dynamicRegistration: true },
		symbol: { resolveSupport: { properties: ["location.range"] } },
	},
	textDocument: {
		definition: { linkSupport: true },
		implementation: { linkSupport: true },
		hover: { contentFormat: ["markdown", "plaintext"] },
		documentSymbol: {
			dynamicRegistration: true,
			hierarchicalDocumentSymbolSupport: true,
		},
		signatureHelp: {
			signatureInformation: {
				parameterInformation: { labelOffsetSupport: true },
			},
		},
		publishDiagnostics: {},
	},
};

export const initialize = async (client, root, initializationOptions) => {
	const result = await client.request("initialize", {
		processId: process.pid,
		rootUri: uri(root),
		workspaceFolders: [{ uri: uri(root), name: "workspace" }],
		capabilities,
		initializationOptions,
	});
	client.notify("initialized", {});
	return result;
};

/** The Tatzeroko server, started and initialized as the Zed extension does. */
export const startTatzeroko = async (
	root,
	{
		channel = true,
		scriptNavigation = false,
		typingsNotification = false,
	} = {},
) => {
	const client = startClient([serverScript, "--stdio"], { cwd: root });
	const { capabilities } = await initialize(client, root, {
		apexCompletion: "always",
		apexSignatureHelp: "always",
		apexDocumentSymbols: "always",
		apexDeclarationHover: true,
		lwcTemplateNavigation: true,
		typingsNotification,
		...(scriptNavigation ? { scriptNavigation } : {}),
		...(channel ? { typingsChannel: { session: session(root), secret } } : {}),
	});
	client.capabilities = capabilities;
	await client.waitFor("tatzeroko/state", (state) => !state.indexing);
	return client;
};

/** Zed's workspace configuration for vtsls, plus what the extension adds. */
export const vtslsConfiguration = (plugin) => (section) =>
	({
		vtsls: {
			tsserver: {
				globalPlugins: plugin
					? [
							{
								...plugin,
								languages: ["javascript", "typescript"],
								enableForWorkspaceTypeScriptVersions: true,
							},
						]
					: [],
			},
		},
	})[section];

export const startVtsls = async (
	root,
	configuration = vtslsConfiguration(writePlugin(root)),
) => {
	const client = startClient([vtslsScript, "--stdio"], {
		cwd: root,
		configuration,
	});
	await initialize(client, root);
	client.notify("workspace/didChangeConfiguration", {
		settings: { vtsls: configuration("vtsls") },
	});
	return client;
};

export const until = async (what, probe, timeout = 20_000) => {
	const deadline = Date.now() + timeout;
	for (;;) {
		const value = await probe();
		if (value) return value;
		if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
};
