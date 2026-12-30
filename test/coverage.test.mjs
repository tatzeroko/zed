// Templates and metadata, as Zed asks about them: the server alone.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	copyFixture,
	generatedFiles,
	positionOf,
	startTatzeroko,
	uri,
} from "./lsp.mjs";

const base = "force-app/main/default";
const template = `${base}/lwc/list/list.html`;
const page = `${base}/pages/Welcome.page`;
const component = `${base}/components/Welcome.component`;
const files = {
	[page]: '<apex:page controller="Greeter">{!$Label.Welcome}</apex:page>',
	[component]:
		'<apex:component controller="Greeter">{!$Label.Welcome}</apex:component>',
	[template]:
		"<template>\n    <c-row title={heading} onpick={handlePick}></c-row>\n    <p>{heading}</p>\n</template>\n",
	[`${base}/lwc/list/list.js`]:
		'import { LightningElement } from "lwc";\nexport default class List extends LightningElement {\n    heading = "Rows";\n    handlePick() {}\n}\n',
	[`${base}/lwc/row/row.js`]:
		'import { LightningElement, api } from "lwc";\nexport default class Row extends LightningElement {\n    @api title;\n}\n',
	[`${base}/lwc/row/row.html`]: "<template>{title}</template>\n",
	[`${base}/objects/Thing__c/Thing__c.object-meta.xml`]:
		"<CustomObject><label>Thing</label></CustomObject>\n",
	[`${base}/objects/Thing__c/fields/Title__c.field-meta.xml`]:
		"<CustomField>\n    <fullName>Title__c</fullName>\n    <type>Text</type>\n</CustomField>\n",
	[`${base}/permissionsets/Use.permissionset-meta.xml`]:
		"<PermissionSet>\n    <classAccesses><apexClass>Greeter</apexClass><enabled>true</enabled></classAccesses>\n    <fieldPermissions><field>Thing__c.Title__c</field><readable>true</readable></fieldPermissions>\n</PermissionSet>\n",
	[`${base}/flows/Say.flow-meta.xml`]:
		"<Flow>\n    <actionCalls><actionName>Greeter</actionName><actionType>apex</actionType></actionCalls>\n</Flow>\n",
	[`${base}/flexipages/Home.flexipage-meta.xml`]:
		"<FlexiPage>\n    <flexiPageRegions><itemInstances><componentInstance><componentName>c:list</componentName></componentInstance></itemInstances></flexiPageRegions>\n</FlexiPage>\n",
	[`${base}/classes/Things.cls`]:
		"public class Things {\n    public String read(Thing__c thing) {\n        return thing.Title__c;\n    }\n}\n",
};

describe("templates and metadata", () => {
	let root;
	let server;
	before(async () => {
		root = copyFixture();
		for (const [file, text] of Object.entries(files)) {
			mkdirSync(dirname(join(root, file)), { recursive: true });
			writeFileSync(join(root, file), text);
		}
		server = await startTatzeroko(root);
	});
	after(async () => {
		await server?.close();
		rmSync(root, { recursive: true, force: true });
	});

	const ask = async (method, file, needle, extra = {}) => {
		const text = readFileSync(join(root, file), "utf8");
		server.open(
			join(root, file),
			[page, component].includes(file) ? "html" : file.split(".").at(-1),
			text,
		);
		const result = await server.request(method, {
			textDocument: { uri: uri(join(root, file)) },
			position: positionOf(text, needle),
			...extra,
		});
		return [result ?? []]
			.flat()
			.map((found) => basename(found.uri ?? found.targetUri))
			.sort();
	};
	const definition = (file, needle) =>
		ask("textDocument/definition", file, needle);

	it("resolves Visualforce controllers and labels in HTML mode", async () => {
		for (const file of [page, component]) {
			assert.deepEqual(await definition(file, "Greeter"), ["Greeter.cls"]);
			assert.deepEqual(await definition(file, "Welcome}"), [
				"CustomLabels.labels-meta.xml",
			]);
		}
	});

	it("leads from a template to components and their public properties", async () => {
		assert.deepEqual(await definition(template, "c-row"), ["row.js"]);
		assert.deepEqual(await definition(template, "title="), ["row.js"]);
	});

	it("follows a template's own properties", async () => {
		assert.deepEqual(await definition(template, "heading}"), ["list.js"]);
		assert.deepEqual(await definition(template, "handlePick"), ["list.js"]);
	});

	it("completes component tags and their public properties", async () => {
		const file = join(root, template);
		const complete = async (version, content, character) => {
			server.change(file, version, `<template>\n${content}\n</template>\n`);
			const result = await server.request("textDocument/completion", {
				textDocument: { uri: uri(file) },
				position: { line: 1, character },
			});
			return [result?.items ?? result ?? []].flat().map((item) => item.label);
		};
		assert.ok((await complete(2, "<c-", 3)).includes("c-row"));
		assert.ok((await complete(3, "<c-row ></c-row>", 7)).includes("title"));
	});

	it("leads from metadata to the class, field and component it names", async () => {
		const permissions = `${base}/permissionsets/Use.permissionset-meta.xml`;
		assert.deepEqual(await definition(permissions, "Greeter"), ["Greeter.cls"]);
		assert.deepEqual(await definition(permissions, "Title__c"), [
			"Title__c.field-meta.xml",
		]);
		assert.deepEqual(
			await definition(`${base}/flows/Say.flow-meta.xml`, "Greeter"),
			["Greeter.cls"],
		);
		assert.deepEqual(
			await definition(`${base}/flexipages/Home.flexipage-meta.xml`, "c:list"),
			["list.js"],
		);
	});

	it("lists metadata among a field's and a class's references", async () => {
		const references = (file, needle) =>
			ask("textDocument/references", file, needle, {
				context: { includeDeclaration: true },
			});
		assert.ok(
			(await references(`${base}/classes/Things.cls`, "Title__c;")).includes(
				"Use.permissionset-meta.xml",
			),
		);
		assert.ok(
			(await references(`${base}/classes/Greeter.cls`, "Greeter {")).includes(
				"Use.permissionset-meta.xml",
			),
		);
	});

	it("writes no generated file", () => {
		assert.deepEqual(generatedFiles(root), []);
	});
});
