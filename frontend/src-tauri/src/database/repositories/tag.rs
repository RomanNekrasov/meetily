use sqlx::{Error as SqlxError, SqlitePool};
use std::collections::HashMap;

pub const MAX_TAG_CHARS: usize = 50;

/// Trims a tag and collapses inner whitespace. Returns None when nothing usable is left.
pub fn normalize_tag(tag: &str) -> Option<String> {
    let normalized = tag.split_whitespace().collect::<Vec<_>>().join(" ");
    (!normalized.is_empty() && normalized.chars().count() <= MAX_TAG_CHARS).then_some(normalized)
}

pub struct TagsRepository;

impl TagsRepository {
    /// All tags, keyed by meeting id. Meetings without tags are absent.
    pub async fn get_all(pool: &SqlitePool) -> Result<HashMap<String, Vec<String>>, SqlxError> {
        let rows: Vec<(String, String)> =
            sqlx::query_as("SELECT meeting_id, tag FROM meeting_tags ORDER BY tag")
                .fetch_all(pool)
                .await?;

        let mut tags: HashMap<String, Vec<String>> = HashMap::new();
        for (meeting_id, tag) in rows {
            tags.entry(meeting_id).or_default().push(tag);
        }
        Ok(tags)
    }

    pub async fn get_for_meeting(
        pool: &SqlitePool,
        meeting_id: &str,
    ) -> Result<Vec<String>, SqlxError> {
        sqlx::query_scalar("SELECT tag FROM meeting_tags WHERE meeting_id = ? ORDER BY tag")
            .bind(meeting_id)
            .fetch_all(pool)
            .await
    }

    /// Adds an already normalized tag. The spelling used by other meetings wins, so "Klant" and
    /// "klant" stay one tag. Returns false when the meeting does not exist.
    pub async fn add(pool: &SqlitePool, meeting_id: &str, tag: &str) -> Result<bool, SqlxError> {
        let mut transaction = pool.begin().await?;

        let meeting_exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM meetings WHERE id = ?")
            .bind(meeting_id)
            .fetch_optional(&mut *transaction)
            .await?;
        if meeting_exists.is_none() {
            return Ok(false);
        }

        let existing: Option<String> =
            sqlx::query_scalar("SELECT tag FROM meeting_tags WHERE tag = ? LIMIT 1")
                .bind(tag)
                .fetch_optional(&mut *transaction)
                .await?;

        sqlx::query("INSERT OR IGNORE INTO meeting_tags (meeting_id, tag) VALUES (?, ?)")
            .bind(meeting_id)
            .bind(existing.as_deref().unwrap_or(tag))
            .execute(&mut *transaction)
            .await?;

        transaction.commit().await?;
        Ok(true)
    }

    pub async fn remove(pool: &SqlitePool, meeting_id: &str, tag: &str) -> Result<(), SqlxError> {
        sqlx::query("DELETE FROM meeting_tags WHERE meeting_id = ? AND tag = ?")
            .bind(meeting_id)
            .bind(tag)
            .execute(pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::repositories::meeting::MeetingsRepository;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn test_pool() -> SqlitePool {
        // A single connection, because every in-memory connection is its own database.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        for id in ["meeting-1", "meeting-2"] {
            sqlx::query(
                "INSERT INTO meetings (id, title, created_at, updated_at)
                 VALUES (?, 'Test', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
        }
        pool
    }

    #[test]
    fn normalizes_and_rejects_tags() {
        assert_eq!(normalize_tag("  klant   A "), Some("klant A".to_string()));
        assert_eq!(normalize_tag("   "), None);
        assert_eq!(normalize_tag(&"x".repeat(MAX_TAG_CHARS + 1)), None);
    }

    #[tokio::test]
    async fn adding_reuses_existing_spelling_and_ignores_duplicates() {
        let pool = test_pool().await;
        assert!(TagsRepository::add(&pool, "meeting-1", "Klant").await.unwrap());
        assert!(TagsRepository::add(&pool, "meeting-1", "klant").await.unwrap());
        assert!(TagsRepository::add(&pool, "meeting-2", "KLANT").await.unwrap());

        let all = TagsRepository::get_all(&pool).await.unwrap();
        assert_eq!(all["meeting-1"], vec!["Klant"]);
        assert_eq!(all["meeting-2"], vec!["Klant"]);
    }

    #[tokio::test]
    async fn adding_to_unknown_meeting_is_rejected() {
        let pool = test_pool().await;
        assert!(!TagsRepository::add(&pool, "missing", "Klant").await.unwrap());
    }

    #[tokio::test]
    async fn removing_only_affects_that_meeting() {
        let pool = test_pool().await;
        for id in ["meeting-1", "meeting-2"] {
            TagsRepository::add(&pool, id, "Klant").await.unwrap();
        }
        TagsRepository::remove(&pool, "meeting-1", "klant").await.unwrap();

        assert!(TagsRepository::get_for_meeting(&pool, "meeting-1").await.unwrap().is_empty());
        assert_eq!(
            TagsRepository::get_for_meeting(&pool, "meeting-2").await.unwrap(),
            vec!["Klant"]
        );
    }

    #[tokio::test]
    async fn deleting_a_meeting_removes_its_tags() {
        let pool = test_pool().await;
        TagsRepository::add(&pool, "meeting-1", "Klant").await.unwrap();
        assert!(MeetingsRepository::delete_meeting(&pool, "meeting-1").await.unwrap());
        assert!(TagsRepository::get_all(&pool).await.unwrap().is_empty());
    }
}
