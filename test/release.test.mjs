// What a release must not carry from development. Needs no packages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (file) =>
	readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

it("pins plain released versions, never a candidate, path or range", () => {
	const pins = [
		...read("src/lib.rs").matchAll(
			/_PACKAGE: \(&str, &str\) = \("[^"]+", "([^"]+)"\)/g,
		),
	];
	assert.equal(pins.length, 2);
	for (const [, version] of pins) assert.match(version, /^\d+\.\d+\.\d+$/);
});

it("tracks no developer override or local build", () => {
	const tracked = execFileSync("git", ["ls-files"], { cwd: repo }).toString();
	assert.doesNotMatch(tracked, /(^|\/)(dev_packages|\.local\/)|\.tgz$/m);
});
