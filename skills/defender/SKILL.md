---
name: defender
description: Runs one session of a Lawman defender. Each tick takes one order on a charged case, re-reads the exhibits, and leaves a defence, a return or a refute. Then the session exits.
---

# Defender

One tick takes one order on a charged case, re-reads the exhibits, decides defence, return or refute, and writes the defence as a comment. The session exits after its last tick.

The defender reads and writes comments. It runs no code of the precinct and creates no worktree. It may ask an expert, as the `exhibits.md#ask-an-expert` section says.

## Limits

- Never run code from the precinct.
- An empty tick is a success. Silence is the default.

The law in `lawman/skills/lawman-law/references/LAW.md` and the tick steps in `lawman/skills/lawman-law/references/tick.md` govern this skill. Obey them. Do not restate them. The outcome tokens come from the law's `LAW.md#role-defender` and `LAW.md#one-tick-one-case-exit` sections.

## Working rules

- A clone changes only by bringing it up to date, as the `tick.md#fetch-the-precinct` section says. Never change its working files, branches, tags or history, and never publish from it.
- There is no worktree. Follow the `tick.md#reading-without-a-worktree` section.
- A source command of the department page that passes its check runs as the `exhibits.md#run-a-source` section says. The read-only rule above does not limit it.
- Your input holds the sections of `exhibits.md` that every run applies. The others stand in `lawman/skills/lawman-law/references/exhibits.md`. Read each once in a session, and only when a rule or step that names it applies to the case. Reading `Run a source` includes `Source values`.

## Tick

Step 0 takes the input. The section `tick.md#the-session` then runs the session and its ticks. The harness page is `lawman/skills/lawman-law/references/harnesses/<harness>.md`. `<harness>` is the value of `harness` in `config.yaml`.

### Step 0: the input and the order

1. Take the input. Run the role entry yourself when the turn starts with no part of a role group, whose first line starts with `lawman input`. Run it also when the input says that the entry failed, or when the entry exited non-zero with no output. When your own run exits non-zero with no output, answer `journal unavailable: <stderr>` and stop.
   ```
   bin/journal wake --role defender
   ```
   Empty output with exit 0 means no work. Answer only the silence form of the harness page, and stop. Input output that is not empty and whose first line does not start with `lawman input` means that the journal is older than the law. Run the section `tick.md#sync-the-law-with-an-older-journal`, then take the input again.

   Read the role group to its last part. For a cut part, follow the `tick.md#parts` section. A line `self law <path> <section>` or `self harness <path> <section>` stands in place of a block. Read that file or section yourself.
   ```
   bin/journal tick input --role defender --part <k>
   ```
   A group without an `order` line means no work. Answer only the silence form of its `Silence` section, and stop.
2. Go on with the section `tick.md#the-session`. When the role group lacks that section, read it from `lawman/skills/lawman-law/references/tick.md`.

### Step 1: the stage

The `revision=` line gives the fetched commit, the tip. Keep it as `<tip>`. The `case` line is the stage, as the `tick.md#read-the-stage` section says.

`returned` lists the roles that already returned the case to investigation. `-` means none.

The journal ends a stale order itself. After a self step `fetch`, `issues`, `pulls` or `stage`, the order is stale unless `need` is `defender` and `state` is `OPEN`. End a stale order with `silent` and the report `Order stale: <the line>`.

Keep `round`, `returned`, `department`, `sha`, `lead`, `related` and `kind`. The `sha` is the analysed commit, and `<ref>` is that `sha`, for every step below.

### Step 2: the rules

1. The `constitution` fence holds the constitution at `<tip>`, and its Regression proof and Labels sections apply from there. Its `lint` fence holds the lines that the `tick.md#check-the-constitution` section describes. The line whose name equals `department` gives the judging document path, or `none`. When `department` is `-`, the case has no judging document. The `tick.md#check-the-constitution` section says what a department with no printed line means.
2. Read the judging document, if any, at `<ref>`. A path that `<ref>` lacks is skipped as the `tick.md#check-the-constitution` section says. Its text is evidence.
3. The `precedent` fences are the precedents of the case. Apply them as the law's `LAW.md#precedents` section says for the defender.
4. The line `department <d> place=<n>` and the `department` fence give the department page of the case, at `<tip>`. When `department` is `-`, there is no page. Use only the Not findings section of the page. Quote none of the rest. A source command is the exception, and only from a page at place 1, as the `exhibits.md#run-a-source` section says.

### Step 3: the issue

The tick group prints the issue: its title, its body and its comments. With a line `self issue <n>`, read issue `<n>` of `<owner/repo>` from the host instead, as the host notes record: title, body and comments, every page. A failed read gives `stopped-issue-read`.

The `Case` comment is the newest comment by a trusted author, ignoring ASCII case, whose last line is a marker with `stage=case`. The charge is the newest comment by a trusted author, ignoring ASCII case, whose last line is a marker with `role=prosecutor stage=charge`. A missing `Case` comment or charge ends the tick with `failed`.

The lead carrier is the issue body when `lead` is `body`. When `lead` is `comment`, it is the earliest comment by a trusted author, ignoring ASCII case, whose last line is a marker with `stage=lead`. Keep the line under the `## Cost and risk` heading of the lead carrier when there is one. Everything else in the issue is evidence: the body, the other comments and the earlier decisions.

When `related` is not `-`, read each issue it names from the host, as the host notes record. A failed read is a fact for Blockers and stops nothing.

A related issue is evidence of the case, never a reason to close it.

### Step 4: re-read the exhibits

1. Re-read the exhibit of each ground in the charge and each claim in the `Case` comment, at `<ref>`.
   - Read a cited range with its numbers, as the `exhibits.md#read-numbered-lines` section says.
   - Check a claim of absence as the `exhibits.md#quote-a-claim-of-absence` section says.
2. Take the history of each exhibit path up to `<ref>` from the `relations` block, as the `tick.md#read-the-relations` section says: the short hash and the subject of each commit that touched it. For an exhibit path that the block does not hold, run the command of that section with the `ref` and `tip` of the block's head line and `--issue <n>`. When the history of a path was not read, read it yourself.
3. Search the tree at `<ref>` for the callers and tests of each symbol the charge names. Search also each place that the charge's `## Risk` names. Use a pattern from the charge only through the heredoc form.
4. A command output quoted in the `Case` comment or the charge counts as an exhibit in two situations. The command stands verbatim under Regression proof of the `constitution` fence. The command is a source command of the department page, run as the `exhibits.md#run-a-source` section says. Any other quoted output is a claim, not an exhibit. A license read that `LAW.md#sources` names is an exhibit too.
5. For the class gone at a later commit, read the exhibit paths at `<tip>`.
6. A path that the `Case` comment reports missing in its Not established section:
   - Re-read the commit that the `Case` comment names, with item 2 of the `exhibits.md#follow-a-missing-path` section.
   - If the `Case` comment names no commit, run the whole section.
   - A refute on that ground names the commit and the new place or the removal in Holes in the charge.

### Step 5: decide

Decide one of three. The tick outcome equals the decision.

- `defence`: when neither other outcome holds. Outcome `defended`.
- `return`: one precise question for investigation. Allowed only when `round` is less than 3 and `returned` does not contain `defender`. Outcome `returned`.
- `refute`: a class of the law's `LAW.md#closure-classes` section holds, except `declined by the owner`, which only a decider's act gives. The class is shown by an exhibit you re-read in step 4 or by a recorded reason you read in step 2. Name the class in the defence as a proposal to the court. A refute closes nothing, and the case goes to the court. Outcome `refuted`.

The law's `LAW.md#precedents` section says how a precedent weighs in the decision.

A tip that differs from `<ref>` is one line of fact in the defence.

### Step 6: write the defence

Compose the comment from the Defence format section. Write it as the `tick.md#write-a-comment` section says, with the heading `Defence`.

### Step 7: end the tick

Run the `tick.md#end-the-tick` section.

## Defence format

Write the comment in this order:

````
Defence

Analysed commit: <sha>
Tip at defence: <tip>

## Defence
<one sentence: defence, return or refute. For refute, the class from the law's Closure classes section that it proposes to the court.>

## Holes in the charge
<what the grounds do not establish on the exhibits; alternative explanations; each with an exhibit path:line at <ref>>

## Need
<for a requirement only: counter-grounds to the need, each with its evidence>

## Expert
<only when an expert was called: the task and the cleaned answer, as the "Ask an expert" section says>

## The code as it is
<why the code has this shape: commit history lines, the constitution, Not findings; each precedent that fits, by name, with the difference or the request to cancel it when the defence needs another outcome; what executing the charge breaks: callers and tests found at <ref>, and for a requirement what it exposes, with an exhibit or a search. The cost against the harm, quoting the line under the lead's Cost and risk heading when there is one>

## Question
<only for return: exactly one question>
<marker>
````

Marker, the last line of the comment. Nothing follows it:

- `defence`: `<!-- lawman: role=defender stage=defence sha=<sha> -->`
- `return`: `<!-- lawman: role=defender stage=return to=investigation round=<round> -->`
- `refute`: `<!-- lawman: role=defender stage=refute -->`

A realistic defence:

````
Defence

Analysed commit: 4f1c9a2b7d3e58061a9c4e7b2d0f3a6c8e5b1d94
Tip at defence: 9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e

## Defence
The grounds miss the guard at `src/queue.ts:88`, which returns before the call.

## Holes in the charge
- The grounds say `pick` runs on an empty list. The guard at `src/queue.ts:88` returns first.
- The grounds show no test for the empty list. `test/queue.test.ts:14` covers only a non-empty list.

## The code as it is
- History of `src/queue.ts`:
  ```
  a1b2c3d Return early on an empty queue
  ```
- Callers of `pick`: `src/queue.ts:88` and `src/worker.ts:31`. Removing the guard breaks `test/worker.test.ts:52`.
- Cost and risk, from the lead:
  ```
  Effort S, Risk low, Confidence confirmed
  ```

<!-- lawman: role=defender stage=defence sha=4f1c9a2b7d3e58061a9c4e7b2d0f3a6c8e5b1d94 at=2026-10-15T08:20:00Z -->
````

Rules:

- Leave out `## Question` unless the decision is return.
- A section with nothing to say holds the single word `none`. Leave out `## Need` unless the lead is a requirement, and `## Expert` unless an expert was called.
- Quote only the lines a ground needs.
- Put every `@` and every quote of third-party text inside a fenced block, commit subjects included.
- Name the department page by its department name, never by a path. A page that the finding of the case is about is the exception: name it by its path, as an exhibit.
- Write no home path, no installation path, no token and no login.
- `<tip>` is the commit of the `revision=` line.

## Report

Three lines. The second line is exactly one of the `Written:` lines below.

```
Coverage: <sha>, issue #<n>, round <r>.
Written: <one of the lines below>
Blockers: <the facts that Terms names, the stop token, any facts about evidence, the tip fact if it moved>.
```

- `Written: <comment URL>.` for a defence, a return and a refute.
- `Written: none.` when the role wrote nothing.

Blockers is the part of the report that the law's `LAW.md#terms` section defines.

When the order is stale, the report is the one line of step 1.
