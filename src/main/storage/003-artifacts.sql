CREATE TABLE documents(id TEXT PRIMARY KEY, spaceId TEXT NOT NULL REFERENCES spaces);
CREATE TABLE versions(
 id TEXT PRIMARY KEY, docId TEXT NOT NULL REFERENCES documents, number INTEGER NOT NULL,
 title TEXT NOT NULL, kind TEXT NOT NULL, basis TEXT NOT NULL, body TEXT NOT NULL,
 UNIQUE(docId,number)
);
CREATE TABLE approvals(versionId TEXT PRIMARY KEY REFERENCES versions, approvedAt INTEGER NOT NULL);
CREATE TABLE version_refs(versionId TEXT REFERENCES versions, source TEXT REFERENCES versions, PRIMARY KEY(versionId,source));
CREATE TABLE attachments(id TEXT PRIMARY KEY, versionId TEXT NOT NULL REFERENCES versions, name TEXT NOT NULL);
CREATE TABLE markdown_links(docId TEXT PRIMARY KEY REFERENCES documents, treeId TEXT NOT NULL REFERENCES worktrees, folder TEXT NOT NULL, name TEXT NOT NULL, base TEXT NOT NULL, UNIQUE(treeId,folder,name));
CREATE TABLE markdown_folders(projectId TEXT PRIMARY KEY REFERENCES projects, folder TEXT NOT NULL);
