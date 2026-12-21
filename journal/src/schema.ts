import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { TextKind } from "./cache-text";
import type { Vote, Work } from "./pulls";

// The columns of the tables that the migrations leave, for the types and the text of the queries.
// The migrations alone create the database, so the indexes, the CHECKs, the references and the
// composite keys stand only there.

export const precincts = sqliteTable("precincts", {
	name: text().primaryKey(),
	repo: text().notNull(),
	weight: integer().notNull(),
	credit: integer().notNull().default(0),
	synced_at: text(),
	pulls_synced_at: text(),
	constitution_cause: text(),
	sync_failures: integer().notNull().default(0),
	foreign_markers: integer().notNull().default(0),
});

export const roles = sqliteTable("roles", {
	name: text().primaryKey(),
	every_minutes: integer().notNull(),
	checked_at: text(),
	checks: integer().notNull().default(0),
});

export const dispatches = sqliteTable("dispatches", {
	id: integer().primaryKey(),
	at: text().notNull(),
	precinct: text().notNull(),
	role: text().notNull(),
	department: text(),
	issue: integer(),
	taken_at: text(),
	outcome: text(),
	closed_at: text(),
});

export const ticks = sqliteTable("ticks", {
	id: integer().primaryKey(),
	role: text().notNull(),
	precinct: text(),
	department: text(),
	started_at: text().notNull(),
	ended_at: text(),
	outcome: text(),
	report: text(),
	dispatch: integer(),
	parts: text(),
});

export const alarms = sqliteTable("alarms", {
	id: integer().primaryKey(),
	kind: text().notNull(),
	ref: text().notNull(),
	detail: text().notNull(),
	raised_at: text().notNull(),
	notified_at: text().notNull(),
	cleared_at: text(),
});

export const issues = sqliteTable("issues", {
	precinct: text().notNull(),
	issue: integer().notNull(),
	state: text().notNull(),
	state_reason: text(),
	title: text().notNull(),
	created_at: text().notNull(),
	closed_at: text(),
	replied_at: text(),
	answer: text(),
	answer_id: text(),
	body: text().notNull().default(""),
	url: text(),
	raw_sha: text(),
	withheld: integer().notNull().default(0),
});

export const markers = sqliteTable("markers", {
	precinct: text().notNull(),
	issue: integer().notNull(),
	ord: text().notNull(),
	role: text().notNull(),
	stage: text().notNull(),
	department: text(),
	lead_id: text(),
	fields: text().notNull(),
	raw: text().notNull(),
});

export const pauses = sqliteTable("pauses", {
	id: integer().primaryKey(),
	started_at: text().notNull(),
	ended_at: text(),
});

export const pulls = sqliteTable("pulls", {
	precinct: text().notNull(),
	number: integer().notNull(),
	issues: text().notNull(),
	spec: text().$type<Vote>().notNull(),
	work: text().$type<Work>().notNull().default("todo"),
	spec_id: text().notNull().default("-"),
	body: text().notNull().default(""),
	url: text(),
	raw_sha: text(),
	withheld: integer().notNull().default(0),
	traced: integer().notNull().default(0),
	files: text(),
	trusted: integer().notNull().default(0),
	spec_paths: text().notNull().default("[]"),
});

const comment = {
	number: integer().notNull(),
	id: text().notNull(),
	author: text(),
	at: text().notNull(),
	body: text().notNull(),
};

export const comments = sqliteTable("comments", {
	precinct: text().notNull(),
	kind: text().$type<TextKind>().notNull(),
	...comment,
	raw_sha: text(),
	withheld: integer().notNull().default(0),
	url: text(),
});

export const kept = sqliteTable("kept", {
	precinct: text().notNull(),
	checksum: text().notNull(),
	key: text().notNull(),
	answer: text().notNull(),
});

export const closedSpecs = sqliteTable("closed_specs", {
	precinct: text().notNull(),
	...comment,
	url: text(),
	approved: integer().notNull(),
});
