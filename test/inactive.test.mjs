// The server a worktree without sfdx-project.json gets, run as src/lib.rs runs
// it. Needs no packages.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

const script = readFileSync(
	new URL("../src/inactive_server.js", import.meta.url),
	"utf8",
);

const frame = (message) => {
	const text = JSON.stringify({ jsonrpc: "2.0", ...message });
	return Buffer.from(
		`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
	);
};
/** Reads by each header's length, as Zed does, and allows nothing over. */
function replies(output) {
	const found = [];
	let rest = output;
	while (rest.length) {
		const header = /^Content-Length: (\d+)\r\n\r\n/.exec(rest.toString());
		assert.ok(header, `not a header: ${rest}`);
		const end = header[0].length + Number(header[1]);
		assert.ok(rest.length >= end, "shorter than its header says");
		found.push(JSON.parse(rest.toString("utf8", header[0].length, end)));
		rest = rest.subarray(end);
	}
	return found;
}

/** Sends the chunks in turn, then waits for the server to exit by itself. */
async function run(t, chunks, { closeInput = false } = {}) {
	// Its folder and home, so that anything it wrote would be seen.
	const home = mkdtempSync(join(tmpdir(), "tz-inactive-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const child = spawn(process.execPath, ["-e", script], {
		cwd: home,
		env: { ...process.env, HOME: home, USERPROFILE: home },
		timeout: 10_000,
	});
	const output = [];
	let errors = "";
	child.stdout.on("data", (bytes) => output.push(bytes));
	child.stderr.setEncoding("utf8").on("data", (text) => {
		errors += text;
	});
	const exited = once(child, "exit");
	for (const chunk of chunks) {
		child.stdin.write(chunk);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	if (closeInput) child.stdin.end();
	const [code] = await exited;
	assert.equal(errors, "");
	assert.deepEqual(readdirSync(home), []);
	return { code, replies: replies(Buffer.concat(output)) };
}

const initialize = frame({
	id: 1,
	method: "initialize",
	params: { capabilities: {}, rootUri: "file:///Zoë" },
});

it("offers nothing, refuses requests and exits 0 after shutdown", async (t) => {
	const opened = frame({
		method: "textDocument/didOpen",
		params: { textDocument: { text: "Zoë ☃" } },
	});
	const { code, replies } = await run(t, [
		initialize,
		frame({ method: "initialized", params: {} }),
		opened,
		frame({ id: "two", method: "textDocument/hover", params: {} }),
		frame({ id: 3, method: "shutdown" }),
		frame({ method: "exit" }),
	]);
	assert.equal(code, 0);
	assert.deepEqual(
		replies.map((r) => r.id),
		[1, "two", 3],
	);
	assert.deepEqual(replies[0].result.capabilities, {});
	assert.equal(replies[1].error.code, -32601);
	assert.equal(replies[2].result, null);
});

it("reads messages split and joined anywhere", async (t) => {
	const all = Buffer.concat([
		initialize,
		frame({ id: 2, method: "shutdown" }),
		frame({ method: "exit" }),
	]);
	// Inside the first header, inside the two bytes of ë, then all the rest.
	const inside = all.indexOf("ë") + 1;
	const { code, replies } = await run(t, [
		all.subarray(0, 5),
		all.subarray(5, inside),
		all.subarray(inside),
	]);
	assert.equal(code, 0);
	assert.equal(replies.length, 2);
});

it("exits 1 when told to without a shutdown", async (t) => {
	const { code } = await run(t, [initialize, frame({ method: "exit" })]);
	assert.equal(code, 1);
});

it("exits when its input closes", async (t) => {
	const { code } = await run(t, [initialize], { closeInput: true });
	assert.equal(code, 0);
});
