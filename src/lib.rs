use std::fs;
use std::path::{Path, PathBuf};

use zed::{LanguageServerId, LanguageServerInstallationStatus, Worktree};
use zed_extension_api as zed;

const LANGUAGE_SERVER_ID: &str = "tatzeroko-language-server";
/// The releases the extension was accepted with. Both have the typings channel,
/// authenticated on Windows.
const SERVER_PACKAGE: (&str, &str) = ("@tatzeroko/language-server", "0.5.1");
const PLUGIN_PACKAGE: (&str, &str) = ("@tatzeroko/typescript-plugin", "0.4.1");
/// The TypeScript server Zed runs by default.
const VTSLS_ID: &str = "vtsls";
/// The plugin written for each worktree, and the template of its script.
const PLUGIN_NAME: &str = "tatzeroko-zed-plugin";
const PLUGIN_TEMPLATE: &str = include_str!("../plugin/index.js.in");
/// The server of a worktree that is not a Salesforce DX project.
const INACTIVE_SERVER: &str = include_str!("inactive_server.js");
/// A file in the extension's work folder naming a developer's own builds of both
/// packages, to run instead of the pinned ones. What it names is run as code, so
/// it is not a setting: a project can bring settings, and cannot write here.
const DEV_PACKAGES_FILE: &str = "dev_packages";

struct TatzerokoExtension;

impl zed::Extension for TatzerokoExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &Worktree,
    ) -> zed::Result<zed::Command> {
        if language_server_id.as_ref() != LANGUAGE_SERVER_ID {
            return Err(format!("Unknown language server: {language_server_id}"));
        }

        let project = salesforce_project(worktree).inspect_err(|message| {
            fail(language_server_id, message.clone());
        })?;
        // Before anything is installed, so that only projects get the packages.
        if !project {
            return Ok(inactive_command(node_path(language_server_id)?));
        }

        let server_path = ensure_language_server(language_server_id)?;
        let node = node_path(language_server_id)?;

        zed::set_language_server_installation_status(
            language_server_id,
            &LanguageServerInstallationStatus::None,
        );

        Ok(server_command(node, server_path))
    }

    fn language_server_initialization_options(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &Worktree,
    ) -> zed::Result<Option<zed::serde_json::Value>> {
        // The inactive server reads no options, and its folder gets no secret.
        if language_server_id.as_ref() != LANGUAGE_SERVER_ID
            || salesforce_project(worktree) != Ok(true)
        {
            return Ok(None);
        }

        // The server looks for Salesforce's VS Code extensions, which Zed does
        // not have, so Apex features are asked for outright.
        let root = worktree.root_path();
        // Without a secret there is no channel; the rest of the server still runs.
        let (channel, secret) = match channel_secret(&root) {
            Ok(secret) => (true, secret),
            Err(error) => {
                eprintln!("Tatzeroko typings channel unavailable: {error}");
                (false, None)
            }
        };
        Ok(Some(initialization_options(
            &root,
            channel,
            secret.as_deref(),
        )))
    }

    /// Has vtsls load the plugin that receives this worktree's declarations. It
    /// does nothing until a Tatzeroko server for the worktree is running.
    fn language_server_additional_workspace_configuration(
        &mut self,
        _language_server_id: &LanguageServerId,
        target_language_server_id: &LanguageServerId,
        worktree: &Worktree,
    ) -> zed::Result<Option<zed::serde_json::Value>> {
        if target_language_server_id.as_ref() != VTSLS_ID
            || salesforce_project(worktree) != Ok(true)
        {
            return Ok(None);
        }

        // A broken override or cache must not prevent ordinary JS/TS service.
        let location = dev_packages()
            .and_then(|override_dir| match override_dir {
                Some(dir) => Ok(dir),
                None => install(PLUGIN_PACKAGE),
            })
            .and_then(|dir| {
                let root = worktree.root_path();
                write_plugin(&dir, &root, channel_secret(&root)?.as_deref())
            });
        match location {
            Ok(path) => Ok(Some(vtsls_configuration(&path_string(&path)))),
            Err(error) => {
                eprintln!("Tatzeroko TypeScript plugin unavailable: {error}");
                Ok(None)
            }
        }
    }
}

/// Both sides of the typings channel are given the same session, which keeps
/// other worktrees and editors apart.
fn session(worktree_root: &str) -> String {
    format!("zed:{worktree_root}")
}

fn server_command(node: String, server_path: String) -> zed::Command {
    zed::Command {
        command: node,
        args: vec![server_path, "--stdio".to_owned()],
        env: Vec::new(),
    }
}

fn inactive_command(node: String) -> zed::Command {
    zed::Command {
        command: node,
        args: vec!["-e".to_owned(), INACTIVE_SERVER.to_owned()],
        env: Vec::new(),
    }
}

fn node_path(language_server_id: &LanguageServerId) -> zed::Result<String> {
    zed::node_binary_path().map_err(|error| {
        let message = format!("Could not find Zed's Node.js runtime: {error}");
        fail(language_server_id, message.clone());
        message
    })
}

fn windows() -> bool {
    matches!(zed::current_platform().0, zed::Os::Windows)
}

/// Named pipes are open to other users, so on Windows both sides prove they
/// hold this secret before declarations cross. Unix sockets need none.
fn channel_secret(worktree_root: &str) -> zed::Result<Option<String>> {
    if !windows() {
        return Ok(None);
    }
    stored_secret(&plugin_folder(worktree_root)?).map(Some)
}

/// The worktree's secret, made once. The extension's work folder is in the
/// user's own profile, outside every workspace.
fn stored_secret(folder: &Path) -> zed::Result<String> {
    let file = folder.join("secret");
    let failed = |error: std::io::Error| format!("Could not keep {}: {error}", file.display());
    if let Ok(secret) = fs::read_to_string(&file) {
        // A partly written file is replaced.
        if secret.len() == 64 && secret.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Ok(secret);
        }
    }
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| format!("No random bytes: {error}"))?;
    let secret: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    fs::create_dir_all(folder)
        .and_then(|()| fs::write(&file, &secret))
        .map_err(failed)?;
    Ok(secret)
}

fn initialization_options(
    worktree_root: &str,
    channel: bool,
    secret: Option<&str>,
) -> zed::serde_json::Value {
    let mut options = zed::serde_json::json!({
        "apexCompletion": "always",
        "apexSignatureHelp": "always",
        "apexDocumentSymbols": "always",
        // Zed has no other Apex hover or template navigation. Releases before
        // the options ignore them.
        "apexDeclarationHover": true,
        "lwcTemplateNavigation": true,
        // Zed reads no typings notification, and would log every declaration.
        "typingsNotification": false
    });
    if channel {
        options["typingsChannel"] = zed::serde_json::json!({ "session": session(worktree_root) });
        if let Some(secret) = secret {
            options["typingsChannel"]["secret"] = secret.into();
        }
    } else {
        options["scriptNavigation"] = true.into();
    }
    options
}

fn vtsls_configuration(location: &str) -> zed::serde_json::Value {
    zed::serde_json::json!({
        "vtsls": { "tsserver": { "globalPlugins": [{
            "name": PLUGIN_NAME,
            "location": location,
            "languages": ["javascript", "typescript"],
            "enableForWorkspaceTypeScriptVersions": true
        }] } }
    })
}

zed::register_extension!(TatzerokoExtension);

fn ensure_language_server(language_server_id: &LanguageServerId) -> zed::Result<String> {
    let failed = |message: &String| fail(language_server_id, message.clone());
    if let Some(packages) = dev_packages().inspect_err(failed)? {
        // Outside the extension's sandbox, so Node is left to find it.
        return Ok(path_string(&server_script(&packages)));
    }

    zed::set_language_server_installation_status(
        language_server_id,
        &LanguageServerInstallationStatus::CheckingForUpdate,
    );
    install(SERVER_PACKAGE)
        .map(|dir| path_string(&server_script(&dir)))
        .inspect_err(failed)
}

fn server_script(packages: &Path) -> PathBuf {
    packages
        .join("node_modules")
        .join(SERVER_PACKAGE.0)
        .join("bin")
        .join("server.js")
}

fn dev_packages() -> zed::Result<Option<PathBuf>> {
    let file = work_dir()?.join(DEV_PACKAGES_FILE);
    match fs::read_to_string(&file) {
        Ok(content) => {
            let packages = packages_named_by(&content)?;
            // In Zed's log, so a test of the pinned packages cannot run these.
            eprintln!(
                "Tatzeroko runs the packages in {}, as {DEV_PACKAGES_FILE} says.",
                packages.display()
            );
            Ok(Some(packages))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Could not read {}: {error}", file.display())),
    }
}

fn packages_named_by(content: &str) -> zed::Result<PathBuf> {
    let folder = Path::new(content.trim());
    if folder.is_absolute() {
        // The extension's sandbox calls a Windows folder `/C:/...`. Zed drops
        // that slash from a command's arguments, but not from the loader's text.
        let text = content.trim();
        let drive = text.strip_prefix('/').filter(|rest| {
            let mut bytes = rest.bytes();
            bytes.next().is_some_and(|b| b.is_ascii_alphabetic()) && bytes.next() == Some(b':')
        });
        Ok(drive.map_or_else(|| folder.to_owned(), PathBuf::from))
    } else {
        Err(format!("{DEV_PACKAGES_FILE} must hold an absolute folder."))
    }
}

/// Installs a pinned npm package into the extension's work folder.
fn install((name, version): (&str, &str)) -> zed::Result<PathBuf> {
    let dir = work_dir()?;
    let installed = zed::npm_package_installed_version(name)
        .map_err(|error| format!("Could not check {name}@{version}: {error}"))?;
    if installed.as_deref() != Some(version) || !entries_present(&dir, name) {
        remove_broken(&dir, name)?;
        zed::npm_install_package(name, version)
            .map_err(|error| format!("Could not install {name}@{version}: {error}"))?;
        if !entries_present(&dir, name)
            || zed::npm_package_installed_version(name)?.as_deref() != Some(version)
        {
            return Err(format!("Incomplete installation of {name}@{version}. Clear the Tatzeroko extension cache and retry."));
        }
    }
    Ok(dir)
}

fn entries_present(dir: &Path, name: &str) -> bool {
    let package = dir.join("node_modules").join(name);
    if name == SERVER_PACKAGE.0 {
        server_script(dir).is_file() && package.join("dist/index.js").is_file()
    } else {
        package.join("dist/standalone.js").is_file()
    }
}

/// npm leaves a package that lacks files as it is, so long as its version
/// matches. Removing its folder has the next install put all of it back.
fn remove_broken(dir: &Path, name: &str) -> zed::Result<()> {
    if entries_present(dir, name) {
        return Ok(());
    }
    let package = dir.join("node_modules").join(name);
    match fs::remove_dir_all(&package) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("Could not remove {}: {error}", package.display()))
        }
        _ => Ok(()),
    }
}

fn work_dir() -> zed::Result<PathBuf> {
    std::env::current_dir()
        .map_err(|error| format!("Could not locate the extension's work folder: {error}"))
}

/// Writes the worktree's plugin in the extension's work folder, outside every
/// workspace, and returns the folder tsserver is to look in.
fn write_plugin(
    packages: &Path,
    worktree_root: &str,
    secret: Option<&str>,
) -> zed::Result<PathBuf> {
    let location = plugin_folder(worktree_root)?;
    let folder = location.join("node_modules").join(PLUGIN_NAME);
    let files = [
        (
            "package.json",
            format!(r#"{{"name":"{PLUGIN_NAME}","version":"0.0.0","main":"index.js"}}"#),
        ),
        ("index.js", plugin_script(packages, worktree_root, secret)),
    ];
    for (name, content) in files {
        let file = folder.join(name);
        if fs::read_to_string(&file).is_ok_and(|current| current == content) {
            continue;
        }
        fs::create_dir_all(&folder)
            .and_then(|()| fs::write(&file, content))
            .map_err(|error| format!("Could not write {}: {error}", file.display()))?;
    }
    Ok(location)
}

fn plugin_folder(worktree_root: &str) -> zed::Result<PathBuf> {
    Ok(work_dir()?
        .join("plugins")
        .join(format!("{:016x}", hash(worktree_root))))
}

fn plugin_script(packages: &Path, worktree_root: &str, secret: Option<&str>) -> String {
    let quoted = |text: String| zed::serde_json::Value::from(text).to_string();
    // Fill the last slot first so neither path is parsed as template text.
    let secret = secret.map_or_else(String::new, |secret| {
        format!(", secret: {}", quoted(secret.to_owned()))
    });
    PLUGIN_TEMPLATE
        .replacen("__SECRET__", &secret, 1)
        .replace("__SESSION__", &quoted(session(worktree_root)))
        .replacen(
            "__PACKAGES__",
            &quoted(path_string(&packages.join("package.json"))),
            1,
        )
}

/// FNV-1a: a folder name for a worktree, the same after every restart.
fn hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn salesforce_project(worktree: &Worktree) -> zed::Result<bool> {
    is_salesforce_project(worktree.read_text_file("sfdx-project.json"))
}

/// Whether what reading the root's sfdx-project.json gave makes a Salesforce DX
/// project: not one without the file, and an error with a file that cannot be
/// used.
fn is_salesforce_project(read: zed::Result<String>) -> zed::Result<bool> {
    let project = match read {
        Ok(project) => project,
        // Zed's words for a file that is there and cannot be read, such as one
        // that is not UTF-8. Anything else counts as no file.
        Err(error) if error.starts_with("Failed to read file") => {
            return Err("sfdx-project.json could not be read. Save it as UTF-8.".to_owned());
        }
        Err(_) => return Ok(false),
    };
    let has_package_directory = project_has_package_directory(&project)
        .map_err(|error| format!("sfdx-project.json is not valid JSON: {error}"))?;

    if !has_package_directory {
        return Err(
            "sfdx-project.json must declare at least one packageDirectories path.".to_owned(),
        );
    }

    Ok(true)
}

fn project_has_package_directory(project: &str) -> Result<bool, zed::serde_json::Error> {
    let value: zed::serde_json::Value = zed::serde_json::from_str(project)?;
    Ok(value
        .get("packageDirectories")
        .and_then(zed::serde_json::Value::as_array)
        .is_some_and(|directories| {
            directories.iter().any(|directory| {
                directory
                    .get("path")
                    .and_then(zed::serde_json::Value::as_str)
                    .is_some_and(|path| !path.trim().is_empty())
            })
        }))
}

fn fail(language_server_id: &LanguageServerId, message: String) {
    zed::set_language_server_installation_status(
        language_server_id,
        &LanguageServerInstallationStatus::Failed(message),
    );
}

#[cfg(test)]
mod tests {
    use super::{
        initialization_options, is_salesforce_project, packages_named_by, plugin_script,
        project_has_package_directory, vtsls_configuration, PLUGIN_NAME,
    };
    use std::path::Path;

    /// These tests also run natively on Windows, whose joins use backslashes,
    /// in paths and in their JSON quotes. The extension itself is WebAssembly.
    fn forward(text: &str) -> String {
        text.replace(r"\\", "/").replace('\\', "/")
    }

    #[test]
    fn passes_the_launcher_as_one_argument_without_shell_expansion() {
        let dir = Path::new("/Users/Zoë/My Project");
        let script = super::server_script(dir);
        let command = super::server_command("/Node JS/node".into(), super::path_string(&script));
        assert_eq!(command.command, "/Node JS/node");
        assert_eq!(
            forward(&command.args[0]),
            "/Users/Zoë/My Project/node_modules/@tatzeroko/language-server/bin/server.js"
        );
        assert_eq!(command.args[1..], ["--stdio"]);
        assert!(command.env.is_empty());
    }

    #[test]
    fn runs_the_inactive_server_from_its_text_alone() {
        let command = super::inactive_command("/Node JS/node".into());
        assert_eq!(command.command, "/Node JS/node");
        assert_eq!(command.args, ["-e", super::INACTIVE_SERVER]);
        assert!(command.env.is_empty());
    }

    #[test]
    fn tells_a_project_from_another_folder_and_from_a_broken_one() {
        let read = |text: &str| is_salesforce_project(Ok(text.to_owned()));
        // As Zed 1.33.0 words them.
        let absent = r#"no worktree entry for path "sfdx-project.json""#;
        assert_eq!(is_salesforce_project(Err(absent.to_owned())), Ok(false));
        let unreadable = "Failed to read file /a/sfdx-project.json\n\nCaused by:\n    stream did not contain valid UTF-8";
        assert!(is_salesforce_project(Err(unreadable.to_owned()))
            .unwrap_err()
            .contains("UTF-8"));
        assert_eq!(
            read(r#"{"packageDirectories":[{"path":"force-app"}]}"#),
            Ok(true)
        );
        assert!(read("{").unwrap_err().contains("not valid JSON"));
        assert!(read("{}").unwrap_err().contains("packageDirectories"));
    }

    #[test]
    fn missing_entries_are_not_a_cache_hit() {
        for name in [super::SERVER_PACKAGE.0, super::PLUGIN_PACKAGE.0] {
            assert!(!super::entries_present(Path::new("missing-cache"), name));
        }
    }

    #[test]
    fn removes_a_package_that_lacks_files_and_keeps_a_whole_one() {
        let dir = std::env::temp_dir().join(format!("tz-broken-{}", std::process::id()));
        let name = super::PLUGIN_PACKAGE.0;
        let dist = dir.join("node_modules").join(name).join("dist");
        std::fs::create_dir_all(&dist).unwrap();
        std::fs::write(dist.join("standalone.js"), "").unwrap();
        super::remove_broken(&dir, name).unwrap();
        assert!(dist.is_dir());
        std::fs::remove_file(dist.join("standalone.js")).unwrap();
        super::remove_broken(&dir, name).unwrap();
        assert!(!dir.join("node_modules").join(name).exists());
        // Nothing to remove is no failure.
        super::remove_broken(&dir, name).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_private_sockets_the_server_handles_script_navigation() {
        let options = initialization_options("/work", false, None);
        assert!(options.get("typingsChannel").is_none());
        assert_eq!(options["scriptNavigation"], true);
        assert_eq!(options["apexCompletion"], "always");
        assert_eq!(options["apexDeclarationHover"], true);
        assert_eq!(options["lwcTemplateNavigation"], true);
        assert_eq!(options["typingsNotification"], false);
    }

    #[test]
    fn loader_preserves_placeholder_text_in_paths() {
        let script = plugin_script(Path::new("/__SESSION__"), "/__PACKAGES__", None);
        assert!(script
            .replace(r"\\", "/")
            .contains(r#"createRequire("/__SESSION__/package.json")"#));
        assert!(script.contains(r#"session: "zed:/__PACKAGES__""#));
    }

    #[test]
    fn gives_the_server_and_the_plugin_one_session() {
        let options = initialization_options("/work/my \"app\"", true, None);
        let script = plugin_script(Path::new("/packages"), "/work/my \"app\"", None);
        assert!(options.get("scriptNavigation").is_none());
        let session = &options["typingsChannel"]["session"];
        assert!(script.contains(&format!("session: {session}")));
        assert!(script
            .replace(r"\\", "/")
            .contains(r#"createRequire("/packages/package.json")"#));
        assert!(!script.contains("__"));
    }

    #[test]
    fn gives_both_sides_the_secret_when_there_is_one() {
        let folder = std::env::temp_dir().join(format!("tz-secret-{}", std::process::id()));
        let secret = super::stored_secret(&folder).unwrap();
        assert_eq!(secret.len(), 64);
        assert_eq!(super::stored_secret(&folder).unwrap(), secret);
        // As an interrupted write leaves it.
        std::fs::write(folder.join("secret"), &secret[..10]).unwrap();
        let replaced = super::stored_secret(&folder).unwrap();
        assert_eq!(replaced.len(), 64);
        assert_ne!(replaced, secret);
        std::fs::remove_dir_all(&folder).unwrap();

        let options = initialization_options("/work", true, Some(&secret));
        assert_eq!(options["typingsChannel"]["secret"], secret.as_str());
        let script = plugin_script(Path::new("/packages"), "/work", Some(&secret));
        assert!(script.contains(&format!("secret: \"{secret}\"")));
    }

    #[test]
    fn has_vtsls_load_the_plugin_from_its_folder() {
        let configuration = vtsls_configuration("/work/plugins/1");
        let plugin = &configuration["vtsls"]["tsserver"]["globalPlugins"][0];
        assert_eq!(plugin["name"], PLUGIN_NAME);
        assert_eq!(plugin["location"], "/work/plugins/1");
    }

    #[test]
    fn takes_developer_packages_from_an_absolute_folder() {
        let absolute = std::env::temp_dir().join("my core");
        let folder = packages_named_by(&format!("{}\n", absolute.display())).unwrap();
        assert_eq!(folder, absolute);
        for content in ["", "builds\n", "./builds"] {
            assert!(packages_named_by(content).is_err(), "{content:?}");
        }
    }

    #[test]
    #[cfg(unix)]
    fn gives_node_a_windows_folder_without_the_sandbox_slash() {
        let folder = packages_named_by("/C:/my core\n").unwrap();
        assert_eq!(folder, Path::new("C:/my core"));
    }

    #[test]
    fn accepts_an_sfdx_project_with_a_nonempty_package_path() {
        assert!(
            project_has_package_directory(r#"{"packageDirectories":[{"path":"force-app"}]}"#)
                .unwrap()
        );
    }

    #[test]
    fn rejects_a_project_without_a_package_path() {
        for project in [
            r#"{}"#,
            r#"{"packageDirectories":[]}"#,
            r#"{"packageDirectories":[{"path":"  "}]}"#,
        ] {
            assert!(!project_has_package_directory(project).unwrap());
        }
    }

    #[test]
    fn reports_invalid_project_json() {
        assert!(project_has_package_directory("{").is_err());
    }
}
