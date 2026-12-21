CREATE TABLE evidence(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, kind TEXT NOT NULL, location TEXT NOT NULL, note TEXT NOT NULL
);
CREATE INDEX evidence_space ON evidence(spaceId);
CREATE TABLE design_changes(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, path TEXT NOT NULL, summary TEXT NOT NULL,
 reuse TEXT NOT NULL, alternative TEXT NOT NULL, cost TEXT NOT NULL, UNIQUE(spaceId,path)
);
CREATE TABLE designs(
 spaceId TEXT PRIMARY KEY REFERENCES spaces, docId TEXT REFERENCES documents,
 summary TEXT NOT NULL, ui INTEGER NOT NULL, previewTaskId TEXT REFERENCES tasks
);
