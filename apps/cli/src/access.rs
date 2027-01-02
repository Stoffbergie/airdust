//! Lets an assistant ask the owner for access, and keeps the token it gets where only this
//! computer's user can read it.

use std::cell::RefCell;
use std::env;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{self, Path, PathBuf};
use std::process;
use std::time::Duration;

use serde_json::{Value, json};

use crate::{Connection, news, post_call};

const MISSING_TOKEN: &str = "Not connected to Airdust yet. Run connect with this same program to ask the person for access, or pass --profile, --token or AIRDUST_TOKEN if you are connected.";
const CONNECT_USAGE: &str = "Usage: airdust connect --name <your name> --reason <why> [--level read|draft|write] [--account <which>]... [--icon <name or path>] [--icon-color <color>]\nFor several connections, such as one for each project, give --name again with what that one needs after it.";
const ASK_USAGE: &str = "Usage: airdust --profile <profile> ask --reason <why> [--level read|draft|write] [--account <which>]...";

/// Shorter than the two minutes that many assistants allow one command.
const LONGEST_WAIT: Duration = Duration::from_secs(90);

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

/// What is asked for in one go: one reason, and what each connection would get.
struct Wish {
    reason: String,
    connections: Vec<Value>,
}

/// Reads what is asked for from the options of a command, or nothing when they make no sense. A
/// second name starts another connection. What stands before the first name could then be meant for
/// all of them or for one, so that is refused.
fn read_wish(operands: &[String], can_name: bool) -> Option<Wish> {
    let mut reason = None;
    let mut connections = Vec::new();
    let mut current = json!({ "accounts": [] });
    let mut has_unnamed = false;
    for pair in operands.chunks(2) {
        let [option, value] = pair else { return None };
        has_unnamed |=
            current["name"].is_null() && !matches!(option.as_str(), "--name" | "--reason");
        match option.as_str() {
            "--name" if can_name => {
                if current["name"].is_string() {
                    connections.push(current);
                    current = json!({ "accounts": [] });
                }
                current["name"] = json!(value);
            }
            "--icon" if can_name => current["icon"] = json!(value),
            "--icon-color" if can_name => current["iconColor"] = json!(value),
            "--reason" => reason = Some(value.clone()),
            "--level" => current["level"] = json!(value),
            "--account" => current["accounts"].as_array_mut()?.push(json!(value)),
            _ => return None,
        }
    }
    connections.push(current);
    if has_unnamed && connections.len() > 1 {
        return None;
    }
    reason.map(|reason| Wish {
        reason,
        connections,
    })
}

pub fn quote_for_shell(value: &str) -> String {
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

fn join_for_shell(command: &[String]) -> String {
    let parts: Vec<_> = command.iter().map(|part| quote_for_shell(part)).collect();
    parts.join(" ")
}

/// Writes how to run Airdust as this connection in a shell. Without a profile, that shell needs the
/// same AIRDUST_TOKEN, which is never shown.
pub fn describe_shell_command(connection: &Connection) -> String {
    if let Some(profile) = &connection.profile {
        return join_for_shell(&describe_command(connection, profile));
    }
    let command = describe_command(connection, "");
    format!(
        "AIRDUST_TOKEN='<your token>' {}",
        join_for_shell(&command[..3])
    )
}

/// Says how an assistant adds Airdust as one profile.
fn describe_setup(connection: &Connection, profile: &str) -> String {
    let command = describe_command(connection, profile);
    let shell = join_for_shell(&command);
    let mut arguments = command[1..].to_vec();
    arguments.push("mcp".to_string());
    format!(
        "command: {}\n   arguments: {}\n   \
         In Claude Code, from the folder of your project: claude mcp add --scope local airdust -- {shell} mcp\n   \
         In Codex, in .codex/config.toml of your project, which Codex only reads once the person trusts that project:\n     \
         [mcp_servers.airdust]\n     command = {}\n     args = {}\n   \
         Without MCP the same commands work in a shell, such as: {shell} whoami",
        command[0],
        json!(arguments),
        json!(command[0]),
        json!(arguments)
    )
}

fn describe_next_steps(connection: &Connection, profiles: &[String]) -> String {
    let wait = join_for_shell(&describe_command(connection, &profiles[0]));
    let setups: Vec<_> = profiles
        .iter()
        .map(|profile| {
            let setup = describe_setup(connection, profile);
            match profiles.len() {
                1 => setup,
                _ => format!("For {profile}, in its own project:\n   {setup}"),
            }
        })
        .collect();
    let once_answered = match profiles.len() {
        1 => "Once the person agreed".to_string(),
        _ => {
            let looks: Vec<_> = profiles
                .iter()
                .map(|profile| join_for_shell(&describe_command(connection, profile)))
                .map(|shell| format!("{shell} access"))
                .collect();
            format!(
                "Once there is an answer, look at each, because the person can leave some out:\n   {}\n   \
                 For each that says connected",
                looks.join("\n   ")
            )
        }
    };
    format!(
        "Asked. Nothing is open to you yet.\n\n\
         1. Tell the person to open Airdust and answer your request at the top of Chats.\n\
         2. Hear the answer. This ends once there is one, so run it in the background and do not ask again:\n   {wait} wait {}\n\
         3. {once_answered}, add Airdust to your own MCP servers under the name airdust.\n   \
         {}\n   \
         Keep it to the project it is for, so only add it for all of them if the person wants that.\n   \
         You may have to start again before you see its tools.\n\n\
         Your token is kept in a private file, so there is nothing to copy. Never look it up or show it.",
        news::ACCESS,
        setups.join("\n\n   ")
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

/// Gives what a connection may do, or the least while Airdust does not say.
pub fn find_level(connection: &Connection) -> String {
    look_up_access(connection)
        .ok()
        .and_then(|access| access["level"].as_str().map(str::to_string))
        .unwrap_or_else(|| "read".to_string())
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

/// Names the profile of each connection that is asked for, which all have to differ.
fn name_profiles(connections: &[Value]) -> Result<Vec<String>, String> {
    let mut profiles = Vec::new();
    for wanted in connections {
        let profile = name_profile(wanted["name"].as_str().ok_or(CONNECT_USAGE)?);
        if profile.is_empty() {
            return Err("Give a --name with letters or digits".to_string());
        }
        if profiles.contains(&profile) {
            return Err(format!(
                "Two connections would have the profile {profile}. Give each another --name"
            ));
        }
        profiles.push(profile);
    }
    Ok(profiles)
}

/// The private file in which the token of a profile is written before it gets its place.
struct NewProfile {
    path: PathBuf,
    new_path: PathBuf,
    file: File,
}

fn describe_file_error(err: io::Error) -> String {
    format!("Could not keep the access in a file: {err}")
}

fn prepare_profile(connection: &Connection, profile: &str) -> Result<NewProfile, String> {
    let own = Connection {
        socket_path: connection.socket_path.clone(),
        token: None,
        tone: None,
        is_quoted: false,
        profile: Some(profile.to_string()),
        listed_level: RefCell::new(None),
        session: None,
    };
    refuse_taken_profile(&own, profile)?;
    let path = profile_path(&own.socket_path, profile);
    let new_path = path.with_file_name(format!("{profile}.{}.new", process::id()));
    let file = open_private_file(&new_path).map_err(describe_file_error)?;
    Ok(NewProfile {
        path,
        new_path,
        file,
    })
}

/// Asks for all connections in one go and returns the token of each.
fn request_tokens(connection: &Connection, wish: &Wish) -> Result<Vec<String>, String> {
    let request = match wish.connections.as_slice() {
        [only] => {
            let mut request = only.clone();
            request["reason"] = json!(wish.reason);
            request
        }
        several => json!({ "reason": wish.reason, "connections": several }),
    };
    let data = read_data(&post_call(connection, None, "access.request", &request)?);
    let tokens = data["tokens"]
        .as_array()
        .cloned()
        .unwrap_or(vec![data["token"].clone()]);
    let known: Vec<_> = tokens
        .iter()
        .filter_map(|token| token.as_str().map(str::to_string))
        .collect();
    if known.len() == wish.connections.len() {
        return Ok(known);
    }
    Err("Airdust gave no answer to this request".to_string())
}

/// Asks the owner for new connections, and keeps their tokens without showing them.
pub fn connect(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let wish = read_wish(operands, true).ok_or(CONNECT_USAGE)?;
    let profiles = name_profiles(&wish.connections)?;
    let mut prepared = Vec::new();
    let asked = profiles
        .iter()
        .try_for_each(|profile| {
            prepared.push(prepare_profile(connection, profile)?);
            Ok(())
        })
        .and_then(|()| request_tokens(connection, &wish));
    let tokens = asked.inspect_err(|_| {
        for NewProfile { new_path, .. } in &prepared {
            let _ = fs::remove_file(new_path);
        }
    })?;
    for (mut profile, token) in prepared.into_iter().zip(tokens) {
        profile
            .file
            .write_all(token.as_bytes())
            .and_then(|()| fs::rename(&profile.new_path, &profile.path))
            .map_err(describe_file_error)?;
    }
    Ok(describe_next_steps(connection, &profiles))
}

/// Asks the owner to let a connection do more.
pub fn ask_for_more(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let wish = read_wish(operands, false).ok_or(ASK_USAGE)?;
    let mut request = wish.connections[0].clone();
    request["reason"] = json!(wish.reason);
    let token = find_token(connection)?;
    let reply = post_call(connection, Some(&token), "access.request", &request)?;
    let parsed: Value = serde_json::from_str(&reply).unwrap_or_default();
    let mut lines = vec![parsed["data"].to_string()];
    lines.extend(parsed["news"].as_str().map(str::to_string));
    lines.extend(news::describe_next_step(connection, &parsed));
    Ok(lines.join("\n\n"))
}

fn is_waiting(access: &Value) -> bool {
    access["state"] == "waiting" || access["request"]["state"] == "waiting"
}

/// Says what became of the last request, if asked to not before the owner answered it.
pub fn show_access(connection: &Connection, operands: &[String]) -> Result<String, String> {
    let should_wait = operands.iter().any(|operand| operand == "--wait");
    let access = look_up_access(connection)?;
    if !should_wait || !is_waiting(&access) {
        return Ok(access.to_string());
    }
    let _ = news::ask(connection, "wait", news::ACCESS, Some(LONGEST_WAIT));
    look_up_access(connection).map(|access| access.to_string())
}
