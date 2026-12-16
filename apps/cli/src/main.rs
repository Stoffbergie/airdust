use std::env;
use std::io::{self, BufRead, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn format_banner() -> String {
    format!("airdust {VERSION}")
}

fn default_socket_path() -> PathBuf {
    if let Ok(explicit) = env::var("AIRDUST_SOCKET") {
        return PathBuf::from(explicit);
    }
    if let Ok(data_dir) = env::var("AIRDUST_DATA_DIR") {
        if !data_dir.is_empty() {
            return PathBuf::from(data_dir).join("d.sock");
        }
    }
    let home = env::var("HOME").unwrap_or_else(|_| ".".to_string());
    if cfg!(target_os = "macos") {
        let app_support = PathBuf::from(&home)
            .join("Library")
            .join("Application Support")
            .join("Airdust")
            .join("d.sock");
        if app_support.exists() {
            return app_support;
        }
        let dev_sock = PathBuf::from(&home).join(".airdust-dev").join("d.sock");
        if dev_sock.exists() {
            return dev_sock;
        }
        return app_support;
    }
    PathBuf::from(home).join(".airdust-dev").join("d.sock")
}

fn parse_http_status(header_block: &str) -> u16 {
    header_block
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(500)
}

fn send_unix_http(
    socket_path: &PathBuf,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&str>,
) -> Result<String, String> {
    let mut stream = UnixStream::connect(socket_path)
        .map_err(|err| format!("Failed to connect to {}: {err}", socket_path.display()))?;
    let payload = body.unwrap_or("");
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        payload.len()
    );
    if let Some(tok) = token {
        request.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    request.push_str("\r\n");
    request.push_str(payload);
    stream
        .write_all(request.as_bytes())
        .map_err(|err| format!("Socket write failed: {err}"))?;
    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|err| format!("Socket read failed: {err}"))?;
    let Some((header_block, body_part)) = response.split_once("\r\n\r\n") else {
        return Err(format!("Malformed daemon HTTP response: {response}"));
    };
    let status = parse_http_status(header_block);
    if status >= 400 {
        return Err(body_part.to_string());
    }
    Ok(body_part.to_string())
}

fn escape_json(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn read_hex_u16(chars: &mut std::str::Chars<'_>) -> Option<u16> {
    let hex: String = chars.take(4).collect();
    if hex.len() != 4 {
        return None;
    }
    u16::from_str_radix(&hex, 16).ok()
}

fn extract_json_string(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = line.find(&needle)?;
    let rest = &line[pos + needle.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    if let Some(stripped) = after.strip_prefix('"') {
        let mut out = String::new();
        let mut chars = stripped.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some('b') => out.push('\u{08}'),
                    Some('f') => out.push('\u{0c}'),
                    Some('u') => {
                        let mut raw = chars.clone();
                        if let Some(code) = read_hex_u16(&mut raw) {
                            chars = raw;
                            if (0xD800..=0xDBFF).contains(&code) {
                                let mut peek_low = chars.clone();
                                if peek_low.next() == Some('\\') && peek_low.next() == Some('u') {
                                    if let Some(low) = read_hex_u16(&mut peek_low) {
                                        if (0xDC00..=0xDFFF).contains(&low) {
                                            chars = peek_low;
                                            let cp = 0x10000
                                                + (((code as u32) - 0xD800) << 10)
                                                + ((low as u32) - 0xDC00);
                                            if let Some(ch) = char::from_u32(cp) {
                                                out.push(ch);
                                            }
                                            continue;
                                        }
                                    }
                                }
                            } else if let Some(ch) = char::from_u32(code as u32) {
                                out.push(ch);
                            }
                        }
                    }
                    Some(other) => out.push(other),
                    None => break,
                }
            } else if c == '"' {
                return Some(out);
            } else {
                out.push(c);
            }
        }
    }
    None
}

fn extract_json_id(line: &str) -> String {
    let needle = "\"id\"";
    let Some(pos) = line.find(needle) else {
        return "null".to_string();
    };
    let rest = &line[pos + needle.len()..];
    let Some(colon) = rest.find(':') else {
        return "null".to_string();
    };
    let after = rest[colon + 1..].trim_start();
    if after.starts_with('"') {
        if let Some(val) = extract_json_string(line, "id") {
            return format!("\"{}\"", escape_json(&val));
        }
    }
    let digits: String = after
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '-')
        .collect();
    if digits.is_empty() {
        "null".to_string()
    } else {
        digits
    }
}

fn run_mcp_stdio(socket_path: &PathBuf, token: Option<&str>) {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let id = extract_json_id(trimmed);
        let method = extract_json_string(trimmed, "method").unwrap_or_default();
        let reply = match method.as_str() {
            "initialize" => format!(
                r#"{{"jsonrpc":"2.0","id":{id},"result":{{"protocolVersion":"2024-11-05","capabilities":{{"tools":{{}}}},"serverInfo":{{"name":"airdust","version":"{VERSION}"}}}}}}"#
            ),
            "notifications/initialized" => continue,
            "tools/list" => format!(
                r#"{{"jsonrpc":"2.0","id":{id},"result":{{"tools":[{{"name":"whoami","description":"Inspect scoped agent connection","inputSchema":{{"type":"object","properties":{{}}}}}},{{"name":"inbox_list","description":"List scoped inbox items","inputSchema":{{"type":"object","properties":{{}}}}}},{{"name":"search","description":"Search scoped accounts","inputSchema":{{"type":"object","properties":{{"query":{{"type":"string"}}}},"required":["query"]}}}}]}}}}"#
            ),
            "tools/call" => {
                let tool = extract_json_string(trimmed, "name").unwrap_or_default();
                let rpc_body = match tool.as_str() {
                    "whoami" => r#"{"method":"whoami","params":{}}"#.to_string(),
                    "inbox_list" => r#"{"method":"inbox.list","params":{}}"#.to_string(),
                    "search" => {
                        let q = extract_json_string(trimmed, "query").unwrap_or_default();
                        format!(
                            r#"{{"method":"search","params":{{"query":"{}"}}}}"#,
                            escape_json(&q)
                        )
                    }
                    _ => String::new(),
                };
                if rpc_body.is_empty() {
                    format!(
                        r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32602,"message":"Unknown tool"}}}}"#
                    )
                } else {
                    match send_unix_http(socket_path, "POST", "/local/call", token, Some(&rpc_body)) {
                        Ok(res) => format!(
                            r#"{{"jsonrpc":"2.0","id":{id},"result":{{"content":[{{"type":"text","text":"{}"}}]}}}}"#,
                            escape_json(&res)
                        ),
                        Err(err) => format!(
                            r#"{{"jsonrpc":"2.0","id":{id},"result":{{"isError":true,"content":[{{"type":"text","text":"{}"}}]}}}}"#,
                            escape_json(&err)
                        ),
                    }
                }
            }
            _ => format!(
                r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32601,"message":"Method not found"}}}}"#
            ),
        };
        let _ = writeln!(stdout, "{reply}");
        let _ = stdout.flush();
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        println!("{}", format_banner());
        return;
    }
    if args.iter().any(|arg| arg == "--version" || arg == "-V") {
        println!("{VERSION}");
        return;
    }

    let mut socket_path = default_socket_path();
    let mut token: Option<String> = env::var("AIRDUST_TOKEN").ok();
    let mut positional: Vec<String> = Vec::new();
    let mut index = 0;
    while index < args.len() {
        if args[index] == "--socket" && index + 1 < args.len() {
            socket_path = PathBuf::from(&args[index + 1]);
            index += 2;
            continue;
        }
        if args[index] == "--token" && index + 1 < args.len() {
            token = Some(args[index + 1].clone());
            index += 2;
            continue;
        }
        positional.push(args[index].clone());
        index += 1;
    }

    let command = positional.first().map(String::as_str).unwrap_or("");
    if command == "mcp" {
        run_mcp_stdio(&socket_path, token.as_deref());
        return;
    }

    let result = match command {
        "health" => send_unix_http(&socket_path, "GET", "/local/health", None, None),
        "whoami" => send_unix_http(
            &socket_path,
            "POST",
            "/local/call",
            token.as_deref(),
            Some(r#"{"method":"whoami","params":{}}"#),
        ),
        "inbox" => send_unix_http(
            &socket_path,
            "POST",
            "/local/call",
            token.as_deref(),
            Some(r#"{"method":"inbox.list","params":{}}"#),
        ),
        "search" => {
            let query = positional.get(1).map(String::as_str).unwrap_or("");
            let body = format!(
                r#"{{"method":"search","params":{{"query":"{}"}}}}"#,
                escape_json(query)
            );
            send_unix_http(
                &socket_path,
                "POST",
                "/local/call",
                token.as_deref(),
                Some(&body),
            )
        }
        _ => {
            println!("{}", format_banner());
            return;
        }
    };

    match result {
        Ok(body) => println!("{body}"),
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn banner_includes_package_version() {
        assert!(format_banner().contains(VERSION));
    }

    #[test]
    fn json_escape_handles_quotes_tabs_and_control_chars() {
        assert_eq!(escape_json("a\"b\\c\nd\te"), "a\\\"b\\\\c\\nd\\te");
        assert_eq!(
            extract_json_string(r#"{"query":"hi\t\uD83D\uDE80"}"#, "query"),
            Some("hi\t🚀".to_string())
        );
    }

    #[test]
    fn http_status_parser_detects_errors() {
        assert_eq!(parse_http_status("HTTP/1.1 200 OK\r\nContent-Type: application/json"), 200);
        assert_eq!(parse_http_status("HTTP/1.1 403 Forbidden\r\n"), 403);
    }
}
