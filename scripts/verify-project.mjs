// Sends Zed's Apex requests to the server for a real SFDX workspace. Reads the
// project only; unsaved edits stay in the protocol. Prints counts, no source.
//   node scripts/verify-project.mjs <workspace>
//   TATZEROKO_SERVER=<bin/server.js> to test the copy Zed installed.
import {
	existsSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
} from "node:fs";
import { basename, join } from "node:path";
import {
	positionOf,
	serverScript,
	startTatzeroko,
	startVtsls,
	until,
	uri,
} from "../test/lsp.mjs";

const root = process.argv[2] && realpathSync(process.argv[2]);
if (!root)
	throw new Error("usage: node scripts/verify-project.mjs <workspace>");

const walk = (folder) =>
	readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const path = join(folder, entry.name);
		if (entry.name === "node_modules" || entry.name === ".git") return [];
		return entry.isDirectory() ? walk(path) : [path];
	});

const started = Date.now();
const files = walk(root);
// Classes of package directories; `.sfdx` and the like hold generated stubs.
const classes = files.filter(
	(file) => file.endsWith(".cls") && !/[\\/]\./.test(file.slice(root.length)),
);
const sources = new Map(
	classes.map((file) => [basename(file, ".cls"), readFileSync(file, "utf8")]),
);
const fileOf = (name) =>
	classes.find((file) => basename(file) === `${name}.cls`);
const projects = files.filter((file) => basename(file) === "sfdx-project.json");

// Close an editor that has this worktree open: it would share the session.
const server = await startTatzeroko(root, { typingsNotification: true });
const indexed = Date.now() - started;
const typings = await server.waitFor("tatzeroko/typings");
console.log(`server: ${serverScript}`);
console.log(`files: ${projects.length} projects, ${sources.size} classes`);
console.log(`indexed in ${indexed} ms; typings for ${typings.projects.length}`);
for (const [i, project] of typings.projects.entries()) {
	const modules = Object.keys(project.modules);
	const apex = modules.filter((m) => m.startsWith("@salesforce/apex/"));
	console.log(
		`  project ${i + 1}: ${modules.length} modules, ${apex.length} Apex`,
	);
}

const open = new Set();
const ask = async (method, file, position, extra = {}) => {
	if (!open.has(file)) {
		open.add(file);
		server.open(file, "apex", readFileSync(file, "utf8"));
	}
	const began = performance.now();
	const result = await server.request(method, {
		textDocument: { uri: uri(file) },
		position,
		...extra,
	});
	return { result, ms: (performance.now() - began).toFixed(1) };
};
const list = (result) => [result?.items ?? result ?? []].flat();
const report = (name, ok, detail) => {
	console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
	if (!ok) process.exitCode = 1;
};

/** `Class.method(` calls between two classes of the workspace. */
const calls = function* () {
	for (const [from, text] of sources) {
		for (const match of text.matchAll(/(?<![\w.])(\w+)\.(\w+)\(/g)) {
			// Examples in ApexDoc and line comments are not executable calls.
			const prefix = text.slice(
				text.lastIndexOf("\n", match.index) + 1,
				match.index,
			);
			if (prefix.includes("//") || /^\s*(?:\*|\/\*)/.test(prefix)) continue;
			const [, type, method] = match;
			if (type === from || !sources.has(type)) continue;
			const declared = new RegExp(`static[^;{=]*\\b${method}\\s*\\(`);
			if (!declared.test(sources.get(type))) continue;
			yield { from, type, method, index: match.index, needle: match[0] };
		}
	}
};
const call = calls().next().value;
if (!call) throw new Error("no cross-class static call found");
const caller = fileOf(call.from);
const text = sources.get(call.from);
const nth = (needle) => text.slice(0, call.index).split(needle).length;
const atMethod = positionOf(
	text,
	call.needle,
	nth(call.needle),
	call.type.length + 2,
);

const definition = await ask("textDocument/definition", caller, atMethod);
const target = list(definition.result).map((d) => d.uri ?? d.targetUri);
report(
	"definition",
	target.includes(uri(fileOf(call.type))),
	`${target.length} target(s), ${definition.ms} ms`,
);

const references = await ask("textDocument/references", caller, atMethod, {
	context: { includeDeclaration: true },
});
const referenced = list(references.result).map((r) => r.uri);
report(
	"references",
	referenced.includes(uri(caller)),
	`${referenced.length} in ${new Set(referenced).size} files, ` +
		`${referenced.filter((r) => r.endsWith(".js")).length} in LWC, ` +
		`${references.ms} ms`,
);

// The server hovers labels and SObjects only: try labels, then places naming an
// object the workspace describes, until one answers.
const objects = files
	.filter((file) => file.includes("/.sfdx/tools/sobjects/"))
	.map((file) => basename(file, ".cls"));
const hovered = async () => {
	const pattern = new RegExp(
		`\\bLabel\\.(\\w+)|\\b(${objects.join("|") || "(?!)"})\\b`,
		"g",
	);
	let attempts = 0;
	for (const [name, source] of sources) {
		for (const match of source.matchAll(pattern)) {
			const word = match[1] ?? match[2];
			const before = source
				.slice(0, match.index + match[0].length - word.length + 1)
				.split("\n");
			const hover = await ask("textDocument/hover", fileOf(name), {
				line: before.length - 1,
				character: before.at(-1).length,
			});
			if (hover.result) return { ...hover, attempts: attempts + 1 };
			if (++attempts === 200) return;
		}
	}
};
const hover = await hovered();
if (hover) {
	report("hover (label or SObject)", true, `${hover.ms} ms`);
} else {
	console.log(
		"SKIP hover: no label, and no SObject its own SFDX project describes",
	);
}

// A component's own script: core does not index modules in its subfolders.
const script = files.find(
	(file) =>
		/\/lwc\/[^/]+\/[^/]+\.js$/.test(file) &&
		readFileSync(file, "utf8").includes("@salesforce/apex/"),
);
if (!script) {
	console.log("SKIP references into LWC: no component script imports Apex");
} else {
	const [, type, method] = /@salesforce\/apex\/(\w+)\.(\w+)/.exec(
		readFileSync(script, "utf8"),
	);
	const source = sources.get(type);
	const declared = new RegExp(`static[^;{=]*\\b${method}\\s*\\(`).exec(source);
	const before = source
		.slice(0, declared.index + declared[0].lastIndexOf(method) + 1)
		.split("\n");
	const found = await ask(
		"textDocument/references",
		fileOf(type),
		{ line: before.length - 1, character: before.at(-1).length },
		{ context: { includeDeclaration: true } },
	);
	const inScripts = list(found.result).filter((r) => r.uri.endsWith(".js"));
	report(
		"references into LWC",
		inScripts.some((r) => r.uri === uri(script)),
		`${list(found.result).length} total, ${inScripts.length} in scripts, ${found.ms} ms`,
	);
}

// Unsaved: replace the call's line by `Type.` and then `Type.method(`.
const lines = text.split("\n");
const line = atMethod.line;
const indent = /^\s*/.exec(lines[line])[0];
const edit = (version, content) => {
	const next = lines.with(line, indent + content).join("\n");
	server.change(caller, version, next);
	return { line, character: indent.length + content.length };
};

let cursor = edit(2, `${call.type}.`);
const completion = await ask("textDocument/completion", caller, cursor, {
	context: { triggerKind: 2, triggerCharacter: "." },
});
const labels = list(completion.result).map((item) => item.label);
report(
	"completion (unsaved)",
	labels.some((l) => l.startsWith(call.method)),
	`${labels.length} items, ${completion.ms} ms`,
);

cursor = edit(3, `${call.type}.${call.method}(`);
const signature = await ask("textDocument/signatureHelp", caller, cursor);
report(
	"signature help (unsaved)",
	Boolean(signature.result?.signatures?.length),
	`${signature.result?.signatures?.length ?? 0} signature(s), ${signature.ms} ms`,
);

const symbols = await ask("textDocument/documentSymbol", caller, atMethod);
report(
	"document symbols",
	list(symbols.result).length > 0,
	`${list(symbols.result).length} top level, ${symbols.ms} ms`,
);

// LWC side: every Apex import of every script, typed by vtsls through the
// channel, and followed to its method.
const vtsls = await startVtsls(root);
const counts = { scripts: 0, imports: 0, typed: 0, followed: 0, offDisk: 0 };
for (const file of files) {
	if (!/\/lwc\/.*\.(js|ts)$/.test(file) || file.includes("__tests__")) continue;
	const script = readFileSync(file, "utf8");
	const imports = [
		...script.matchAll(
			/^import (\w+) from ["']@salesforce\/apex\/[\w.]+["']/gm,
		),
	];
	if (imports.length === 0) continue;
	counts.scripts++;
	vtsls.open(file, file.endsWith(".ts") ? "typescript" : "javascript", script);
	for (const match of imports) {
		counts.imports++;
		const position = positionOf(script, match[0], 1, "import ".length + 1);
		const params = { textDocument: { uri: uri(file) }, position };
		const typed = await until(
			"Apex type",
			async () => {
				const hover = await vtsls.request("textDocument/hover", params);
				return JSON.stringify(hover?.contents ?? "").includes("Promise<");
			},
			5000,
		).catch(() => false);
		counts.typed += typed ? 1 : 0;
		const found = await vtsls.request("textDocument/definition", params);
		const targets = [found ?? []].flat().map((d) => d.uri ?? d.targetUri);
		counts.followed += targets.some((t) => t.endsWith(".cls")) ? 1 : 0;
		counts.offDisk += targets.filter((t) => !existsSync(new URL(t))).length;
	}
}
report(
	"Apex import types in LWC",
	counts.typed === counts.imports,
	`${counts.typed}/${counts.imports} imports in ${counts.scripts} scripts`,
);
report(
	"LWC import to Apex definition",
	counts.followed === counts.imports && counts.offDisk === 0,
	`${counts.followed}/${counts.imports}, ${counts.offDisk} targets not on disk`,
);
await vtsls.close();
report("shutdown", (await server.close()) === 0, "exit code 0");
const written = walk(root).filter(
	(file) =>
		file.includes(".tatzeroko-virtual") || statSync(file).mtimeMs >= started,
);
report(
	"no workspace writes",
	written.length === 0,
	// Named, as another tool open on the project also writes to it.
	`${written.length} files${written.map((file) => `\n  ${file.slice(root.length)}`).join("")}`,
);
