//! Waits for what the person does with what an assistant wrote or asked for.

use std::env;
use std::io::{self, Write};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::{Connection, Failure, access, ask_daemon, read_answer, without_controls};

/// Long enough for Airdust to start again after an update.
const LONGEST_CLOSED: Duration = Duration::from_secs(60);
const TIME_BETWEEN_TRIES: Duration = Duration::from_secs(2);

/// Stands for the access that was asked for, where else the id of a draft is given.
pub const ACCESS: &str = "access";

/// Asks for news, or says that it was heard. Without a limit it waits for as long as it takes.
pub fn ask(
    connection: &Connection,
    method: &str,
    id: &str,
    longest: Option<Duration>,
) -> Result<String, Failure> {
    let token = access::find_token(connection).map_err(Failure::Refused)?;
    let body = json!({ "method": method, "params": { "id": id } }).to_string();
    ask_daemon(
        &connection.socket_path,
        "POST",
        "/local/call",
        Some(&token),
        body.as_bytes(),
        longest,
    )
}

/// Asks again when Airdust was closed in between, for as long as a restart can take.
fn ask_until_answered(connection: &Connection, id: &str) -> Result<String, String> {
    let mut closed_since = None;
    loop {
        let asked_at = Instant::now();
        let problem = match ask(connection, "wait", id, None) {
            Ok(reply) => return Ok(reply),
            Err(Failure::Refused(message)) => return Err(message),
            Err(Failure::Unreachable(problem)) => problem,
        };
        if asked_at.elapsed() > TIME_BETWEEN_TRIES {
            closed_since = None;
        }
        if closed_since.get_or_insert_with(Instant::now).elapsed() > LONGEST_CLOSED {
            return Err(format!(
                "{problem} Nothing is lost: run this again once Airdust is open."
            ));
        }
        thread::sleep(TIME_BETWEEN_TRIES);
    }
}

/// Ends once there is news about a draft, or about the access that was asked for, and shows it.
/// Airdust is told that it was heard only when it could be written, as whoever asked can be gone.
pub fn wait(connection: &Connection, id: &str) -> Result<(), String> {
    let reply = ask_until_answered(connection, id)?;
    let text = without_controls(&read_answer(&reply)?.join("\n"));
    let mut stdout = io::stdout();
    writeln!(stdout, "{text}")
        .and_then(|()| stdout.flush())
        .map_err(|err| format!("Could not show the news: {err}"))?;
    let _ = ask(connection, "wait.heard", id, Some(LONGEST_CLOSED));
    Ok(())
}

/// Writes the command that waits for news, as an assistant can run it from where it is.
fn describe_wait(connection: &Connection, id: &str) -> String {
    if env::var_os("SSH_ORIGINAL_COMMAND").is_some() {
        return format!("ssh <that host> wait {id}");
    }
    let command = format!("{} wait {id}", access::describe_shell_command(connection));
    let is_far_away = env::var_os("SSH_CONNECTION").is_some() && env::var_os("SSH_TTY").is_none();
    if is_far_away {
        return format!("ssh <that host> {}", access::quote_for_shell(&command));
    }
    command
}

/// Says how to hear what becomes of what was just written or asked for.
pub fn describe_next_step(connection: &Connection, reply: &Value) -> Option<String> {
    let id = reply["waitFor"].as_str()?;
    Some(format!(
        "To hear what the person does with it, run this in the background and go on or end your turn. It ends with the news, so do not ask again: {}",
        describe_wait(connection, id)
    ))
}
