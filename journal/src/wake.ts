import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { check, parseArgs } from "./args";
import { EXIT, now, withDb } from "./db";
import { takeableOrders } from "./dispatch";
import { DUTY_DESK } from "./input-roles";
import { roles } from "./schema";

// No work prints nothing and loads nothing, so the idle check stays the same
// and fast. Work loads the parser inside this command only.
export function wake(args: string[]): number | Promise<number> {
	const { opt } = parseArgs(args, 0, ["role"], "wake --role <r>");
	const roleName = check("role", opt.role);
	const stamp = now();
	// stdout is written only after every database step succeeded, so a failure prints nothing
	const orders = withDb((db) => {
		const orders = takeableOrders(db, roleName);
		// a check that finds an order counts toward no-progress, one that finds none starts again
		const checks = orders.length > 0 ? sql`${roles.checks} + 1` : 0;
		drizzle(db)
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
