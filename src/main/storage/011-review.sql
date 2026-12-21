CREATE TABLE reviews(
 id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces, baseRef TEXT NOT NULL, base TEXT NOT NULL,
 head TEXT NOT NULL, digest TEXT NOT NULL, files TEXT NOT NULL, untracked TEXT NOT NULL, skipped TEXT NOT NULL,
 previousId TEXT REFERENCES reviews, createdAt TEXT NOT NULL
);
CREATE INDEX reviews_space ON reviews(spaceId);
CREATE TABLE findings(
 id TEXT PRIMARY KEY, reviewId TEXT NOT NULL REFERENCES reviews, category TEXT NOT NULL, severity TEXT NOT NULL,
 location TEXT NOT NULL, evidence TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
 taskId TEXT REFERENCES tasks, resolvedIn TEXT REFERENCES reviews
);
CREATE INDEX findings_review ON findings(reviewId);
