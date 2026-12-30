// The TypeScript side end to end: the server serving its typings channel, and
// vtsls loading the worktree's plugin, wired only as the Zed extension wires them.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	copyFixture,
	generatedFiles,
	positionOf,
	sameFile,
	sockets,
	startTatzeroko,
	startVtsls,
	until,
	uri,
	windows,
} from "./lsp.mjs";

const lwc = "force-app/main/default/lwc/hello/hello.js";
const otherLwc =
	"packages/other/force-app/main/default/lwc/otherThing/otherThing.js";
const greeterPath = "force-app/main/default/classes/Greeter.cls";

describe("vtsls receives Tatzeroko's typings", () => {
	let root;
	let server;
	let vtsls;
	const source = {};

	const hover = async (file, needle) => {
		const result = await vtsls.request("textDocument/hover", {
			textDocument: { uri: uri(join(root, file)) },
			position: positionOf(source[file], needle),
		});
		return JSON.stringify(result?.contents ?? "");
	};
	const definitions = async (file, needle) => {
		const result = await vtsls.request("textDocument/definition", {
			textDocument: { uri: uri(join(root, file)) },
			position: positionOf(source[file], needle),
		});
		return [result ?? []].flat().map((d) => d.uri ?? d.targetUri);
	};
	const openScripts = () => {
		for (const file of [lwc, otherLwc]) {
			source[file] = readFileSync(join(root, file), "utf8");
			// Probe an undeclared dependency only in this test's open buffer.
			if (file === otherLwc) {
				source[file] +=
					'\nimport greet from "@salesforce/apex/Greeter.greet";\ngreet();\n';
			}
			vtsls.open(join(root, file), "javascript", source[file]);
		}
	};
	const apexSignature = (pattern) =>
		until(`hover ${pattern}`, async () => {
			const text = await hover(lwc, "greet({");
			return pattern.test(text) && text;
		});

	before(async () => {
		root = copyFixture();
		// vtsls first: in Zed it usually runs before Tatzeroko does.
		vtsls = await startVtsls(root);
		openScripts();
		assert.doesNotMatch(await hover(lwc, "greet({"), /Promise/);
		server = await startTatzeroko(root);
	});
	after(async () => {
		await vtsls?.close();
		await server?.close();
	});

	it("types an Apex import", async () => {
		const text = await apexSignature(/Promise<string>/);
		assert.match(text, /name\?: string/);
	});

	it("types a custom label import", async () => {
		assert.match(await hover(lwc, "welcome;"), /string|Welcome/);
	});

	it("leads from the LWC import to the Apex method on disk", async () => {
		const found = await definitions(lwc, "greet({");
		const apex = uri(join(root, greeterPath));
		// The first hop may be the import binding; follow it from there.
		const isApex = (target) => sameFile(target, apex);
		const targets = found.some(isApex)
			? found
			: await definitions(lwc, "@salesforce/apex/Greeter.greet");
		assert.ok(targets.some(isApex), `${found} then ${targets}`);
		for (const target of [...found, ...targets]) {
			assert.ok(existsSync(new URL(target)), `not on disk: ${target}`);
		}
	});

	it("lists no reference or implementation that is not on disk", async () => {
		for (const needle of ["greet({", "welcome;"]) {
			for (const method of ["references", "implementation"]) {
				const result = await vtsls.request(`textDocument/${method}`, {
					textDocument: { uri: uri(join(root, lwc)) },
					position: positionOf(source[lwc], needle),
					context: { includeDeclaration: true },
				});
				for (const { uri: target, targetUri } of [result ?? []].flat()) {
					const file = new URL(target ?? targetUri);
					assert.ok(existsSync(file), `${method}: ${file}`);
				}
			}
		}
	});

	it("offers no rename that would edit a declaration", async () => {
		const script = join(root, lwc);
		const typed = source[lwc].replace('name: "LWC"', 'name: "x"');
		vtsls.change(script, 2, typed);
		const rename = (needle) =>
			vtsls
				.request("textDocument/rename", {
					textDocument: { uri: uri(script) },
					position: positionOf(typed, needle),
					newName: "renamed",
				})
				.then((edit) => JSON.stringify(edit ?? {}))
				.catch(() => "{}");
		assert.doesNotMatch(await rename('name: "x"'), /tatzeroko-virtual|renamed/);
		// The import's local name is the script's own.
		assert.match(await rename("greet({"), /renamed/);
		vtsls.change(script, 3, source[lwc]);
	});

	it("answers code actions in a function that calls Apex", async () => {
		const script = join(root, lwc);
		const typed = `${source[lwc]}\nexport function probe() {\n    return greet();\n}\n`;
		vtsls.change(script, 4, typed);
		const position = positionOf(typed, "function probe", 1, 10);
		await vtsls.request("textDocument/codeAction", {
			textDocument: { uri: uri(script) },
			range: { start: position, end: position },
			context: { diagnostics: [] },
		});
		vtsls.change(script, 5, source[lwc]);
	});

	it("keeps the two projects apart", async () => {
		assert.match(await hover(otherLwc, "count();"), /Promise<number>/);
		// Greeter belongs to the other package, which declares no dependency.
		assert.doesNotMatch(await hover(otherLwc, "greet();"), /Promise/);
	});

	it("follows unsaved Apex edits", async () => {
		const greeter = join(root, greeterPath);
		const text = readFileSync(greeter, "utf8");
		server.open(greeter, "apex", text);
		server.change(
			greeter,
			2,
			text.replace("greet(String name)", "greet(Integer times)"),
		);
		await apexSignature(/times\?: number/);
		server.change(greeter, 3, text);
		await apexSignature(/name\?: string/);
	});

	it("follows metadata changes on disk", async () => {
		const file = join(
			root,
			"force-app/main/default/labels/CustomLabels.labels-meta.xml",
		);
		const xml = readFileSync(file, "utf8").replaceAll("Welcome", "Farewell");
		writeFileSync(file, xml);
		server.notify("workspace/didChangeWatchedFiles", {
			changes: [{ uri: uri(file), type: 2 }],
		});
		const script = join(root, lwc);
		source[lwc] = source[lwc].replace("c.Welcome", "c.Farewell");
		vtsls.change(script, 6, source[lwc]);
		await until("new label", async () =>
			/string/.test(await hover(lwc, "welcome;")),
		);
	});

	it("recovers when tsserver restarts", async () => {
		await vtsls.request("workspace/executeCommand", {
			command: "typescript.restartTsServer",
			arguments: [uri(join(root, lwc))],
		});
		await apexSignature(/Promise<string>/);
	});

	it("recovers when vtsls restarts", async () => {
		await vtsls.close();
		vtsls = await startVtsls(root);
		openScripts();
		await apexSignature(/Promise<string>/);
	});

	it("recovers when Tatzeroko restarts, and takes its changes", async () => {
		await server.close();
		assert.deepEqual(sockets(root), []);
		const greeter = join(root, greeterPath);
		writeFileSync(
			greeter,
			readFileSync(greeter, "utf8").replace(
				"greet(String name)",
				"greet(Boolean loud)",
			),
		);
		server = await startTatzeroko(root);
		await apexSignature(/loud\?: boolean/);
	});

	it("recovers after Tatzeroko is killed, and removes its socket", async () => {
		const dead = `.${server.child.pid}.sock`;
		const exited = new Promise((resolve) => server.child.once("exit", resolve));
		server.child.kill("SIGKILL");
		await exited;
		server = await startTatzeroko(root);
		if (!windows) {
			await until("stale socket removed", () => {
				const found = sockets(root);
				return found.length === 1 && !found[0].endsWith(dead);
			});
		}
		await apexSignature(/loud\?: boolean/);
	});

	it("forgets a project that a restarted server no longer has", async () => {
		await server.close();
		rmSync(join(root, "packages"), { recursive: true });
		server = await startTatzeroko(root);
		await until("removed project's types", async () => {
			return !/Promise/.test(await hover(otherLwc, "count();"));
		});
		await apexSignature(/loud\?: boolean/);
	});

	it("writes no generated file", () => {
		assert.deepEqual(generatedFiles(root), []);
	});
});
