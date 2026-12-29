// Apex declaration hover and template names, which the extension asks for, and
// that the server sends Zed no declarations.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { copyFixture, positionOf, snapshot, startTatzeroko, uri } from "./lsp.mjs";

const base = "force-app/main/default";
const template = `${base}/lwc/list/list.html`;
const script = `${base}/lwc/list/list.js`;
const files = {
	[template]:
		'<template>\n    <template for:each={rows} for:item="row">\n        <p key={row.id} onclick={handlePick}>{heading}{row.name}</p>\n    </template>\n</template>\n',
	[script]:
		'import { LightningElement } from "lwc";\nexport default class List extends LightningElement {\n    rows = [];\n    heading = "Rows";\n    handlePick() {}\n}\n',
};

it(
	"hovers Apex declarations and follows template names",
	async (t) => {
		const root = copyFixture();
		for (const [file, text] of Object.entries(files)) {
			mkdirSync(dirname(join(root, file)), { recursive: true });
			writeFileSync(join(root, file), text);
		}
		const before = snapshot(root);
		const server = await startTatzeroko(root);
		t.after(async () => {
			await server.close();
			assert.deepEqual(snapshot(root), before);
			rmSync(root, { recursive: true, force: true });
		});
		const ask = async (method, file, language, needle) => {
			const text = readFileSync(join(root, file), "utf8");
			server.open(join(root, file), language, text);
			return server.request(method, {
				textDocument: { uri: uri(join(root, file)) },
				position: positionOf(text, needle),
			});
		};

		const hover = await ask(
			"textDocument/hover",
			`${base}/classes/Greeter.cls`,
			"apex",
			"greet('Zed')",
		);
		assert.match(hover.contents.value, /String greet\(String name\)/);

		for (const name of ["heading}", "handlePick"]) {
			const found = [await ask("textDocument/definition", template, "html", name)].flat();
			assert.ok(found[0]?.uri.endsWith("/list/list.js"), name);
		}
		const [row] = [await ask("textDocument/definition", template, "html", "row.name")].flat();
		assert.deepEqual(row.range.start, positionOf(files[template], 'row">', 1, 0));
		// Zed would log each declaration sent in an unread notification.
		assert.ok(
			!server.notifications.some((n) => n.method === "tatzeroko/typings"),
		);
	},
);
