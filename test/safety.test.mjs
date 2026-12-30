// What must never happen: an edit or a path into a declaration that is not on
// disk, a write to the workspace, one worktree seeing another's types, or a
// socket others could reach or that outlives its server.
import assert from "node:assert/strict";
import {
	chmodSync,
	lstatSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	copyFixture,
	packages,
	positionOf,
	snapshot,
	sockets,
	startTatzeroko,
	startVtsls,
	until,
	uri,
	windows,
} from "./lsp.mjs";

const lwc = "force-app/main/default/lwc/hello";
const greeterPath = "force-app/main/default/classes/Greeter.cls";
const labelsPath = "force-app/main/default/labels/CustomLabels.labels-meta.xml";

/** The hover text at `needle` in an open script. */
const hoverIn = async (vtsls, file, text, needle) =>
	JSON.stringify(
		(
			await vtsls.request("textDocument/hover", {
				textDocument: { uri: uri(file) },
				position: positionOf(text, needle),
			})
		)?.contents ?? "",
	);

/** tsserver's 1-based location of an offset. */
const location = (text, offset) => {
	const lines = text.slice(0, offset).split("\n");
	return { line: lines.length, offset: lines.at(-1).length + 1 };
};

describe("virtual declarations stay virtual", () => {
	let root;
	let server;
	let vtsls;
	let written;
	let script;
	let other;
	let source;
	const otherSource = "export function use() {\n    return greet();\n}\n";

	/** tsserver's own answer, for requests Zed reaches through vtsls. */
	const tsserver = async (command, args) =>
		(
			await vtsls.request("workspace/executeCommand", {
				command: "typescript.tsserverRequest",
				arguments: [command, args],
			})
		)?.body;
	const offersNoVirtualPath = (answer, what) =>
		assert.doesNotMatch(
			JSON.stringify(answer ?? null),
			/tatzeroko-virtual/,
			what,
		);
	const range = (text, needle, length = needle.length) => {
		const start = text.indexOf(needle);
		assert.ok(start >= 0, needle);
		const from = location(text, start);
		const to = location(text, start + length);
		return {
			startLine: from.line,
			startOffset: from.offset,
			endLine: to.line,
			endOffset: to.offset,
		};
	};

	before(async () => {
		root = copyFixture();
		script = join(root, lwc, "hello.js");
		other = join(root, lwc, "other.js");
		writeFileSync(other, otherSource);
		source =
			readFileSync(script, "utf8") +
			"\nexport function probe() {\n    return greet({ name: welcome });\n}\n";
		written = snapshot(root);
		server = await startTatzeroko(root);
		vtsls = await startVtsls(root);
		// Unsaved, both of them.
		vtsls.open(script, "javascript", source);
		vtsls.open(other, "javascript", otherSource);
		await until("types", async () =>
			/Promise/.test(await hoverIn(vtsls, script, source, "greet({")),
		);
	});
	after(async () => {
		await vtsls?.close();
		await server?.close();
		rmSync(root, { recursive: true, force: true });
	});

	// A function that also reads a label is not moved at all, as in VS Code:
	// the label's import could only be written as a virtual path.
	it("moves a function that calls Apex, importing by module name", async () => {
		const move = async (version, body) => {
			const probe = `export function probe() {\n    return ${body};\n}`;
			const text = `${readFileSync(script, "utf8")}\n${probe}\n`;
			vtsls.change(script, version, text);
			const args = { file: script, ...range(text, probe) };
			const offered = await tsserver("getApplicableRefactors", args);
			assert.ok(offered.some(({ name }) => name === "Move to a new file"));
			const result = await tsserver("getEditsForRefactor", {
				...args,
				refactor: "Move to a new file",
				action: "Move to a new file",
			});
			offersNoVirtualPath(result, "move to a new file");
			return JSON.stringify(result);
		};
		assert.match(await move(2, "greet()"), /@salesforce\/apex\/Greeter\.greet/);
		assert.equal(await move(3, "greet({ name: welcome })"), '{"edits":[]}');
		vtsls.change(script, 4, source);
	});

	const offersNoImport = async () => {
		const at = range(otherSource, "greet");
		const fixes = await tsserver("getCodeFixes", {
			file: other,
			...at,
			errorCodes: [2304],
		});
		offersNoVirtualPath(fixes, "quick fix");
		offersNoVirtualPath(
			await tsserver("getCombinedCodeFix", {
				scope: { type: "file", args: { file: other } },
				fixId: "fixMissingImport",
			}),
			"add all missing imports",
		);
		const completion = await tsserver("completionInfo", {
			file: other,
			line: at.startLine,
			offset: at.endOffset,
			includeExternalModuleExports: true,
			includeInsertTextCompletions: true,
		});
		const entries = (completion?.entries ?? []).filter(({ name }) =>
			name.startsWith("greet"),
		);
		offersNoVirtualPath(
			await tsserver("completionEntryDetails", {
				file: other,
				line: at.startLine,
				offset: at.endOffset,
				entryNames: entries.map(({ name, source, data }) => ({
					name,
					source,
					data,
				})),
			}),
			"auto-import",
		);
		offersNoVirtualPath(
			await tsserver("organizeImports", {
				scope: { type: "file", args: { file: script } },
			}),
			"organize imports",
		);
	};

	it(
		"offers no import of a declaration as a fix or completion",
		offersNoImport,
	);

	it("writes no virtual path when a file or folder is renamed", async () => {
		for (const [oldFilePath, newFilePath] of [
			[script, join(root, lwc, "renamed.js")],
			[join(root, lwc), join(root, `${lwc}2`)],
			[join(root, "force-app"), join(root, "src-app")],
		]) {
			offersNoVirtualPath(
				await tsserver("getEditsForFileRename", { oldFilePath, newFilePath }),
				newFilePath,
			);
		}
	});

	it("renames nothing inside a declaration", async () => {
		for (const needle of ['name: "LWC"', '"@salesforce/label', "welcome;"]) {
			const answer = await tsserver("rename", {
				file: script,
				...location(source, source.indexOf(needle) + 1),
			});
			const files = (answer?.locs ?? []).map(({ file }) => file);
			offersNoVirtualPath(files, needle);
		}
	});

	it("finds no declaration among the workspace's symbols", async () => {
		const found = await vtsls.request("workspace/symbol", { query: "greet" });
		offersNoVirtualPath(found, "workspace symbols");
	});

	it("follows unsaved metadata", async () => {
		const labels = join(root, labelsPath);
		const xml = readFileSync(labels, "utf8");
		const renamed = xml.replaceAll("Welcome", "Goodbye");
		const typed = source.replace("c.Welcome", "c.Goodbye");
		const label = () => hoverIn(vtsls, script, typed, "welcome;");
		vtsls.change(script, 5, typed);
		assert.doesNotMatch(await label(), /string/);
		server.open(labels, "xml", xml);
		server.change(labels, 2, renamed);
		await until("unsaved label", async () => /string/.test(await label()));
		server.change(labels, 3, xml);
		await until("label reverted", async () => !/string/.test(await label()));
		vtsls.change(script, 6, source);
	});

	const paste = (pasted, from) => {
		const at = range(from, pasted);
		const caret = { line: 2, offset: 5 };
		return tsserver("getPasteEdits", {
			file: other,
			pastedText: [pasted],
			pasteLocations: [{ start: caret, end: caret }],
			copiedFrom: {
				file: script,
				spans: [
					{
						start: { line: at.startLine, offset: at.startOffset },
						end: { line: at.endLine, offset: at.endOffset },
					},
				],
			},
		});
	};

	it("adds no virtual import to a paste", async () => {
		const result = await paste('greet({ name: "LWC" })', source);
		assert.ok(result, "tsserver answered");
		offersNoVirtualPath(result, "paste");
	});

	// Both orders once failed: with TypeScript's list of exports
	// already built the paste failed, and where the paste built it, completion
	// then offered an import of a virtual path. VS Code asks for paste edits;
	// vtsls cannot, so only tsserver is asked here.
	const pasteNeedingImports = async () => {
		const result = await paste("greet({ name: welcome })", source);
		assert.ok(result, "tsserver answered");
		offersNoVirtualPath(result, "paste needing an import");
	};

	it("adds no virtual import to a paste that needs one", async () => {
		await pasteNeedingImports();
		await offersNoImport();
	});

	it("offers none after such a paste in a new session either", async () => {
		await vtsls.close();
		vtsls = await startVtsls(root);
		vtsls.open(script, "javascript", source);
		vtsls.open(other, "javascript", otherSource);
		await until("types", async () =>
			/Promise/.test(await hoverIn(vtsls, script, source, "greet({")),
		);
		await pasteNeedingImports();
		await offersNoImport();
	});

	it("wrote nothing to the workspace, through all of it", async () => {
		await vtsls.close();
		await server.close();
		assert.deepEqual(snapshot(root), written);
	});
});

describe("two worktrees", () => {
	const open = [];
	const roots = [];
	after(async () => {
		for (const client of open) await client.close();
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	});

	const worktree = async (type) => {
		const root = copyFixture();
		roots.push(root);
		const greeter = join(root, greeterPath);
		writeFileSync(
			greeter,
			readFileSync(greeter, "utf8").replace("String name)", `${type} name)`),
		);
		const script = join(root, lwc, "hello.js");
		const text = readFileSync(script, "utf8");
		const server = await startTatzeroko(root);
		const vtsls = await startVtsls(root);
		open.push(vtsls, server);
		vtsls.open(script, "javascript", text);
		return {
			root,
			server,
			hover: () => hoverIn(vtsls, script, text, "greet({"),
		};
	};

	it("each types its own Apex, and outlives the other's server", async () => {
		const first = await worktree("Integer");
		const second = await worktree("Boolean");
		const typed = (tree, pattern) =>
			until(`${pattern}`, async () => pattern.test(await tree.hover()));
		await typed(first, /name\?: number/);
		await typed(second, /name\?: boolean/);
		if (!windows) {
			assert.equal(sockets(first.root).length, 1);
			assert.equal(sockets(second.root).length, 1);
		}
		assert.equal(await second.server.close(), 0);
		assert.deepEqual(sockets(second.root), []);
		assert.match(await first.hover(), /name\?: number/);
	});
});

describe("the typings socket", { skip: windows }, () => {
	const user = process.getuid?.();
	const folder = `/tmp/tatzeroko-${user}`;
	let root;
	before(() => {
		root = copyFixture();
	});
	after(() => rmSync(root, { recursive: true, force: true }));

	it("is a socket in a folder that is the user's alone", async () => {
		const server = await startTatzeroko(root);
		const [name] = sockets(root);
		const parent = lstatSync(folder);
		assert.equal(parent.uid, user);
		assert.equal(parent.mode & 0o077, 0);
		assert.ok(lstatSync(join(folder, name)).isSocket());
		assert.equal(await server.close(), 0);
		assert.deepEqual(sockets(root), []);
	});

	const exit = async (stop) => {
		const server = await startTatzeroko(root);
		assert.equal(sockets(root).length, 1);
		const exited = new Promise((resolve) => server.child.once("exit", resolve));
		stop(server.child);
		await exited;
	};

	it("is removed when its editor closes the pipe", async () => {
		await exit((child) => child.stdin.end());
		assert.deepEqual(sockets(root), []);
	});

	// A signal leaves it behind, as SIGKILL must.
	it("left by a terminated server is removed by the next", async () => {
		await exit((child) => child.kill("SIGTERM"));
		const [left] = sockets(root);
		assert.ok(left);
		const server = await startTatzeroko(root);
		await until("stale socket removed", () => !sockets(root).includes(left));
		assert.equal(await server.close(), 0);
		assert.deepEqual(sockets(root), []);
	});

	// The plugin's own check, on a throwaway folder: the real one may be in
	// use. Server and plugin both go through it.
	it("is not used in a folder others can reach, or a link", () => {
		const { openChannelFolder } = createRequire(join(packages, "package.json"))(
			"@tatzeroko/typescript-plugin/channel",
		);
		const base = mkdtempSync(join(tmpdir(), "tz-sock-"));
		try {
			const directory = join(base, "folder");
			assert.ok(openChannelFolder({ session: "s", directory }));
			assert.equal(lstatSync(directory).mode & 0o777, 0o700);
			chmodSync(directory, 0o755);
			assert.equal(openChannelFolder({ session: "s", directory }), undefined);
			chmodSync(directory, 0o700);
			symlinkSync(directory, join(base, "link"));
			assert.equal(
				openChannelFolder({ session: "s", directory: join(base, "link") }),
				undefined,
			);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
});
