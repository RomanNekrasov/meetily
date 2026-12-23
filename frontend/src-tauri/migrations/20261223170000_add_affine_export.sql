-- Connection to an AFFiNE table (one row of JSON) and the pages that meetings were sent to.
CREATE TABLE IF NOT EXISTS affine_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS affine_exports (
    meeting_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (meeting_id, doc_id),
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
);
