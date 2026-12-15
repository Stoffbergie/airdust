use serde_json::{Value, json};
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::http::loopback_request;

const VALID_GROUPS: &[&str] = &["read", "organise", "send", "calendar", "presence"];
const TOKEN_PREFIX: &str = "tdc_";
const OWNER_ONLY: u32 = 0o600;

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

fn read_urandom(buf: &mut [u8]) -> Result<(), String> {
    let mut file =
        File::open("/dev/urandom").map_err(|e| format!("Could not read /dev/urandom: {e}"))?;
    file.read_exact(buf)
        .map_err(|e| format!("Could not read random bytes: {e}"))
}

fn base64url_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        }
        i += 3;
    }
    out
}

fn hex_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for byte in input {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn home_dir() -> Result<PathBuf, String> {
    env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "HOME environment variable is not set.".to_string())
}

pub fn config_dir() -> Result<PathBuf, String> {
    Ok(home_dir()?.join(".config").join("teamdust"))
}

pub fn data_dir(is_fake: bool) -> Result<PathBuf, String> {
    if let Ok(explicit) = env::var("TEAMDUST_DATA_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    let home = home_dir()?;
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Teamdust")
    } else {
        home.join(".config/teamdust")
    };
    Ok(if is_fake { base.join("fake") } else { base })
}

fn write_owner_only(path: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(OWNER_ONLY)
        .open(path)
        .map_err(|e| format!("Failed writing {}: {e}", path.display()))?;
    file.write_all(contents.as_bytes())
        .map_err(|e| format!("Failed writing {}: {e}", path.display()))?;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(OWNER_ONLY));
    Ok(())
}

pub fn patch_mcp_json_file(path: &Path, binary_path: &str) -> Result<(), String> {
    let mut root: Value = if path.is_file() {
        let text = fs::read_to_string(path)
            .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
        serde_json::from_str(&text)
            .map_err(|e| format!("Could not parse JSON in {}: {e}", path.display()))?
    } else {
        json!({})
    };
    let obj = root
        .as_object_mut()
        .ok_or_else(|| format!("Root JSON in {} must be an object.", path.display()))?;
    let servers = obj
        .entry("mcpServers")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| format!("mcpServers in {} must be an object.", path.display()))?;
    servers.insert(
        "teamdust".to_string(),
        json!({
            "command": binary_path,
            "args": ["mcp"]
        }),
    );
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let formatted = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    fs::write(path, format!("{formatted}\n"))
        .map_err(|e| format!("Could not write {}: {e}", path.display()))
}

fn patch_codex_toml_file(path: &Path, binary_path: &str) -> Result<(), String> {
    let existing = if path.is_file() {
        fs::read_to_string(path).map_err(|e| format!("Could not read {}: {e}", path.display()))?
    } else {
        String::new()
    };
    if existing.contains("[mcp_servers.teamdust]") {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let section = format!(
        "\n[mcp_servers.teamdust]\ncommand = \"{binary_path}\"\nargs = [\"mcp\"]\n"
    );
    let next = format!("{}{}", existing.trim_end(), section);
    fs::write(path, next).map_err(|e| format!("Could not write {}: {e}", path.display()))
}

pub fn run_init(args: &[String]) -> Result<(), String> {
    let is_fake = env::var("TEAMDUST_MODE").map(|v| v == "fake").unwrap_or(false);
    let mut name = "Local CLI & MCP".to_string();
    let mut groups: Vec<String> = VALID_GROUPS.iter().map(|s| s.to_string()).collect();
    let mut clients: Vec<&str> = Vec::new();
    let mut json_out = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--name" => {
                i += 1;
                if let Some(val) = args.get(i) {
                    name = val.clone();
                }
            }
            "--groups" => {
                i += 1;
                if let Some(val) = args.get(i) {
                    let parsed: Vec<String> = val
                        .split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect();
                    for g in &parsed {
                        if !VALID_GROUPS.contains(&g.as_str()) {
                            return Err(format!(
                                "Unknown group '{g}'. Valid groups: {}",
                                VALID_GROUPS.join(", ")
                            ));
                        }
                    }
                    if !parsed.is_empty() {
                        groups = parsed;
                    }
                }
            }
            "--claude" => clients.push("claude"),
            "--claude-code" => clients.push("claude-code"),
            "--cursor" => clients.push("cursor"),
            "--codex" => clients.push("codex"),
            "--json" => json_out = true,
            other => return Err(format!("Unknown init flag: {other}")),
        }
        i += 1;
    }

    let mut token_bytes = [0u8; 24];
    read_urandom(&mut token_bytes)?;
    let token = format!("{TOKEN_PREFIX}{}", base64url_encode(&token_bytes));

    let mut id_bytes = [0u8; 8];
    read_urandom(&mut id_bytes)?;
    let id = format!("conn_{}", hex_encode(&id_bytes));

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let created_at = format!("{now_secs}");
    let token_hash = sha256_hex(token.as_bytes());

    let connections_path = data_dir(is_fake)?.join("local-connections.json");
    let mut records: Vec<Value> = if connections_path.is_file() {
        let raw = fs::read_to_string(&connections_path).unwrap_or_default();
        serde_json::from_str(&raw).unwrap_or_default()
    } else {
        Vec::new()
    };
    records.push(json!({
        "id": id,
        "name": name,
        "tokenHash": token_hash,
        "groups": groups,
        "createdAt": created_at,
        "lastUsedAt": Value::Null,
    }));
    let records_json = serde_json::to_string_pretty(&records).map_err(|e| e.to_string())?;
    write_owner_only(&connections_path, &format!("{records_json}\n"))?;

    let token_path = config_dir()?.join("token");
    write_owner_only(&token_path, &format!("{token}\n"))?;

    let exe_path = env::current_exe()
        .ok()
        .and_then(|p| fs::canonicalize(&p).ok().or(Some(p)))
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| "teamdust".to_string());

    let home = home_dir()?;
    let mut configured_clients: Vec<String> = Vec::new();
    for client in clients {
        match client {
            "claude" => {
                let target = if cfg!(target_os = "macos") {
                    home.join("Library/Application Support/Claude/claude_desktop_config.json")
                } else {
                    home.join(".config/Claude/claude_desktop_config.json")
                };
                patch_mcp_json_file(&target, &exe_path)?;
                configured_clients.push(format!("claude ({})", target.display()));
            }
            "claude-code" => {
                let target = home.join(".claude.json");
                patch_mcp_json_file(&target, &exe_path)?;
                configured_clients.push(format!("claude-code ({})", target.display()));
            }
            "cursor" => {
                let target = home.join(".cursor/mcp.json");
                patch_mcp_json_file(&target, &exe_path)?;
                configured_clients.push(format!("cursor ({})", target.display()));
            }
            "codex" => {
                let target = home.join(".codex/config.toml");
                patch_codex_toml_file(&target, &exe_path)?;
                configured_clients.push(format!("codex ({})", target.display()));
            }
            _ => {}
        }
    }

    if json_out {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "ok": true,
                "connectionId": id,
                "name": name,
                "groups": groups,
                "tokenPath": token_path.display().to_string(),
                "connectionsPath": connections_path.display().to_string(),
                "configuredClients": configured_clients,
            }))
            .unwrap()
        );
    } else {
        println!("Teamdust local token created: {}", token_path.display());
        println!("Connection: {} ({})", name, groups.join(", "));
        for entry in &configured_clients {
            println!("Configured MCP client: {entry}");
        }
    }
    Ok(())
}

pub(crate) fn parse_endpoint_url(raw: &str) -> Option<(String, u16)> {
    let trimmed = raw.trim().trim_start_matches("http://");
    let (host, port_str) = trimmed.split_once(':')?;
    if host.is_empty() {
        return None;
    }
    let port = port_str.trim_end_matches('/').parse::<u16>().ok()?;
    Some((host.to_string(), port))
}

pub fn run_doctor(json_out: bool) -> Result<(), String> {
    let is_fake = env::var("TEAMDUST_MODE").map(|v| v == "fake").unwrap_or(false);
    let cfg = config_dir()?;
    let token_path = cfg.join("token");
    let endpoint_path = cfg.join(if is_fake {
        "local-endpoint-sample.json"
    } else {
        "local-endpoint.json"
    });

    let token_ok = if token_path.is_file() {
        let mode = fs::metadata(&token_path).map(|m| m.mode() & 0o777).unwrap_or(0);
        mode == OWNER_ONLY
    } else {
        false
    };

    let env_endpoint = env::var("TEAMDUST_URL")
        .ok()
        .and_then(|raw| parse_endpoint_url(&raw));

    let (resolved_endpoint, endpoint_source) = if let Some(ep) = env_endpoint {
        (Some(ep), "TEAMDUST_URL".to_string())
    } else {
        let from_file = fs::read_to_string(&endpoint_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|ep| {
                let host = ep["host"].as_str()?.to_string();
                let port = u16::try_from(ep["port"].as_u64()?).ok()?;
                Some((host, port))
            });
        (from_file, endpoint_path.display().to_string())
    };

    let endpoint_url = resolved_endpoint
        .as_ref()
        .map(|(host, port)| format!("http://{host}:{port}"));

    let mut server_healthy = false;
    let mut owner = Value::Null;
    let mut mode = Value::Null;

    if let Some((host, port)) = &resolved_endpoint {
        if let Ok(resp) = loopback_request(
            host,
            *port,
            "GET",
            "/health",
            None,
            None,
            Duration::from_secs(2),
        ) {
            if resp.status == 200 {
                server_healthy = true;
                if let Ok(v) = serde_json::from_str::<Value>(&resp.body) {
                    owner = v["owner"].clone();
                    mode = v["mode"].clone();
                }
            }
        }
    }

    let report = json!({
        "ok": token_ok && server_healthy,
        "tokenPath": token_path.display().to_string(),
        "tokenPermissionsOk": token_ok,
        "endpointPath": endpoint_path.display().to_string(),
        "endpoint": endpoint_url,
        "endpointSource": endpoint_source,
        "serverHealthy": server_healthy,
        "owner": owner,
        "mode": mode,
    });

    if json_out {
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
    } else {
        let endpoint_label = match &endpoint_url {
            Some(url) => format!("{url} via {endpoint_source}"),
            None => endpoint_source,
        };
        println!("Teamdust doctor:");
        println!(
            "  Token ({}) : {}",
            token_path.display(),
            if token_ok { "ok (0600)" } else { "missing or wrong permissions (run `teamdust init`)" }
        );
        println!(
            "  Server ({}) : {}",
            endpoint_label,
            if server_healthy { "healthy" } else { "not running" }
        );
    }

    if token_ok && server_healthy {
        Ok(())
    } else {
        Err("One or more doctor checks failed.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::parse_endpoint_url;

    #[test]
    fn parses_teamdust_url_override() {
        assert_eq!(
            parse_endpoint_url("http://127.0.0.1:4783/"),
            Some(("127.0.0.1".to_string(), 4783))
        );
        assert_eq!(
            parse_endpoint_url("127.0.0.1:5000"),
            Some(("127.0.0.1".to_string(), 5000))
        );
        assert_eq!(parse_endpoint_url("http://:4783"), None);
        assert_eq!(parse_endpoint_url("not-a-url"), None);
    }
}
