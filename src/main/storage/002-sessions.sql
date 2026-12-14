CREATE TABLE sessions (
  id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, provider TEXT NOT NULL,
  title TEXT NOT NULL, role TEXT NOT NULL, parentId TEXT REFERENCES sessions,
  model TEXT NOT NULL DEFAULT '', draft TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waitingInput', turnId TEXT, thread TEXT, route TEXT
);
CREATE INDEX sessions_space ON sessions(spaceId);
CREATE TABLE selected_session (spaceId TEXT PRIMARY KEY REFERENCES spaces, id TEXT NOT NULL REFERENCES sessions);
CREATE TABLE session_turns (
  id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions, model TEXT NOT NULL,
  route TEXT NOT NULL, status TEXT NOT NULL, remoteTurn TEXT, started INTEGER NOT NULL
);
CREATE INDEX turns_session ON session_turns(sessionId);
CREATE TABLE session_events (
  sessionId TEXT NOT NULL REFERENCES sessions, turnId TEXT NOT NULL REFERENCES session_turns,
  eventId TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(sessionId,turnId,eventId), UNIQUE(turnId,seq)
);
