import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import {
	copyFixture,
	positionOf,
	snapshot,
	startTatzeroko,
	uri,
} from "./lsp.mjs";

it("resolves advertised Apex hierarchy, implementation and workspace requests", async (t) => {
	const root = copyFixture();
	const classes = join(root, "force-app/main/default/classes");
	const add = (name, source) =>
		writeFileSync(join(classes, `${name}.cls`), source);
	add(
		"ParentType",
		"public virtual class ParentType { public virtual void run() {} }",
	);
	add(
		"ChildType",
		"public class ChildType extends ParentType { public override void run() {} }",
	);
	const before = snapshot(root);
	const server = await startTatzeroko(root);
	t.after(async () => {
		await server.close();
		assert.deepEqual(snapshot(root), before);
		rmSync(root, { recursive: true, force: true });
	});
	const at = (name, needle) => {
		const file = join(classes, `${name}.cls`);
		const source = readFileSync(file, "utf8");
		server.open(file, "apex", source);
		return {
			textDocument: { uri: uri(file) },
			position: positionOf(source, needle),
		};
	};
	const request = server.request;
	const parent = at("ParentType", "ParentType");
	const [type] = await request("textDocument/prepareTypeHierarchy", parent);
	const [child] = await request("typeHierarchy/subtypes", { item: type });
	assert.equal(child.name, "ChildType");
	assert.equal(
		(await request("typeHierarchy/supertypes", { item: child }))[0].name,
		"ParentType",
	);
	assert.match(
		JSON.stringify(await request("textDocument/implementation", parent)),
		/ChildType.cls/,
	);
	const [method] = await request(
		"textDocument/prepareCallHierarchy",
		at("Greeter", "greet("),
	);
	const incoming = await request("callHierarchy/incomingCalls", {
		item: method,
	});
	const caller = incoming.find(({ from }) => from.uri.endsWith("/Caller.cls"));
	assert.ok(caller);
	const outgoing = await request("callHierarchy/outgoingCalls", {
		item: caller.from,
	});
	assert.ok(outgoing.some(({ to }) => to.uri.endsWith("/Greeter.cls")));
	const symbols = await request("workspace/symbol", { query: "ChildType" });
	const symbol = symbols.find((entry) => entry.name === "ChildType");
	assert.ok(symbol);
	const resolved = await request("workspaceSymbol/resolve", symbol);
	assert.ok(resolved.location.range);
});
