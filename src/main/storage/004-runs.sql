CREATE TABLE runs(id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, snapshot TEXT NOT NULL);
CREATE INDEX runs_space ON runs(spaceId);
CREATE TABLE guidance(scope TEXT NOT NULL, owner TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY(scope,owner));
