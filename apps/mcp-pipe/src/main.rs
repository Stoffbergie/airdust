mod http;
mod init;
mod update_swap;

use serde_json::{Value, json};
use std::env;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::http::{HttpError, loopback_request};

const MANIFEST_JSON: &str = include_str!("manifest.json");
const LOCAL_CALL_PATH: &str = "/local/call";
const LOCAL_MCP_PATH: &str = "/local/mcp";

struct Endpoint {
    host: String,
    port: u16,
}

fn is_fake_mode() -> bool {
    env::var("TEAMDUST_MODE").map(|v| v == "fake").unwrap_or(false)
}

fn read_token() -> Result<String, String> {
    if let Ok(env_token) = env::var("TEAMDUST_ACCESS_TOKEN") {
        let trimmed = env_token.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    let path = init::config_dir()?.join("token");
    let raw = fs::read_to_string(&path).map_err(|_| {
        format!(
            "unauthorized: No token found at {}. Run `teamdust init` first.",
            path.display()
        )
    })?;
    let trimmed = raw.trim().to_string();
    if trimmed.is_empty() {
        return Err("unauthorized: Token file is empty. Run `teamdust init`.".to_string());
    }
    Ok(trimmed)
}

fn read_endpoint() -> Option<Endpoint> {
    if let Ok(override_url) = env::var("TEAMDUST_URL") {
        if let Some((host, port)) = init::parse_endpoint_url(&override_url) {
            return Some(Endpoint { host, port });
        }
    }
    let cfg = init::config_dir().ok()?;
    let path = cfg.join(if is_fake_mode() {
        "local-endpoint-sample.json"
    } else {
        "local-endpoint.json"
    });
    let text = fs::read_to_string(path).ok()?;
    let parsed: Value = serde_json::from_str(&text).ok()?;
    let host = parsed["host"].as_str()?.to_string();
    let port = parsed["port"].as_u64()? as u16;
    Some(Endpoint { host, port })
}

fn try_start_helper_bundle() -> bool {
    let helper_candidates: Vec<PathBuf> = vec![
        PathBuf::from("/Applications/Teamdust Helper.app/Contents/MacOS/teamdust-helper"),
        init::home_dir()
            .map(|h| h.join("Applications/Teamdust Helper.app/Contents/MacOS/teamdust-helper"))
            .unwrap_or_default(),
    ];
    for candidate in helper_candidates {
        if candidate.is_file() {
            return Command::new(&candidate)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .is_ok();
        }
    }
    false
}

#[cfg(target_os = "macos")]
fn try_open_app_in_background() -> bool {
    let app_candidates: Vec<PathBuf> = vec![
        PathBuf::from("/Applications/Teamdust.app"),
        init::home_dir()
            .map(|h| h.join("Applications/Teamdust.app"))
            .unwrap_or_default(),
    ];
    for bundle in app_candidates {
        if bundle.is_dir() {
            let mut cmd = Command::new("/usr/bin/open");
            cmd.args(["-n", "-g", "-a"]).arg(&bundle);
            for var in ["HOME", "TEAMDUST_MODE"] {
                if let Ok(val) = env::var(var) {
                    cmd.args(["--env", &format!("{var}={val}")]);
                }
            }
            return cmd
                .args(["--args", "--background"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        }
    }
    false
}

fn try_start_local_server() {
    if try_start_helper_bundle() {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let _ = try_open_app_in_background();
    }
}

fn ensure_endpoint() -> Result<Endpoint, String> {
    if let Some(ep) = read_endpoint() {
        if let Ok(resp) = loopback_request(
            &ep.host,
            ep.port,
            "GET",
            "/health",
            None,
            None,
            Duration::from_secs(2),
        ) {
            if resp.status == 200 {
                return Ok(ep);
            }
        }
    }

    try_start_local_server();
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if let Some(ep) = read_endpoint() {
            if let Ok(resp) = loopback_request(
                &ep.host,
                ep.port,
                "GET",
                "/health",
                None,
                None,
                Duration::from_secs(1),
            ) {
                if resp.status == 200 {
                    return Ok(ep);
                }
            }
        }
        thread::sleep(Duration::from_millis(150));
    }

    Err("notRunning: Teamdust server is not running. Open Teamdust.app, start Teamdust Helper.app, or run `pnpm dev:fake`.".to_string())
}

fn camel_from_kebab(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut upper_next = false;
    for ch in input.chars() {
        if ch == '-' {
            upper_next = true;
        } else if upper_next {
            out.push(ch.to_ascii_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn parse_operation_args(
    raw_args: &[String],
    op_spec: &Value,
) -> (serde_json::Map<String, Value>, bool) {
    let mut map = serde_json::Map::new();
    let mut json_out = false;
    let primary_arg = op_spec["primaryArg"].as_str();
    let props = op_spec["inputSchema"]["properties"].as_object();
    let mut used_positional = false;

    let mut i = 0;
    while i < raw_args.len() {
        let token = &raw_args[i];
        if token == "--json" {
            json_out = true;
            i += 1;
            continue;
        }
        if let Some(flag_name) = token.strip_prefix("--") {
            let key = camel_from_kebab(flag_name);
            let prop_type = props
                .and_then(|p| p.get(&key))
                .and_then(|v| v["type"].as_str());
            let next = raw_args.get(i + 1);
            if next.is_none() || next.is_some_and(|n| n.starts_with("--")) || prop_type == Some("boolean") {
                if let Some(n) = next {
                    if n == "true" || n == "false" {
                        map.insert(key, Value::Bool(n == "true"));
                        i += 2;
                        continue;
                    }
                }
                map.insert(key, Value::Bool(true));
                i += 1;
                continue;
            }
            let val = next.unwrap();
            i += 2;
            match prop_type {
                Some("number") => {
                    if let Ok(num) = val.parse::<i64>() {
                        map.insert(key, Value::Number(num.into()));
                    } else {
                        map.insert(key, Value::String(val.clone()));
                    }
                }
                Some("array") => {
                    let items: Vec<Value> = val
                        .split(',')
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| Value::String(s.to_string()))
                        .collect();
                    map.insert(key, Value::Array(items));
                }
                _ => {
                    map.insert(key, Value::String(val.clone()));
                }
            }
            continue;
        }
        if !used_positional {
            if let Some(primary) = primary_arg {
                map.insert(primary.to_string(), Value::String(token.clone()));
                used_positional = true;
            }
        }
        i += 1;
    }

    (map, json_out)
}

fn jsonrpc_error(line: &str, message: &str) -> Value {
    let id = serde_json::from_str::<Value>(line)
        .ok()
        .and_then(|v| v.get("id").cloned())
        .unwrap_or(Value::Null);
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": -32000, "message": message }
    })
}

fn format_http_error_message(status: u16, body: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<Value>(body) {
        let code = parsed["code"].as_str().unwrap_or("");
        let detail = parsed["detail"].as_str().unwrap_or("");
        let next = parsed["next"].as_str().unwrap_or("");
        if !code.is_empty() && !detail.is_empty() {
            return format!("{code}: {detail} {next}").trim().to_string();
        }
    }
    format!("failed: Local Teamdust server returned HTTP {status}.")
}

fn run_mcp_bridge() -> Result<(), String> {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut last_groups: Option<String> = None;

    for line_res in stdin.lock().lines() {
        let line = line_res.map_err(|e| e.to_string())?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let endpoint = match ensure_endpoint() {
            Ok(ep) => ep,
            Err(err) => {
                let _ = writeln!(stdout, "{}", jsonrpc_error(trimmed, &err));
                let _ = stdout.flush();
                continue;
            }
        };
        let token = match read_token() {
            Ok(tok) => tok,
            Err(err) => {
                let _ = writeln!(stdout, "{}", jsonrpc_error(trimmed, &err));
                let _ = stdout.flush();
                continue;
            }
        };

        match loopback_request(
            &endpoint.host,
            endpoint.port,
            "POST",
            LOCAL_MCP_PATH,
            Some(&token),
            Some(trimmed),
            Duration::from_secs(120),
        ) {
            Ok(resp) => {
                if resp.groups.is_some() && resp.groups != last_groups {
                    if last_groups.is_some() {
                        let _ = writeln!(
                            stdout,
                            "{}",
                            json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" })
                        );
                    }
                    last_groups = resp.groups;
                }
                if resp.status == 202 {
                    continue;
                }
                if resp.status < 200 || resp.status >= 300 {
                    let msg = format_http_error_message(resp.status, &resp.body);
                    let _ = writeln!(stdout, "{}", jsonrpc_error(trimmed, &msg));
                    let _ = stdout.flush();
                    continue;
                }
                if resp.body.trim().is_empty() {
                    continue;
                }
                let _ = writeln!(stdout, "{}", resp.body.trim());
                let _ = stdout.flush();
            }
            Err(HttpError::ConnectRefused) | Err(HttpError::Transport(_)) => {
                let _ = writeln!(
                    stdout,
                    "{}",
                    jsonrpc_error(trimmed, "notRunning: Lost connection to local Teamdust server.")
                );
                let _ = stdout.flush();
            }
        }
    }
    Ok(())
}

fn exit_code_for_status(status: u16) -> i32 {
    match status {
        400 => 2,
        401 => 4,
        403 => 5,
        404 => 6,
        503 => 7,
        _ => 8,
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("__apply-update") {
        std::process::exit(update_swap::run_apply_update(&args[1..]));
    }
    let manifest: Value = serde_json::from_str(MANIFEST_JSON).expect("embedded manifest JSON");

    let Some(command) = args.first().map(String::as_str) else {
        println!("{}", manifest["guide"].as_str().unwrap_or("Teamdust CLI"));
        return;
    };

    match command {
        "-h" | "--help" | "help" | "guide" => {
            println!("{}", manifest["guide"].as_str().unwrap_or("Teamdust CLI"));
        }
        "-V" | "--version" | "version" => {
            println!("teamdust {}", manifest["version"].as_str().unwrap_or("2.0.0"));
        }
        "init" => {
            if let Err(err) = init::run_init(&args[1..]) {
                eprintln!("{err}");
                std::process::exit(2);
            }
        }
        "doctor" => {
            let json_out = args[1..].iter().any(|a| a == "--json");
            if let Err(err) = init::run_doctor(json_out) {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        "mcp" => {
            if let Err(err) = run_mcp_bridge() {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        op_cmd => {
            let ops = manifest["operations"].as_array().expect("manifest operations");
            let Some(spec) = ops.iter().find(|op| {
                op["command"].as_str() == Some(op_cmd) || op["name"].as_str() == Some(op_cmd)
            }) else {
                eprintln!("invalid: Unknown command '{op_cmd}'. Run `teamdust guide`.");
                std::process::exit(2);
            };
            let op_name = spec["name"].as_str().unwrap();
            let (parsed_args, _json_out) = parse_operation_args(&args[1..], spec);
            let endpoint = match ensure_endpoint() {
                Ok(ep) => ep,
                Err(err) => {
                    eprintln!("{err}");
                    std::process::exit(3);
                }
            };
            let token = match read_token() {
                Ok(tok) => tok,
                Err(err) => {
                    eprintln!("{err}");
                    std::process::exit(4);
                }
            };
            let req_body = json!({
                "operation": op_name,
                "arguments": parsed_args,
            })
            .to_string();
            match loopback_request(
                &endpoint.host,
                endpoint.port,
                "POST",
                LOCAL_CALL_PATH,
                Some(&token),
                Some(&req_body),
                Duration::from_secs(60),
            ) {
                Ok(resp) => {
                    if resp.status >= 200 && resp.status < 300 {
                        if let Ok(parsed) = serde_json::from_str::<Value>(&resp.body) {
                            println!("{}", serde_json::to_string_pretty(&parsed).unwrap());
                        } else {
                            println!("{}", resp.body);
                        }
                    } else {
                        eprintln!("{}", resp.body);
                        std::process::exit(exit_code_for_status(resp.status));
                    }
                }
                Err(err) => {
                    eprintln!("notRunning: Could not reach Teamdust server ({err}).");
                    std::process::exit(3);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_kebab_flags_and_primary_arg() {
        let manifest: Value = serde_json::from_str(MANIFEST_JSON).unwrap();
        let ops = manifest["operations"].as_array().unwrap();
        let send_spec = ops.iter().find(|o| o["name"] == "send").unwrap();
        let raw = vec![
            "19:conv@thread.v2".to_string(),
            "--content".to_string(),
            "Hello Teamdust".to_string(),
            "--dry-run".to_string(),
        ];
        let (parsed, json_flag) = parse_operation_args(&raw, send_spec);
        assert!(!json_flag);
        assert_eq!(parsed["conversationId"], "19:conv@thread.v2");
        assert_eq!(parsed["content"], "Hello Teamdust");
        assert_eq!(parsed["dryRun"], true);
    }

    #[test]
    fn sha256_matches_standard_vector() {
        assert_eq!(
            init::sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
