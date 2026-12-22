import { expect, test } from "bun:test";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { open } from "./db";
import * as schema from "./schema";
import { tables } from "./test-helpers";

type ColumnInfo = {
	name: string;
	type: string;
	notnull: number;
	dflt_value: string | null;
	pk: number;
};

const literal = (value: unknown) => {
	if (value === undefined) return null;
	return typeof value === "string" ? `'${value}'` : String(value);
};

test("the schema describes the tables that the migrations leave", () => {
	const described = Object.fromEntries(
		Object.values(schema).map((table) => {
			const { name, columns } = getTableConfig(table);
			const facts = columns.map((c) => [
				c.name,
				{
					type: c.getSQLType().toUpperCase(),
					required: c.notNull,
					default: literal(c.default),
				},
			]);
			return [name, Object.fromEntries(facts)];
		}),
	);
	const db = open(":memory:");
	const migrated = Object.fromEntries(
		tables(db).map((name) => {
			const columns = db
				.query(`PRAGMA table_info(${name})`)
				.all() as ColumnInfo[];
			const facts = columns.map((c) => [
				c.name,
				{
					type: c.type,
					// SQLite reports a TEXT PRIMARY KEY as nullable, and Drizzle as required
					required: c.notnull === 1 || c.pk > 0,
					default: c.dflt_value,
				},
			]);
			return [name, Object.fromEntries(facts)];
		}),
	);
	db.close();
	expect(described).toEqual(migrated);
});
