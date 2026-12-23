-- Action items extracted from a meeting, as a JSON array of { task, owner, deadline }.
CREATE TABLE IF NOT EXISTS meeting_action_items (
    meeting_id TEXT PRIMARY KEY NOT NULL,
    items TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);
