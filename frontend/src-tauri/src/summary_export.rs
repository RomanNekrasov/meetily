use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// Save the editor's current Markdown only to a location selected by the user.
#[tauri::command]
pub async fn export_summary_markdown(
    app: AppHandle,
    title: String,
    markdown: String,
) -> Result<bool, String> {
    if markdown.trim().is_empty() {
        return Err("The summary is empty".into());
    }

    let filename: String = title
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let filename = filename.trim().trim_matches('.');
    let filename = if filename.is_empty() {
        "summary"
    } else {
        filename
    };
    let default_name = format!("{}-summary.md", filename);

    tokio::task::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("Markdown", &["md"])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let path = selected
            .into_path()
            .map_err(|e| format!("Invalid save location: {e}"))?;
        std::fs::write(path, markdown.as_bytes())
            .map_err(|e| format!("Could not write summary: {e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("Save dialog failed: {e}"))?
}
