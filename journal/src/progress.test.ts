import { describe, expect, test } from "bun:test";
import { inprocAsync } from "./inproc";
import { CONFIG, config, installation } from "./input-test-fixture";
import {
	alarm,
	BASE,
	call,
	later,
	order,
	precinct,
	rows,
	seed,
	tempDb,
} from "./test-helpers";

tempDb();

const DETAIL =
	"ALARM no-progress clerk checks found a takeable order and the role took none";
const OPEN = "SELECT checks FROM roles WHERE name = 'clerk'";

function setUp(extra = "", every: number | null = 30) {
	installation(`${CONFIG}${extra}`);
	seed((d) => {
		precinct(d, "main");
		order(d, "main", "clerk", { issue: 1 });
		if (every !== null)
			d.run("INSERT INTO roles (name, every_minutes) VALUES ('clerk', ?)", [
				every,
			]);
	});
}

const wake = (at: string, role = "clerk") =>
	inprocAsync(at, ["wake", "--role", role]);
// an hour between two wakes, so each is a check of its own
let hour = 0;
async function wakes(n: number, role = "clerk") {
	for (let i = 0; i < n; i++) await wake(later(hour++), role);
}
const raised = () => alarm(BASE).out.includes(DETAIL);

describe("the no-progress alarm", () => {
	test("fires at 3 checks that found an order, not at 2, also for checks 10 minutes apart", async () => {
		setUp("", 10080);
		// each second check is a repeat, and the others add up
		for (const minutes of [0, 10, 20, 30]) await wake(later(0, minutes * 60));
		expect(rows(OPEN)).toEqual([{ checks: 2 }]);
		expect(raised()).toBe(false);
		await wake(later(0, 40 * 60));
		expect(alarm(BASE).out).toBe(`${DETAIL}\n`);
	});

	test("repeats a few minutes apart count once, and three runs with no take raise the alarm", async () => {
		// the recorded interval is far longer than the time between two runs
		setUp("", 10080);
		for (const hours of [0, 24, 48]) {
			expect(raised()).toBe(false);
			for (const minutes of [0, 2, 5]) await wake(later(hours, minutes * 60));
		}
		expect(rows(OPEN)).toEqual([{ checks: 3 }]);
		expect(raised()).toBe(true);
	});

	test("a role with a short interval is counted at each of its runs", async () => {
		setUp("", 10);
		// runs 10 minutes apart, the first of which wakes twice
		for (const minutes of [0, 1, 10, 20]) await wake(later(0, minutes * 60));
		expect(rows(OPEN)).toEqual([{ checks: 3 }]);
	});

	test("the alarm stays open while the checks go on and prints once", async () => {
		setUp();
		await wakes(3);
		expect(raised()).toBe(true);
		await wakes(1);
		expect(alarm(BASE).out).toBe("");
		expect(
			rows("SELECT cleared_at FROM alarms WHERE kind = 'no-progress'"),
		).toEqual([{ cleared_at: null }]);
	});

	test("a check that finds no order resets the count", async () => {
		setUp();
		await wakes(2);
		seed((d) => d.run("UPDATE dispatches SET outcome = 'silent' WHERE id = 1"));
		await wakes(1);
		expect(rows(OPEN)).toEqual([{ checks: 0 }]);
		seed((d) => order(d, "main", "clerk", { issue: 2 }));
		await wakes(2);
		expect(raised()).toBe(false);
		await wakes(1);
		expect(raised()).toBe(true);
	});

	test("the take of an order resets the count and clears the alarm", async () => {
		setUp();
		await wakes(3);
		expect(raised()).toBe(true);
		const taken = await inprocAsync(BASE, [
			"tick",
			"start",
			"--role",
			"clerk",
			"--order",
			"1",
		]);
		expect(taken.code).toBe(0);
		expect(rows(OPEN)).toEqual([{ checks: 0 }]);
		expect(alarm(BASE).out).toBe("");
		expect(
			rows("SELECT cleared_at FROM alarms WHERE kind = 'no-progress'"),
		).toEqual([{ cleared_at: BASE }]);
	});

	test("a take at the check that reaches the count raises no alarm", async () => {
		setUp();
		await wakes(3);
		const taken = await inprocAsync(BASE, [
			"tick",
			"start",
			"--role",
			"clerk",
			"--order",
			"1",
		]);
		expect(rows(OPEN)).toEqual([{ checks: 0 }]);
		expect(taken.out).not.toContain("ALARM");
		expect(rows("SELECT id FROM alarms")).toEqual([]);
	});

	test("a start that stops before the take resets the count and raises no alarm", async () => {
		setUp();
		await wakes(3);
		config(CONFIG.replace(/^acting_login: .*\n/m, ""));
		const stopped = await inprocAsync(BASE, [
			"tick",
			"start",
			"--role",
			"clerk",
			"--order",
			"1",
		]);
		expect(stopped.out).toContain("ended failed");
		expect(rows(OPEN)).toEqual([{ checks: 0 }]);
		expect(stopped.out).not.toContain("no-progress");
	});

	test("a progress_checks value that is not a number falls back to 3", async () => {
		setUp("progress_checks: many\n");
		await wakes(2);
		expect(raised()).toBe(false);
		await wakes(1);
		expect(raised()).toBe(true);
	});

	test("the setting acts at the next calculation of the alarms", async () => {
		setUp();
		await wakes(2);
		config(`${CONFIG}progress_checks: 2\n`);
		expect(raised()).toBe(true);
	});

	test("the print of a part by tick input does not count", async () => {
		setUp();
		await wakes(2);
		for (let i = 0; i < 4; i++)
			expect(
				call(BASE, ["tick", "input", "--role", "clerk", "--part", "1"]).code,
			).toBe(0);
		expect(rows(OPEN)).toEqual([{ checks: 2 }]);
		expect(raised()).toBe(false);
	});

	test("the duty desk wake does not count", async () => {
		setUp();
		seed((d) =>
			d.run("INSERT INTO roles (name, every_minutes) VALUES ('duty-desk', 30)"),
		);
		await wakes(6, "duty-desk");
		expect(rows("SELECT checks FROM roles WHERE name = 'duty-desk'")).toEqual([
			{ checks: 0 },
		]);
		expect(alarm(BASE).out).not.toContain("no-progress");
	});

	test("a role without a row has no count and no alarm", async () => {
		setUp("", null);
		await wakes(5);
		expect(rows("SELECT * FROM roles")).toEqual([]);
		expect(alarm(BASE).out).toBe("");
	});
});
