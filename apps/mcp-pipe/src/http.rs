use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    pub groups: Option<String>,
}

#[derive(Debug)]
pub enum HttpError {
    ConnectRefused,
    Transport(String),
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::ConnectRefused => write!(f, "connection refused"),
            HttpError::Transport(detail) => write!(f, "{detail}"),
        }
    }
}

pub fn loopback_request(
    host: &str,
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&str>,
    timeout: Duration,
) -> Result<HttpResponse, HttpError> {
    let addr: SocketAddr = (host, port)
        .to_socket_addrs()
        .map_err(|e| HttpError::Transport(e.to_string()))?
        .next()
        .ok_or_else(|| HttpError::Transport("could not resolve loopback host".into()))?;

    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).map_err(|e| {
        if e.kind() == std::io::ErrorKind::ConnectionRefused {
            HttpError::ConnectRefused
        } else {
            HttpError::Transport(e.to_string())
        }
    })?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let payload = body.unwrap_or("");
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\nAccept: application/json\r\n"
    );
    if let Some(tok) = token {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    if body.is_some() {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", payload.len()));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| HttpError::Transport(e.to_string()))?;
    if !payload.is_empty() {
        stream
            .write_all(payload.as_bytes())
            .map_err(|e| HttpError::Transport(e.to_string()))?;
    }
    stream
        .flush()
        .map_err(|e| HttpError::Transport(e.to_string()))?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader
        .read_line(&mut status_line)
        .map_err(|e| HttpError::Transport(e.to_string()))?;
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| HttpError::Transport(format!("invalid status line: {status_line}")))?;

    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    let mut groups: Option<String> = None;

    loop {
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| HttpError::Transport(e.to_string()))?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse::<usize>().ok();
            } else if key == "transfer-encoding" && val.to_ascii_lowercase().contains("chunked") {
                chunked = true;
            } else if key == "x-teamdust-groups" {
                groups = Some(val.to_string());
            }
        }
    }

    let body_bytes = if chunked {
        read_chunked(&mut reader)?
    } else if let Some(len) = content_length {
        let mut buf = vec![0u8; len];
        reader
            .read_exact(&mut buf)
            .map_err(|e| HttpError::Transport(e.to_string()))?;
        buf
    } else {
        let mut buf = Vec::new();
        reader
            .read_to_end(&mut buf)
            .map_err(|e| HttpError::Transport(e.to_string()))?;
        buf
    };

    Ok(HttpResponse {
        status,
        body: String::from_utf8_lossy(&body_bytes).into_owned(),
        groups,
    })
}

fn read_chunked<R: BufRead>(reader: &mut R) -> Result<Vec<u8>, HttpError> {
    let mut out = Vec::new();
    loop {
        let mut size_line = String::new();
        reader
            .read_line(&mut size_line)
            .map_err(|e| HttpError::Transport(e.to_string()))?;
        let hex = size_line.trim().split(';').next().unwrap_or("");
        let size = usize::from_str_radix(hex, 16)
            .map_err(|_| HttpError::Transport(format!("invalid chunk size: {hex}")))?;
        if size == 0 {
            break;
        }
        let mut chunk = vec![0u8; size];
        reader
            .read_exact(&mut chunk)
            .map_err(|e| HttpError::Transport(e.to_string()))?;
        out.extend_from_slice(&chunk);
        let mut crlf = String::new();
        let _ = reader.read_line(&mut crlf);
    }
    Ok(out)
}
