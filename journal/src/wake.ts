import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { check, parseArgs } from "./args";
import { EXIT, MINUTE_MS, now, withDb } from "./db";
import { takeableOrders } from "./dispatch";
import { DUTY_DESK } from "./input-roles";
import { roles } from "./schema";

// One run may wake twice, minutes apart, so a check soon after the previous one is not counted.
// 15 minutes covers such repeats, and half the interval still counts a role on a short schedule.
// The interval alone is no base, because roles run more often than it records.
const REPEAT_MS = 15 * MINUTE_MS;

// No work prints nothing and loads nothing, so the idle check stays the same
// and fast. Work loads the parser inside this command only.
export function wake(args: string[]): number | Promise<number> {
	const { opt } = parseArgs(args, 0, ["role"], "wake --role <r>");
	const roleName = check("role", opt.role);
	const stamp = now();
	// stdout is written only after every database step succeeded, so a failure prints nothing
	const orders = withDb((db) => {
		const orders = takeableOrders(db, roleName);
		const orm = drizzle(db);
		const role = orm.select().from(roles).where(eq(roles.name, roleName)).get();
		const repeat =
			role?.checked_at != null &&
			Date.parse(stamp) - Date.parse(role.checked_at) <
				Math.min(REPEAT_MS, (role.every_minutes * MINUTE_MS) / 2);
		// a check that finds an order counts toward no-progress unless it is a repeat,
		// one that finds none starts again
		const counted = repeat ? undefined : sql`${roles.checks} + 1`;
		const checks = orders.length > 0 ? counted : 0;
		orm
			.update(roles)
			.set({
				checked_at: stamp,
				// the duty desk takes no orders, and an undefined value leaves its count as it is
				checks: roleName === DUTY_DESK ? undefined : checks,
			})
			.where(eq(roles.name, roleName))
			.run();
		return orders;
	});
	if (orders.length === 0 && roleName !== DUTY_DESK) return EXIT.OK;
	// the time in the first line changes the output at every check, so a monitor never skips work
	return import("./role-entry").then((m) =>
		m.printWake(roleName, stamp, orders),
	);
}
