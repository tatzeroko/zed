// The development override's installer, run on a copy of itself with stand-in
// packages, so that it needs no network and leaves this checkout's installs.
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));

describe("installing prebuilt tarballs", () => {
	const root = mkdtempSync(join(tmpdir(), "tz-use-"));
	for (const file of ["scripts/use-packages.mjs", "src/lib.rs"]) {
		cpSync(join(repo, file), join(root, file), { recursive: true });
	}
	const builds = join(root, "my builds");
	mkdirSync(builds);
	const pack = (name) => {
		const folder = join(root, name);
		mkdirSync(folder);
		writeFileSync(
			join(folder, "package.json"),
			JSON.stringify({ name: `@tatzeroko/${name}`, version: "9.9.9-rc.1" }),
		);
		// A shell, because npm is a batch file on Windows.
		execSync(`npm pack --pack-destination "${builds}"`, {
			cwd: folder,
			stdio: "ignore",
		});
	};
	const run = () =>
		spawnSync(
			process.execPath,
			[join(root, "scripts/use-packages.mjs"), builds],
			{ encoding: "utf8", env: { ...process.env, npm_config_offline: "true" } },
		);
	const installed = (name) =>
		join(root, ".local/packages/node_modules/@tatzeroko", name, "package.json");
	after(() => rmSync(root, { recursive: true, force: true }));

	it("refuses a folder missing a package, before removing anything", () => {
		pack("language-server");
		mkdirSync(join(root, ".local"));
		const { status, stderr } = run();
		assert.notEqual(status, 0);
		assert.match(stderr, /0 tarballs of typescript-plugin/);
		assert.ok(existsSync(join(root, ".local")));
	});

	it("reports npm failure for a corrupt package", () => {
		const bad = join(builds, "tatzeroko-typescript-plugin-broken.tgz");
		writeFileSync(bad, "invalid archive");
		try {
			const { status, stderr } = run();
			assert.notEqual(status, 0);
			// Under a shell, as on Windows, the arguments are quoted.
			assert.match(stderr, /npm "?install/);
		} finally {
			rmSync(bad);
		}
	});

	it("installs both as they are, not the pinned versions", () => {
		pack("typescript-plugin");
		const { status, stderr } = run();
		assert.equal(status, 0, stderr);
		for (const name of ["language-server", "typescript-plugin"]) {
			const { version } = JSON.parse(readFileSync(installed(name), "utf8"));
			assert.equal(version, "9.9.9-rc.1");
		}
	});
});
