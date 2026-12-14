CREATE TABLE worktrees (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects, path TEXT NOT NULL UNIQUE,
  managed INTEGER NOT NULL, gitDir TEXT NOT NULL
);
CREATE TABLE pending (
  projectId TEXT NOT NULL REFERENCES projects, branch TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE, input TEXT NOT NULL,
  PRIMARY KEY(projectId,branch)
);
