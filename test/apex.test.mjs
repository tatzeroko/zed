// The requests Zed sends for Apex, against the pinned published server alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	copyFixture,
	generatedFiles,
	positionOf,
	startTatzeroko,
	uri,
} from "./lsp.mjs";

const classes = "force-app/main/default/classes";

describe("Apex requests", () => {
	let root;
	let server;
	let greeter;
	let caller;
	let text;
	let callerText;
	const at = (file, position) => ({
		textDocument: { uri: uri(file) },
		position,
	});
	const targets = (result) =>
		[result ?? []].flat().map((location) => location.uri ?? location.targetUri);

	before(async () => {
		root = copyFixture();
		greeter = join(root, classes, "Greeter.cls");
		caller = join(root, classes, "Caller.cls");
		text = readFileSync(greeter, "utf8");
		callerText = readFileSync(caller, "utf8");
		server = await startTatzeroko(root);
		server.open(greeter, "apex", text);
		server.open(caller, "apex", callerText);
	});
	after(() => server.close());

	it("goes to a definition in another class", async () => {
		const result = await server.request(
			"textDocument/definition",
			at(caller, positionOf(callerText, "greet(")),
		);
		assert.deepEqual(targets(result), [uri(greeter)]);
	});

	it("follows a method call from an Apex trigger", async () => {
		const trigger = join(
			root,
			"force-app/main/default/triggers/Welcome.trigger",
		);
		const source = readFileSync(trigger, "utf8");
		server.open(trigger, "apex", source);
		const result = await server.request(
			"textDocument/definition",
			at(trigger, positionOf(source, "greet(")),
		);
		assert.deepEqual(targets(result), [uri(greeter)]);
	});

	it("finds references across Apex and LWC", async () => {
		const result = await server.request("textDocument/references", {
			...at(greeter, positionOf(text, "greet(")),
			context: { includeDeclaration: true },
		});
		const files = targets(result);
		assert.ok(files.includes(uri(caller)), "Apex caller");
		assert.ok(
			files.some((file) => file.endsWith("/hello.js")),
			"LWC import",
		);
	});

	it("hovers a custom label and a method", async () => {
		const label = await server.request(
			"textDocument/hover",
			at(caller, positionOf(callerText, "Welcome")),
		);
		assert.match(label.contents.value, /Welcome/);
		const method = await server.request(
			"textDocument/hover",
			at(caller, positionOf(callerText, "greet(")),
		);
		assert.match(method.contents.value, /greet\(String name\)/);
	});

	it("completes members, including unsaved ones", async () => {
		server.change(
			greeter,
			2,
			text.replace(
				"public static String caller",
				"public static void unsaved() {}\n\n    public static String caller",
			),
		);
		const typing = callerText.replace("Greeter.greet('Caller');", "Greeter.");
		server.change(caller, 2, typing);
		const result = await server.request("textDocument/completion", {
			...at(caller, positionOf(typing, "Greeter.", 1, "Greeter.".length)),
			context: { triggerKind: 2, triggerCharacter: "." },
		});
		const labels = (result.items ?? result).map((item) => item.label);
		assert.ok(
			labels.some((label) => label.startsWith("greet")),
			`${labels}`,
		);
		assert.ok(
			labels.some((label) => label.startsWith("unsaved")),
			`${labels}`,
		);
	});

	it("gives signature help", async () => {
		const typing = callerText.replace("greet('Caller');", "greet(");
		server.change(caller, 3, typing);
		const result = await server.request("textDocument/signatureHelp", {
			...at(caller, positionOf(typing, "greet(", 1, "greet(".length)),
		});
		assert.match(result.signatures[0].label, /greet\(String name\)/);
	});

	it("lists document symbols", async () => {
		const result = await server.request("textDocument/documentSymbol", {
			textDocument: { uri: uri(greeter) },
		});
		assert.match(JSON.stringify(result), /"caller|caller\(/);
	});

	it("says nothing in scripts, which belong to vtsls", async () => {
		const script = join(root, "force-app/main/default/lwc/hello/hello.js");
		const source = readFileSync(script, "utf8");
		server.open(script, "javascript", source);
		for (const method of ["textDocument/definition", "textDocument/hover"]) {
			const result = await server.request(
				method,
				at(script, positionOf(source, "greet({")),
			);
			assert.deepEqual([result ?? []].flat(), [], method);
		}
	});

	it("navigates scripts through the server when private sockets are unavailable", async (t) => {
		const fallback = await startTatzeroko(root, {
			channel: false,
			scriptNavigation: true,
		});
		t.after(() => fallback.close());
		const script = join(root, "force-app/main/default/lwc/hello/hello.js");
		const source = readFileSync(script, "utf8");
		fallback.open(script, "javascript", source);
		for (const [needle, suffix] of [
			["greet({", "/Greeter.cls"],
			["welcome;", "/CustomLabels.labels-meta.xml"],
		]) {
			const result = await fallback.request(
				"textDocument/definition",
				at(script, positionOf(source, needle)),
			);
			assert.ok(targets(result).some((file) => file.endsWith(suffix)));
		}
	});

	it("follows a component tag in a template", async () => {
		const template = join(
			root,
			"force-app/main/default/lwc/parent/parent.html",
		);
		const source = readFileSync(template, "utf8");
		server.open(template, "html", source);
		const result = await server.request(
			"textDocument/definition",
			at(template, positionOf(source, "c-hello")),
		);
		assert.ok(targets(result).some((file) => file.endsWith("/hello.js")));
	});

	it("leaves no generated file behind, and exits cleanly", async () => {
		assert.equal(await server.close(), 0);
		assert.deepEqual(generatedFiles(root), []);
	});
});
