CREATE TABLE sources(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, area TEXT NOT NULL, url TEXT NOT NULL,
 checkedAt TEXT, summary TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL
);
CREATE INDEX sources_space ON sources(spaceId);
CREATE TABLE analysis_questions(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, text TEXT NOT NULL, decisionId TEXT REFERENCES versions
);
CREATE TABLE analyses(
 spaceId TEXT PRIMARY KEY REFERENCES spaces, docId TEXT REFERENCES documents,
 scope TEXT NOT NULL, outOfScope TEXT NOT NULL, acceptance TEXT NOT NULL
);
