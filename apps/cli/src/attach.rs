use std::env;
use std::fs::File;
use std::io::Read;

use serde_json::Value;

use crate::{Connection, access, send_unix_http};

const MAX_BYTES: u64 = 20 * 1024 * 1024;

/// What a caller over ssh wants instead of the tools.
pub enum AskedOverSsh {
    /// To hand over the file with this name, which comes in.
    Attach(String),
    /// To hear when there is news about this id.
    Wait(String),
}

/// Gives what the caller over ssh asked for, when that was `attach <name>` or `wait <id>`.
///
/// A key on the Mac can be limited to `airdust mcp`. The ssh server then runs that whatever is asked
/// for, and only tells what it was. Every other wish still gets the tools.
pub fn asked_over_ssh() -> Option<AskedOverSsh> {
    let asked = env::var("SSH_ORIGINAL_COMMAND").ok()?;
    let (command, operand) = asked.trim().split_once(' ')?;
    let operand = operand.trim();
    let operand = operand.trim_matches(|letter| letter == '\'' || letter == '"');
    match command {
        _ if operand.is_empty() => None,
        "attach" => Some(AskedOverSsh::Attach(operand.to_string())),
        "wait" => Some(AskedOverSsh::Wait(operand.to_string())),
        _ => None,
    }
}

fn encode_for_address(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'-' | b'_' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// Hands a file on this computer over to Airdust, to go with a message of this connection.
pub fn hand_over_file(connection: &Connection, path: &str) -> Result<String, String> {
    let file = File::open(path).map_err(|err| format!("Could not open {path}: {err}"))?;
    hand_over(connection, path, file)
}

/// Hands over what can be read as a file with this name, and gives the id to send it with.
pub fn hand_over(connection: &Connection, path: &str, source: impl Read) -> Result<String, String> {
    let token = access::find_token(connection)?;
    let mut bytes = Vec::new();
    source
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| format!("Could not read {path}: {err}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("A file can be 20 MB at most".to_string());
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    let address = format!("/local/files?name={}", encode_for_address(name));
    let reply = send_unix_http(
        &connection.socket_path,
        "POST",
        &address,
        Some(&token),
        &bytes,
    )?;
    let parsed: Value =
        serde_json::from_str(&reply).map_err(|err| format!("Unreadable reply: {err}"))?;
    Ok(parsed["data"].to_string())
}
