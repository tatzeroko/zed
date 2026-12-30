import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import {
	copyFixture,
	positionOf,
	sameFile,
	snapshot,
	startTatzeroko,
	startVtsls,
	until,
	uri,
} from "./lsp.mjs";

it("serves metadata and Apex alongside ordinary TypeScript in an LWC", async (t) => {
	const root = copyFixture();
	const add = (relative, text) => {
		const path = join(root, "force-app/main/default", relative);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
		return path;
	};
	add("objects/Book__c/Book__c.object-meta.xml", "<CustomObject/>");
	add("staticresources/Logo.resource-meta.xml", "<StaticResource/>");
	add(
		"messageChannels/News.messageChannel-meta.xml",
		"<LightningMessageChannel/>",
	);
	add(
		"customPermissions/Edit.customPermission-meta.xml",
		"<CustomPermission/>",
	);
	const source = `import greet from "@salesforce/apex/Greeter.greet";
import welcome from "@salesforce/label/c.Welcome";
import book from "@salesforce/schema/Book__c";
import logo from "@salesforce/resourceUrl/Logo";
import news from "@salesforce/messageChannel/News__c";
import edit from "@salesforce/customPermission/Edit";
const local = "hello".toUpperCase();
export const values = [welcome, book, logo, news, edit, local];
greet({ name: 42 });
book.objectApiName;`;
	const script = add("lwc/books/books.ts", source);
	const before = snapshot(root);
	const server = await startTatzeroko(root);
	t.after(() => server.close());
	const client = await startVtsls(root);
	t.after(() => client.close());
	// Last: Windows keeps a folder that a process is still in.
	t.after(() => rmSync(root, { recursive: true, force: true }));
	client.open(script, "typescript", source);
	const request = (method, needle, into = 1) =>
		client.request(`textDocument/${method}`, {
			textDocument: { uri: uri(script) },
			position: positionOf(source, needle, 1, into),
		});
	const hover = async (needle) =>
		JSON.stringify((await request("hover", needle))?.contents ?? "");
	await until("Apex typings", async () =>
		/Promise<string>/.test(await hover("greet({")),
	);
	for (const [needle, type] of [
		["welcome,", /string|Welcome/],
		["book,", /objectApiName/],
		["logo,", /string/],
		["news,", /object/],
		["edit,", /boolean/],
		["local]", /string/],
	])
		assert.match(await hover(needle), type, needle);
	const result = await request("completion", "book.object", 5);
	assert.ok(
		(result.items ?? result).some((item) => item.label === "objectApiName"),
	);
	await client.waitFor(
		"textDocument/publishDiagnostics",
		({ uri: file, diagnostics }) =>
			sameFile(file, uri(script)) && diagnostics.some((d) => d.code === 2322),
		10000,
	);
	assert.deepEqual(snapshot(root), before);
});
