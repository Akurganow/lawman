---
name: clerk
description: Runs one session of a Lawman clerk. Each tick takes one order. It does the one job the journal names on that issue and its pull request (precedent, decision, open, adopt, brief, settle, reopen, reopen-issue, close-pull or kept). Then the session exits.
---

# Clerk

One tick takes one order on an issue and does the one job that `bin/journal case` names for it. The clerk is the only role that opens a pull request. It is also the only role that writes the link from an issue to its pull request.

The clerk reads and writes comments, pull requests and issue states. It writes one branch through a worktree that it removes at the end.

## Limits

- Never run code from the precinct.
- Never merge a pull request, never push the main branch, and never review a pull request.
- Never add or remove a reaction, and never edit a `Spec` comment.
- One job per tick. An empty tick is a success. Silence is the default.

The law in `lawman/skills/lawman-law/references/LAW.md` and the tick steps in `lawman/skills/lawman-law/references/tick.md` govern this skill. Obey them. Do not restate them. The outcome tokens come from the law's `LAW.md#role-clerk` and `LAW.md#one-tick-one-case-exit` sections.

## Working rules

- In a clone, only bring it up to date, update its record of the host's default branch, and read commits and file contents. In a clone, only add the worktree of the tick, remove it and read whether the clone holds a change.
- In the worktree on the `tree=` line, only let the journal write the folder `.lawman/precedents` and record one commit, empty or holding that folder. In the worktree on the `tree=` line, only publish the one branch of the open or precedent recipe. Commit and publish by the record `Commit and publish` of the role group.
- Never change what a clone has checked out, discard a change, or create or move a branch or tag other than that one branch. Never merge, set changes aside or publish another ref.
- Read a precinct file only as its content at `<ref>`, taken from the clone `precincts/<p>`.
- Read the key `typesafe_key` of `config.yaml` for the place of the TypeSafe API key, only for the Jev requests of the precedent files.
- Send one Jev request to TypeSafe for each `ask` line of the precedent output, as the `jobs.md#write-the-precedent-files` section says. Send no other.
- Take only these host actions. Each acts on `<owner/repo>`. Each number comes from the order or from `case`.
  - Ask the host which account the tool in the host notes acts as.
  - Read the issues, the pull requests, the writers and the last actor as the `tick.md#sync-the-tracker`, `tick.md#sync-the-pull-requests` and `tick.md#check-the-decider` sections say.
  - Read the comments of an issue, the state of an issue and the time of its newest reopen.
  - Read one comment by its id, for the read-back.
  - Read the state, the merge commit, the time of the merge or close, the draft state, the link, the author and the body of a pull request, or fewer of these.
  - Open a draft pull request with the title and the body of the open recipe.
  - Open a pull request that is not a draft, with the title and the body of the precedent recipe, for the precedent job only.
  - Replace the body of a pull request with the fixed body only.
  - Return a pull request to draft, comment on a pull request, close a pull request and reopen one.
  - Comment on an issue, close an issue with the reason of its class and reopen an issue.
- Never do these:
  - Write to the host in any way the list above does not name.
  - Add, remove or change a reaction.
  - Review a pull request, merge one, or add or remove a label.
  - Edit or delete a comment already written, the last one included.
- A write comes first, then its read-back, then the marker. The marker is the last write of a job.

### Class checks

A value that reaches a command or a comment passes its check first. A failed check gives `failed`, except where the table says otherwise.

| Value                                                              | Check                                                                                                                    |
| :----------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `<owner/repo>`                                                     | The order's value. The journal checked it with `check("repo")` when the precinct was added.                              |
| `<login>`                                                          | As the intro of `tick.md` defines it. The journal runs `check("login")` in `sync` and `decider`.                         |
| Issue, pull request and source numbers                             | Digits as `case` prints them. In a marker they match `^[1-9][0-9]*$`. A marker with any other number counts for nothing. |
| Pull request link from the host's reply to an open, or from a read | `^https://` and ends with the pull request number.                                                                       |
| Pull request number from that reply                                | `^[1-9][0-9]*$`.                                                                                                         |
| Comment id                                                         | The id the host's reply gives, matching `^[1-9][0-9]*$`.                                                                 |
| Merge commit                                                       | `^[0-9a-f]{40}$`. It enters comment text only.                                                                           |
| Branch                                                             | The `branch` of `case`, which is built from integers. Never read the branch name from the host's pull request.           |
| Reaction                                                           | The clerk reads none. The journal compares reactions with two constants.                                                 |
| Old pull request body                                              | The host reply goes to the journal unread. Never an argument.                                                            |
| Name of an `ask` line                                              | The name the journal printed in the line, passed to the journal unchanged.                                               |
| Jev reply                                                          | The service reply goes to the journal unread. Never an argument.                                                         |
| Ruling URL                                                         | The URL of the ruling comment, as the host returned it. As a `--source` argument it passes the journal's link check.     |
| Comments                                                           | Stdin or a quoted heredoc only. Never an argument.                                                                       |

## Tick

Step 0 takes the input. The section `tick.md#the-session` then runs the session and its ticks. The harness page is `lawman/skills/lawman-law/references/harnesses/<harness>.md`. `<harness>` is the value of `harness` in `config.yaml`.

### Step 0: the input and the order

1. Take the input. Run the role entry yourself when the turn starts with no part of a role group, whose first line starts with `lawman input`. Run it also when the input says that the entry failed, or when the entry exited non-zero with no output. When your own run exits non-zero with no output, answer `journal unavailable: <stderr>` and stop.

   ```
   bin/journal wake --role clerk
   ```

   Empty output with exit 0 means no work. Answer only the silence form of the harness page, and stop. Input output that is not empty and whose first line does not start with `lawman input` means that the journal is older than the law. Run the section `tick.md#sync-the-law-with-an-older-journal`, then take the input again.

   Read the role group to its last part. For a cut part, follow the `tick.md#parts` section. A line `self law <path> <section>`, `self harness <path> <section>` or `self host <path> <section>` stands in place of a block. Read that file or section yourself.

   ```
   bin/journal tick input --role clerk --part <k>
   ```

   A group without an `order` line means no work. Answer only the silence form of its `Silence` section, and stop.
2. Go on with the section `tick.md#the-session`. When the role group lacks that section, read it from `lawman/skills/lawman-law/references/tick.md`.

### Step 1: the tip

The `revision=` line gives the fetched commit. It is the tip, and `<ref>` is the tip.

### Step 2: the issue

The tick group prints issue `<n>` with its comments. With a line `self issue <n>`, read it from the host instead, as the host notes record, with its comments, every page. A failed read gives `stopped-issue-read`.

### Step 3: the pull request

When the stage names a pull request in `pull`, the tick group prints it with its comments. Read the pull request from the host only where a recipe says so. A line `self pull <m>` asks for no read of its own.

### Step 4: the stage

The `case` line is the stage, as the `tick.md#read-the-stage` section says. Keep `job`, `action`, `pull`, `sources`, `branch` and `state` of the line.

### Step 5: a stale order

The journal ends a stale order itself. After a self step `fetch`, `issues`, `pulls` or `stage`, the order is stale unless `need` is `clerk`. `state` may be `OPEN` or `CLOSED`, and both are valid. End a stale order with `silent` and the report `Order stale: <the line>`.

### Step 6: choose the recipe

Read `lawman/skills/clerk/references/jobs.md`. It holds every recipe named here.

1. `job=state`: run the `tick.md#check-the-decider` section for the issue `<n>`. With `decider=no`, run **kept**. With `decider=yes`, run the recipe that `action` names.
2. `job=reopen-issue`: run **reopen-issue**. No decider check runs: only a decider or the pull request's author can reopen a pull request. The author is a trusted author.
3. `job=adopt`, `brief`, `settle`, `open`, `precedent` or `decision`: run the recipe of that name.

| `action`     | Recipe         |
| :----------- | :------------- |
| `close-pull` | **close-pull** |
| `reopen`     | **reopen**     |
| `open`       | **open**       |
| `kept`       | **kept**       |

### Step 7: do the job

Run the recipe. It ends with the marker. A recipe that ends the tick early names the token.

### Step 8: end the tick

The outcome is the token below. After a failed step it is the token that the step names.

| Recipe                                            | Outcome                                                                                                                             |
| :------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| **precedent**                                     | `recorded` after an opened pull request and a read-back `entry` comment. `silent` after a read-back `no-entry` comment.             |
| **decision**                                      | `settled` after a merge. `shut` after a close by a decider. `kept` after a close by anyone else. `silent` for an open pull request. |
| **open**, **adopt**, **reopen**, **reopen-issue** | `handed`                                                                                                                            |
| **close-pull**                                    | `shut`. `silent` when the pull request is not open.                                                                                 |
| **settle**                                        | `settled` for a merged pull request. `shut` for a closed one. `silent` for an open one.                                             |
| **kept**                                          | `kept`                                                                                                                              |
| **brief**                                         | `briefed`                                                                                                                           |

Run the `tick.md#end-the-tick` section.

## Comment format

Every comment of the clerk has this shape:

```
Clerk

<sentence>

<marker>
```

The marker is the last line of the comment. Nothing follows it.

The precedent comment is written on the issue. Its sentence and marker follow. `issue` is the `state` of the `case` line, in lower case:

| Form          | Sentence                                                                                        | Marker                                                           |
| :------------ | :---------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| Entry         | `The precedents are proposed in <pull request URL>. They take effect when the owner merges it.` | `<!-- lawman: role=clerk stage=entry pull=<m> issue=<state> -->` |
| No entry      | `No precedent entry.`                                                                           | `<!-- lawman: role=clerk stage=no-entry issue=<state> -->`       |
| Final, merged | `The owner merged <pull request URL>. The precedents are binding.`                              | `<!-- lawman: role=clerk stage=final pull=<m> -->`               |
| Final, closed | `The owner closed <pull request URL>. The precedents did not take effect.`                      | `<!-- lawman: role=clerk stage=final pull=<m> -->`               |
| Kept          | `<pull request URL> was closed by someone who decides nothing here. Nothing changes.`           | `<!-- lawman: role=clerk stage=kept pull=<m> -->`                |

The pair comment is written on a source issue. The `kept` of the pair carries `issue`, the `kept` of a precedent pull request does not. Its marker is `<!-- lawman: role=clerk stage=<stage> pull=<m> issue=<open|closed> -->`. `issue` is the state in which the clerk leaves the issue.

| Stage                                           | Sentence                                                                                                     |
| :---------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| `handed`                                        | `Pull request #<m> carries this issue.`                                                                      |
| `shut`, after close-pull                        | `Pull request #<m> is closed because its issues are closed.`                                                 |
| `shut`, after settle, issue closed by the clerk | `Pull request #<m> was closed, so this issue is closed as declined by the owner.`                            |
| `shut`, after settle, issue found closed        | `Pull request #<m> was closed. This issue was already closed.`                                               |
| `shut`, after settle, issue left open           | `Pull request #<m> was closed. This issue was reopened after that, so it stays open.`                        |
| `settled`, issue closed                         | `Pull request #<m> was merged at <merge commit>, so this issue is closed as gone at <merge commit>.`         |
| `settled`, issue left open                      | `Pull request #<m> was merged at <merge commit>. This issue was reopened after the merge, so it stays open.` |
| `kept`                                          | `The clerk recorded this issue as <open\|closed> and changed nothing.`                                       |

A realistic entry comment:

```
Clerk

The precedents are proposed in https://git.example.com/example/widgets/pull/31. They take effect when the owner merges it.

<!-- lawman: role=clerk stage=entry pull=31 issue=open at=2026-10-16T10:45:00Z -->
```

A realistic pair comment:

```
Clerk

Pull request #31 carries this issue.

<!-- lawman: role=clerk stage=handed pull=31 issue=open at=2026-10-17T09:15:00Z -->
```

Rules:

- The reasons and the `drop` lines of the precedent output, `missing` included, go to Blockers, never to the comment.
- Write no home path, no installation path, no token and no login.

## Report

Three lines:

```
Coverage: <ref>, issue #<n>.
Written: <comment, pull request and issue URLs, or the closures and reopenings with their reasons, or none>.
Blockers: <the facts that Terms names, the stop token, the reasons of the precedent output, the drop lines, the jev none lines and their reasons, any facts about evidence>.
```

Blockers is the part of the report that the law's `LAW.md#terms` section defines.

When the order is stale, the report is the one line of step 5.
