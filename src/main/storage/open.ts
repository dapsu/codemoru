import layoutSchema from './013-layout.sql?raw'
import previewSchema from './012-preview.sql?raw'
import reviewSchema from './011-review.sql?raw'
import implementationSchema from './010-implementation.sql?raw'
import designSchema from './009-design.sql?raw'
import analysisSchema from './008-analysis.sql?raw'
import draftRefs from './007-draft-refs.sql?raw'
import requests from './006-run-requests.sql?raw'
import automation from './005-automation.sql?raw'
import runs from './004-runs.sql?raw'
import agents from './agents.sql?raw'
import artifacts from './003-artifacts.sql?raw'
import sessionSchema from './002-sessions.sql?raw'
import access from './access.sql?raw'
import worktrees from './worktrees.sql?raw'
import projects from './001-projects.sql?raw'
import demo from './demo.sql?raw'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Mode, Project } from '../../shared/contracts'

const migrations = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT, commonDir TEXT UNIQUE, prTarget TEXT
  );
`,
  projects,
  worktrees,
  access,
  sessionSchema,
  'CREATE TABLE saved_connections(provider TEXT PRIMARY KEY)',
  artifacts,
  agents,
  runs,
  automation,
  requests,
  draftRefs,
  analysisSchema,
  designSchema,
  implementationSchema,
  reviewSchema,
  previewSchema,
  layoutSchema
]

export function openStore(mode: Mode, root: string) {
  const directory = join(root, mode)
  mkdirSync(join(directory, 'attachments'), { recursive: true, mode: 0o700 })
  const path = join(directory, 'workspace.sqlite')
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000')
  function transaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  try {
    transaction(() => {
      const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
      if (version > migrations.length) throw new Error('Unsupported schema')
      for (let i = version; i < migrations.length; i++) {
        db.exec(migrations[i])
        if (mode === 'demo' && i === 1) db.exec(demo)
        if (mode === 'demo' && i === 0) {
          db.exec("INSERT INTO projects(id, name, prTarget) VALUES('loopbox', 'Loopbox', 'main')")
        }
        db.exec('PRAGMA user_version = ' + (i + 1))
      }
    })
  } catch (error) {
    db.close()
    throw error
  }
  return {
    mode,
    directory,
    path,
    db,
    transaction,
    async listProjects(): Promise<Project[]> {
      return db.prepare('SELECT id,name,root,prTarget FROM projects').all() as unknown as Project[]
    },
    close: () => db.close()
  }
}
export type Store = ReturnType<typeof openStore>
