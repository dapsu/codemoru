CREATE TABLE task_links(
 taskId TEXT NOT NULL REFERENCES tasks, dependsOn TEXT NOT NULL REFERENCES tasks, PRIMARY KEY(taskId,dependsOn)
);
CREATE TABLE executions(
 id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks, inputVersion TEXT NOT NULL REFERENCES versions,
 mode TEXT NOT NULL, status TEXT NOT NULL, runId TEXT, sessions INTEGER NOT NULL,
 head TEXT, files TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE INDEX executions_task ON executions(taskId);
CREATE TABLE checks(
 id TEXT PRIMARY KEY, executionId TEXT NOT NULL REFERENCES executions, phase TEXT NOT NULL, command TEXT NOT NULL,
 exitCode INTEGER, reason TEXT NOT NULL, head TEXT, files TEXT NOT NULL, digest TEXT, createdAt TEXT NOT NULL
);
CREATE INDEX checks_execution ON checks(executionId);
