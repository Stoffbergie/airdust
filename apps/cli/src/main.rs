mod access;
mod attach;
mod news;
mod tools;

use std::cell::RefCell;
use std::env;
use std::io::{self, BufRead, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value, json};

use attach::AskedOverSsh;

const VERSION: &str = env!("CARGO_PKG_VERSION");

struct Connection {
    socket_path: PathBuf,
    token: Option<String>,
    /// A connection whose token `airdust connect` keeps, used before any other token.
    profile: Option<String>,
    /// How the person talks to whoever a message is for, as they said.
    tone: Option<String>,
    /// Whether a reply quotes the message it answers.
    is_quoted: bool,
    /// The level the last list of tools was for. Nothing until an assistant asked for one.
    listed_level: RefCell<Option<String>>,
    /// Tells this chat from others with the same connection. Only an MCP server is one chat.
    session: Option<String>,
}

fn format_banner() -> String {
    format!("airdust {VERSION}")
}

fn default_socket_path() -> PathBuf {
    if let Ok(explicit) = env::var("AIRDUST_SOCKET") {
        if !explicit.is_empty() {
            return PathBuf::from(explicit);
        }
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

fn describe_connect_error(socket_path: &Path, err: &io::Error) -> String {
    let place = socket_path.display();
    match err.kind() {
        io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused => format!(
            "Airdust is not running, or not at {place}. Open the Airdust app and try again. If it is open, pass its own socket with --socket: in a normal install that is d.sock in Library/Application Support/Airdust in the person's home folder."
        ),
        _ => format!("Could not reach Airdust at {place}: {err}"),
    }
}

fn describe_read_error(err: &io::Error) -> String {
    match err.kind() {
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => {
            "Airdust did not answer in time. Try again.".to_string()
        }
        _ => format!("Could not read the answer from Airdust: {err}"),
    }
}

/// Why there is no answer: Airdust could not be reached, or it said no.
enum Failure {
    Unreachable(String),
    Refused(String),
}

fn send_unix_http(
    socket_path: &PathBuf,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: &[u8],
) -> Result<String, String> {
    let longest = Some(Duration::from_secs(30));
    ask_daemon(socket_path, method, path, token, body, longest).map_err(|failure| match failure {
        Failure::Unreachable(message) | Failure::Refused(message) => message,
    })
}

fn ask_daemon(
    socket_path: &PathBuf,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: &[u8],
    longest: Option<Duration>,
) -> Result<String, Failure> {
    let mut stream = UnixStream::connect(socket_path)
        .map_err(|err| Failure::Unreachable(describe_connect_error(socket_path, &err)))?;
    stream
        .set_read_timeout(longest)
        .map_err(|err| Failure::Unreachable(format!("Socket setup failed: {err}")))?;
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        body.len()
    );
    if let Some(tok) = token {
        request.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    request.push_str("\r\n");
    stream
        .write_all(request.as_bytes())
        .and_then(|()| stream.write_all(body))
        .map_err(|err| Failure::Unreachable(format!("Socket write failed: {err}")))?;
    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|err| Failure::Unreachable(describe_read_error(&err)))?;
    let Some((header_block, body_part)) = response.split_once("\r\n\r\n") else {
        return Err(Failure::Unreachable(
            "Airdust closed before it answered.".to_string(),
        ));
    };
    let status = parse_http_status(header_block);
    if status >= 400 {
        return Err(Failure::Refused(describe_failure(body_part)));
    }
    Ok(body_part.to_string())
}

const TOOLS_CHANGED: &str = r#"{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}"#;
const SUPPORTED_PROTOCOLS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

fn describe_failure(body: &str) -> String {
    let parsed: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    parsed["message"]
        .as_str()
        .or_else(|| parsed["error"].as_str())
        .unwrap_or(body)
        .to_string()
}

fn call_daemon(connection: &Connection, method: &str, params: &Value) -> Result<String, String> {
    let token = access::find_token(connection)?;
    post_call(connection, Some(&token), method, params)
}

fn post_call(
    connection: &Connection,
    token: Option<&str>,
    method: &str,
    params: &Value,
) -> Result<String, String> {
    let body = json!({ "method": method, "params": params, "session": connection.session });
    let body = body.to_string();
    send_unix_http(
        &connection.socket_path,
        "POST",
        "/local/call",
        token,
        body.as_bytes(),
    )
}

/// Leaves out the characters that a terminal would take for commands.
fn without_controls(text: &str) -> String {
    text.chars()
        .filter(|one| matches!(one, '\n' | '\t') || !one.is_control())
        .collect()
}

/// Returns the data as text, after news and a note when some of it may be out of date or missing.
fn read_answer(reply: &str) -> Result<Vec<String>, String> {
    let parsed: Value =
        serde_json::from_str(reply).map_err(|err| format!("Unreadable reply: {err}"))?;
    Ok(list_texts(&parsed))
}

fn write_data(data: &Value) -> String {
    match data {
        Value::String(lines) => lines.clone(),
        data => data.to_string(),
    }
}

fn list_texts(reply: &Value) -> Vec<String> {
    let before = [&reply["news"], &reply["note"]];
    before
        .into_iter()
        .filter_map(|text| text.as_str().map(str::to_string))
        .chain([write_data(&reply["data"])])
        .collect()
}

/// Says in one line what became of a message that was just written, and what can be done with it.
/// An event is given whole, as its times and its calendar were worked out from what was asked.
fn describe_written(data: &Value) -> Option<String> {
    let id = data["id"].as_str().filter(|id| id.starts_with('d'))?;
    let state = data["state"].as_str()?;
    if !data["start"].is_null() || !data["note"].is_null() {
        return None;
    }
    let receiver = data["to"]
        .as_str()
        .map_or_else(String::new, |to| format!(" to {to}"));
    let next = match data["how"].as_str() {
        Some(how) => how,
        None if !data["emoji"].is_null() => "withdraw takes it back",
        None if state.contains("waiting") => "edit changes it, withdraw discards it",
        None => "status tells more",
    };
    Some(format!("{id}{receiver}: {state}. {next}"))
}

/// Returns the texts of an answer, with how to hear what becomes of it last.
fn read_tool_answer(connection: &Connection, reply: &str) -> Result<Vec<String>, String> {
    let mut parsed: Value =
        serde_json::from_str(reply).map_err(|err| format!("Unreadable reply: {err}"))?;
    if let Some(line) = describe_written(&parsed["data"]) {
        parsed["data"] = Value::String(line);
    }
    let mut texts = list_texts(&parsed);
    texts.extend(news::describe_next_step(connection, &parsed));
    Ok(texts)
}

fn negotiate_protocol(params: &Value) -> &str {
    params["protocolVersion"]
        .as_str()
        .filter(|requested| SUPPORTED_PROTOCOLS.contains(requested))
        .unwrap_or(SUPPORTED_PROTOCOLS[0])
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn call_tool(connection: &Connection, id: &Value, params: &Value) -> Value {
    let tool = params["name"].as_str().unwrap_or_default();
    let found = tools::correct_names(tool, &params["arguments"]).and_then(|(arguments, note)| {
        tools::find_call(tool, &arguments).map(|(method, arguments)| (method, arguments, note))
    });
    let (method, arguments, note) = match found {
        Ok(call) => call,
        Err(message) => return rpc_error(id, -32602, &message),
    };
    let reply = call_daemon(connection, method, &arguments);
    let result = match reply.and_then(|body| read_tool_answer(connection, &body)) {
        Ok(texts) => {
            let content: Vec<Value> = note
                .iter()
                .chain(&texts)
                .map(|text| json!({ "type": "text", "text": text }))
                .collect();
            json!({ "content": content })
        }
        Err(message) => {
            json!({ "isError": true, "content": [{ "type": "text", "text": message }] })
        }
    };
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn list_tools(connection: &Connection) -> Vec<Value> {
    let level = access::find_level(connection);
    let tools = tools::list_tools(&level);
    *connection.listed_level.borrow_mut() = Some(level);
    tools
}

/// Says how to use Airdust and what this connection may do now, or why it cannot do anything.
fn describe_use(connection: &Connection) -> String {
    let rights = call_daemon(connection, "rights", &json!({}))
        .and_then(|body| read_answer(&body))
        .map_or_else(|problem| problem, |texts| texts.join("\n"));
    format!("{}\n\n{rights}", tools::INSTRUCTIONS)
}

fn handle_mcp_line(connection: &Connection, line: &str) -> Option<Value> {
    match serde_json::from_str::<Value>(line) {
        Err(_) => Some(rpc_error(&Value::Null, -32700, "Parse error")),
        Ok(Value::Array(batch)) if !batch.is_empty() => {
            let replies: Vec<Value> = batch
                .iter()
                .filter_map(|message| handle_mcp_message(connection, message))
                .collect();
            (!replies.is_empty()).then_some(Value::Array(replies))
        }
        Ok(message) => handle_mcp_message(connection, &message),
    }
}

fn handle_mcp_message(connection: &Connection, message: &Value) -> Option<Value> {
    let Some(method) = message["method"].as_str() else {
        return Some(rpc_error(&message["id"], -32600, "Invalid request"));
    };
    let id = message.get("id")?;
    let params = &message["params"];
    let result = match method {
        "initialize" => json!({
            "protocolVersion": negotiate_protocol(params),
            "capabilities": { "tools": { "listChanged": true } },
            "serverInfo": { "name": "airdust", "version": VERSION },
            "instructions": describe_use(connection)
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": list_tools(connection) }),
        "tools/call" => return Some(call_tool(connection, id, params)),
        _ => return Some(rpc_error(id, -32601, "Method not found")),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// Whether the tools that an assistant was given are out of date. Asked again after each call only.
fn has_other_tools(connection: &Connection, line: &str) -> bool {
    let Some(listed) = connection.listed_level.borrow().clone() else {
        return false;
    };
    if !line.contains("tools/call") {
        return false;
    }
    let level = access::find_level(connection);
    let has_changed = level != listed;
    *connection.listed_level.borrow_mut() = Some(level);
    has_changed
}

fn run_mcp_stdio(connection: &Connection) {
    let mut stdout = io::stdout();
    for raw_line in io::stdin().lock().split(b'\n') {
        let Ok(bytes) = raw_line else { break };
        let line = String::from_utf8_lossy(&bytes);
        if line.trim().is_empty() {
            continue;
        }
        if let Some(reply) = handle_mcp_line(connection, line.trim()) {
            let _ = writeln!(stdout, "{reply}");
            let _ = stdout.flush();
        }
        if has_other_tools(connection, &line) {
            let _ = writeln!(stdout, "{TOOLS_CHANGED}");
            let _ = stdout.flush();
        }
    }
}

fn usage() -> String {
    format!(
        "{}\n\nUsage: airdust <command> [--profile <name>] [--token <token>] [--socket <path>]\n\n  \
         connect           Ask the person for access: --name <your name> --reason <why>\n                    \
         [--level read|draft|write] [--account <which>] [--icon <icon>] [--icon-color <color>]\n                    \
         Give --name again for each other project, with what that one needs after it\n  \
         ask               Ask for more: --reason <why> [--level <level>] [--account <which>]\n  \
         icon <icon> [color] Suggest an icon for yourself: a name such as rocket, or an SVG path\n  \
         access [--wait]   Show whether the person answered, or wait for it up to 90 seconds\n  \
         wait <id>         End once there is news about what you wrote, or with access about that\n  \
         whoami            Show what this token may do, and in which accounts\n  \
         look [question]   Show what needs you now, or a day, person, chat or search\n  \
         open <ids>        Open up to five things by the short ids that look gives\n  \
         catch-up [since]  Show what is new, who waits for you and today's events\n  \
         person <name>     Show what is recent with one person\n  \
         inbox             List open inbox items\n  \
         search <words>    Search the allowed accounts\n  \
         read <id>         Read a mail thread, chat, event, note or reminder\n  \
         file <id> <name>  Read a text file in a mail or chat message\n  \
         chats             List channels and direct messages\n  \
         calendar [from] [to]\n                    \
         List events, for the next seven days unless dates are given\n  \
         draft <id> <text> Write a reply to a mail or chat that waits for your approval\n  \
         edit [--after <version>] <id> <text>\n                    \
         Put another text in a draft of yours that still waits\n  \
         message <to> <text> [subject] [account]\n                    \
         Write a new mail or chat message that waits for your approval. <to> is a\n                    \
         chat, mail addresses, or for WhatsApp a phone number like +27821234567\n  \
         reply <id> <text> Send a reply to a mail or chat, if this token may\n  \
         send <to> <text> [subject] [account]\n                    \
         Send a new mail or chat message to anyone, if this token may\n  \
         attach <file>     Hand over a file, and get the id to send it with\n  \
         react <id> <emoji> [--remove]\n                    \
         React to one chat message, or take a reaction back, once you approve it\n  \
         send-react <id> <emoji> [--remove]\n                    \
         The same without asking, if this token may\n  \
         status <id>       Show what became of a message you wrote\n  \
         withdraw <id>     Take back a draft, or what you sent that still waits for a connection\n  \
         mcp               Serve these as MCP tools over stdio\n  \
         health            Check that Airdust is running\n\n\
         inbox, search, read, chats and calendar give one page. --limit <number> says how much, and\n\
         --offset <number> where to start: the nextOffset of the page before.\n\
         What comes after -- is no option: airdust search -- --limit.\n\
         read leaves out repeated and very long text of mails. --full gives all of it.\n\
         --profile is the connection that connect made. Without it the token is read from --token\n\
         or AIRDUST_TOKEN.\n\
         With draft, edit, message, reply and send, these options go before the command.\n\
         --tone keeps what the person said by themselves about how they talk to whoever it is for.\n\
         --quote has draft and reply quote the message in a WhatsApp or Teams chat. Without it they\n\
         write a plain message there.",
        format_banner()
    )
}

fn exit_with(message: &str, code: i32) -> ! {
    eprintln!("{message}");
    std::process::exit(code);
}

const DRAFT_COMMAND: &str = "draft";
const EDIT_COMMAND: &str = "edit";
/// Comes before the draft, with the version of the text that the new one was written after.
const AFTER_OPTION: &str = "--after";
const REPLY_COMMAND: &str = "reply";
const MESSAGE_COMMAND: &str = "message";
const SEND_COMMAND: &str = "send";
/// Nothing after it is an option.
const TEXT_MARK: &str = "--";
/// Has a reply in a chat quote the message, and takes no value.
const QUOTE_OPTION: &str = "--quote";
const CONNECTION_OPTIONS: [&str; 4] = ["--socket", "--token", "--profile", "--tone"];

/// Everything after these commands is what to write, so options go before them.
fn takes_text(command: &str) -> bool {
    [
        DRAFT_COMMAND,
        EDIT_COMMAND,
        REPLY_COMMAND,
        MESSAGE_COMMAND,
        SEND_COMMAND,
    ]
    .contains(&command)
}

fn asks_for_version(args: &[String]) -> bool {
    let mut has_command = false;
    let mut remaining = args.iter();
    while let Some(arg) = remaining.next() {
        match arg.as_str() {
            "--version" | "-V" => return true,
            TEXT_MARK => return false,
            option if CONNECTION_OPTIONS.contains(&option) => {
                remaining.next();
            }
            QUOTE_OPTION if !has_command => {}
            command if !has_command && takes_text(command) => return false,
            _ => has_command = true,
        }
    }
    false
}

fn parse_arguments(args: Vec<String>) -> (Connection, Vec<String>) {
    let mut connection = Connection {
        socket_path: default_socket_path(),
        token: env::var("AIRDUST_TOKEN").ok(),
        profile: None,
        tone: None,
        is_quoted: false,
        listed_level: RefCell::new(None),
        session: None,
    };
    let mut positional: Vec<String> = Vec::new();
    let mut remaining = args.into_iter();
    while let Some(arg) = remaining.next() {
        let is_reply_text = positional
            .first()
            .is_some_and(|command| takes_text(command));
        let is_marked_text = positional.iter().any(|arg| arg == TEXT_MARK);
        if arg == QUOTE_OPTION && positional.is_empty() {
            connection.is_quoted = true;
            continue;
        }
        if is_reply_text || is_marked_text || !CONNECTION_OPTIONS.contains(&arg.as_str()) {
            positional.push(arg);
            continue;
        }
        let Some(value) = remaining.next() else {
            exit_with(&format!("{arg} needs a value"), 2);
        };
        match arg.as_str() {
            "--socket" => connection.socket_path = PathBuf::from(value),
            "--profile" => connection.profile = Some(access::name_profile(&value)),
            "--tone" => connection.tone = Some(value),
            _ => connection.token = Some(value),
        }
    }
    connection.token = connection.token.filter(|token| !token.trim().is_empty());
    (connection, positional)
}

/// Takes the options that say which part of a list to give out of the operands of a command.
fn take_page(operands: &[String]) -> (Vec<String>, Map<String, Value>) {
    let mut rest = Vec::new();
    let mut page = Map::new();
    let mut remaining = operands.iter();
    while let Some(operand) = remaining.next() {
        let name = match operand.as_str() {
            "--limit" => "limit",
            "--offset" => "offset",
            TEXT_MARK => {
                rest.extend(remaining.cloned());
                break;
            }
            "--full" => {
                page.insert("full".to_string(), json!(true));
                continue;
            }
            _ => {
                rest.push(operand.clone());
                continue;
            }
        };
        let Some(count) = remaining.next().and_then(|value| value.parse::<u32>().ok()) else {
            exit_with(&format!("{operand} needs a whole number"), 2);
        };
        page.insert(name.to_string(), json!(count));
    }
    (rest, page)
}

fn command_request(command: &str, operands: &[String]) -> Option<(&'static str, Value)> {
    let operand = |index: usize| operands.get(index).map(String::as_str).unwrap_or_default();
    let request = match command {
        "whoami" => ("whoami", json!({})),
        "look" => ("look", json!({ "q": operands.join(" ") })),
        "open" => ("open", json!({ "ids": operands })),
        "catch-up" => ("catchUp", json!({ "since": operand(0) })),
        "person" => ("person", json!({ "who": operands.join(" ") })),
        "inbox" => ("inbox.list", json!({})),
        "status" => ("messages.status", json!({ "id": operand(0) })),
        "withdraw" => ("messages.withdraw", json!({ "id": operand(0) })),
        "react" | "send-react" => (
            if command == "react" {
                "drafts.reaction"
            } else {
                "reactions.send"
            },
            json!({ "id": operand(0), "emoji": operand(1), "remove": operands.len() == 3 }),
        ),
        "icon" => (
            "access.suggestIcon",
            json!({ "icon": operand(0), "iconColor": operands.get(1) }),
        ),
        "search" => ("search", json!({ "query": operands.join(" ") })),
        "read" => ("read", json!({ "id": operand(0) })),
        "file" => (
            "readAttachment",
            json!({ "id": operand(0), "name": operands.get(1..).unwrap_or_default().join(" ") }),
        ),
        "chats" => ("chats.list", json!({})),
        "calendar" => (
            "calendar.list",
            json!({ "from": operand(0), "to": operand(1) }),
        ),
        EDIT_COMMAND if operand(0) == AFTER_OPTION => (
            "drafts.edit",
            json!({
                "version": operand(1),
                "id": operand(2),
                "text": operands.get(3..).unwrap_or_default().join(" ")
            }),
        ),
        DRAFT_COMMAND | EDIT_COMMAND | REPLY_COMMAND => (
            match command {
                DRAFT_COMMAND => "drafts.reply",
                EDIT_COMMAND => "drafts.edit",
                _ => "replies.send",
            },
            json!({ "id": operand(0), "text": operands.get(1..).unwrap_or_default().join(" ") }),
        ),
        MESSAGE_COMMAND | SEND_COMMAND => (
            if command == MESSAGE_COMMAND {
                "drafts.message"
            } else {
                "messages.send"
            },
            json!({
                "to": operand(0),
                "text": operand(1),
                "subject": operand(2),
                "account": operands.get(3)
            }),
        ),
        _ => return None,
    };
    Some(request)
}

/// Names one run of the MCP server, which is one chat of an assistant.
fn name_session() -> String {
    let started = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis());
    format!("{}-{started}", std::process::id())
}

fn exit_after_news(connection: &Connection, id: &str) -> ! {
    match news::wait(connection, id) {
        Ok(()) => std::process::exit(0),
        Err(problem) => exit_with(&problem, 1),
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if asks_for_version(&args) {
        println!("{VERSION}");
        return;
    }
    let (mut connection, positional) = parse_arguments(args);
    let command = positional.first().map(String::as_str).unwrap_or("help");
    let operands = positional.get(1..).unwrap_or_default();
    let (operands, page) = if takes_text(command) {
        (operands.to_vec(), Map::new())
    } else {
        take_page(operands)
    };
    let result = match command {
        "help" | "--help" | "-h" => {
            println!("{}", usage());
            return;
        }
        "mcp" => match attach::asked_over_ssh() {
            Some(AskedOverSsh::Attach(name)) => {
                attach::hand_over(&connection, &name, io::stdin().lock())
            }
            Some(AskedOverSsh::Wait(id)) => exit_after_news(&connection, &id),
            None => {
                connection.session = Some(name_session());
                run_mcp_stdio(&connection);
                return;
            }
        },
        "wait" if operands.len() != 1 => exit_with("Usage: airdust wait <id or access>", 2),
        "wait" => exit_after_news(&connection, &operands[0]),
        "attach" if operands.len() != 1 => exit_with("Usage: airdust attach <file>", 2),
        "attach" => attach::hand_over_file(&connection, &operands[0]),
        "search" if operands.concat().trim().is_empty() => {
            exit_with("Usage: airdust search <words>", 2)
        }
        "read" if operands.is_empty() => exit_with("Usage: airdust read <id>", 2),
        "status" | "withdraw" if operands.len() != 1 => {
            exit_with(&format!("Usage: airdust {command} <id>"), 2)
        }
        "react" | "send-react"
            if !(operands.len() == 2
                || operands.len() == 3
                    && operands.last().is_some_and(|last| last == "--remove")) =>
        {
            exit_with(
                &format!("Usage: airdust {command} <id> <emoji> [--remove]"),
                2,
            )
        }
        "icon" if !(1..=2).contains(&operands.len()) => {
            exit_with("Usage: airdust icon <name or drawing> [color]", 2)
        }
        "file" if operands.len() < 2 => exit_with("Usage: airdust file <id> <name>", 2),
        MESSAGE_COMMAND | SEND_COMMAND if !(2..=4).contains(&operands.len()) => exit_with(
            &format!("Usage: airdust [--token <token>] {command} <to> <text> [subject] [account]"),
            2,
        ),
        EDIT_COMMAND
            if operands.first().is_some_and(|first| first == AFTER_OPTION)
                && operands.len() < 4 =>
        {
            exit_with("Usage: airdust edit --after <version> <id> <text>", 2)
        }
        _ if takes_text(command) && operands.len() < 2 => exit_with(
            &format!("Usage: airdust [--token <token>] [--socket <path>] {command} <id> <text>"),
            2,
        ),
        "connect" => access::connect(&connection, &operands),
        "ask" => access::ask_for_more(&connection, &operands),
        "access" => access::show_access(&connection, &operands),
        "health" => send_unix_http(&connection.socket_path, "GET", "/local/health", None, &[]),
        _ => {
            let Some((method, mut params)) = command_request(command, &operands) else {
                exit_with(&format!("Unknown command: {command}\n\n{}", usage()), 2);
            };
            if let Some(params) = params.as_object_mut() {
                params.extend(page);
                params.extend(
                    connection
                        .tone
                        .iter()
                        .map(|tone| ("tone".to_string(), json!(tone))),
                );
                if connection.is_quoted {
                    params.insert("quote".to_string(), json!(true));
                }
            }
            let reply = call_daemon(&connection, method, &params);
            if matches!(command, "look" | "open") {
                reply.and_then(|reply| {
                    read_answer(&reply).map(|parts| without_controls(&parts.join("\n\n")))
                })
            } else {
                reply
            }
        }
    };

    match result {
        Ok(body) => println!("{body}"),
        Err(err) => exit_with(&err, 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offline_connection() -> Connection {
        Connection {
            socket_path: PathBuf::from("/nonexistent/airdust.sock"),
            token: Some("token".to_string()),
            profile: None,
            tone: None,
            is_quoted: false,
            listed_level: RefCell::new(None),
            session: None,
        }
    }

    #[test]
    fn banner_includes_package_version() {
        assert!(format_banner().contains(VERSION));
    }

    #[test]
    fn mcp_reads_fields_by_position_in_the_message_not_by_first_match() {
        let line = r#"{"params":{"arguments":{"query":"x","id":77,"name":"whoami"},"name":"nope"},"method":"tools/call","id":"a-5"}"#;
        let reply = handle_mcp_line(&offline_connection(), line).unwrap();
        assert_eq!(reply["id"], "a-5");
        assert_eq!(reply["error"]["message"], "Unknown tool: nope");
    }

    #[test]
    fn mcp_never_answers_notifications() {
        let line =
            r#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}"#;
        assert!(handle_mcp_line(&offline_connection(), line).is_none());
    }

    #[test]
    fn http_status_parser_detects_errors() {
        assert_eq!(
            parse_http_status("HTTP/1.1 200 OK\r\nContent-Type: application/json"),
            200
        );
        assert_eq!(parse_http_status("HTTP/1.1 403 Forbidden\r\n"), 403);
    }
}
