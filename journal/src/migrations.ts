export const MIGRATIONS: string[] = [
	`
  CREATE TABLE precincts (
    name      TEXT PRIMARY KEY,
    repo      TEXT NOT NULL UNIQUE,
    weight    INTEGER NOT NULL CHECK (weight >= 0),
    credit    INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT);
  CREATE TABLE roles (
    name          TEXT PRIMARY KEY,
    every_minutes INTEGER NOT NULL CHECK (every_minutes > 0));
  CREATE TABLE dispatches (
    id         INTEGER PRIMARY KEY,
    at         TEXT NOT NULL,
    precinct   TEXT NOT NULL REFERENCES precincts(name),
    role       TEXT NOT NULL,
    department TEXT,
    issue      INTEGER,
    taken_at   TEXT,
    outcome    TEXT,
    closed_at  TEXT);
  CREATE UNIQUE INDEX open_order
    ON dispatches(precinct, role, COALESCE(issue, 0)) WHERE outcome IS NULL;
  CREATE TABLE ticks (
    id         INTEGER PRIMARY KEY,
    role       TEXT NOT NULL,
    precinct   TEXT,
    department TEXT,
    started_at TEXT NOT NULL,
    ended_at   TEXT,
    outcome    TEXT,
    report     TEXT);
  CREATE TABLE alarms (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,
    ref         TEXT NOT NULL,
    detail      TEXT NOT NULL,
    raised_at   TEXT NOT NULL,
    notified_at TEXT NOT NULL,
    cleared_at  TEXT);
  CREATE UNIQUE INDEX open_alarm ON alarms(kind, ref) WHERE cleared_at IS NULL;
  CREATE TABLE issues (
    precinct     TEXT NOT NULL,
    issue        INTEGER NOT NULL,
    state        TEXT NOT NULL,
    state_reason TEXT,
    title        TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    closed_at    TEXT,
    PRIMARY KEY (precinct, issue));
  CREATE TABLE markers (
    precinct   TEXT NOT NULL,
    issue      INTEGER NOT NULL,
    ord        TEXT NOT NULL,
    role       TEXT NOT NULL,
    stage      TEXT NOT NULL,
    department TEXT,
    lead_id    TEXT,
    fields     TEXT NOT NULL,
    raw        TEXT NOT NULL,
    PRIMARY KEY (precinct, issue, ord));
  `,
	// pauses has no reader. The migration stays because installed databases are at schema 2.
	`
  CREATE TABLE pauses (
    id         INTEGER PRIMARY KEY,
    started_at TEXT NOT NULL,
    ended_at   TEXT);
  CREATE UNIQUE INDEX open_pause ON pauses((1)) WHERE ended_at IS NULL;
  `,
	"ALTER TABLE issues ADD COLUMN replied_at TEXT",
	`
  CREATE TABLE pulls (
    precinct TEXT NOT NULL,
    number   INTEGER NOT NULL,
    issues   TEXT NOT NULL,
    spec     TEXT NOT NULL,
    PRIMARY KEY (precinct, number));
  `,
	`
  ALTER TABLE pulls ADD COLUMN work TEXT NOT NULL DEFAULT 'todo';
  ALTER TABLE pulls ADD COLUMN spec_id TEXT NOT NULL DEFAULT '-';
  `,
	"ALTER TABLE roles ADD COLUMN checked_at TEXT",
	`
  ALTER TABLE issues ADD COLUMN answer TEXT;
  ALTER TABLE issues ADD COLUMN answer_id TEXT;
  `,
	`
  ALTER TABLE issues ADD COLUMN body TEXT NOT NULL DEFAULT '';
  ALTER TABLE pulls ADD COLUMN body TEXT NOT NULL DEFAULT '';
  CREATE TABLE comments (
    precinct TEXT NOT NULL,
    kind     TEXT NOT NULL CHECK (kind IN ('issue', 'pull')),
    number   INTEGER NOT NULL,
    id       TEXT NOT NULL,
    author   TEXT,
    at       TEXT NOT NULL,
    body     TEXT NOT NULL,
    PRIMARY KEY (precinct, kind, number, id));
  `,
	`
  ALTER TABLE ticks ADD COLUMN dispatch INTEGER;
  ALTER TABLE ticks ADD COLUMN parts TEXT;
  `,
	`
  ALTER TABLE precincts ADD COLUMN pulls_synced_at TEXT;
  ALTER TABLE roles ADD COLUMN checks INTEGER NOT NULL DEFAULT 0;
  `,
	`
  ALTER TABLE precincts ADD COLUMN constitution_cause TEXT;
  ALTER TABLE issues ADD COLUMN url TEXT;
  ALTER TABLE issues ADD COLUMN raw_sha TEXT;
  ALTER TABLE issues ADD COLUMN withheld INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE pulls ADD COLUMN url TEXT;
  ALTER TABLE pulls ADD COLUMN raw_sha TEXT;
  ALTER TABLE pulls ADD COLUMN withheld INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE comments ADD COLUMN raw_sha TEXT;
  ALTER TABLE comments ADD COLUMN withheld INTEGER NOT NULL DEFAULT 0;
  `,
	`
  ALTER TABLE comments ADD COLUMN url TEXT;
  ALTER TABLE precincts ADD COLUMN sync_failures INTEGER NOT NULL DEFAULT 0;
  `,
	`
  ALTER TABLE pulls ADD COLUMN traced INTEGER NOT NULL DEFAULT 0;
  `,
	"ALTER TABLE precincts ADD COLUMN foreign_markers INTEGER NOT NULL DEFAULT 0",
	// files: JSON list of every path the pull request changes, null when the host could not give it whole
	// trusted: 1 when the author is a trusted author, 0 for a writer
	// spec_paths: JSON list of the paths in paths= of the newest counting spec marker
	`
  ALTER TABLE pulls ADD COLUMN files TEXT;
  ALTER TABLE pulls ADD COLUMN trusted INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE pulls ADD COLUMN spec_paths TEXT NOT NULL DEFAULT '[]';
  -- kept facts: the answer of the links command for a commit, which never changes,
  -- under the checksum of the command file that gave it
  CREATE TABLE kept (
    precinct TEXT NOT NULL,
    checksum TEXT NOT NULL,
    key      TEXT NOT NULL,
    answer   TEXT NOT NULL,
    PRIMARY KEY (precinct, checksum, key));
  -- the rows that were cached before the new columns hold no files and no author mark, so every
  -- precinct counts as not synced for pull requests until its next sync fills them
  UPDATE precincts SET pulls_synced_at = NULL;
  `,
	// the comments of the pull requests that left the open list with a spec
	// approved: 1 on the final spec when a decider had approved it, 0 on every other comment
	`
  CREATE TABLE closed_specs (
    precinct TEXT NOT NULL,
    number   INTEGER NOT NULL,
    id       TEXT NOT NULL,
    author   TEXT,
    at       TEXT NOT NULL,
    body     TEXT NOT NULL,
    url      TEXT,
    approved INTEGER NOT NULL,
    PRIMARY KEY (precinct, number, id));
  `,
];
