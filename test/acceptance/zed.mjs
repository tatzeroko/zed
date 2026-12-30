// The acceptance checklist in real Zed, with the packages Zed itself installs
// from npm. Screenshots are the evidence and a person reads them; the run fails
// only on what can be checked from files. See README.md beside this file.
//   CI=true node test/acceptance/zed.mjs [work folder]
import { execFileSync, spawn } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// It installs Zed, types into whatever has the focus, stops Zed processes,
// removes macOS Zed logs and adds Windows firewall rules.
if (!process.env.CI)
	throw new Error("only for a disposable machine; set CI=true there");

const ZED = "1.33.0";
// What gives Zed the Apex and XML languages, from Zed's registry.
const EXTENSIONS = { salesforce: "0.0.4", xml: "0.2.0" };
const windows = process.platform === "win32";
const linux = process.platform === "linux";
const xdo = (...args) => execFileSync("xdotool", args);
const here = fileURLToPath(new URL(".", import.meta.url));
const repo = resolve(here, "../..");
// On Windows in the user's profile, as Zed's data folder is, so it has that folder's access rules.
const root = resolve(
	process.argv[2] ??
		join(
			windows
				? process.env.LOCALAPPDATA
				: (process.env.RUNNER_TEMP ?? tmpdir()),
			"tatz-acceptance",
		),
);
const ID = /^id = "([^"]+)"/m.exec(
	readFileSync(join(repo, "extension.toml"), "utf8"),
)[1];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
rmSync(root, { recursive: true, force: true });
rmSync("shots", { recursive: true, force: true });
mkdirSync(root, { recursive: true });
mkdirSync("shots");
if (!windows && !linux)
	rmSync(join(process.env.HOME, "Library/Logs/Zed"), {
		recursive: true,
		force: true,
	});

const download = (url, file) =>
	execFileSync("curl", ["-sfL", "--retry", "3", "-o", file, url]);
function installZed() {
	const release = `https://github.com/zed-industries/zed/releases/download/v${ZED}`;
	const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
	if (linux) {
		download(`${release}/zed-linux-${arch}.tar.gz`, join(root, "zed.tar.gz"));
		execFileSync("tar", ["-xzf", join(root, "zed.tar.gz"), "-C", root]);
		return [join(root, "zed.app"), join(root, "zed.app/bin/zed")];
	}
	if (windows) {
		const setup = join(root, "setup.exe");
		download(`${release}/Zed-${arch}.exe`, setup);
		execFileSync(setup, [
			"/VERYSILENT",
			"/SUPPRESSMSGBOXES",
			"/NORESTART",
			"/CURRENTUSER",
		]);
		const found = execFileSync("powershell", [
			"-NoProfile",
			"-Command",
			'(Get-ChildItem "$env:LOCALAPPDATA\\Programs", "$env:ProgramFiles" -Recurse -Filter Zed.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName',
		])
			.toString()
			.trim();
		return [found, join(found, "../bin/zed.exe")];
	}
	download(`${release}/Zed-${arch}.dmg`, join(root, "zed.dmg"));
	execFileSync("hdiutil", [
		"attach",
		"-quiet",
		"-nobrowse",
		"-mountpoint",
		join(root, "dmg"),
		join(root, "zed.dmg"),
	]);
	cpSync(join(root, "dmg/Zed.app"), join(root, "Zed.app"), {
		recursive: true,
		verbatimSymlinks: true,
	});
	execFileSync("hdiutil", ["detach", "-quiet", join(root, "dmg")]);
	return [join(root, "Zed.app"), join(root, "Zed.app/Contents/MacOS/cli")];
}
// This checkout's extension, laid out as Zed installs one. EXTENSION_WASM names
// an existing build where there is no Rust.
function buildExtension() {
	const to = join(root, "extensions", ID);
	mkdirSync(to, { recursive: true });
	let wasm = process.env.EXTENSION_WASM;
	if (!wasm) {
		execFileSync(
			"cargo",
			["build", "--locked", "--release", "--target", "wasm32-wasip2"],
			{ cwd: repo, stdio: "inherit" },
		);
		wasm = join(repo, "target/wasm32-wasip2/release/tatzeroko_zed.wasm");
	}
	cpSync(wasm, join(to, "extension.wasm"));
	cpSync(join(repo, "extension.toml"), join(to, "extension.toml"));
}
buildExtension();
for (const [id, version] of Object.entries(EXTENSIONS)) {
	const to = join(root, "extensions", id);
	mkdirSync(to, { recursive: true });
	download(
		`https://api.zed.dev/extensions/${id}/${version}/download`,
		`${to}.tar.gz`,
	);
	execFileSync("tar", ["-xzf", `${to}.tar.gz`, "-C", to]);
}
const [zedApp, zedCli] = installZed();
if (windows || linux) process.env.ZED_ALLOW_EMULATED_GPU = "1";

const settings = {
	session: { trust_all_worktrees: true },
	telemetry: { metrics: false, diagnostics: false },
	auto_update: false,
	restore_on_startup: "none",
	file_types: { HTML: ["page", "component"] },
	languages: Object.fromEntries(
		["Apex", "JavaScript", "TypeScript", "HTML", "XML"].map((l) => [
			l,
			{
				language_servers:
					l === "Apex"
						? [
								"tatzeroko-language-server",
								"!apex-lsp",
								"!apex-language-server",
							]
						: ["tatzeroko-language-server", "..."],
			},
		]),
	),
};
for (const name of ["profile", "trace"]) {
	const profile = join(root, name);
	mkdirSync(join(profile, "config"), { recursive: true });
	writeFileSync(
		join(profile, "config/settings.json"),
		JSON.stringify(settings),
	);
	for (const id of [ID, ...Object.keys(EXTENSIONS)]) {
		cpSync(
			join(root, "extensions", id),
			join(profile, "extensions/installed", id),
			{ recursive: true },
		);
	}
}
const git = (cwd, ...args) =>
	execFileSync(
		"git",
		[
			"-c",
			"user.name=t",
			"-c",
			"user.email=t@t",
			"-c",
			"core.autocrlf=false",
			...args,
		],
		{ cwd },
	).toString();
for (const [name, type] of [
	["One", "String"],
	["Two", "Integer"],
]) {
	const project = join(root, name);
	cpSync(join(here, "project"), project, { recursive: true });
	const greeter = join(project, "force-app/main/default/classes/Greeter.cls");
	writeFileSync(
		greeter,
		readFileSync(greeter, "utf8").replace("String name", `${type} name`),
	);
	git(project, "init", "-q");
	git(project, "add", "-A");
	git(project, "commit", "-qm", "start");
}
mkdirSync(join(root, "Plain"), { recursive: true });
writeFileSync(
	join(root, "Plain/a.js"),
	'export const greeting = "hello";\ngreeting.toUpperCase();\n',
);

// Keys are written once: "mod" is Command on macOS and Control on Windows.
const named = {
	backspace: [51, "{BACKSPACE}"],
	return: [36, "{ENTER}"],
	escape: [53, "{ESC}"],
	f12: [111, "{F12}"],
	down: [125, "{DOWN}"],
	end: [119, "{END}"],
	space: [49, " "],
	".": [47, "."],
};
const ps = (script, env) =>
	execFileSync("powershell", ["-NoProfile", "-Command", script], {
		stdio: "inherit",
		env: { ...process.env, ...env },
	});
const windowsPrelude = `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class W { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }'
$p = Get-Process Zed | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
[W]::ShowWindow($p.MainWindowHandle, 3) | Out-Null
[W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 700
`;
async function press(...combos) {
	for (const combo of combos) {
		const parts = combo.split("+");
		const key = parts.pop();
		try {
			if (linux) {
				const names = {
					return: "Return",
					escape: "Escape",
					f12: "F12",
					down: "Down",
					end: "End",
					backspace: "BackSpace",
					space: "space",
					".": "period",
				};
				xdo(
					"key",
					[
						...parts.map((m) => (m === "mod" ? "ctrl" : m)),
						names[key] ?? key,
					].join("+"),
				);
			} else if (windows) {
				const prefix = parts
					.map((m) => ({ mod: "^", shift: "+", alt: "%" })[m])
					.join("");
				ps(
					`${windowsPrelude}[System.Windows.Forms.SendKeys]::SendWait($env:TZ_KEYS)`,
					{ TZ_KEYS: prefix + (named[key]?.[1] ?? key) },
				);
			} else {
				const using = parts.map(
					(m) =>
						`${{ mod: "command", shift: "shift", alt: "option", ctrl: "control" }[m]} down`,
				);
				const what = named[key]
					? `key code ${named[key][0]}`
					: `keystroke "${key}"`;
				execFileSync(
					"osascript",
					[
						"-e",
						'tell application "System Events" to set frontmost of (first process whose name is "zed") to true',
						"-e",
						"delay 0.5",
						"-e",
						`tell application "System Events" to ${what}${using.length ? ` using {${using.join(", ")}}` : ""}`,
					],
					{ stdio: "inherit" },
				);
			}
		} catch {
			check(false, `keys refused: ${combo}`);
		}
		await sleep(1.5);
	}
}
async function type(text) {
	if (linux) xdo("type", "--delay", "60", text);
	else if (windows)
		ps(
			`${windowsPrelude}[System.Windows.Forms.SendKeys]::SendWait($env:TZ_KEYS)`,
			{ TZ_KEYS: text },
		);
	else
		execFileSync(
			"osascript",
			[
				"-e",
				`tell application "System Events" to keystroke ${JSON.stringify(text)}`,
			],
			{ stdio: "inherit" },
		);
	await sleep(2);
}
function shot(name) {
	try {
		if (linux) execFileSync("import", ["-window", "root", `shots/${name}.png`]);
		else if (windows) {
			ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($i)
$g.CopyFromScreen(0, 0, 0, 0, $i.Size)
$i.Save("$PWD\\shots\\${name}.png")`);
		} else execFileSync("screencapture", ["-x", `shots/${name}.png`]);
	} catch {
		check(false, `no screenshot ${name}`);
	}
}
// The app itself starts an instance with its profile. The CLI, which does not
// hand the profile to an app it starts, only reaches the running one.
const app = windows
	? zedApp
	: linux
		? zedCli
		: join(zedApp, "Contents/MacOS/zed");
const run = (profile, args, env) => {
	const data = ["--user-data-dir", join(root, profile)];
	const reaches = args[0] === "-a" || args[0] === "-n";
	const all =
		reaches && !windows && !linux
			? ["--zed", zedApp, ...data, ...args]
			: [...data, ...args];
	spawn(reaches ? zedCli : app, all, {
		stdio: "ignore",
		detached: true,
		env: { ...process.env, ...env },
	}).unref();
};
const path = (project, file) => join(root, project, file);
const base = "force-app/main/default";
/** Opens `file` with the cursor at line:column, in the window of its project. */
const open = async (
	file,
	line = 1,
	column = 1,
	project = "One",
	profile = "profile",
) => {
	await press("escape", "escape");
	run(profile, ["-a", `${path(project, file)}:${line}:${column}`]);
	await sleep(4);
};
const hover = async () => {
	await press("mod+k", "mod+i");
	await sleep(3);
};
const processes = (label) => {
	console.log(`--- ${label}: node processes`);
	const out = windows
		? execFileSync("powershell", [
				"-NoProfile",
				"-Command",
				"Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object CommandLine",
			]).toString()
		: execFileSync("ps", ["-axww", "-o", "command"]).toString();
	const found = out
		.split("\n")
		.filter((l) => /language-server[\\/]bin|tsserver\.js|vtsls\.js/.test(l));
	for (const l of found) console.log(l.trim().slice(0, 200));
	return found.map((l) => l.replaceAll("\\", "/"));
};
// Zed takes the server from one extension that names it and the TypeScript
// plugin from another, so a second copy leaves the two never connecting.
const paired = (label) => {
	const found = processes(label);
	const own = `extensions/work/${ID}/`;
	const servers = found.filter((l) =>
		l.includes("@tatzeroko/language-server/bin"),
	);
	const plugins = found.filter((l) => l.includes("--globalPlugins"));
	check(
		servers.length > 0 &&
			servers.every(
				(l) => l.includes(`${own}node_modules/`) && !l.includes(" --require "),
			),
		`${label}: the server is this extension's`,
	);
	check(
		plugins.length > 0 &&
			plugins.every(
				(l) =>
					l.includes("tatzeroko-zed-plugin") && l.includes(`${own}plugins/`),
			),
		`${label}: the TypeScript plugin is this extension's`,
	);
};
const stop = async () => {
	if (windows)
		ps(
			'Get-Process Zed, node -ErrorAction SilentlyContinue | Where-Object { $_.Path -notmatch "actions|hostedtoolcache" } | Stop-Process -Force',
		);
	else
		for (const pattern of [
			linux ? "libexec/zed-editor" : "Contents/MacOS/zed",
			join(root, "profile"),
			join(root, "trace"),
		])
			try {
				execFileSync("pkill", ["-f", pattern]);
			} catch {}
	await sleep(5);
};
const failures = [];
const check = (ok, what) => {
	console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
	if (!ok) failures.push(what);
};
const step = async (name, body) => {
	console.log(`##### ${name}`);
	try {
		await body();
	} catch (error) {
		check(false, `${name}: ${error.message.slice(0, 300)}`);
	}
	shot(name);
};
const hello = `${base}/lwc/hello/hello.js`;

run("profile", [path("One", ""), path("One", hello)]);
await sleep(100);
await step("01-open-apex", async () => {
	await open(`${base}/classes/Greeter.cls`, 3, 26);
	await sleep(5);
});
await step("02-apex-definition", async () => {
	await open(`${base}/classes/Caller.cls`, 3, 18);
	await press("f12");
	await sleep(3);
});
await step("03-apex-references", async () => {
	await open(`${base}/classes/Greeter.cls`, 3, 26);
	await press("alt+shift+f12");
	await sleep(5);
});
await press("mod+w");
await step("04-unsaved-completion", async () => {
	await open(`${base}/classes/Caller.cls`, 4, 1);
	await press("end", "return");
	await type("Greeter.");
	await sleep(3);
});
await press("escape", "mod+z", "mod+z", "mod+z", "mod+z");
await step("05-hover-apex-import", async () => {
	await open(hello, 3, 9);
	await hover();
});
await step("06-definition-of-import", async () => {
	await open(hello, 3, 9);
	await press("f12");
	await sleep(3);
});
await step("07a-signature-changed-unsaved", async () => {
	await open(`${base}/classes/Greeter.cls`, 3, 32);
	await press("mod+d");
	await type("Integer");
	await open(hello, 10, 17);
	await sleep(6);
});
await step("07b-signature-restored", async () => {
	await open(`${base}/classes/Greeter.cls`, 3, 32);
	await press("mod+z", "mod+z");
	await open(hello, 10, 17);
	await sleep(6);
});
await step("08a-label-hover", async () => {
	await open(hello, 4, 9);
	await hover();
});
await step("08b-label-definition", async () => {
	await open(hello, 4, 9);
	await press("f12");
	await sleep(3);
});
await step("09-move-to-new-file", async () => {
	await open(`${base}/lwc/board/load.js`, 4, 19);
	await press("mod+.");
	await sleep(3);
	shot("09a-actions");
	await press("down", "return");
	await sleep(6);
});
await step("10-wire-data-definition", async () => {
	await open(`${base}/lwc/board/board.js`, 7, 30);
	await press("f12");
	await sleep(3);
});
await step("11-child-component", async () => {
	await open(`${base}/lwc/parent/parent.html`, 2, 7);
	await press("f12");
	await sleep(3);
});
await step("11a-child-attribute", async () => {
	await open(`${base}/lwc/parent/parent.html`, 3, 16);
	await press("f12");
	await sleep(3);
});
await step("11b-template-member", async () => {
	await open(`${base}/lwc/list/list.html`, 3, 36);
	await press("f12");
	await sleep(3);
});
await step("11c-apex-method-hover", async () => {
	await open(`${base}/classes/Caller.cls`, 3, 18);
	await hover();
});
await step("12-permission-set", async () => {
	const file = `${base}/permissionsets/Board.permissionset-meta.xml`;
	const lines = readFileSync(path("One", file), "utf8").split("\n");
	const line = lines.findIndex((l) => l.includes("BoardController"));
	await open(file, line + 1, lines[line].indexOf("BoardController") + 3);
	await press("f12");
	await sleep(3);
});
await step("13-after-restart", async () => {
	await open(hello, 3, 9);
	await press("mod+shift+p");
	await type("editor: restart language server");
	await press("return");
	await sleep(30);
	await hover();
});
await step("15-trigger", async () => {
	await open(`${base}/triggers/Welcome.trigger`, 2, 15);
	shot("15a-trigger-mode");
	await press("f12");
	await sleep(3);
});
await step("16-schema-completion", async () => {
	await open(`${base}/lwc/board/schema.ts`, 3, 1);
	await press("end", "backspace");
	await type(".");
	await sleep(3);
});
const labels = path("One", `${base}/labels/CustomLabels.labels-meta.xml`);
const original = readFileSync(labels, "utf8");
await step("17a-label-edited", async () => {
	writeFileSync(
		labels,
		original.replace(/<value>[^<]*<\/value>/, "<value>Changed on disk</value>"),
	);
	await sleep(5);
	await open(hello, 4, 9);
	await hover();
});
await step("17b-label-restored", async () => {
	writeFileSync(labels, original);
	await sleep(5);
	await open(hello, 4, 9);
	await hover();
});
paired("one project");
if (windows) {
	ps(`"--- pipes"; (Get-ChildItem \\\\.\\pipe\\ | Where-Object Name -like "tatzeroko-*").Name | ForEach-Object { $_ -replace "[a-f0-9]{16,}", "<hex>" }
"--- secret and loader access"; Get-ChildItem "${join(root, `profile/extensions/work/${ID}/plugins`)}" -Recurse -File -Include secret, index.js | ForEach-Object { icacls $_.FullName }`);
}
// Two independent roots, each with its own types.
await press("escape");
run("profile", ["-n", path("Two", ""), path("Two", hello)]);
await sleep(50);
await step("18a-second-root-hover", async () => {
	await open(hello, 3, 9, "Two");
	await hover();
});
paired("two windows");
await stop();
// Two roots in one window: each file gets its own project's types, and an
// unsaved change in one root does not reach the other.
run("profile", [path("One", ""), path("Two", ""), path("One", hello)]);
await sleep(60);
await step("18c-one-window-first-root", async () => {
	await open(hello, 3, 9);
	await hover();
});
await step("18d-one-window-second-root", async () => {
	await open(hello, 3, 9, "Two");
	await hover();
});
await step("18e-one-window-definition-second-root", async () => {
	await open(hello, 3, 9, "Two");
	await press("f12");
	await sleep(3);
});
await step("18f-one-window-unsaved-second-root", async () => {
	await open(`${base}/classes/Greeter.cls`, 3, 33, "Two");
	await press("mod+d");
	await type("Boolean");
	await open(hello, 3, 9, "Two");
	await sleep(5);
	await hover();
});
await step("18g-one-window-first-root-unchanged", async () => {
	await open(hello, 3, 9);
	await hover();
});
paired("two roots, one window");
await stop();
// A plain JavaScript folder: no Tatzeroko process.
run("profile", [path("Plain", ""), path("Plain", "a.js")]);
await step("18b-plain-folder", async () => {
	await sleep(40);
	await open("a.js", 2, 3, "Plain");
	await hover();
});
check(
	!processes("plain folder").some((l) =>
		l.includes("@tatzeroko/language-server/bin"),
	),
	"plain folder: no Tatzeroko server",
);
await stop();
// Reopened with no route to the registry.
// macOS keeps the log in the user's Library whatever the profile, so it is
// moved into each profile once that profile's runs are over.
const collectLogs = (profile) => {
	if (windows || linux) return;
	const logs = join(process.env.HOME, "Library/Logs/Zed");
	console.log(
		`${profile} macOS log files: ${existsSync(logs) ? readdirSync(logs).join(", ") : "none"}`,
	);
	if (existsSync(logs)) renameSync(logs, join(root, profile, "logs"));
};
const dead = {
	HTTPS_PROXY: "http://127.0.0.1:9",
	HTTP_PROXY: "http://127.0.0.1:9",
};
if (windows) {
	ps(`$nodes = @("${zedApp}") + (Get-ChildItem "${join(root, "profile")}", "$env:LOCALAPPDATA\\Zed" -Recurse -Filter node.exe -ErrorAction SilentlyContinue).FullName
$nodes = @($nodes) + (Get-Command node).Source | Where-Object { $_ }
$i = 0; foreach ($n in $nodes) { New-NetFirewallRule -DisplayName "tz-offline-$i" -Direction Outbound -Program $n -Action Block | Out-Null; $i++ }
"blocked: $($nodes -join ', ')"`);
}
run("profile", [path("One", ""), path("One", hello)], windows ? {} : dead);
await step("19-offline-typed-import", async () => {
	await sleep(60);
	await open(hello, 3, 9);
	await hover();
});
await stop();
if (windows) ps('Remove-NetFirewallRule -DisplayName "tz-offline-*"');
collectLogs("profile");
// The same with Zed's lsp trace logging, to see what it records.
run("trace", [path("One", ""), path("One", hello)], { ZED_LOG: "lsp=trace" });
await step("20-trace-hover", async () => {
	await sleep(100);
	await open(hello, 3, 9, "One", "trace");
	await hover();
});
await stop();
collectLogs("trace");
// What can be checked without reading a screenshot. Prints no secret.
const walk = (dir) =>
	existsSync(dir)
		? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
				e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
			)
		: [];
const pins = Object.fromEntries(
	[
		...readFileSync(join(repo, "src/lib.rs"), "utf8").matchAll(
			/_PACKAGE: \(&str, &str\) = \("([^"]+)", "([^"]+)"\)/g,
		),
	].map((m) => [m[1], m[2]]),
);
check(Object.keys(pins).length === 2, "two pins read from src/lib.rs");
for (const name of ["profile", "trace"]) {
	const modules = join(root, name, "extensions/work", ID);
	for (const [p, version] of Object.entries(pins)) {
		const file = join(modules, "node_modules", p, "package.json");
		const installed = existsSync(file)
			? JSON.parse(readFileSync(file, "utf8")).version
			: "none";
		check(
			installed === version,
			`${name}: ${p} ${installed} installed, ${version} pinned`,
		);
	}
	check(!existsSync(join(modules, "dev_packages")), `${name}: no dev_packages`);
	const secrets = walk(join(modules, "plugins"))
		.filter((f) => f.endsWith("secret"))
		.map((f) => readFileSync(f, "utf8"));
	const logs = walk(join(root, name, "logs"))
		.map((f) => readFileSync(f, "utf8"))
		.join("\n");
	const holdsSecret = secrets.some((s) => logs.includes(s));
	check(logs.length > 0, `${name}: log read, ${logs.length} bytes`);
	check(
		!windows || secrets.length > 0,
		`${name}: ${secrets.length} secret file(s)`,
	);
	check(
		!/declare (module|const|function|namespace|class)|tatzeroko\/typings|\.tatzeroko-virtual\/[\w/]+\.d\.ts.{0,40}declare/s.test(
			logs,
		),
		`${name}: log holds no declarations`,
	);
	// Zed's lsp trace records what initialize sends, the Windows secret with it.
	if (name === "profile") check(!holdsSecret, "normal log holds no secret");
	else console.log(`trace log holds a secret: ${holdsSecret}`);
}
const changed = (project) =>
	git(join(root, project), "status", "--porcelain", "--ignored", "-uall")
		.split("\n")
		.filter(Boolean);
const one = changed("One");
check(
	one.length === 1 && /^\?\? .*lwc\/board\/load\.\d+\.js$/.test(one[0]),
	`One holds only the file item 9 made: ${JSON.stringify(one)}`,
);
check(
	changed("Two").length === 0,
	`Two unchanged: ${JSON.stringify(changed("Two"))}`,
);
console.log(
	failures.length
		? `${failures.length} FAILED`
		: "automatic checks passed; now read the screenshots",
);
process.exit(failures.length ? 1 : 0);
