-- Cleared when a full public listing no longer contains the repository (deleted, renamed or private).
ALTER TABLE repositories ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1;

CREATE TABLE commits (
  repository_name TEXT NOT NULL REFERENCES repositories(name) ON DELETE CASCADE,
  oid TEXT NOT NULL,
  authored_at TEXT NOT NULL,
  committed_at TEXT NOT NULL,
  additions INTEGER NOT NULL,
  deletions INTEGER NOT NULL,
  changed_files INTEGER NOT NULL,
  is_merge INTEGER NOT NULL,
  headline TEXT NOT NULL,
  author_login TEXT,
  -- Every commit is stored so the row count can be checked against GitHub's; 'other' is never shown.
  actor TEXT NOT NULL CHECK (actor IN ('me', 'agent', 'bot', 'other')),
  ai_assistant TEXT,
  PRIMARY KEY (repository_name, oid)
);

CREATE TABLE commit_sync_state (
  repository_name TEXT PRIMARY KEY NOT NULL REFERENCES repositories(name) ON DELETE CASCADE,
  head_oid TEXT NOT NULL,
  -- The authorship rules the rows were classified with; a change reloads the repository.
  rules TEXT NOT NULL
);
