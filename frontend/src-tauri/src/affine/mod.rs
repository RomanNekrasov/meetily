//! Sends meetings to a table in AFFiNE.
//!
//! AFFiNE has no plain API for editing documents, so this goes through a local AFFiNE MCP server
//! that the user configures. That server handles the sign-in; Meetily stores no AFFiNE password.

mod mcp;

use crate::database::repositories::{meeting::MeetingsRepository, tag::TagsRepository};
use crate::state::AppState;
use chrono::{DateTime, Local, NaiveTime, TimeZone, Utc};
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
    /// Address of AFFiNE in the browser, only used to link to sent pages
    pub base_url: String,
    /// Page that contains the table, and the table block on that page
    pub doc_id: String,
    pub database_block_id: String,
    /// Optional columns to fill in. Empty means the column is left alone.
    pub type_column: String,
    pub type_value: String,
    pub date_column: String,
    /// Get the moment of sending, for tables that keep these times in ordinary date columns
    pub created_column: String,
    pub edited_column: String,
    pub tags_column: String,
    /// Line at the top of every page that says where it came from; `{date}` becomes the date of sending
    pub shared_note: String,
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
            base_url: trim(self.base_url),
            doc_id: trim(self.doc_id),
            database_block_id: trim(self.database_block_id),
            type_column: trim(self.type_column),
            type_value: trim(self.type_value),
            date_column: trim(self.date_column),
            created_column: trim(self.created_column),
            edited_column: trim(self.edited_column),
            tags_column: trim(self.tags_column),
            shared_note: trim(self.shared_note),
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

/// Midnight of that day, which is how AFFiNE stores a date without a time.
fn start_of_day_ms<Tz: TimeZone>(moment: DateTime<Tz>) -> i64 {
    moment
        .with_time(NaiveTime::MIN)
        .earliest()
        .unwrap_or(moment)
        .timestamp_millis()
}

/// "ai-platform" and "AI platform" are the same tag to a reader, so compare them that way.
fn tag_key(tag: &str) -> String {
    tag.chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '_'))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Tags that the table has no option for
fn unknown_tags(column: &Column, tags: &[String]) -> Vec<String> {
    tags.iter()
        .filter(|tag| !column.options.iter().any(|option| tag_key(&option.value) == tag_key(tag)))
        .cloned()
        .collect()
}

/// Cells for the new row. AFFiNE adds an option to the table for everyone when it does not know a
/// value, so a tag without an option is only used when the user approved it in `new_tags`.
fn build_cells(
    config: &AffineConfig,
    columns: &[Column],
    title: &str,
    date_ms: i64,
    now_ms: i64,
    tags: &[String],
    new_tags: &[String],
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
    for (name, value) in [
        (&config.date_column, date_ms),
        (&config.created_column, now_ms),
        (&config.edited_column, now_ms),
    ] {
        if !name.is_empty() {
            let column = find_column(columns, name)?;
            cells.insert(column.name.clone(), json!(value));
        }
    }
    if !config.tags_column.is_empty() {
        let column = find_column(columns, &config.tags_column)?;
        let mut values: Vec<String> = column
            .options
            .iter()
            .map(|option| option.value.clone())
            .filter(|option| tags.iter().any(|tag| tag_key(tag) == tag_key(option)))
            .collect();
        values.extend(unknown_tags(column, tags).into_iter().filter(|tag| new_tags.contains(tag)));
        if !values.is_empty() {
            cells.insert(column.name.clone(), json!(values));
        }
    }
    Ok(cells)
}

struct NewPage {
    workspace_id: Option<String>,
    doc_id: String,
}

/// Link to a page, or None when the address or workspace is unknown.
fn page_url(base_url: &str, page: &NewPage) -> Option<String> {
    let base_url = base_url.trim_end_matches('/');
    let workspace_id = page.workspace_id.as_deref()?;
    (base_url.starts_with("https://") || base_url.starts_with("http://"))
        .then(|| format!("{base_url}/workspace/{workspace_id}/{}", page.doc_id))
}

fn with_shared_note<Tz: TimeZone>(note: &str, markdown: &str, sent: DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    if note.is_empty() {
        return markdown.to_string();
    }
    let note = note.replace("{date}", &sent.format("%d-%m-%Y").to_string());
    format!("{note}\n\n{markdown}")
}

/// AFFiNE draws unstyled flowcharts as black boxes that are unreadable in the light theme. Outlines
/// without a fill let the labels follow the theme. Text on the arrows would keep a black background.
const DIAGRAM_STYLE: &str = "    classDef default fill:transparent,stroke:#3b82f6,stroke-width:2px\n    linkStyle default fill:none,stroke:#3b82f6,stroke-width:2px\n";

fn style_diagrams(markdown: &str) -> String {
    let mut styled = String::with_capacity(markdown.len());
    let mut in_diagram = false;
    let mut is_flowchart = false;
    for line in markdown.split_inclusive('\n') {
        let text = line.trim();
        if in_diagram {
            if text.starts_with("```") {
                if is_flowchart {
                    styled.push_str(DIAGRAM_STYLE);
                }
                in_diagram = false;
            } else if text.starts_with("flowchart") || text.starts_with("graph") {
                is_flowchart = true;
            }
        } else if text == "```mermaid" {
            in_diagram = true;
            is_flowchart = false;
        }
        styled.push_str(line);
    }
    styled
}

/// AFFiNE shows the source of a diagram until its preview is turned on
async fn show_diagrams(client: &mut McpClient, doc_id: &str) -> Result<(), String> {
    let page = client.call_tool("read_doc", json!({ "docId": doc_id })).await?;
    for block in page["blocks"].as_array().into_iter().flatten() {
        if block["flavour"] == "affine:code" && block["language"] == "mermaid" {
            client
                .call_tool(
                    "update_block",
                    json!({ "docId": doc_id, "blockId": block["id"], "type": "code", "preview": true }),
                )
                .await?;
        }
    }
    Ok(())
}

async fn move_row_to_top(client: &mut McpClient, config: &AffineConfig, row: &Value) -> Result<(), String> {
    let row_id = row["rowBlockId"].as_str().ok_or("AFFiNE did not return the new row.")?;
    client
        .call_tool(
            "move_block",
            json!({
                "docId": config.doc_id,
                "blockId": row_id,
                "placement": { "parentId": config.database_block_id, "index": 0 },
            }),
        )
        .await?;
    Ok(())
}

async fn send(
    client: &mut McpClient,
    config: &AffineConfig,
    title: &str,
    markdown: &str,
    date_ms: i64,
    tags: &[String],
    new_tags: &[String],
) -> Result<NewPage, String> {
    // Checks the table first, so a wrong setting does not leave a loose page behind.
    let columns = read_columns(client, config).await?;
    let cells = build_cells(config, &columns, title, date_ms, Utc::now().timestamp_millis(), tags, new_tags)?;

    let markdown = style_diagrams(&with_shared_note(&config.shared_note, markdown, Local::now()));
    let page = client
        .call_tool("create_doc_from_markdown", json!({ "title": title, "markdown": markdown }))
        .await?;
    let doc_id = page["docId"]
        .as_str()
        .ok_or("AFFiNE did not return the new page.")?
        .to_string();
    let row = client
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

    if markdown.contains("```mermaid") {
        if let Err(error) = show_diagrams(client, &doc_id).await {
            log::warn!("The meeting was sent to AFFiNE, but its diagrams still show their source: {error}");
        }
    }
    // New rows are added at the bottom. The meeting is in the table either way, so a failure here
    // must not look like a failed send, which would invite sending it again.
    if let Err(error) = move_row_to_top(client, config, &row).await {
        log::warn!("The meeting was added to the AFFiNE table, but not moved to the top: {error}");
    }
    Ok(NewPage {
        workspace_id: page["workspaceId"].as_str().map(str::to_string),
        doc_id,
    })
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
    for name in [
        &config.type_column,
        &config.date_column,
        &config.created_column,
        &config.edited_column,
        &config.tags_column,
    ] {
        if !name.is_empty() {
            find_column(&columns, name)?;
        }
    }
    Ok(columns.into_iter().map(|column| column.name).collect())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AffineExport {
    pub url: Option<String>,
    #[sqlx(rename = "created_at")]
    pub sent_at: DateTime<Utc>,
}

async fn list_exports(pool: &SqlitePool, meeting_id: &str) -> Result<Vec<AffineExport>, sqlx::Error> {
    sqlx::query_as("SELECT url, created_at FROM affine_exports WHERE meeting_id = ? ORDER BY created_at DESC")
        .bind(meeting_id)
        .fetch_all(pool)
        .await
}

async fn record_export(
    pool: &SqlitePool,
    meeting_id: &str,
    page: &NewPage,
    export: &AffineExport,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO affine_exports (meeting_id, doc_id, url, created_at) VALUES (?, ?, ?, ?)")
        .bind(meeting_id)
        .bind(&page.doc_id)
        .bind(&export.url)
        .bind(export.sent_at)
        .execute(pool)
        .await?;
    Ok(())
}

/// When this meeting was sent to AFFiNE, latest first
#[tauri::command]
pub async fn api_list_affine_exports(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Vec<AffineExport>, String> {
    list_exports(state.db_manager.pool(), &meeting_id)
        .await
        .map_err(|e| format!("Failed to load AFFiNE exports: {e}"))
}

/// Tags of this meeting that would be new to the AFFiNE table. Changes nothing in AFFiNE.
#[tauri::command]
pub async fn api_list_unknown_affine_tags(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Vec<String>, String> {
    let pool = state.db_manager.pool();
    let config = load_config(pool).await?;
    let tags = TagsRepository::get_for_meeting(pool, &meeting_id)
        .await
        .map_err(|e| format!("Failed to load tags: {e}"))?;
    if config.tags_column.is_empty() || tags.is_empty() {
        return Ok(Vec::new());
    }
    let mut client = McpClient::start(&config.command, &config.args).await?;
    let columns = read_columns(&mut client, &config).await;
    client.close().await;
    Ok(unknown_tags(find_column(&columns?, &config.tags_column)?, &tags))
}

/// Creates a page with the given Markdown and adds it to the configured table.
/// `new_tags` are the unknown tags that the user wants to add to the table.
#[tauri::command]
pub async fn api_send_meeting_to_affine(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    title: String,
    markdown: String,
    new_tags: Vec<String>,
) -> Result<AffineExport, String> {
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
        start_of_day_ms(meeting.created_at.0.with_timezone(&Local)),
        &tags,
        &new_tags,
    )
    .await;
    client.close().await;
    let page = sent?;

    let export = AffineExport { url: page_url(&config.base_url, &page), sent_at: Utc::now() };
    if let Err(error) = record_export(pool, &meeting_id, &page, &export).await {
        log::warn!("Meeting {} was sent to AFFiNE, but this could not be recorded: {}", meeting_id, error);
    }
    Ok(export)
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
            { "name": "Created" },
        ]))
        .unwrap()
    }

    fn config() -> AffineConfig {
        AffineConfig {
            type_column: "Type".into(),
            type_value: "Meeting".into(),
            date_column: "Date".into(),
            created_column: "Created".into(),
            tags_column: "Project".into(),
            ..Default::default()
        }
    }

    #[test]
    fn fills_configured_columns_and_only_known_tags() {
        let tags = ["ai-Platform".to_string(), "unknown".to_string(), "other".to_string()];
        let cells = build_cells(&config(), &columns(), "Overleg", 5, 9, &tags, &[]).unwrap();
        assert_eq!(
            Value::Object(cells),
            json!({ "Name": "Overleg", "Type": ["Meeting"], "Date": 5, "Created": 9, "Project": ["AI platform"] })
        );
        let cells = build_cells(&AffineConfig::default(), &columns(), "Overleg", 5, 9, &tags, &tags).unwrap();
        assert_eq!(Value::Object(cells), json!({ "Name": "Overleg" }));
    }

    #[test]
    fn adds_only_the_new_tags_that_were_approved() {
        let tags = ["AI_platform".to_string(), "unknown".to_string(), "other".to_string()];
        let columns = columns();
        assert_eq!(unknown_tags(&columns[1], &tags), ["unknown", "other"]);
        let approved = ["unknown".to_string()];
        let cells = build_cells(&config(), &columns, "Overleg", 5, 9, &tags, &approved).unwrap();
        assert_eq!(cells["Project"], json!(["AI platform", "unknown"]));
    }

    #[test]
    fn names_a_configured_column_that_does_not_exist() {
        let config = AffineConfig { date_column: "Datum".into(), ..config() };
        let error = build_cells(&config, &columns(), "Overleg", 5, 9, &[], &[]).unwrap_err();
        assert!(error.contains("\"Datum\""));
    }

    #[test]
    fn a_page_starts_with_who_shared_it() {
        let sent = DateTime::parse_from_rfc3339("2026-12-23T19:00:00+01:00").unwrap();
        assert_eq!(with_shared_note("Door Roman op {date}", "Tekst", sent), "Door Roman op 23-12-2026\n\nTekst");
        assert_eq!(with_shared_note("", "Tekst", sent), "Tekst");
    }

    #[test]
    fn only_flowcharts_get_a_style() {
        let chart = "Text\n\n```mermaid\nflowchart TD\n    A --> B\n```\n\nMore";
        let expected = format!("Text\n\n```mermaid\nflowchart TD\n    A --> B\n{DIAGRAM_STYLE}```\n\nMore");
        assert_eq!(style_diagrams(chart), expected);
        for other in ["```mermaid\nsequenceDiagram\n```", "```\nflowchart TD\n```", "flowchart TD"] {
            assert_eq!(style_diagrams(other), other);
        }
    }

    #[test]
    fn a_meeting_date_has_no_time() {
        let meeting = DateTime::parse_from_rfc3339("2026-12-10T10:05:00+01:00").unwrap();
        let midnight = DateTime::parse_from_rfc3339("2026-12-10T00:00:00+01:00").unwrap();
        assert_eq!(start_of_day_ms(meeting), midnight.timestamp_millis());
    }

    #[tokio::test]
    async fn remembers_when_and_where_a_meeting_was_sent() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        sqlx::query("INSERT INTO meetings (id, title, created_at, updated_at) VALUES ('m', 'M', '', '')")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(list_exports(&pool, "m").await.unwrap(), []);

        let page = NewPage { workspace_id: Some("w".into()), doc_id: "d".into() };
        let export = AffineExport { url: page_url("https://affine.test/", &page), sent_at: Utc::now() };
        assert_eq!(export.url.as_deref(), Some("https://affine.test/workspace/w/d"));
        assert_eq!(page_url("", &page), None);
        record_export(&pool, "m", &page, &export).await.unwrap();
        assert_eq!(list_exports(&pool, "m").await.unwrap(), [export]);
    }

    #[test]
    fn drops_empty_arguments() {
        let config = AffineConfig { args: vec![" a ".into(), " ".into()], ..Default::default() }.trimmed();
        assert_eq!(config.args, ["a"]);
        assert!(!config.is_complete());
    }
}
