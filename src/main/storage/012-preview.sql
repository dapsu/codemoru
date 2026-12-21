CREATE TABLE frames(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, kind TEXT NOT NULL, label TEXT NOT NULL,
 versionId TEXT REFERENCES versions, file TEXT, viewport TEXT NOT NULL, browser TEXT NOT NULL,
 data TEXT NOT NULL, login TEXT NOT NULL, width INTEGER, height INTEGER, createdAt TEXT NOT NULL
);
CREATE INDEX frames_space ON frames(spaceId);
CREATE TABLE preview_feedback(
 id TEXT PRIMARY KEY, frameId TEXT NOT NULL REFERENCES frames, versionId TEXT NOT NULL REFERENCES versions,
 sessionId TEXT, text TEXT NOT NULL, createdAt TEXT NOT NULL
);
