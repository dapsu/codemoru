CREATE TABLE groups (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL,
  integrationRef TEXT, UNIQUE(projectId, name), UNIQUE(projectId, id)
);
CREATE TABLE spaces (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects, topic TEXT NOT NULL,
  groupId TEXT, branch TEXT, stage TEXT, worktreeId TEXT, archived INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(projectId, groupId) REFERENCES groups(projectId, id)
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, title TEXT NOT NULL,
  stage TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE selection (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  projectId TEXT REFERENCES projects, spaceId TEXT REFERENCES spaces
);
INSERT INTO selection VALUES (1,NULL,NULL);
