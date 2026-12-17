CREATE TABLE role_defaults(role TEXT PRIMARY KEY,settings TEXT NOT NULL);
CREATE TABLE skill_install(singleton INTEGER PRIMARY KEY CHECK(singleton=1),root TEXT NOT NULL);
