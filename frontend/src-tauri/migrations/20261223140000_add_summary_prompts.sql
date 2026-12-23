-- User overrides for the general summary prompts. No row means the built-in default is used.
CREATE TABLE IF NOT EXISTS summary_prompts (
    id TEXT PRIMARY KEY NOT NULL,
    content TEXT NOT NULL
);
