//! Minimal MCP client for a server that is started as a local process and talks over stdio.

use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

const REPLY_TIMEOUT: Duration = Duration::from_secs(90);

pub(super) struct McpClient {
    child: Child,
    stdin: ChildStdin,
    stdout: Lines<BufReader<ChildStdout>>,
    next_id: u64,
}

impl McpClient {
    /// Starts the server. The program is run directly, without a shell.
    pub(super) async fn start(program: &str, args: &[String]) -> Result<Self, String> {
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Could not start the AFFiNE connection ({program}): {e}"))?;
        let stdin = child.stdin.take().ok_or("AFFiNE connection has no input")?;
        let stdout = child.stdout.take().ok_or("AFFiNE connection has no output")?;
        let mut client = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout).lines(),
            next_id: 0,
        };

        client
            .request(
                "initialize",
                json!({
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": { "name": "meetily", "version": env!("CARGO_PKG_VERSION") },
                }),
            )
            .await?;
        client
            .send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .await?;
        Ok(client)
    }

    /// Calls a tool and returns its structured result.
    pub(super) async fn call_tool(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        let result = self
            .request("tools/call", json!({ "name": name, "arguments": arguments }))
            .await?;
        tool_output(name, &result)
    }

    /// Closes the input, so the server can stop by itself, and stops it when it does not.
    pub(super) async fn close(self) {
        let Self { mut child, stdin, .. } = self;
        drop(stdin);
        if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() {
            let _ = child.kill().await;
        }
    }

    async fn send(&mut self, message: &Value) -> Result<(), String> {
        self.stdin
            .write_all(format!("{message}\n").as_bytes())
            .await
            .map_err(|_| connection_closed())
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await?;
        tokio::time::timeout(REPLY_TIMEOUT, self.reply_to(id))
            .await
            .map_err(|_| "AFFiNE did not answer in time.".to_string())?
    }

    async fn reply_to(&mut self, id: u64) -> Result<Value, String> {
        while let Some(line) = self.stdout.next_line().await.map_err(|_| connection_closed())? {
            // Skips notifications and anything that is not a reply to this request.
            let Ok(mut message) = serde_json::from_str::<Value>(&line) else { continue };
            if message.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(error) = message.get("error") {
                let text = error.get("message").and_then(Value::as_str).unwrap_or("unknown error");
                return Err(format!("AFFiNE reported an error: {text}"));
            }
            return Ok(message["result"].take());
        }
        Err(connection_closed())
    }
}

fn connection_closed() -> String {
    "The AFFiNE connection stopped. Check the command in the settings, and that you are connected to the network AFFiNE runs on.".to_string()
}

fn tool_output(name: &str, result: &Value) -> Result<Value, String> {
    let text = result.pointer("/content/0/text").and_then(Value::as_str).unwrap_or_default();
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        return Err(format!("AFFiNE could not run {name}: {text}"));
    }
    match result.get("structuredContent") {
        Some(content) => Ok(content.clone()),
        None => serde_json::from_str(text).map_err(|_| format!("AFFiNE gave an unexpected answer to {name}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_structured_and_text_results_and_errors() {
        let structured = json!({ "structuredContent": { "docId": "a" }, "content": [] });
        assert_eq!(tool_output("t", &structured).unwrap()["docId"], "a");
        let text = json!({ "content": [{ "type": "text", "text": "{\"docId\":\"b\"}" }] });
        assert_eq!(tool_output("t", &text).unwrap()["docId"], "b");
        let error = json!({ "isError": true, "content": [{ "type": "text", "text": "no access" }] });
        assert!(tool_output("t", &error).unwrap_err().contains("no access"));
    }

    #[tokio::test]
    async fn reports_a_program_that_cannot_start() {
        let error = McpClient::start("/nonexistent/affine-mcp", &[]).await.err().unwrap();
        assert!(error.contains("Could not start"));
    }
}
