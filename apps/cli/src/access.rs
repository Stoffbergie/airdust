//! Lets an assistant ask the owner for access, and keeps the token it gets where only this
//! computer's user can read it.

use std::cell::Cell;
use std::env;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{self, Path, PathBuf};
use std::process;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::{Connection, post_call};

const MISSING_TOKEN: &str = "Not connected to Airdust yet. Run connect with this same program to ask the person for access, or pass --profile, --token or AIRDUST_TOKEN if you are connected.";
const CONNECT_USAGE: &str = "Usage: airdust connect --name <your name> --reason <why> [--level read|draft|write] [--account <which>]... [--icon <name or path>] [--icon-color <color>]";
const ASK_USAGE: &str = "Usage: airdust --profile <profile> ask --reason <why> [--level read|draft|write] [--account <which>]...";

/// Shorter than the two minutes that many assistants allow one command.
const LONGEST_WAIT: Duration = Duration::from_secs(90);
const TIME_BETWEEN_LOOKS: Duration = Duration::from_secs(2);

/// Turns a name into one that is safe as a file name.
pub fn name_profile(name: &str) -> String {
    name.to_lowercase()
        .split(|letter: char| !letter.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

fn profile_path(socket_path: &Path, profile: &str) -> PathBuf {
    socket_path.with_file_name("agents").join(profile)
}

/// Finds the token of a connection. That of a profile is read again for each call.
pub fn find_token(connection: &Connection) -> Result<String, String> {
    let Some(profile) = connection.profile.as_deref() else {
        return connection.token.clone().ok_or(MISSING_TOKEN.to_string());
    };
    fs::read_to_string(profile_path(&connection.socket_path, profile)).map_err(|err| {
        match err.kind() {
            io::ErrorKind::NotFound => format!(
                "There is no profile {profile}. Run connect with this same program to ask the person for access."
            ),
            _ => format!("Could not read the profile {profile}: {err}"),
        }
    })
}

/// Opens a private file next to the one of a profile, to be put in its place once it has a token.
fn open_private_file(path: &Path) -> io::Result<File> {
    if let Some(folder) = path.parent() {
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
    }
    OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)
}

/// Reads what is asked for from the options of a command, or nothing when they make no sense.
fn read_wish(operands: &[String], can_name: bool) -> Option<Value> {
    let mut wish = json!({ "accounts": [] });
    for pair in operands.chunks(2) {
        let [option, value] = pair else { return None };
        match option.as_str() {
            "--name" if can_name => wish["name"] = json!(value),
            "--icon" if can_name => wish["icon"] = json!(value),
            "--icon-color" if can_name => wish["iconColor"] = json!(value),
            "--reason" => wish["reason"] = json!(value),
            "--level" => wish["level"] = json!(value),
            "--account" => wish["accounts"].as_array_mut()?.push(json!(value)),
            _ => return None,
        }
    }
    wish["reason"].is_string().then_some(wish)
}

fn quote_for_shell(value: &str) -> String {
    let is_plain = |letter: char| letter.is_ascii_alphanumeric() || "_./=:-".contains(letter);
    if value.chars().all(is_plain) {
        return value.to_string();
    }
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// The command and options that run Airdust as one profile, also from another folder.
fn describe_command(connection: &Connection, profile: &str) -> Vec<String> {
    let program = env::current_exe().map_or("airdust".to_string(), |path| {
        path.to_string_lossy().into_owned()
    });
    let socket_path =
        path::absolute(&connection.socket_path).unwrap_or(connection.socket_path.clone());
    let socket = socket_path.to_string_lossy().into_owned();
    [&program, "--socket", &socket, "--profile", profile]
        .into_iter()
        .map(str::to_string)
        .collect()
}

fn describe_next_steps(connection: &Connection, profile: &str) -> String {
    let command = describe_command(connection, profile);
    let shell = command
        .iter()
        .map(|part| quote_for_shell(part))
        .collect::<Vec<_>>()
        .join(" ");
    let mut arguments = command[1..].to_vec();
    arguments.push("mcp".to_string());
    format!(
        "Asked. Nothing is open to you yet.\n\n\
         1. Tell the person to open Airdust, Agents, and answer your request there.\n\
         2. Wait for the answer. Run this again while it says waiting:\n   {shell} access --wait\n\
         3. Once it says connected, add Airdust to your own MCP servers under the name airdust:\n   \
         command: {}\n   arguments: {}\n   \
         In Claude Code, from the folder of your project: claude mcp add --scope local airdust -- {shell} mcp\n   \
         In Codex, in .codex/config.toml of your project, which Codex only reads once the person trusts that project:\n     \
         [mcp_servers.airdust]\n     command = {}\n     args = {}\n   \
         Keep it to the project it is for, so only add it for all of them if the person wants that.\n   \
         You may have to start again before you see its tools.\n\n\
         Without MCP the same commands work in a shell, such as: {shell} whoami\n\
         Your token is kept in a private file, so there is nothing to copy. Never look it up or show it.",
        command[0],
        json!(arguments),
        json!(command[0]),
        json!(arguments)
    )
}

fn read_data(reply: &str) -> Value {
    serde_json::from_str::<Value>(reply).map_or(Value::Null, |mut parsed| parsed["data"].take())
}

fn look_up_access(connection: &Connection) -> Result<Value, String> {
    let token = find_token(connection)?;
    let reply = post_call(connection, Some(&token), "access.status", &json!({}))?;
    Ok(read_data(&reply))
}

/// Whether a connection may send by itself. Without an answer from Airdust that is not ruled out.
pub fn may_send(connection: &Connection) -> bool {
    look_up_access(connection).map_or(true, |access| access["level"] == "write")
}

/// Refuses a profile in use, and also one that Airdust says nothing certain about.
fn refuse_taken_profile(own: &Connection, profile: &str) -> Result<(), String> {
    if !profile_path(&own.socket_path, profile).exists() {
        return Ok(());
    }
    let access = look_up_access(own)?;
    match access["state"].as_str() {
        Some("connected" | "waiting") => Err(format!(
            "The profile {profile} is taken: its access is {}. If that is you, use --profile {profile}. If not, ask with another --name.",
            access["state"].as_str().unwrap_or_default()
        )),
        _ => Ok(()),
    }
}

/// Asks the owner for a new connection, and keeps its token without showing it.
pub fn connect(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let wish = read_wish(operands, true).ok_or(CONNECT_USAGE)?;
    let profile = name_profile(wish["name"].as_str().ok_or(CONNECT_USAGE)?);
    if profile.is_empty() {
        return Err("Give a --name with letters or digits".to_string());
    }
    let own = Connection {
        socket_path: connection.socket_path.clone(),
        token: None,
        profile: Some(profile.clone()),
        lists_sending: Cell::new(None),
    };
    refuse_taken_profile(&own, &profile)?;
    let describe_error = |err: io::Error| format!("Could not keep the access in a file: {err}");
    let path = profile_path(&own.socket_path, &profile);
    let new_path = path.with_file_name(format!("{profile}.{}.new", process::id()));
    let mut file = open_private_file(&new_path).map_err(describe_error)?;
    let asked = post_call(&own, None, "access.request", &wish);
    let data = read_data(&asked.inspect_err(|_| {
        let _ = fs::remove_file(&new_path);
    })?);
    let token = data["token"]
        .as_str()
        .ok_or("Airdust gave no answer to this request")?;
    file.write_all(token.as_bytes()).map_err(describe_error)?;
    fs::rename(&new_path, &path).map_err(describe_error)?;
    Ok(describe_next_steps(&own, &profile))
}

/// Asks the owner to let a connection do more.
pub fn ask_for_more(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let wish = read_wish(operands, false).ok_or(ASK_USAGE)?;
    let token = find_token(connection)?;
    let reply = post_call(connection, Some(&token), "access.request", &wish)?;
    Ok(read_data(&reply).to_string())
}

fn is_waiting(access: &Value) -> bool {
    access["state"] == "waiting" || access["request"]["state"] == "waiting"
}

/// Says what became of the last request, if asked to not before the owner answered it.
pub fn show_access(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let should_wait = operands.iter().any(|operand| operand == "--wait");
    let started = Instant::now();
    loop {
        let access = look_up_access(connection)?;
        if !should_wait || !is_waiting(&access) || started.elapsed() >= LONGEST_WAIT {
            return Ok(access.to_string());
        }
        thread::sleep(TIME_BETWEEN_LOOKS);
    }
}
