# The pipeline

Lawman watches software repositories with eleven roles. A repository under watch is a precinct. Each role is a Markdown skill that runs on the scheduler of your agent harness.

The roles form a funnel. Patrol sweeps a whole subject cheaply and files draft leads. Later roles test, argue, rule and build. Each stage costs more per case and sees fewer cases than the stage before it.

This page summarises the law and links the files that bind each part. Where this page and the law differ, the law wins. The law is [LAW.md](../skills/lawman-law/references/LAW.md).

## The roles

| Role          | Takes                                                                          | Leaves                                                                                                                                                           |
| :------------ | :----------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duty desk     | The journal and the synced trackers of every precinct with a weight above zero | One order for every case, pull request, waiting issue, patrol visit and oversight visit that needs a role. No issue and no comment.                              |
| Patrol        | An order that names a precinct and a department                                | At most the cap of draft leads, each an issue with a `lead` marker                                                                                               |
| Response unit | An order on an issue                                                           | One comment: a lead, a question or an out. No label and no alarm                                                                                                 |
| Oversight     | An order that names a precinct, with no issue and no department                | A lead for each fault in a text of the precinct, each an issue with a `lead` marker, and an `ALARM oversight` line for each fact about the work of the roles     |
| Investigation | An order on an issue with a lead                                               | A `Case` comment with facts only                                                                                                                                 |
| Prosecutor    | An order on an issue with a case                                               | A `Decision` comment: charge, return or decline                                                                                                                  |
| Defender      | An order on a charged case                                                     | A `Defence` comment: defence, return or refute                                                                                                                   |
| Court         | An order on a case after the parties: defended, refuted or declined            | A `Ruling` comment: a conviction with a priority, an acquittal that closes the issue, or for a requirement a referral. A referral adds the owner-attention label |
| Clerk         | An order for one job on an issue                                               | A draft pull request, a hand-over comment, a close or a reopen, and a marker comment                                                                             |
| Spec writer   | An order on a pull request that needs a spec                                   | One `Spec` comment                                                                                                                                               |
| Executor      | An order on a pull request with an approved spec                               | Pushed commits, a pull request ready for review and one `Executor` comment                                                                                       |

The duty desk, oversight, the clerk, the spec writer and the executor are not stages of the funnel. Every tick does one unit of work. A session of a role runs up to the role's number of jobs in ticks, one order each, and exits. See [configuration](configuration.md#jobs-and-progress-checks).

## Each role in short

### Duty desk

The duty desk runs its own tick, and the journal does the work of it. The journal checks the identity. It syncs the tracker and the pull requests of each precinct with a weight above zero. It reads each precinct, closes stale orders, writes the orders and computes the alarms. The duty desk model starts the tick, does the steps the journal cannot do, and answers. It writes one order for every case, pull request, waiting issue, patrol visit and oversight visit that needs a role. An open order on the same precinct, role and issue is the only bar. A precinct whose tracker sync or pull request sync failed gets no orders for any role, and none of its orders closes as stale. The duty desk files nothing and comments on nothing. It leaves no marker.

### Patrol

Patrol takes an order that names a precinct and a department. It sweeps that department's subject at one commit. It files at most as many leads as the cap allows. A lead is an issue titled `[Lead] <department>: <symbol>: <what>`. Its last line is a marker with `role=patrol stage=lead`. One defect repeated in several sites is one lead that lists every site. Patrol never comments and never closes an issue.

The cap shrinks as the backlog grows. A department with up to 2 open leads on the precinct allows 3 filings per tick. With 3 or 4 open leads it allows 1. With 5 or more it allows none. At cap 0 the tick ends `capped`.

A live secret raises an alarm instead of a lead. Patrol prints an `ALARM sweep` line and writes nothing to the tracker. The department `security` does the same with every finding when your security policy asks for private reports of vulnerabilities. Such a finding does not pass through investigation and the court, and each sweep that finds it prints it again. A `security` lead that is already open stays public and goes on through the funnel, until you close it. A run that files nothing is a success. In a healthy precinct it is the common outcome.

The department `vulnerabilities` works differently, because the finding is a match and not a guess. Patrol takes the list of the precinct's pinned dependencies by the way that the assembly agreed with you and hands it to the journal. The journal cuts the list into parts and prints each request. Patrol sends it with the send form of the harness page and hands each reply back unread. The journal compares every match with its cache and prints which matches are new. Patrol files them within the cap and raises no alarm. The check runs at every visit, because the catalog changes without a commit. See [the journal](journal.md#the-catalog-check).

- It runs only for a precinct that gave consent and does not list `none`. With no agreed way, the patrol finds the dependency lists in the tree as data. Otherwise the tick ends with an ordinary outcome, and the report says that the check did not run.
- A reply that cannot be read, or that is partial, is a failed read and never an empty result. The matches of the other parts still count. The failure goes to Blockers.
- The report gives the number of entries sent. It names the entries that were not sent because no version was resolved.

### Response unit

The response unit takes an order on an issue. It reads the issue and its comments as evidence. It leaves one comment with one marker:

- A `Lead` comment turns the issue into a lead. The marker is `stage=lead` with `department=-`.
- A `Question` comment asks the author of the issue one question. The marker is `stage=await`.
- A `Not processed` comment sends the issue out of the funnel. The marker is `stage=out`.

Every ticket that holds a statable claim becomes a lead. The lead has one of two kinds:

- A defect is code that breaks what the tree itself promises: its README, its docs, its tests. An obvious error such as a crash is a defect too. The lead id ends in `reported`. Its path and symbol must exist at the tip.
- A requirement is every other lead, also one that holds a defect beside a request. The lead id ends in `required`. It needs no place, so the path or the symbol is `-` when the unit cannot name it.

A question, a discussion or a request for help that names a subject becomes a requirement. The subject is what the person tries to do, know or change. The unit asks the author of the issue one question when the issue names no subject. It also asks when the issue reports something broken and the unit finds no place for it.

The unit sends an issue out only when it is pure chatter that holds nothing to reframe as a claim. A report of something broken is never sent out. An `out` raises no alarm and applies no label. Older markers with a reason stay valid.

### Oversight

Oversight takes an order that names a precinct and no issue or department. One order is one visit. It looks at the precedents, the constitution and the department pages of the precinct. It also looks at what the roles did there since its last visit. It always reads the journal and the host. It reads session records only where the harness page names a way to read them. Where the page names no such way, or the way fails, the visit goes on without them. Where the page also names a means of handing a reading, oversight hands each record to another context. It checks again each fact it raises an alarm on. Otherwise it reads each record itself. Each visit ends with a report. The report names the window that the visit read, the sources it used and the sources it lacked.

A visit delivers two things.

- A fault in a precedent, the constitution or a department page becomes a lead. Examples are a precedent that repeats or contradicts another, and a precedent that names what the tree no longer holds. Oversight files the lead as an issue in the precinct's tracker. Its marker is `role=oversight stage=lead` with `department=-`. A lead cites only the files and the host objects of the precinct and holds nothing from a session record. The lead goes the ordinary way as a defect. A conviction ends in a pull request that you merge. A lead with the department `-` counts in no department, so no cap limits oversight.
- A fact about how the roles work becomes an alarm line. Examples are an act that the law or a skill forbids, a required act that a role left out, and a queue that grew over the window. Oversight prints `ALARM oversight <precinct> <one line>` and writes nothing public. The line states the fact and names no cause. Oversight prints a fact once. A fact that still stands goes into its report and not into a new line.

Oversight edits no file, comments on nothing and closes nothing. It judges neither this law nor a skill, neither the substance of a ruling nor its own ticks. It states no fact of its own that an alarm of the journal already covers. Each alarm line of its input still goes into its answer. A visit that finds nothing is a success.

### Investigation

Investigation takes an order on an issue with a lead. It tests the lead against the tree at one commit. It leaves a `Case` comment that holds facts and no opinion, severity or fix. For a requirement, the facts are the claim of absence with its control search, or the lines of the shape. The marker is `stage=case` with the commit `sha`. For a lead of the catalog check, it also reads one fresh catalog record by its identifier, through the journal, and quotes it. It does so only with consent, and a response-unit lead triggers no read.

### Prosecutor

The prosecutor takes an order on an issue with a case and decides. A charge carries `stage=charge` and leaves the issue open. A return puts one question to investigation and carries `stage=return`. A decline carries `stage=decline` and proposes a closure class. It closes nothing: the case goes to the court. The comment is headed `Decision`.

For a defect, doubt that remains when no return is allowed is a decline. A requirement is charged unless an exhibit the prosecutor re-read refutes one of its three parts. The charge states every doubt in the sections `Need` and `Risk`. The parts are in [the court](#court).

### Defender

The defender takes an order on a charged case and argues against the charge. A defence carries `stage=defence`. A return carries `stage=return`. A refute carries `stage=refute` and proposes a closure class. It closes nothing: the case goes to the court. The comment is headed `Defence`.

For a requirement, the defender also answers the need in a `Need` section. It searches each place that the charge names as a risk, and says what the change exposes.

### Court

The court takes an order on a case after the parties and rules in a `Ruling` comment. The case comes with a charge and a defence, with a charge and a refute, or with a decline. The court may convict on a declined case. It rules once, and once more after each answer to a referral.

- A conviction carries `stage=conviction`, the commit `sha` and a priority. The issue stays open.
- An acquittal carries `stage=acquittal` and closes the issue with a closure class.
- A referral carries `stage=referral` and the commit `sha`. The issue stays open. Only a requirement is referred.

The court never returns a case. For a defect, its doubt is an acquittal. A lead with several claims is acquitted only when no claim is left. A conviction or an acquittal also gives the titles of the pull requests that follow from it.

For a requirement, the court judges three parts. The fact is that the tree shows the absence or the shape that the request names. The need is that the change is needed. The safety is that the change breaks nothing and opens no vulnerability or defect. Each part is established, refuted or undecided. A part that nobody examined is undecided.

- All three parts established: conviction.
- A part refuted, or a closure class holds: acquittal.
- No part refuted and at least one undecided: referral.

The court names one priority. P0 is a live secret, a vulnerability or a serious violation. P1 is harm to users or maintainers now. P2 is the default. P3 is cosmetic or of small value. At P0 the court prints an `ALARM case` line in the same tick. It may ask an outside model for evidence about the priority when the installation and the precinct allow it. See [configuration](configuration.md).

### Clerk

The clerk takes an order for one job on an issue. The journal names the job. The clerk is the only role that opens a pull request and the only role that links an issue to its pull request.

- For a conviction it opens a draft pull request from a new branch, under the title that the court gave, or under `Fix a finding` when that title is missing or the body check refuses it.
- It takes up an open pull request of a [trusted author](configuration.md#trusted-authors) that a role left behind. A line of its body is a fingerprint line of the old pipeline or `<!-- pull request of the Lawman clerk -->`, which ends every body the clerk writes for a pair.
- It never changes your own pull request. After a ruling on an issue that your pull request closes, it writes one brief there instead. The brief links the case, the charge, the defence and the ruling. It opens no pull request of its own for that issue.
- It carries a decider's close or reopen to the other side of the pair. When nothing is left to carry, it only records the act, as `kept`.
- It settles a merged or closed pull request.
- It records a precedent: the journal writes the precedent files of a ruling. TypeSafe Jev may add to the departments the court named. The clerk opens a pull request with them for you to merge.
- It records a dismissal: the journal writes one file for an acquittal that leaves no rule. The clerk opens a pull request for you to merge.
- It records your decision on that pull request.

After a job the clerk leaves a marker comment. The stages are `handed`, `shut`, `settled`, `kept`, `entry`, `no-entry`, `final` and `brief`. A hand-over comment on the pull request carries `stage=handoff`. The brief and its note on the issue carry `stage=brief`. The clerk never merges, never reviews and never reacts.

### Spec writer

The spec writer takes an order on a pull request. It reads the pull request and every source issue in full, as evidence. It writes one `Spec` comment. A short card for the owner comes first. It says what is proposed and how to vote. It lists the path of the case: one line per stage of each source, copied word for word from that stage's comment, with a link. A source with no ruling gets one line that says so, with links to the issue and to the clerk's hand-over. The sections Problem, Change, Choices, Acceptance and Out of scope follow. Choices names each choice of the Spec that nothing it read states or that a text left open, with the other answer and the reason. The marker is `stage=spec` with the tip `sha`. It never edits a spec. A revision is a new comment. Specs go out back to back, so a pending vote blocks nothing. After the pull request closes, the journal keeps the spec. When it merged with an approved spec, later roles on the same files see the short card while lines from that pull request stand there. The clerk does not see it. A role can print the earlier versions with the journal's command `text`.

### Executor

The executor takes an order on a pull request whose newest spec a decider approved and whose work is not done. In one tick it plans and writes the code and the documentation in a copy of the branch. It pushes each finished part to the head branch of the pull request. When the gate runs of its last push are green, it sets the pull request ready for review. It leaves one `Executor` comment with the marker `stage=ready` and the pushed head. When a conviction is about an existing precedent, the constitution or a department page of the precinct, the executor changes that file as any file of the repository. A tick that breaks off continues from the pushed commits. The executor never merges, never force-pushes, never reviews and never reacts.

## Referrals

The court refers a requirement that it cannot decide to a decider. A decider is a login that may write to the precinct's repository. The court does three things, in this order.

1. It applies the owner-attention label that the constitution names, if the issue lacks it.
2. It writes the `Ruling` comment with the marker `stage=referral`. The comment names the undecided parts and tells the decider the ways back.
3. It prints one `ALARM referral` line.

The issue stays open and no role works it until a decider answers. A decider answers in one of three ways. Each alone is enough.

- **👍 on a comment of the court.** The court convicts, and the clerk then acts as for any conviction. The court acquits instead when a closure class holds for every claim. The requirement may already be met, a recorded reason may explain the code, or an exhibit may refute a part. A precedent is no recorded reason. It is evidence of the need. The ruling says why.
- **👎 on a comment of the court.** Every request in the case is declined with the class `declined by the owner`. The court acquits and closes the issue, unless a proven defect is left. That defect is convicted.
- **A comment of a decider.** The court rules again with the comment as evidence. It may convict, acquit or refer again.

Closing the issue ends the case, whoever closes it. A 👎 outranks a 👍, and a reaction outranks a comment. The journal derives the answer when it syncs the tracker. See [the journal](journal.md#the-tracker-cache).

The court removes the owner-attention label before it convicts or acquits on that issue. A person may remove the label by hand at any time. The journal reads no label, so a removal by hand changes no state. No role applies the label again to restore it. A new referral applies it.

## Experts

An expert is a clean agent with one research task. It is part of the calling role and no role of its own. It has no skill, schedule, order or marker. The prosecutor, the defender and the court may call one in any case.

The role states one narrow task in its own words and reads the answer only after the journal cleaned it. The expert chooses its sources and checks them against public databases of trusted sources. The role quotes the task and the answer under `Expert` in its comment. A failed call stops nothing. The finding is evidence of what an outside source said, never of the tree. The court weighs it. The rules are in [exhibits.md](../skills/lawman-law/references/exhibits.md). The harness page holds the command that starts the expert. See [harnesses](harnesses.md).

## Returns and rounds

A stage that doubts a case returns it with one precise question for investigation. Only the prosecutor and the defender return, and each returns at most once per issue.

A round is the number of returns plus one. A return is possible in rounds 1 and 2. In round 3 nobody returns, so no case has a fourth round. The prosecutor then declines instead, and the defender writes a defence or refutes.

A stop is different. It comes from an external cause, such as a failed credential or a rate limit. It ends the tick and never the case.

## Stages and markers

State lives in markers. A marker is one HTML-comment line at the end of an issue body or a comment. Labels carry no state. A marker counts only when a trusted author wrote the issue body or the comment that holds it. The grammar is in [markers.md](../skills/lawman-law/references/markers.md).

The newest marker of a role on an issue wins. Nobody edits an old marker. A role writes a new one.

A case runs in this order: lead, case, charge, defence, ruling, then the clerk's pull request. The journal reads the markers and names the next role. `bin/journal case <precinct> <issue>` prints `need=` with `investigation`, `prosecutor`, `defender`, `court`, `clerk` or `none`. An issue whose newest clerk marker names a pull request has left the funnel.

An issue whose newest court marker is a referral prints `need=none` until a decider answers. Then it prints `need=court`. The fields of the line are in [Read the stage](../skills/lawman-law/references/tick.md#read-the-stage).

A pull request has its own stage. `bin/journal pull <precinct> <pull request>` prints `need=` with `spec-writer`, `executor` or `none`. A pull request needs a spec when it has none or when the newest spec drew a 👎. It needs the executor when the newest spec has a 👍 and its `work` is `todo` or `returned`. Only a pull request that the clerk handed, in a precinct with a weight above zero, gets an order.

## How ticks are scheduled and taken

No daemon runs. The harness scheduler starts a role, the role does one unit of work and exits. Each role has its own job and model. The harness schedules each role separately, so roles never wait for each other.

### The wave

The duty desk runs first.

- It checks the identity and syncs the tracker and the pull requests of each precinct with a weight above zero. A step that it cannot do comes back as a self step. A precinct without a command to read its files comes back as `self fetch`, and the duty desk leaves a tree of the clone for the journal to read. The duty desk does it, then calls `bin/journal tick continue <id>` and not a second start.
- A failed sync stops no tick. It leaves that precinct without orders and without stale closes. The other precincts go on.
- For every other precinct it writes an order for each case or pull request that a role is due on.
- It writes an order for each issue that waits for the response unit.
- It writes one patrol order for each precinct whose department it can choose, by rotation and cap. See [departments](departments.md).
- It writes one oversight order for each precinct that is not recorded as lacking its constitution and has no open oversight order.
- It closes the stale orders of the precincts it read.
- It removes the folders of ended ticks in `runs/` and its own law sync folders. A role's `tick end` removes the folder of its own tick and its own law sync folders.
- It computes the alarms, as [Alarms](#alarms) says.

The response unit gets an order when an issue still waits for a lead, a question or an out. Priority sorts the queues of the clerk, the spec writer and the executor, P0 first, across the orders of every duty desk tick. The journal reads it when a role takes its orders, so a later ruling moves an order already written.

Each role then starts independently. It takes up to its number of jobs from the orders of its input. It starts one tick for each, with `bin/journal tick start --role <role> --order <id>`. Orders nobody took come first, then taken ones. Patrol takes its orders by weight. A role with no order answers the silence form and records no tick. The tick closes the order with its outcome. A taken order that nobody finishes stays takeable.

A role sees only orders that the duty desk already wrote. So a case moves one stage per duty desk run. A case that nobody returns passes eight stages and takes eight duty desk runs. Four steps wait for a person: the vote on the spec, the review of the pull request, the merge of a precedent pull request and the answer to a referral. The journal raises the alarm `decision-waiting` for the first three. The court raises `referral` for the fourth.

### Every tick

Every tick starts with the same checks. Once per session, before the first start, the role syncs the law after a plugin update and checks the journal schema. The start with `tick start --role <role> --order <id>` checks the acting login. It checks the law folder against `law_commit` and for a local change, for each tick ([The check of the law folder](journal.md#the-check-of-the-law-folder)). A mismatch ends the tick with a `stopped-*` outcome. It then syncs the tracker and the pull requests of the order's precinct, and computes the alarms. A step that the journal could not do comes back as a self step, and the role does it itself. A sync that fails ends no tick. The role goes on with the cache and names the line `unsynced <precinct> <issues|pulls> synced=<time|never>` in its Blockers.

The journal records the start and the end of every tick. A tick without an end record is unfinished, not successful. Every tick is idempotent under catch-up runs. The journal rejects a repeated order with exit code 2, and the role treats that as silence.

### The plans

The assembly creates one scheduled job per role. It offers three plans: "Every day", "Economy" and "Custom". In the economy plan the roles with named days run in stage order.

The duty desk starts first. The other roles start after it. Late stages run first, because they finish cases already started. Patrol runs after them, because it starts new ones. By default oversight starts after patrol.

Oversight has two states, and you choose one in the assembly. On, the assembly creates its job as it creates the job of the other roles. Off, the job stays paused: oversight does not start by itself and raises no `role-silent` alarm. Before it asks, the assembly says what oversight reads on your harness. Run the assembly again to change the answer.

### The role entry

The role entry tells a harness whether a role has work. The harness runs a small file before the job. The file runs `bin/journal wake --role <role>`.

- With no order the role can take, the journal prints nothing. A harness that can skip the model on empty output skips the session.
- With work, it prints the first part of the role's input. That holds the law sections the role reads at the start and the harness sections. It also holds the orders it can take, up to its number of jobs. The first line carries the check time, so the output changes at every check.

The entry reads only local files and runs no command. The duty desk always has work, so its entry is never empty. A check counts as activity for the `role-silent` alarm. The assembly writes the files. See [the journal](journal.md#the-role-entry).

The input comes in two calls. The entry gives the local part. `bin/journal tick start --role <role> --order <id>` then takes the order and prints the case. The case holds the alarms, the user's language, the order, the identity, the fetched commit, the sync, the stage, the constitution, the precedents and the department page. It also holds the texts of the issue or the pull request. A tick whose outcome follows from what the journal read ends there, and the order closes with it.

An input larger than the harness's output limit comes in parts. Each part names its number and the count, and `bin/journal tick input` prints the others.

## What reaches the developer

Silence is the default. A session with nothing for you answers only the silence form of the harness, and the harness delivers nothing. Only alarms and failures reach you. So do a stop of the law sync, a stop of the duty desk, a journal that is unavailable and the update list that [Sync the law](../skills/lawman-law/references/tick.md#sync-the-law) defines.

Every role writes its message in one form, in your language. The message holds up to four blocks in this order, with an empty line between them: the stop, the alarms, the update list and the report of each failed tick. A block that has nothing is left out. The message says each fact once. [Silence is the default](../skills/lawman-law/references/LAW.md#silence-is-the-default) gives the form.

### Alarms

The column Raised by says who prints each alarm. The `case` and `sweep` alarms name a path and a line, never a value.

| Alarm              | Raised by                        | Raised when                                                                                                                                                                                                                                                                                                        |
| :----------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-progress`      | journal                          | The entry of a role found a takeable order and the role took none, for `progress_checks` [counted](journal.md#no-work-and-work) checks in a row. The default is 3. A take, a start that stops before its take, or a check with no takeable order starts the count again.                                           |
| `tick-hung`        | journal                          | A tick has no end record while a later tick of its role exists. The detail names the step: once the run has stopped, remove its worktree, then end the tick with `bin/journal tick end <tick id> --outcome stopped-run-killed`.                                                                                    |
| `role-silent`      | journal                          | A role with an ended tick on record shows no tick start and no entry check for three intervals.                                                                                                                                                                                                                    |
| `tick-failing`     | journal                          | The last three ticks of a role on a precinct stopped, skipped or failed. Also the last three duty desk ticks could not sync a precinct. That case has the ref `duty-desk/<precinct>` and the detail `last 3 duty desk ticks did not sync it`, and a duty desk tick that syncs the precinct clears it.              |
| `decision-waiting` | journal                          | A handed pull request has a newest spec with no decider's vote, or finished work that waits for a decider. A precedent pull request waits for a decision. The line of a vote on a spec ends with the link of the newest `Spec` comment. The other forms end with the link of the pull request.                     |
| `no-constitution`  | journal                          | A precinct has no constitution on its main branch, or its constitution fails the page check. The line names the precinct and the cause. The roles that need the constitution get no new orders there, an order already taken ends itself, and the clerk goes on. The alarm clears when the constitution is usable. |
| `withheld-text`    | journal                          | The sync could not clean a text, or the cleaning of a text did not finish in time. The line names the precinct, the count and the first three texts with their links. The role reads a fixed line in place of each. The alarm clears when no text of the precinct is withheld.                                     |
| `foreign-markers`  | journal                          | The last issue sync found marker lines by authors outside `acting_login` and `trusted_authors`. The line names the precinct and the count. A line inside a code fence counts nowhere. Only a former acting login of this installation belongs in `trusted_authors`. The alarm clears when a sync finds none.       |
| `contract-changed` | [law update](journal.md#updates) | The update prints it while the new law's constitution contract differs from the version in `config.yaml`. It is not stored, and the duty desk does not repeat it. Run the assembly to amend.                                                                                                                       |
| `case`             | a role                           | A role meets a live secret, a vulnerability or a serious violation in a case. A match with a catalog record is not a critical condition by itself. Only the court's P0 raises an alarm for it.                                                                                                                     |
| `sweep`            | a role                           | Patrol finds a live secret in the tree or the history. Or the department `security` finds a weakness and the precinct asks for private reports.                                                                                                                                                                    |
| `referral`         | a role                           | The court refers a requirement to a decider.                                                                                                                                                                                                                                                                       |
| `oversight`        | a role                           | Oversight finds a fact about how the roles work in a precinct.                                                                                                                                                                                                                                                     |

The alarms `decision-waiting`, `withheld-text`, `foreign-markers` and `no-constitution` come from host data. A precinct is fresh in a tick when the tick synced both its tracker and its pull requests after the tick began. A tick computes these alarms only for a fresh precinct. The duty desk does it for every fresh precinct, and a working role for its own. A host alarm of another precinct stays open and unchanged, and that role does not print it. The alarms `no-progress`, `tick-hung`, `role-silent` and `tick-failing` come from the journal's own records. Every tick computes them at its start.

The tick that finds an alarm prints it in its reply. The `case`, `sweep` and `referral` lines read `ALARM case <precinct>#<issue> <one line> <link>`. They also read `ALARM sweep <precinct> <path>:<line> <one line>` and `ALARM referral <precinct>#<issue> <one line> <link>`. The `oversight` line reads `ALARM oversight <precinct> <one line>`. An alarm about an issue or a pull request ends with the link to it: `case`, `referral` and `decision-waiting` do. The link is the address that the host reports. The alarm `decision-waiting` for a vote on a spec ends with the link of the newest `Spec` comment. Without that link in the cache, it ends with the link of the pull request. An installation gets the comment links after its assembly rewrites the `pulls` command. When the cache holds no link, the alarm has none, and a role never looks one up. An alarm line defeats the silence form, so the reply is delivered.

The duty desk repeats an open alarm at each of its ticks while the condition holds. It repeats the alarms of the fresh precincts and the journal's own alarms. A condition that disappears clears its alarm. Nothing repeats a `case`, `referral` or `oversight` alarm. A `decision-waiting` alarm clears when a decider votes on the spec or when the pull request merges or closes. It also clears when the work returns or a newer spec replaces it. An approving review and a 👍 on the finished work do not clear it. The alarm of a precedent pull request clears when the clerk records `final` or `kept`, or when the pull request leaves the open ones. A `sweep` alarm repeats at every run of an `Alarm check:` paragraph that finds the secret while the secret stays.

### Failures and stops

A tick that ends `failed` means the role could not finish and no external cause explains it. A tick that ends `stopped-*` means an external cause stopped it. Examples are a failed login, a failed fetch, a rate limit and a drifted installation. A failed tick of a working role delivers its report, and a failed tick of the duty desk one line with the reason. A stopped tick delivers nothing, unless the stop comes from the law sync or the duty desk. Those stop every role, and the duty desk prints the alarms, so nothing else would tell you.

A tick that ends `skipped-*` means the precinct or the department cannot be worked now. It delivers nothing. A precinct with no usable constitution gets no new orders for the roles that need it, so a role ends `skipped-no-constitution` there only for an order it took before the duty desk found the lack. The alarm `no-constitution` tells you instead. Three stopped, skipped or failed ticks in a row, of one role on one precinct, raise `tick-failing`.

### Reports

The full report of every tick lives in the journal. `bin/journal tick list` prints ticks with their reports. `bin/journal status` prints the open alarms, then a line `queue <role> <number> oldest <time>` for each role with open orders. The last tick of each role and the lead counts follow. The open orders come last.

## What the maintainer does

The funnel runs without you until a decision needs a person. On a pull request, only a decider's reaction to a comment of a role, a close or a reopen counts as a decision. On a precedent pull request, only a merge or a close counts. A decider is a login that may write to the precinct's repository, access inherited from a group included.

- **Close a lead as not planned to decline it.** A close with no reason declines it too. A close as completed counts as a fix, and any other close counts as no fix. A close leaves no dismissal, so patrol may file the finding again.
- **Add work to an issue.** Say in a comment what to add, such as the text of an issue that you merged into it, without its marker line. The comment of a [trusted author](configuration.md#trusted-authors) joins the lead, and the roles test it with the rest. A request for something new is judged as a requirement, also in a case about a defect. Until the `Spec` comment, a role that can no longer test it names what it left out. After that comment, or once the issue is closed, open a new issue.
- **Answer a referral.** React with 👍 or 👎 to a comment of the court, or write a comment. Close the issue to end the case. See [Referrals](#referrals).
- **Vote on a spec.** React with 👍 or 👎 to the newest `Spec` comment. A 👎 wins, even beside a 👍. A reaction from a login that is no decider counts for nothing. A 👍 approves exactly the text that was read, because a spec is never edited.
- **Send finished work back.** React with 👎 to the newest `Executor` comment, or submit a Request changes review after it. Approvals, dismissed reviews and bot remarks return nothing.
- **Review and merge the pull request.** No role merges. After your merge the clerk closes the source issues as completed.
- **Close a pull request to decline it.** The clerk then closes its open source issues as not planned.
- **Reopen an issue or a pull request.** The clerk reopens the other side of the pair. For an issue whose pull request you merged, it opens a new pull request, unless your own pull request closes the issue. A close or reopen by someone who is no decider is recorded and changes nothing. A dismissal stops applying while its lead is open again or fixed. A lead that you reopen and close again gets no second dismissal. The first one applies again, when you merged it. To remove a dismissal for good, delete its file from `.lawman/precedents/`.
- **Merge constitution pull requests.** The assembly drafts the constitution and its amendments, and the clerk opens precedent pull requests. A precedent binds the roles only after you merge it. See [constitution](constitution.md).

## Where the rules live

- [LAW.md](../skills/lawman-law/references/LAW.md): the law that binds every role.
- [tick.md](../skills/lawman-law/references/tick.md): the steps that ten roles share.
- [markers.md](../skills/lawman-law/references/markers.md): the marker grammar.
- [exhibits.md](../skills/lawman-law/references/exhibits.md): how a role quotes evidence.
- `skills/<role>/SKILL.md`: one skill per role, such as [the duty desk](../skills/duty-desk/SKILL.md) and [the executor](../skills/executor/SKILL.md).
