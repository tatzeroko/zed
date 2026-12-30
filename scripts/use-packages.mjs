// Installs the language server and plugin into .local/packages for the tests:
// the versions the extension pins, from npm, those of a Tatzeroko core
// checkout, built and packed as they would be published, or a folder's
// prebuilt tarballs, installed as they are.
//   node scripts/use-packages.mjs [core checkout | tarball folder]
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
const core = source && existsSync(join(source, "packages/language-server"));
const repo = fileURLToPath(new URL("..", import.meta.url));
const local = join(repo, ".local");
const tarballs = join(local, "tarballs");
const packages = join(local, "packages");

/** The versions `src/lib.rs` has Zed install. */
const pinned = [
	...readFileSync(join(repo, "src/lib.rs"), "utf8").matchAll(
		/_PACKAGE: \(&str, &str\) = \("([^"]+)", "([^"]+)"\)/g,
	),
].map(([, name, version]) => `${name}@${version}`);
if (pinned.length !== 2)
	throw new Error("src/lib.rs: the two pins were not found");

/** The one tarball of each package in a folder, as `pnpm pack` names them. */
const tarballsIn = (folder) =>
	["language-server", "typescript-plugin"].map((name) => {
		const found = readdirSync(folder).filter(
			(file) => file.startsWith(`tatzeroko-${name}-`) && file.endsWith(".tgz"),
		);
		if (found.length !== 1) {
			throw new Error(
				`${folder}: ${found.length} tarballs of ${name}, not one`,
			);
		}
		return resolve(folder, found[0]);
	});
/** npm and pnpm are batch files on Windows, which only a shell starts. */
const run = (command, args, options) =>
	process.platform === "win32"
		? execFileSync([command, ...args.map((arg) => `"${arg}"`)].join(" "), {
				...options,
				shell: true,
			})
		: execFileSync(command, args, options);

// Before anything is removed, so that a wrong folder leaves the last install.
const prebuilt = source && !core ? tarballsIn(source) : undefined;

rmSync(local, { recursive: true, force: true });
mkdirSync(packages, { recursive: true });
if (core) {
	for (const name of ["language-server", "typescript-plugin"]) {
		run("pnpm", ["pack", "--pack-destination", tarballs], {
			cwd: resolve(source, "packages", name),
			stdio: ["ignore", "ignore", "inherit"],
		});
	}
}
writeFileSync(join(packages, "package.json"), '{ "private": true }\n');
run(
	"npm",
	[
		"install",
		"--save-exact",
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		...(prebuilt ?? (core ? tarballsIn(tarballs) : pinned)),
	],
	{ cwd: packages, stdio: "inherit" },
);
console.log(`\nPackages are in ${packages}`);
