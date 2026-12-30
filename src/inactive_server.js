// The server of a worktree that is not a Salesforce DX project. Zed asks for a
// server for every language the extension lists, and shows a failure when it is
// given none, so this one shakes hands, offers nothing and waits to be shut
// down. src/lib.rs runs this text with `node -e`: nothing is installed or written.
let buffer = Buffer.alloc(0);
let shutDown = false;

function answer(id, body) {
	const text = JSON.stringify({ jsonrpc: "2.0", id, ...body });
	process.stdout.write(
		`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
	);
}

function receive({ id, method }) {
	if (method === "exit") process.exit(shutDown ? 0 : 1);
	// A notification needs no answer, and this server sends no requests.
	if (id === undefined || method === undefined) return;
	if (method === "initialize") {
		const serverInfo = { name: "tatzeroko-inactive" };
		answer(id, { result: { capabilities: {}, serverInfo } });
	} else if (method === "shutdown") {
		shutDown = true;
		answer(id, { result: null });
	} else {
		const message = "Not a Salesforce DX project";
		answer(id, { error: { code: -32601, message } });
	}
}

process.stdin.on("data", (chunk) => {
	buffer = Buffer.concat([buffer, chunk]);
	for (;;) {
		const start = buffer.indexOf("\r\n\r\n") + 4;
		if (start < 4) return;
		const header = buffer.toString("latin1", 0, start);
		const end = start + Number(/Content-Length: (\d+)/i.exec(header)[1]);
		if (buffer.length < end) return;
		const message = JSON.parse(buffer.toString("utf8", start, end));
		buffer = buffer.subarray(end);
		receive(message);
	}
});
process.stdin.on("end", () => process.exit(0));
