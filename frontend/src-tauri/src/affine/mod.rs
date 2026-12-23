//! Sends meetings to a table in AFFiNE.
//!
//! AFFiNE has no plain API for editing documents, so this goes through a local AFFiNE MCP server
//! that the user configures. That server handles the sign-in; Meetily stores no AFFiNE password.

mod mcp;

use crate::database::repositories::{meeting::MeetingsRepository, tag::TagsRepository};
use crate::state::AppState;
use chrono::Utc;
use mcp::McpClient;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::SqlitePool;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AffineConfig {
    /// Program that starts the MCP server
    pub command: String,
    pub args: Vec<String>,
    /// Page that contains the table, and the table block on that page
    pub doc_id: String,
    pub database_block_id: String,
    /// Optional columns to fill in. Empty means the column is left alone.
    pub type_column: String,
    pub type_value: String,
    pub date_column: String,
    pub tags_column: String,
}

impl AffineConfig {
    fn is_complete(&self) -> bool {
        ![&self.command, &self.doc_id, &self.database_block_id]
            .iter()
            .any(|value| value.trim().is_empty())
    }

    fn trimmed(self) -> Self {
        let trim = |value: String| value.trim().to_string();
        Self {
            command: trim(self.command),
            args: self.args.into_iter().map(trim).filter(|arg| !arg.is_empty()).collect(),
            doc_id: trim(self.doc_id),
            database_block_id: trim(self.database_block_id),
            type_column: trim(self.type_column),
            type_value: trim(self.type_value),
            date_column: trim(self.date_column),
            tags_column: trim(self.tags_column),
        }
    }
}

async fn load_config(pool: &SqlitePool) -> Result<AffineConfig, String> {
    let stored: Option<String> = sqlx::query_scalar("SELECT config FROM affine_settings WHERE id = 1")
        .fetch_optional(pool)
        .await
        .map_err(|e| format!("Failed to load AFFiNE settings: {e}"))?;
    match stored {
        Some(config) => serde_json::from_str(&config).map_err(|e| format!("AFFiNE settings are invalid: {e}")),
        None => Ok(AffineConfig::default()),
    }
}

async fn save_config(pool: &SqlitePool, config: &AffineConfig) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO affine_settings (id, config) VALUES (1, ?)
         ON CONFLICT(id) DO UPDATE SET config = excluded.config",
    )
    .bind(json!(config).to_string())
    .execute(pool)
    .await
    .map_err(|e| format!("Failed to save AFFiNE settings: {e}"))?;
    Ok(())
}

#[derive(Debug, Deserialize)]
struct Column {
    name: String,
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    options: Vec<ColumnOption>,
}

#[derive(Debug, Deserialize)]
struct ColumnOption {
    value: String,
}

async fn read_columns(client: &mut McpClient, config: &AffineConfig) -> Result<Vec<Column>, String> {
    let table = client
        .call_tool(
            "read_database_columns",
            json!({ "docId": config.doc_id, "databaseBlockId": config.database_block_id }),
        )
        .await?;
    serde_json::from_value(table["columns"].clone())
        .map_err(|_| "AFFiNE gave an unexpected description of the table.".to_string())
}

fn find_column<'a>(columns: &'a [Column], name: &str) -> Result<&'a Column, String> {
    columns
        .iter()
        .find(|column| column.name == name)
        .ok_or_else(|| format!("The AFFiNE table has no column named \"{name}\"."))
}

/// Cells for the new row. Tags are only used when the table already has an option with that name,
/// because AFFiNE would otherwise add a new option to the table for everyone.
fn build_cells(
    config: &AffineConfig,
    columns: &[Column],
    title: &str,
    date_ms: i64,
    tags: &[String],
) -> Result<Map<String, Value>, String> {
    let title_column = columns
        .iter()
        .find(|column| column.kind == "title")
        .map_or("title", |column| column.name.as_str());
    let mut cells = Map::from_iter([(title_column.to_string(), json!(title))]);

    if !config.type_column.is_empty() && !config.type_value.is_empty() {
        let column = find_column(columns, &config.type_column)?;
        cells.insert(column.name.clone(), json!([config.type_value]));
    }
    if !config.date_column.is_empty() {
        let column = find_column(columns, &config.date_column)?;
        cells.insert(column.name.clone(), json!(date_ms));
    }
    if !config.tags_column.is_empty() {
        let column = find_column(columns, &config.tags_column)?;
        let known: Vec<&str> = column
            .options
            .iter()
            .map(|option| option.value.as_str())
            .filter(|option| tags.iter().any(|tag| tag.to_lowercase() == option.to_lowercase()))
            .collect();
        if !known.is_empty() {
            cells.insert(column.name.clone(), json!(known));
        }
    }
    Ok(cells)
}

async fn send(
    client: &mut McpClient,
    config: &AffineConfig,
    title: &str,
    markdown: &str,
    date_ms: i64,
    tags: &[String],
) -> Result<String, String> {
    // Checks the table first, so a wrong setting does not leave a loose page behind.
    let columns = read_columns(client, config).await?;
    let cells = build_cells(config, &columns, title, date_ms, tags)?;

    let page = client
        .call_tool("create_doc_from_markdown", json!({ "title": title, "markdown": markdown }))
        .await?;
    let doc_id = page["docId"]
        .as_str()
        .ok_or("AFFiNE did not return the new page.")?
        .to_string();
    client
        .call_tool(
            "add_database_row",
            json!({
                "docId": config.doc_id,
                "databaseBlockId": config.database_block_id,
                "cells": cells,
                "linkedDocId": doc_id,
            }),
        )
        .await
        .map_err(|e| format!("The page \"{title}\" was created in AFFiNE, but adding it to the table failed: {e}"))?;
    Ok(doc_id)
}

#[tauri::command]
pub async fn api_get_affine_config(state: tauri::State<'_, AppState>) -> Result<AffineConfig, String> {
    load_config(state.db_manager.pool()).await
}

#[tauri::command]
pub async fn api_save_affine_config(
    state: tauri::State<'_, AppState>,
    config: AffineConfig,
) -> Result<AffineConfig, String> {
    let config = config.trimmed();
    save_config(state.db_manager.pool(), &config).await?;
    Ok(config)
}

/// Reads the table with the given settings and returns its column names. Changes nothing in AFFiNE.
#[tauri::command]
pub async fn api_test_affine_config(config: AffineConfig) -> Result<Vec<String>, String> {
    let config = config.trimmed();
    if !config.is_complete() {
        return Err("Fill in the command, the page and the table first.".to_string());
    }
    let mut client = McpClient::start(&config.command, &config.args).await?;
    let columns = read_columns(&mut client, &config).await;
    client.close().await;
    let columns = columns?;
    for name in [&config.type_column, &config.date_column, &config.tags_column] {
        if !name.is_empty() {
            find_column(&columns, name)?;
        }
    }
    Ok(columns.into_iter().map(|column| column.name).collect())
}

/// How often this meeting was already sent to AFFiNE
#[tauri::command]
pub async fn api_count_affine_exports(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<i64, String> {
    sqlx::query_scalar("SELECT COUNT(*) FROM affine_exports WHERE meeting_id = ?")
        .bind(meeting_id)
        .fetch_one(state.db_manager.pool())
        .await
        .map_err(|e| format!("Failed to load AFFiNE exports: {e}"))
}

/// Creates a page with the given Markdown and adds it to the configured table
#[tauri::command]
pub async fn api_send_meeting_to_affine(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    title: String,
    markdown: String,
) -> Result<String, String> {
    let pool = state.db_manager.pool();
    let config = load_config(pool).await?;
    if !config.is_complete() {
        return Err("Set up AFFiNE in the settings first.".to_string());
    }
    let meeting = MeetingsRepository::get_meeting_metadata(pool, &meeting_id)
        .await
        .map_err(|e| format!("Failed to load meeting: {e}"))?
        .ok_or("Meeting not found")?;
    let tags = TagsRepository::get_for_meeting(pool, &meeting_id)
        .await
        .map_err(|e| format!("Failed to load tags: {e}"))?;

    let mut client = McpClient::start(&config.command, &config.args).await?;
    let sent = send(
        &mut client,
        &config,
        title.trim(),
        &markdown,
        meeting.created_at.0.timestamp_millis(),
        &tags,
    )
    .await;
    client.close().await;
    let doc_id = sent?;

    if let Err(error) = sqlx::query("INSERT INTO affine_exports (meeting_id, doc_id, created_at) VALUES (?, ?, ?)")
        .bind(&meeting_id)
        .bind(&doc_id)
        .bind(Utc::now())
        .execute(pool)
        .await
    {
        log::warn!("Meeting {} was sent to AFFiNE, but this could not be recorded: {}", meeting_id, error);
    }
    Ok(doc_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn columns() -> Vec<Column> {
        serde_json::from_value(json!([
            { "name": "Name", "type": "title", "options": [] },
            { "name": "Project", "options": [{ "value": "AI platform" }, { "value": "HR" }] },
            { "name": "Type" },
            { "name": "Date" },
        ]))
        .unwrap()
    }

    fn config() -> AffineConfig {
        AffineConfig {
            type_column: "Type".into(),
            type_value: "Meeting".into(),
            date_column: "Date".into(),
            tags_column: "Project".into(),
            ..Default::default()
        }
    }

    #[test]
    fn fills_configured_columns_and_only_known_tags() {
        let tags = ["ai platform".to_string(), "unknown".to_string()];
        let cells = build_cells(&config(), &columns(), "Overleg", 5, &tags).unwrap();
        assert_eq!(
            Value::Object(cells),
            json!({ "Name": "Overleg", "Type": ["Meeting"], "Date": 5, "Project": ["AI platform"] })
        );
        let cells = build_cells(&AffineConfig::default(), &columns(), "Overleg", 5, &tags).unwrap();
        assert_eq!(Value::Object(cells), json!({ "Name": "Overleg" }));
    }

    #[test]
    fn names_a_configured_column_that_does_not_exist() {
        let config = AffineConfig { date_column: "Datum".into(), ..config() };
        let error = build_cells(&config, &columns(), "Overleg", 5, &[]).unwrap_err();
        assert!(error.contains("\"Datum\""));
    }

    #[test]
    fn drops_empty_arguments() {
        let config = AffineConfig { args: vec![" a ".into(), " ".into()], ..Default::default() }.trimmed();
        assert_eq!(config.args, ["a"]);
        assert!(!config.is_complete());
    }
}
