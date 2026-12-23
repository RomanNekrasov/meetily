use chrono::Utc;
use serde::Serialize;
use serde_json::Value;
use sqlx::{Error as SqlxError, FromRow, SqliteConnection, SqlitePool};

/// Used for a summary from before versions were stored, when its template is unknown.
const UNKNOWN_TEMPLATE_ID: &str = "previous";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SummaryVersion {
    pub template_id: String,
    pub is_active: bool,
}

pub struct SummaryVersionsRepository;

impl SummaryVersionsRepository {
    pub async fn list(pool: &SqlitePool, meeting_id: &str) -> Result<Vec<SummaryVersion>, SqlxError> {
        sqlx::query_as(
            "SELECT template_id, is_active FROM summary_versions WHERE meeting_id = ? ORDER BY rowid",
        )
        .bind(meeting_id)
        .fetch_all(pool)
        .await
    }

    /// Stores a newly generated summary as the active version for its template.
    ///
    /// `previous_result` is what the meeting showed before. It is kept as its own version when
    /// it dates from before versions were stored.
    pub async fn record_generated(
        pool: &SqlitePool,
        meeting_id: &str,
        template_id: &str,
        result: &Value,
        previous_result: Option<&str>,
    ) -> Result<(), SqlxError> {
        let mut transaction = pool.begin().await?;
        let has_versions: Option<i64> =
            sqlx::query_scalar("SELECT 1 FROM summary_versions WHERE meeting_id = ? LIMIT 1")
                .bind(meeting_id)
                .fetch_optional(&mut *transaction)
                .await?;
        if let (None, Some(previous)) = (has_versions, previous_result) {
            store(&mut transaction, meeting_id, &template_id_of(previous), previous).await?;
        }
        store(&mut transaction, meeting_id, template_id, &result.to_string()).await?;
        activate(&mut transaction, meeting_id, template_id).await?;
        transaction.commit().await
    }

    /// Shows a stored version. Returns false when it does not exist or a summary is being generated.
    pub async fn select(
        pool: &SqlitePool,
        meeting_id: &str,
        template_id: &str,
    ) -> Result<bool, SqlxError> {
        let mut transaction = pool.begin().await?;
        let updated = sqlx::query(
            "UPDATE summary_processes
             SET result = v.result, status = 'completed', error = NULL, updated_at = ?
             FROM summary_versions v
             WHERE v.meeting_id = ? AND v.template_id = ?
               AND summary_processes.meeting_id = v.meeting_id
               AND LOWER(summary_processes.status) NOT IN ('pending', 'processing')",
        )
        .bind(Utc::now())
        .bind(meeting_id)
        .bind(template_id)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            return Ok(false);
        }
        activate(&mut transaction, meeting_id, template_id).await?;
        transaction.commit().await?;
        Ok(true)
    }
}

fn template_id_of(result: &str) -> String {
    serde_json::from_str::<Value>(result)
        .ok()
        .and_then(|value| {
            value
                .pointer("/english_cache/source/template_id")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| UNKNOWN_TEMPLATE_ID.to_string())
}

async fn store(
    connection: &mut SqliteConnection,
    meeting_id: &str,
    template_id: &str,
    result: &str,
) -> Result<(), SqlxError> {
    sqlx::query(
        "INSERT INTO summary_versions (meeting_id, template_id, result) VALUES (?, ?, ?)
         ON CONFLICT(meeting_id, template_id) DO UPDATE SET result = excluded.result",
    )
    .bind(meeting_id)
    .bind(template_id)
    .bind(result)
    .execute(connection)
    .await?;
    Ok(())
}

async fn activate(
    connection: &mut SqliteConnection,
    meeting_id: &str,
    template_id: &str,
) -> Result<(), SqlxError> {
    sqlx::query("UPDATE summary_versions SET is_active = (template_id = ?) WHERE meeting_id = ?")
        .bind(template_id)
        .bind(meeting_id)
        .execute(connection)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::repositories::summary::SummaryProcessesRepository;
    use serde_json::json;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn pool_with_meeting() -> SqlitePool {
        // A single connection, because every in-memory connection is its own database.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        sqlx::query("INSERT INTO meetings (id, title, created_at, updated_at) VALUES ('m', 'M', ?, ?)")
            .bind(Utc::now())
            .bind(Utc::now())
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    async fn generate(pool: &SqlitePool, template_id: &str, markdown: &str) {
        let previous = shown(pool).await;
        let started_at = Utc::now();
        let result = json!({ "markdown": markdown });
        SummaryProcessesRepository::create_or_reset_process(pool, "m", started_at).await.unwrap();
        assert!(SummaryProcessesRepository::update_process_completed(
            pool, "m", started_at, result.clone(), 1, 1.0
        )
        .await
        .unwrap());
        SummaryVersionsRepository::record_generated(pool, "m", template_id, &result, previous.as_deref())
            .await
            .unwrap();
    }

    async fn shown(pool: &SqlitePool) -> Option<String> {
        SummaryProcessesRepository::get_summary_data(pool, "m").await.unwrap()?.result
    }

    fn version(template_id: &str, is_active: bool) -> SummaryVersion {
        SummaryVersion { template_id: template_id.to_string(), is_active }
    }

    #[tokio::test]
    async fn keeps_one_summary_per_template_and_switches_between_them() {
        let pool = pool_with_meeting().await;
        generate(&pool, "short_summary", "short").await;
        generate(&pool, "detailed_report", "long").await;
        assert_eq!(
            SummaryVersionsRepository::list(&pool, "m").await.unwrap(),
            [version("short_summary", false), version("detailed_report", true)]
        );

        // An edit belongs to the version that is shown.
        SummaryProcessesRepository::update_meeting_summary(&pool, "m", &json!({ "markdown": "edited" }))
            .await
            .unwrap();
        assert!(SummaryVersionsRepository::select(&pool, "m", "short_summary").await.unwrap());
        assert!(shown(&pool).await.unwrap().contains("short"));
        assert!(SummaryVersionsRepository::select(&pool, "m", "detailed_report").await.unwrap());
        assert!(shown(&pool).await.unwrap().contains("edited"));
        assert!(!SummaryVersionsRepository::select(&pool, "m", "other").await.unwrap());
    }

    #[tokio::test]
    async fn keeps_a_summary_from_before_versions_were_stored() {
        let pool = pool_with_meeting().await;
        generate(&pool, "short_summary", "old").await;
        sqlx::query("DELETE FROM summary_versions").execute(&pool).await.unwrap();

        generate(&pool, "detailed_report", "long").await;
        assert_eq!(
            SummaryVersionsRepository::list(&pool, "m").await.unwrap(),
            [version("previous", false), version("detailed_report", true)]
        );
        assert_eq!(
            template_id_of(r#"{"english_cache":{"source":{"template_id":"daily_standup"}}}"#),
            "daily_standup"
        );
    }

    #[tokio::test]
    async fn does_not_switch_while_a_summary_is_being_generated() {
        let pool = pool_with_meeting().await;
        generate(&pool, "short_summary", "short").await;
        SummaryProcessesRepository::create_or_reset_process(&pool, "m", Utc::now()).await.unwrap();
        assert!(!SummaryVersionsRepository::select(&pool, "m", "short_summary").await.unwrap());
    }
}
