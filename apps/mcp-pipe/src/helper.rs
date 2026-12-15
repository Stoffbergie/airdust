use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicI32, Ordering};

const DEFAULT_IDLE_EXIT_SECONDS: &str = "300";
const SIGINT: i32 = 2;
const SIGTERM: i32 = 15;

static CHILD_PID: AtomicI32 = AtomicI32::new(0);

unsafe extern "C" {
    fn signal(sig: i32, handler: extern "C" fn(i32)) -> usize;
    fn kill(pid: i32, sig: i32) -> i32;
}

extern "C" fn forward_signal(sig: i32) {
    let pid = CHILD_PID.load(Ordering::SeqCst);
    if pid > 0 {
        unsafe {
            let _ = kill(pid, sig);
        }
    }
}

fn bundle_resources_dir() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    let canonical = fs::canonicalize(&exe).unwrap_or(exe);
    let macos_dir = canonical.parent()?;
    let contents_dir = macos_dir.parent()?;
    let resources = contents_dir.join("Resources");
    if resources.is_dir() {
        Some(resources)
    } else {
        None
    }
}

fn resolve_server_entry(resources: Option<&Path>) -> Option<PathBuf> {
    if let Ok(explicit) = env::var("TEAMDUST_SERVER_ENTRY") {
        let p = PathBuf::from(explicit.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(res) = resources {
        let bundled = res.join("server/bin.mjs");
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    None
}

fn resolve_node_binary() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("TEAMDUST_NODE") {
        let p = PathBuf::from(explicit.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    for candidate in [
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/opt/local/bin/node",
        "/usr/bin/node",
    ] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn idle_exit_seconds() -> String {
    env::var("TEAMDUST_IDLE_EXIT_SECONDS")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or_else(|| DEFAULT_IDLE_EXIT_SECONDS.to_string())
}

fn main() {
    let resources = bundle_resources_dir();
    let Some(server_entry) = resolve_server_entry(resources.as_deref()) else {
        eprintln!("teamdust-helper: server bundle not found (expected Resources/server/bin.mjs).");
        std::process::exit(1);
    };
    let Some(node_bin) = resolve_node_binary() else {
        eprintln!("teamdust-helper: Node.js 22.13+ not found (install with `brew install node`).");
        std::process::exit(1);
    };

    unsafe {
        signal(SIGINT, forward_signal);
        signal(SIGTERM, forward_signal);
    }

    let idle_seconds = idle_exit_seconds();
    let mut child = match Command::new(&node_bin)
        .arg(&server_entry)
        .arg("--owner")
        .arg("helper")
        .arg("--auto-port")
        .arg("--idle-exit-seconds")
        .arg(&idle_seconds)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .spawn()
    {
        Ok(c) => c,
        Err(err) => {
            eprintln!("teamdust-helper: failed starting server: {err}");
            std::process::exit(1);
        }
    };

    CHILD_PID.store(child.id() as i32, Ordering::SeqCst);
    let status = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    std::process::exit(status);
}
