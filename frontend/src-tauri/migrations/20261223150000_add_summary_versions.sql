-- One stored summary per template, so a short summary and a detailed report can exist side by side.
-- summary_processes.result holds the version that is shown; is_active marks which one that is.
CREATE TABLE IF NOT EXISTS summary_versions (
    meeting_id TEXT NOT NULL,
    template_id TEXT NOT NULL,
    result TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (meeting_id, template_id),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);
