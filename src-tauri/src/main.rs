// TexOwl desktop shell.
//
// Starts TexOwl's Node backend (bundled Node runtime + backend sources from
// the app resources) on 127.0.0.1, shows a splash page until it answers,
// then loads the web app from it in a native window. The backend never
// listens on the network.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::File;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Fixed port so the web app keeps one origin (and its saved settings)
/// between launches. A free port is used only when this one is taken.
const PREFERRED_PORT: u16 = 18741;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(90);

/// How long the page gets to flush pending saves before an update stops
/// the backend.
const UPDATE_FLUSH_WAIT: Duration = Duration::from_millis(1500);

struct ServerChild(Mutex<Option<Child>>);

/// Where the backend listens and logs, so it can be started again (after a
/// failed update install) on the same origin the page was loaded from.
struct BackendConfig {
    port: u16,
    log_path: PathBuf,
}

fn node_binary_name() -> &'static str {
    if cfg!(windows) {
        "texowl-node.exe"
    } else {
        "texowl-node"
    }
}

/// Windows resource paths can carry the `\\?\` prefix; Node and the TeX
/// tools it starts expect a plain drive path.
fn plain_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path,
    }
}

fn pick_port() -> u16 {
    if TcpListener::bind(("127.0.0.1", PREFERRED_PORT)).is_ok() {
        return PREFERRED_PORT;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(PREFERRED_PORT)
}

/// True when TexOwl's backend answers its health check on `port`.
fn backend_ready(port: u16) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let request = "GET /api/health HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut reply = String::new();
    let _ = stream.read_to_string(&mut reply);
    reply.starts_with("HTTP/1.") && reply.contains("TexOwl backend")
}

/// Stop the backend and every TeX process it started.
fn kill_server_tree(child: &mut Child) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGTERM);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn stop_server(app: &AppHandle) {
    if let Some(state) = app.try_state::<ServerChild>() {
        if let Some(mut child) = state.0.lock().unwrap().take() {
            kill_server_tree(&mut child);
        }
    }
}

/// Is `program` on the PATH?
fn on_path(program: &str) -> bool {
    std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
        .unwrap_or(false)
}

/// Windows: use the Git that ships with TexOwl when the computer has none
/// (project history and GitHub import need Git). An installed Git wins,
/// because it carries the user's GitHub sign-in.
fn bundled_git(resources: &Path) -> Option<PathBuf> {
    if !cfg!(windows) || std::env::var_os("GIT_EXECUTABLE").is_some() || on_path("git.exe") {
        return None;
    }
    let git = resources.join("app").join("git").join("cmd").join("git.exe");
    git.is_file().then_some(git)
}

/// GUI apps on macOS start with a minimal PATH; add the usual tool folders
/// (MacTeX, Homebrew) so latexmk, perl and git are found.
fn backend_path_env() -> Option<std::ffi::OsString> {
    let current = std::env::var_os("PATH").unwrap_or_default();
    if !cfg!(target_os = "macos") {
        return Some(current);
    }
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&current).collect();
    for extra in ["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        let extra = PathBuf::from(extra);
        if !dirs.contains(&extra) {
            dirs.push(extra);
        }
    }
    std::env::join_paths(dirs).ok()
}

/// A random per-user key kept in the OS keychain (Windows Credential Manager,
/// macOS Keychain, Secret Service on Linux). The backend encrypts the GitHub
/// sign-in it saves on disk with it. None when no keychain is available; the
/// backend then keeps the sign-in in memory only.
fn vault_key() -> Option<String> {
    let entry = keyring::Entry::new("org.matily.texowl", "vault-key").ok()?;
    match entry.get_password() {
        Ok(key) if key.len() == 64 && key.chars().all(|c| c.is_ascii_hexdigit()) => Some(key),
        Ok(_) | Err(keyring::Error::NoEntry) => {
            let mut bytes = [0u8; 32];
            getrandom::getrandom(&mut bytes).ok()?;
            let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
            entry.set_password(&key).ok()?;
            Some(key)
        }
        Err(_) => None,
    }
}

fn start_backend(app: &AppHandle, port: u16, log_path: &Path) -> Result<Child, String> {
    let exe_dir = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or("the program folder could not be found")?
        .to_path_buf();
    let node = plain_path(exe_dir.join(node_binary_name()));
    let resources = plain_path(app.path().resource_dir().map_err(|e| e.to_string())?);
    let entry = resources.join("app").join("backend").join("src").join("index.js");
    if !node.exists() {
        return Err(format!("The bundled Node runtime is missing: {}", node.display()));
    }
    if !entry.exists() {
        return Err(format!("The TexOwl backend is missing: {}", entry.display()));
    }

    let data_dir = plain_path(app.path().app_data_dir().map_err(|e| e.to_string())?);
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;

    let log = File::create(log_path).map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&node);
    cmd.arg(&entry)
        .env("PORT", port.to_string())
        .env("HOST", "127.0.0.1")
        .env("DATA_DIR", &data_dir)
        .env("NODE_ENV", "production")
        .env("TEXOWL_DESKTOP", "1")
        .current_dir(&data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    if let Some(path) = backend_path_env() {
        cmd.env("PATH", path);
    }
    if let Some(key) = vault_key() {
        cmd.env("TEXOWL_VAULT_KEY", key);
    }
    if let Some(git) = bundled_git(&resources) {
        cmd.env("GIT_EXECUTABLE", git);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|e| format!("The TexOwl backend could not start: {e}"))
}

/// Start the backend with the app's BackendConfig and keep its process in
/// ServerChild. Used at startup and to bring the backend back after a
/// failed update install.
fn spawn_backend(app: &AppHandle) -> Result<(), String> {
    let config = app
        .try_state::<BackendConfig>()
        .ok_or("the backend settings are missing")?;
    let state = app
        .try_state::<ServerChild>()
        .ok_or("the backend state is missing")?;
    // Never run two backends on one port.
    stop_server(app);
    let child = start_backend(app, config.port, &config.log_path)?;
    *state.0.lock().unwrap() = Some(child);
    Ok(())
}

fn show_startup_error(window: &WebviewWindow, message: &str, log_path: &Path) {
    let payload = serde_json::json!({ "message": message, "log": log_path.display().to_string() });
    let _ = window.eval(format!("window.texowlStartupError && window.texowlStartupError({payload})"));
}

/// Wait for the backend, then load the app (or explain what went wrong).
fn wait_and_load(app: AppHandle, window: WebviewWindow, port: u16, log_path: PathBuf) {
    std::thread::spawn(move || {
        let started = Instant::now();
        loop {
            if backend_ready(port) {
                let url = Url::parse(&format!("http://127.0.0.1:{port}/")).expect("valid url");
                let _ = window.navigate(url);
                return;
            }
            let exited = app
                .try_state::<ServerChild>()
                .and_then(|state| {
                    let mut guard = state.0.lock().unwrap();
                    guard.as_mut().and_then(|child| child.try_wait().ok().flatten())
                })
                .is_some();
            if exited {
                show_startup_error(&window, "The TexOwl backend stopped while starting.", &log_path);
                return;
            }
            if started.elapsed() > STARTUP_TIMEOUT {
                show_startup_error(&window, "The TexOwl backend did not answer in time.", &log_path);
                return;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    });
}

/// Is this address the splash page or TexOwl's own backend?
fn is_app_url(url: &Url, port: u16) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("127.0.0.1") | Some("localhost") => url.port() == Some(port),
            _ => false,
        },
        _ => false,
    }
}

fn open_externally(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    }
}

/// `name` in `dir`, or `name (1)`, `name (2)`... if it already exists.
fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("download");
    let ext = path.extension().and_then(|s| s.to_str());
    for n in 1..1000 {
        let next = match ext {
            Some(ext) => format!("{stem} ({n}).{ext}"),
            None => format!("{stem} ({n})"),
        };
        let candidate = dir.join(next);
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(name)
}

/// Check GitHub releases for a newer signed build; ask, install, restart.
fn spawn_update_check(handle: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let Ok(updater) = handle.updater() else { return };
        let Ok(Some(update)) = updater.check().await else { return };

        let message = format!(
            "TexOwl {} is available (you have {}).\n\nDownload and install it now? Your projects are kept.",
            update.version, update.current_version
        );
        let install = handle
            .dialog()
            .message(message)
            .title("Update available")
            .buttons(MessageDialogButtons::OkCancelCustom("Install".to_string(), "Later".to_string()))
            .blocking_show();
        if install {
            if let Err(message) = download_and_apply_update(&handle, update).await {
                handle
                    .dialog()
                    .message(message)
                    .title("Update failed")
                    .kind(MessageDialogKind::Error)
                    .show(|_| {});
            }
        }
    });
}

/// Ask the page to save pending edits now (it sets `window.texowlBeforeUpdate`,
/// the same window-hook convention as `texowlFilesOpened`), then give it a
/// short, fixed time to do so while the backend is still running.
async fn let_page_flush(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.texowlBeforeUpdate && window.texowlBeforeUpdate()");
    }
    let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(UPDATE_FLUSH_WAIT)).await;
}

/// Download `update` while the backend keeps serving the page, then let the
/// page flush its saves, stop the backend and install. If the install fails
/// the backend is started again, so the app is never left without one.
/// On success this restarts TexOwl (on Windows the installer ends the
/// process itself) and does not return.
async fn download_and_apply_update(app: &AppHandle, update: Update) -> Result<(), String> {
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| format!("The update could not be downloaded: {e}"))?;
    let_page_flush(app).await;
    // Windows cannot replace a running program, and its installer ends this
    // process (std::process::exit) once it has started, before any later
    // cleanup runs, so the backend has to stop first.
    stop_server(app);
    if let Err(e) = update.install(&bytes) {
        let mut message = format!("The update could not be installed: {e}");
        if let Err(restart) = spawn_backend(app) {
            message.push_str(&format!("\n\nThe TexOwl backend could not be started again: {restart}"));
        }
        return Err(message);
    }
    app.restart();
}

// ---------------------------------------------------------------------------
// Commands for TexOwl's web page (allowed in capabilities/app.json, only for
// the local backend's address).

#[derive(serde::Serialize)]
struct AppInfo {
    version: String,
    platform: &'static str,
    arch: &'static str,
    updater: bool,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        updater: updater_configured(&app),
    }
}

/// LaTeX files the user opened with TexOwl (double-click, "Open with",
/// dropped on the app icon) that the page has not picked up yet: documents
/// (.tex, .ltx) and the bibliography, style and class files the installer
/// registers (.bib, .sty, .cls), which open in their document's project.
struct OpenedFiles(Mutex<Vec<String>>);

const OPENED_EXTENSIONS: [&str; 5] = ["tex", "ltx", "bib", "sty", "cls"];

fn is_latex_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| OPENED_EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
        .unwrap_or(false)
        && path.is_file()
}

/// LaTeX files among command-line arguments (Windows and Linux pass the
/// opened file as an argument). The first argument is the program itself.
fn tex_file_args(args: Vec<String>, cwd: Option<&Path>) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| {
            let path = PathBuf::from(arg);
            match cwd {
                Some(dir) if path.is_relative() => dir.join(path),
                _ => path,
            }
        })
        .filter(|path| is_latex_file(path))
        .map(|path| plain_path(path).display().to_string())
        .collect()
}

/// Remember opened files and tell the page; it collects them with
/// take_opened_files (right away, or as soon as it has loaded).
fn queue_opened_files(app: &AppHandle, files: Vec<String>) {
    if files.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<OpenedFiles>() {
        state.0.lock().unwrap().extend(files);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.eval("window.texowlFilesOpened && window.texowlFilesOpened()");
    }
}

#[tauri::command]
fn take_opened_files(state: tauri::State<'_, OpenedFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

/// Native "open file" dialog for .tex files; None when the user cancels.
#[tauri::command]
async fn pick_tex_file(app: AppHandle) -> Option<String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Open a LaTeX file")
        .add_filter("LaTeX document", &["tex", "ltx"]);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog
        .blocking_pick_file()
        .and_then(|picked| picked.into_path().ok())
        .map(|path| plain_path(path).display().to_string())
}

/// Windows: open Settings > Default apps at TexOwl's page, where the user
/// makes TexOwl the default for .tex files (Windows lets only the user do
/// that). Other systems: the page shows instructions instead.
#[tauri::command]
fn open_default_apps_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri_plugin_opener::open_url("ms-settings:defaultapps?registeredAppUser=TexOwl", None::<&str>)
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        Err("not available on this system".into())
    }
}

/// Does a double-click on a .tex file open TexOwl? "default", "other" or
/// "unknown" (not Windows, or no program opens .tex at all). Windows itself
/// answers: the program its own lookup finds for .tex, whichever registry
/// place the user's choice is kept in (newer Windows 11 no longer keeps
/// UserChoice up to date).
#[tauri::command]
fn tex_default_state() -> &'static str {
    #[cfg(windows)]
    {
        #[link(name = "shlwapi")]
        extern "system" {
            fn AssocQueryStringW(
                flags: u32,
                what: u32,
                assoc: *const u16,
                extra: *const u16,
                out: *mut u16,
                out_len: *mut u32,
            ) -> i32;
        }
        const ASSOCSTR_EXECUTABLE: u32 = 2;
        let ext: Vec<u16> = ".tex".encode_utf16().chain(Some(0)).collect();
        // Without a verb Windows finds no program; "open" is the double-click.
        let verb: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
        let mut buffer = [0u16; 1024];
        let mut len = buffer.len() as u32;
        // SAFETY: all strings are NUL-terminated and the output buffer is as
        // long as `len` says; the call writes at most that many units.
        let result = unsafe {
            AssocQueryStringW(0, ASSOCSTR_EXECUTABLE, ext.as_ptr(), verb.as_ptr(), buffer.as_mut_ptr(), &mut len)
        };
        if result != 0 {
            return "unknown";
        }
        let end = buffer.iter().position(|&unit| unit == 0).unwrap_or(buffer.len());
        let program = String::from_utf16_lossy(&buffer[..end]);
        let ours = Path::new(&program)
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("texowl.exe"));
        if ours { "default" } else { "other" }
    }
    #[cfg(not(windows))]
    {
        "unknown"
    }
}

/// The file name a response offers: Content-Disposition's filename*, then
/// filename, without any folder part.
fn offered_file_name(headers: &str) -> Option<String> {
    let line = headers
        .lines()
        .find(|line| line.to_ascii_lowercase().starts_with("content-disposition:"))?;
    let value = &line["content-disposition:".len()..];

    // Split into parameters at the semicolons outside quotes, so a quoted
    // name that contains "filename*=" or ";" is read as part of the name.
    let mut params: Vec<(String, String)> = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in value.chars().chain(Some(';')) {
        match ch {
            '"' => {
                quoted = !quoted;
                current.push(ch);
            }
            ';' if !quoted => {
                if let Some((key, val)) = current.split_once('=') {
                    let val = val.trim();
                    let val = val.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(val);
                    params.push((key.trim().to_ascii_lowercase(), val.to_string()));
                }
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    let param = |key: &str| params.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone());

    let name = match param("filename*") {
        // filename*=UTF-8''percent-encoded
        Some(encoded) => {
            let encoded = encoded.split_once("''").map(|(_, rest)| rest).unwrap_or(&encoded).to_string();
            let bytes = encoded.as_bytes();
            let mut out = Vec::with_capacity(bytes.len());
            let mut i = 0;
            while i < bytes.len() {
                let is_escape = bytes[i] == b'%'
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
                    && bytes.get(i + 2).is_some_and(u8::is_ascii_hexdigit);
                if is_escape {
                    let pair = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("00");
                    out.push(u8::from_str_radix(pair, 16).unwrap_or(b'_'));
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            String::from_utf8_lossy(&out).into_owned()
        }
        None => param("filename")?,
    };
    // No folder part, and no characters Windows does not allow in a name.
    let name: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let name = name.trim().trim_end_matches('.').to_string();
    (!name.is_empty()).then_some(name)
}

/// Save a file of TexOwl's own backend where the user chooses: a native
/// "Save as" dialog with the offered name, in the folder they pick. Returns
/// the saved path, or None when they cancel. Only the local backend's /api
/// addresses are accepted, so the page cannot use this to fetch anything else.
#[tauri::command]
async fn save_download(app: AppHandle, url: String) -> Result<Option<String>, String> {
    // The socket and the dialog block; keep them off the app's async threads.
    tauri::async_runtime::spawn_blocking(move || save_download_blocking(app, url))
        .await
        .map_err(|e| e.to_string())?
}

fn save_download_blocking(app: AppHandle, url: String) -> Result<Option<String>, String> {
    let port = app.state::<BackendConfig>().port;
    let path = match Url::parse(&url) {
        Ok(full) if is_app_url(&full, port) && full.scheme().starts_with("http") => {
            match full.query() {
                Some(query) => format!("{}?{}", full.path(), query),
                None => full.path().to_string(),
            }
        }
        Ok(_) => return Err("not a TexOwl address".into()),
        Err(_) => url.clone(),
    };
    if !path.starts_with("/api/") || path.contains(['\r', '\n', ' ']) {
        return Err("not a TexOwl download".into());
    }

    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5))
        .map_err(|_| "TexOwl's background service did not answer. Try again.".to_string())?;
    // A large project may take a while before its first byte.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(600)));
    // HTTP/1.0: the answer comes unchunked and ends when the backend closes.
    let request = format!("GET {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nX-TexOwl: 1\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).map_err(|e| e.to_string())?;

    // Read up to the blank line that ends the headers; keep what follows.
    let mut head = Vec::new();
    let mut buffer = [0u8; 8192];
    let body_start = loop {
        let read = stream.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            return Err("the backend closed the connection".into());
        }
        head.extend_from_slice(&buffer[..read]);
        if let Some(at) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            break at + 4;
        }
        if head.len() > 64 * 1024 {
            return Err("unexpected answer from the backend".into());
        }
    };
    let headers = String::from_utf8_lossy(&head[..body_start]).into_owned();
    let status = headers.lines().next().and_then(|line| line.split(' ').nth(1)).unwrap_or("");
    match status {
        "200" => {}
        "404" => {
            return Err("The file is not there. If it is the PDF, compile the document first.".into());
        }
        _ => return Err("The file could not be prepared for download. Try again.".into()),
    }
    let expected_len: Option<u64> = headers.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.trim().eq_ignore_ascii_case("content-length").then(|| value.trim().parse().ok()).flatten()
    });
    let is_zip = headers
        .lines()
        .any(|line| line.to_ascii_lowercase().replace(' ', "") == "content-type:application/zip");
    let _ = stream.set_read_timeout(Some(Duration::from_secs(300)));

    let name = offered_file_name(&headers)
        .or_else(|| path.split('?').next().and_then(|p| p.rsplit('/').next()).map(str::to_string))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "download".into());

    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    if let Some(ext) = Path::new(&name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(target) = dialog.blocking_save_file().and_then(|picked| picked.into_path().ok()) else {
        return Ok(None);
    };

    // Write next to the target first, and replace the target only once the
    // whole file has arrived: a failed or cut-short download never leaves a
    // broken file, and never destroys the file the user chose to replace.
    let mut partial_name = target.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    partial_name.push(".texowl-part");
    let partial = target.with_file_name(partial_name);
    let mut file = File::create(&partial).map_err(|e| {
        format!("TexOwl could not write to that folder. Choose another one.\n\n({e})")
    })?;
    let rest = &head[body_start..];
    let copied = file
        .write_all(rest)
        .and_then(|_| std::io::copy(&mut stream, &mut file))
        .and_then(|n| file.sync_all().map(|_| n + rest.len() as u64));
    drop(file);
    let complete = match (copied, expected_len) {
        (Ok(n), Some(expected)) if n != expected => {
            Err("The download stopped before the whole file arrived. Try again.".to_string())
        }
        // A project zip is streamed without a length: it is whole only if
        // its closing directory record arrived.
        (Ok(_), None) if is_zip && !zip_is_complete(&partial) => {
            Err("The download stopped before the whole file arrived. Try again.".to_string())
        }
        (Ok(_), _) => Ok(()),
        (Err(e), _) => Err(format!("The download stopped before the whole file arrived. Try again.\n\n({e})")),
    };
    if let Err(message) = complete {
        let _ = std::fs::remove_file(&partial);
        return Err(message);
    }
    if let Err(e) = std::fs::rename(&partial, &target) {
        let _ = std::fs::remove_file(&partial);
        return Err(format!(
            "The file could not be saved as {}. If it is open in another program, close it there and try again.\n\n({e})",
            target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
        ));
    }
    Ok(Some(plain_path(target).display().to_string()))
}

/// Does the file end with a zip's end-of-central-directory record? It sits in
/// the last 22 bytes plus at most a 64 KB comment.
fn zip_is_complete(path: &Path) -> bool {
    use std::io::{Seek, SeekFrom};
    let Ok(mut file) = File::open(path) else { return false };
    let Ok(len) = file.metadata().map(|m| m.len()) else { return false };
    let tail_len = len.min(22 + 65_535);
    if tail_len < 22 || file.seek(SeekFrom::Start(len - tail_len)).is_err() {
        return false;
    }
    let mut tail = Vec::with_capacity(tail_len as usize);
    if file.read_to_end(&mut tail).is_err() {
        return false;
    }
    tail.windows(4).rposition(|w| w == b"PK\x05\x06").is_some_and(|at| at + 22 <= tail.len())
}

/// Native "choose folder" dialog; None when the user cancels.
#[tauri::command]
async fn pick_folder(app: AppHandle, title: Option<String>, start: Option<String>) -> Option<String> {
    let mut dialog = app.dialog().file();
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    if let Some(start) = start.filter(|s| Path::new(s).is_dir()) {
        dialog = dialog.set_directory(start);
    }
    dialog
        .blocking_pick_folder()
        .and_then(|picked| picked.into_path().ok())
        .map(|path| plain_path(path).display().to_string())
}

#[derive(serde::Serialize)]
struct UpdateInfo {
    configured: bool,
    available: bool,
    current: String,
    version: Option<String>,
    notes: Option<String>,
    date: Option<String>,
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    if !updater_configured(&app) {
        return Ok(UpdateInfo { configured: false, available: false, current, version: None, notes: None, date: None });
    }
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("Could not check for updates: {e}"))?;
    Ok(match update {
        Some(update) => UpdateInfo {
            configured: true,
            available: true,
            current,
            version: Some(update.version.clone()),
            notes: update.body.clone(),
            date: update.date.map(|d| d.to_string()),
        },
        None => UpdateInfo { configured: true, available: false, current, version: None, notes: None, date: None },
    })
}

/// Download and install the newest version, then restart TexOwl.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("TexOwl is already up to date.")?;
    download_and_apply_update(&app, update).await
}

fn updater_configured(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|cfg| cfg.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

fn main() {
    // Linux: WebKitGTK's DMA-BUF renderer crashes on some GPU setups.
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    tauri::Builder::default()
        // A second launch focuses the open window instead of starting a
        // second backend; a file opened that way goes to the open window.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            queue_opened_files(app, tex_file_args(args, Some(Path::new(&cwd))));
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(OpenedFiles(Mutex::new(tex_file_args(
            std::env::args().collect(),
            std::env::current_dir().ok().as_deref(),
        ))))
        .invoke_handler(tauri::generate_handler![
            app_info,
            pick_folder,
            pick_tex_file,
            take_opened_files,
            open_default_apps_settings,
            tex_default_state,
            save_download,
            check_update,
            install_update
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let port = pick_port();

            let log_dir = plain_path(app.path().app_log_dir()?);
            std::fs::create_dir_all(&log_dir).ok();
            let log_path = log_dir.join("backend.log");
            let downloads = app.path().download_dir().ok();

            // The window opens maximized, which fills the screen down to the
            // taskbar and no further. Its restored size must fit the usable
            // area too: 1440 x 900 is taller than many laptop screens at
            // 125% or 150% scaling, and the bottom then sat under the taskbar.
            // The smallest size shrinks too on very small or highly scaled
            // screens (1080p at 175% leaves about 617 points of height).
            let (width, height, min_w, min_h) = app
                .primary_monitor()
                .ok()
                .flatten()
                .map(|monitor| {
                    let scale = monitor.scale_factor();
                    let area = monitor.work_area().size;
                    // Leave room for the title bar and the window frame.
                    let fit_w = (area.width as f64 / scale - 40.0).max(480.0);
                    let fit_h = (area.height as f64 / scale - 70.0).max(360.0);
                    let min_w = fit_w.min(960.0);
                    let min_h = fit_h.min(620.0);
                    (fit_w.clamp(min_w, 1440.0), fit_h.clamp(min_h, 900.0), min_w, min_h)
                })
                .unwrap_or((1440.0, 900.0, 960.0, 620.0));

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("TexOwl")
                .inner_size(width, height)
                .min_inner_size(min_w, min_h)
                .center()
                .maximized(true)
                .disable_drag_drop_handler()
                .on_navigation(move |url| {
                    if is_app_url(url, port) {
                        true
                    } else {
                        open_externally(url);
                        false
                    }
                })
                // "Open PDF" and outside links use window.open: hand them to
                // the user's browser, which can reach the local backend
                // too. Downloads stay in this window (on_download below).
                .on_new_window(|url, _features| {
                    open_externally(&url);
                    NewWindowResponse::Deny
                })
                .on_download(move |_webview, event| {
                    match event {
                        DownloadEvent::Requested { destination, .. } => {
                            if let Some(dir) = &downloads {
                                let name = destination
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .filter(|n| !n.is_empty())
                                    .unwrap_or("download")
                                    .to_string();
                                *destination = unique_path(dir, &name);
                            }
                        }
                        DownloadEvent::Finished { path: Some(path), success: true, .. } => {
                            let _ = tauri_plugin_opener::reveal_item_in_dir(path);
                        }
                        _ => {}
                    }
                    true
                })
                .build()?;

            app.manage(ServerChild(Mutex::new(None)));
            app.manage(BackendConfig { port, log_path: log_path.clone() });
            match spawn_backend(&handle) {
                Ok(()) => wait_and_load(handle.clone(), window, port, log_path),
                Err(message) => {
                    let window = window.clone();
                    let log_path = log_path.clone();
                    // Give the splash page a moment to load its script.
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(800));
                        show_startup_error(&window, &message, &log_path);
                    });
                }
            }

            if updater_configured(&handle) {
                handle.plugin(tauri_plugin_updater::Builder::new().build())?;
                spawn_update_check(handle.clone());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building TexOwl")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => stop_server(app),
            // macOS delivers opened files as an event, at launch and later.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            tauri::RunEvent::Opened { urls } => {
                let files = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter(|path| is_latex_file(path))
                    .map(|path| path.display().to_string())
                    .collect();
                queue_opened_files(app, files);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::offered_file_name;

    fn name(header: &str) -> Option<String> {
        offered_file_name(&format!("HTTP/1.1 200 OK\r\n{header}\r\n\r\n"))
    }

    #[test]
    fn reads_plain_and_encoded_names() {
        assert_eq!(name(r#"Content-Disposition: attachment; filename="paper.pdf""#).as_deref(), Some("paper.pdf"));
        assert_eq!(
            name("Content-Disposition: attachment; filename=\"x.zip\"; filename*=UTF-8''Th%C3%A8se%20finale.zip").as_deref(),
            Some("Thèse finale.zip")
        );
    }

    #[test]
    fn a_quoted_name_is_not_read_as_a_parameter() {
        assert_eq!(
            name(r#"Content-Disposition: attachment; filename="notes filename*=UTF-8''draft.zip""#).as_deref(),
            Some("notes filename_=UTF-8''draft.zip")
        );
    }

    #[test]
    fn a_cut_short_zip_is_not_complete() {
        let dir = std::env::temp_dir().join(format!("texowl-zip-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let whole = dir.join("whole.zip");
        let mut bytes = b"PK\x03\x04 some entry data".to_vec();
        bytes.extend_from_slice(b"PK\x05\x06");
        bytes.extend_from_slice(&[0u8; 18]);
        std::fs::write(&whole, &bytes).unwrap();
        assert!(super::zip_is_complete(&whole));
        let cut = dir.join("cut.zip");
        std::fs::write(&cut, &bytes[..bytes.len() - 10]).unwrap();
        assert!(!super::zip_is_complete(&cut));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drops_folders_and_bad_escapes() {
        assert_eq!(name("Content-Disposition: attachment; filename*=UTF-8''..%2F..%2Fevil.zip").as_deref(), Some("evil.zip"));
        assert_eq!(name("Content-Disposition: attachment; filename*=UTF-8''a%+1b.pdf").as_deref(), Some("a%+1b.pdf"));
        assert_eq!(name("Content-Type: application/pdf"), None);
    }
}
