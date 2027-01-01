# Harness page: Hermes Agent

This page holds everything a Lawman skill cannot know about Hermes Agent (Nous Research).

Terms used below:

- `<installation>`: the absolute path of the Lawman installation directory. The default is `~/.lawman`, written out in full.
- `<role>`: a role's folder name, such as `patrol` or `duty-desk`.
- `lawman`: the link in the installation to the folder of the installed plugin.
- `<skill name>`: a role's skill name in the plugin's form, `agent-plugin-lawman-492e59eb:<role>`.
- `<model>` and `<platform>`: the developer's model and alarm delivery target.

## Installing the plugin

Detection: `hermes --version` prints the installed version and exits 0. The assembly runs it to detect this harness.

Scheduler check: `hermes cron status` reports whether the gateway is running and whether jobs will fire. The assembly runs it before creating any job and stops when it reports no gateway. The form that starts the installed background service is `hermes gateway start` (stated by `hermes gateway --help`).

Install and enable the plugin from its repository.

```
hermes plugins install Akurganow/lawman --enable
```

- `hermes plugins install` takes an owner and repository shorthand. `--enable` enables the plugin at once (stated by `hermes plugins install --help`).
- A portable package installs disabled without `--enable` (stated by `hermes plugins --help`).
- The root of the repository holds no `package.json` and no Python declaration. The install asks no dependency question (read in the harness code). The journal program and its `package.json` live in `journal/`.
- Hermes keeps a shallow git clone of the repository, with its `.git` folder (read in the harness code).
- `hermes plugins update lawman` pulls the latest changes into that clone (stated by `--help`, `hermes plugins --help`). The pull is `git pull --ff-only`. Hermes stashes local changes in the clone first and puts them back afterwards (read in the harness code).
- A plain shallow clone of a tagged commit carries the tag. A fast-forward pull brings later tags (seen in a terminal, with a plain clone).
- `--enable` asks a running gateway to load the plugin now. When no gateway answers, the install prints `hermes gateway restart` (read in the harness code).

The plugin folder is `plugins/lawman` next to the file that `hermes config path` prints (read in the harness code). No command prints it.

Create the installation directory and change into it. Run every later command from there.

```
mkdir -p "<installation>"
cd "<installation>"
```

- The quotes keep a path with spaces in one word.
- The terminal keeps its working directory between commands (read in the harness code).
- The harness's check function accepts both lines (checked with the harness's check function).

Link `lawman` to the plugin folder.

```
ln -sfn "$(dirname "$(hermes config path)")/plugins/lawman" "<installation>/lawman"
```

- `hermes plugins remove lawman` leaves the old link dangling (read in the harness code). `-f` replaces that link. `-n` stops `ln` from following it (seen in a run, `man ln`).
- The harness's check function accepts the line (checked with the harness's check function).

Check the install in this order.

```
test -f "<installation>/lawman/plugin.json"
git -C "<installation>/lawman" rev-parse HEAD
hermes plugins list
```

- The first line proves that the link reaches the plugin.
- The second line prints the commit that the assembly records as `law_commit`.
- The third line lists `lawman` as enabled.

When a skill loads, Hermes reports the skill's folder in the loaded text as `[Skill directory: …]` (read in the harness code).

Hermes names the skills of a portable plugin `agent-plugin-<plugin>-<digest>:<skill>`. For `lawman` the skill name is `agent-plugin-lawman-492e59eb:<role>` (read in the harness code). The digest depends only on the plugin name. A bare role name does not resolve to a plugin skill (read in the harness code). Use the qualified name in `--skill` and in `-s`. A scheduled session answers the probe's skill line with either the qualified name or the bare role name (seen in scheduled runs). The official skill `typesafe-ai` keeps its bare name.

A disabled plugin registers no skills. A job that names its skill then starts with the notice "Skill(s) not found and skipped". It runs the bare prompt (read in the harness code). Treat the notice as a stop. Enable the plugin with `hermes plugins enable lawman`.

`hermes plugins remove lawman` removes the plugin folder and leaves the link dangling (read in the harness code).

Hermes adds a banner that lists the sibling skills to every plugin skill that it serves (read in the harness code).

The official TypeSafe skill is named `typesafe-ai`. Its page, https://docs.typesafe.ai/agent-skill, gives `npx skills add typesafe-ai/skills --skill typesafe-ai` for agents other than Claude Code, and asks the installer to choose the agent. The page names no Hermes route. `hermes skills install <identifier>` is the harness's own route. Its `--help` says the identifier is a skill identifier or a direct HTTP(S) URL to a `SKILL.md` file. Which identifier works for `typesafe-ai` is not probed.

The skill listing command is `hermes skills list`. It shows `typesafe-ai` by its bare name in the Name column (seen in a run).

## Syncing the law

The sync's steps are in `tick.md#sync-the-law` of `tick.md`. For how a scheduled run executes them, see "Isolation" and "Commands in scheduled runs".

## Running a role once

From an agent session, start a role's job in the background with the tool `cronjob_manage`. Call it with `action` set to `run` and `job_id` set to `"[lawman] <role>"`.

- The result's `job` holds `"execution_mode": "background"` and a `delegation_id` when the run was dispatched. Do not wait or poll (read in the harness code: `tools/cronjob_tools.py`, `_action_run`).
- The outcome arrives later as a new message in that session. It gives `Result: ok` or `Result: FAILED`. It begins "Cron job '[lawman] <role>' (<job id>) finished its manual run." (read in the harness code: `tools/cronjob_tools.py`, `_manual_run_completion`, and `agent/subagents/background.py`, `dispatch_async_delegation`; `agent/completion_notices/rendering.py`, `_format_async_delegation`).
- Background dispatch needs a session that takes a later message and a free slot in the background pool. Otherwise the call runs the job inline and returns when the run ends. An inline result holds no `execution_mode` (read in the harness code: `tools/cronjob_tools.py`, `_try_dispatch_background_run`).

From a terminal, run the job with:

```
hermes cron run "[lawman] <role>"
```

- An agent job does not run in the `hermes cron run` process. The command submits the run to the gateway of the profile and waits. It forces a synchronous call, so it returns when the run ends (read in the harness code: `hermes_cli/cron.py`, `_job_action`; `cron/scheduler_authority.py`, `run_canonical_job`).
- A refused run prints its reason after the `Triggered job:` line, and the command exits 0 (read in the harness code: `hermes_cli/cron.py`, `_job_action`).
- A manual run refuses a paused job, and the refusal reports success with the run not executed. The tool call returns `success` true with `executed` false. The reason sits in `execution_skipped`: "Job is paused/disabled; resume it before running." (read in the harness code: `cron/jobs.py`, `claim_job_for_fire`, and `tools/cronjob_tools.py`, `_claim_for_manual_run`). Resume the job first, with the form under "Paused jobs".
- The run is recorded like a scheduled one. `hermes cron runs <id>` lists it, and its output lands in the output directory named under Scheduling.
- A killed run leaves a `running` attempt behind. Hermes marks it `unknown` at the next manual run or the next scheduler start. The journal's tick stays open. The journal's `tick-hung` alarm reports it when a later tick of the role starts. The tick id is the number in the `tick-hung` alarm. The operator removes the run's worktree as item 1 of the `tick.md#end-the-tick` section of `tick.md` says. Then the operator ends the tick with `bin/journal tick end <tick id> --outcome stopped-run-killed`. Send one line on stdin that names the cause and any failed remove.
- The job's `--workdir` is the session's project. Hermes loads project files such as `AGENTS.md` from it. Those are the installation's files. They are never a precinct's files.

`hermes chat --oneshot -q "<tick prompt>" -s <skill name>` also runs a role, from the installation directory. Hermes does not record such a run. Use it only while developing a skill.

## Commands in scheduled runs

A scheduled run has no one to approve a command. The harness refuses two kinds of command: one it flags as dangerous, and one that writes to a remote repository. The settings `approvals.cron_mode` and `command_allowlist` decide, and their defaults refuse (read in the harness code: `approval/gate.py`, `_unattended_deny`). The refused command does not run. Its terminal call comes back as a `tool` message whose content is `{"output": "", "exit_code": -1, "error": "BLOCKED: …", "status": "blocked"}` (read in the harness code: `tools/terminal_tool.py`, `_error_json`). A dangerous command gives `BLOCKED: Command flagged as dangerous (<reason>) …` (seen in a scheduled run). Lawman leaves that message unchanged.

Refused, seen in scheduled runs:

- a shell started with `-c`, with or without other flags: `bash -c`, `bash -o pipefail -c`;
- an interpreter started with `-c`: `python3 -c`;
- a recursive delete: `rm -rf`;
- a delete run by `find`: `find … -exec rm` and `find … -delete`;
- a forced branch delete: `git branch -D`. The check names it "git branch force delete";
- the tool `execute_code`, which runs local Python and is blocked because no user is present (seen in a job's run);
- a redirect whose target is a system path, such as a path under `/etc/`, or on macOS under `/private/tmp/`, `/private/var/`, `/private/etc/` or `/private/home/`. The temporary folders of macOS lie there. The check reports the first rule that matches (read in the harness code: `approval/detection/patterns.py`, `detect_dangerous_command`). A path without quotes after `>` matches the rule over `_SYSTEM_CONFIG_PATH`. That rule names the refusal "overwrite system config" (seen in a scheduled run, read in the harness code: `approval/detection/patterns.py`, `_SYSTEM_CONFIG_PATH`). The rule over `_SENSITIVE_WRITE_TARGET` also takes a path in quotes. It names the refusal "overwrite system file via redirection" (read in the harness code: `approval/detection/patterns.py`, `_SENSITIVE_WRITE_TARGET`).

A command that writes to a remote repository is refused the same way:

- The text starts `BLOCKED: Command writes to a remote repository (<keys>) but cron jobs run without a user present to approve it. Do not retry it by another route; …`. It names each rule key the command meets, joined by `; ` (seen in scheduled runs; read in the harness code: `approval/gate.py`, `_unattended_deny`).
- A push to any other branch runs (read in the harness code: `approval/detection/remote_vcs.py`, `REMOTE_WRITE_PATTERNS`).

A role removes a folder without a recursive delete. The forms below passed the harness's check function as a role sends them.

- A worktree of the clone: `git -C precincts/<p> worktree remove --force <tree>`. `<tree>` is the absolute path of the worktree: for a role, the path on the `tree=` line.
- The folder of step 3 of `tick.md#sync-the-law-with-an-older-journal` after a stop: `rm` of each file the folder holds, then `rmdir` of the folder. A plain `rm` of a file and `rmdir` passed, seen in scheduled runs.

Refused, checked with the harness's check function and not seen in a scheduled run:

- other shells started with `-c`: `sh -c`, `zsh -c`;
- an interpreter started with `-e`: `node -e`, `bun -e`;
- a heredoc fed to a shell or an interpreter: `bash <<`;
- other recursive deletes: `rm -r`, `rm --recursive`.

Accepted, seen in scheduled runs: a plain pipe and a subshell `( ... )` around the command that sends the TypeSafe request. The pipe passed when a role repeated a refused command without the wrapper.

Accepted, checked with the harness's check function: `&&`, `;`, a redirect outside the system paths, `$(...)`, `<(...)`, `VAR=x cmd`, and a loop. A quoted heredoc fed to an ordinary command also passed the check.

Accepted, checked with the harness's check function: a pipe into `jq` with a quoted filter and a pipe into `sed -E` with a quoted script. Such a pipeline inside `(set -o pipefail; …)` also passed the check.

A chat started with `hermes chat -q` from a command line, with no terminal, refused a redirect into a file named `config.yaml` (seen in such a chat, not in a scheduled run). In it `gh attestation verify` printed nothing on success: exit 0 with no output is success (seen in such a chat).

A step that needs `set -o pipefail` writes `(set -o pipefail; <pipeline>)`.

## Sending to the catalog

A role sends what `bin/journal catalog request` printed with one of two fixed forms. The Send section of the exhibits file holds the rules. This section holds the forms.

Form 1 posts one part of the list. It takes the body that `catalog request --kind batch` printed on standard input.

```
curl -s -w '\n%{http_code}' -H 'Content-Type: application/json' --data-binary @- "https://api.osv.dev/v1/querybatch"
```

Form 2 reads one record. `<identifier>` is the identifier that `catalog request --kind record` printed, and no other value.

```
curl -s -w '\n%{http_code}' "https://api.osv.dev/v1/vulns/<identifier>"
```

- Both addresses are read from the catalog's documentation. The documentation's sample posts a batch body to the first address with `-d @-`. The record page gives the second as the address pattern and says that the identifier is case-sensitive.
- `--data-binary @-` reads the body from standard input and posts it unchanged (stated by `man curl`).
- `-w '\n%{http_code}'` prints the HTTP status on its own last line after the reply (stated by `man curl`). When no reply came, it prints `000` and `curl` exits 7 (seen in a terminal).
- `-s` hides the progress meter and the error text. There is no `--fail`, so a refused request still prints its status.
- The forms set no timeout and no retry. A role runs each form once per printed request.
- No value from the tree, a lead or a reply reaches a command line. Form 1 has no variable value. Form 2 has only the identifier that the journal printed.

The whole pipeline for a batch runs in one command: the journal prints the body, the form sends it, the journal reads the reply. The first part takes the list on standard input through the quoted heredoc of the working rules in `tick.md`, with its delimiter.

```
bin/journal catalog request --kind batch --tick <tick id> --precinct <precinct> <<'<delimiter>' | curl -s -w '\n%{http_code}' -H 'Content-Type: application/json' --data-binary @- "https://api.osv.dev/v1/querybatch" | bin/journal catalog answer --kind batch --tick <tick id>
<the list>
<delimiter>
```

- A later part leaves out `--precinct` and the heredoc.
- When the request fails, it prints no body and the answer fails with its own message. The request's message is the one to report.

A record read takes two commands. The first prints the identifier. The second sends form 2 and hands the reply to the journal.

```
bin/journal catalog request --kind record <<'<delimiter>'
<the Source line of the lead>
<delimiter>
```

```
curl -s -w '\n%{http_code}' "https://api.osv.dev/v1/vulns/<identifier>" | bin/journal catalog answer --kind record --id <identifier>
```

- The forms use only what "Commands in scheduled runs" lists as accepted. They are a plain pipe, a quoted heredoc fed to an ordinary command and quoted arguments. They start no shell or interpreter with `-c` or `-e`, and feed no heredoc to a shell or an interpreter.
- The harness's check function accepts form 1, form 2 and the batch pipeline for the first and a later part. It also accepts the record request and the record read, each in the exact form a role sends (checked with the harness's check function). The floor check of the same function passes them too. That check holds the unconditional blocks that run before any mode (read in the harness code: `approval/gate.py`, `_floor_block`). None of these was seen in a scheduled run.

## Sending to license sources

Two things bound the command that reads a source.

- The time limit of a command. On Hermes the default is 180 seconds and the cap of a call in the foreground is 600 seconds. (read in the harness code) A reading command without `timeout` lives 180 seconds. The patrol starts no new request to a row once that limit has passed.
- The forms of a command. A scheduled run refuses some forms, as "Commands in scheduled runs" lists. The command that reads a source uses only the forms that section accepts. It starts no shell or interpreter with `-c` or `-e`.

## Calling an expert

A role calls an expert only in this form. The expert runs as the profile configures it. The content of local files that influences the expert is the user's responsibility.

1. Start a separate session with `hermes chat`. (read in the harness code, seen in a run)
2. Pass `-Q`, so the session prints only the final answer to standard output. (read in the harness code, stated by `--help`, seen in a run)
3. Pass `--query-file -`, and send the task on standard input through the quoted heredoc of the working rules. The task never becomes an argument. (read in the harness code, stated by `--help`, seen in a run)
4. Pass `--ignore-rules`, so the session loads no context file, memory or persona from the working directory. (read in the harness code, stated by `--help`)
5. Pass no `-t`, so the session keeps the tools that the profile configures. (read in the harness code, stated by `--help`, seen in a run)
6. Pipe standard output straight into `bin/journal clean`, and read only what it prints.
7. Send standard error of the `hermes` command to the null device. The role never reads it. (seen in a run: a forced error left no text in the output)
8. Run the pipeline in a subshell under `pipefail`. A non-zero status of any part is a failed read. (seen in a run: a forced error gave status 2)
9. Ask the terminal call for the longest time limit the harness allows, with its argument `timeout` set to 600. On Hermes the default is 180 seconds and the cap is 600 seconds. (read in the harness code, seen in a run)
10. A run that ends inside the limit, with status 0 in every part, passes. A run that the limit cuts is a failed read. (seen in a run: a call cut at its limit returned status 124)

The whole call runs in one command. The heredoc carries the expert's preamble from the exhibits file, then the task, with the delimiter of the working rules.

```
(set -o pipefail; hermes chat -Q --query-file - --ignore-rules 2>/dev/null <<'<delimiter>' | bin/journal clean
<the preamble, then the task>
<delimiter>
)
```

- The block uses only forms that "Commands in scheduled runs" lists as accepted. They are a subshell, `set -o pipefail`, a redirect, a plain pipe and a quoted heredoc fed to an ordinary command. (checked with the harness's check function, seen in scheduled runs)

## Scheduling

Create one job per role:

```
hermes cron create "<cron expression>" "<tick prompt>" \
  --name "[lawman] <role>" --skill <skill name> --workdir "<installation>" \
  --script lawman-<role>.sh --model <model> --deliver <platform>
```

- `--workdir` is required and absolute. It is also the terminal's working directory.
- `--script` names the role's entry file by its file name inside the scripts folder. "Role entry" says what the file holds and where it lives. The file must exist before the create (read in the harness code).
- Each job starts a fresh agent session.
- `--skill` repeats on create to attach several skills (stated by `hermes cron create --help`, not probed).
- The optional flags `--provider`, `--reasoning-effort`, `--paused` (stated by `hermes cron create --help`). The flag `--monitor-script` also exists. A new job never gets it: it makes the monitor mode of "Role entry".
- The harness's check function accepts the create line (checked with the harness's check function). Not seen in a scheduled run.

Schedule forms:

- A five-field cron expression, such as `0 * * * *`, recurs until removed.
- A bare duration such as `2m` recurs. It means every 2 minutes, not once in 2 minutes.
- A one-shot job needs `--repeat 1` on this harness (seen in a run). The docs show repeat only as the `repeat` tool parameter and do not state a CLI flag. The docs also list `in 30m` as a one-shot form.

Manage jobs with these commands:

| Action   | Command                                |
| :------- | :------------------------------------- |
| List     | `hermes cron list`                     |
| Pause    | `hermes cron pause "[lawman] <role>"`  |
| Resume   | `hermes cron resume "[lawman] <role>"` |
| Remove   | `hermes cron remove "[lawman] <role>"` |
| Attempts | `hermes cron runs <id>`                |
| Run now  | `hermes cron run "[lawman] <role>"`    |
| Edit     | `hermes cron edit <job id>`            |

`pause`, `resume`, `run` and `remove` take a job id or a name. The id wins over a name. A name matches without regard to case. A name that two jobs share is refused, and the id is then needed (read in the harness code: `cron/jobs.py`, `resolve_job_ref`). The probe confirmed that `list` shows the developer's other jobs too. Touch only the jobs named after Lawman roles.

`hermes cron list` prints the name of each job and a `Workdir:` line for each job that has a working directory (read in the harness code). It hides disabled and finished jobs without `--all` (stated by `--help`, `hermes cron list --help`). It shows paused jobs (read in the harness code). A role's job name starts with `[lawman] `.

Run output is kept in `~/.hermes/cron/output/<id>/`. Each run has a Markdown file with the prompt and the answer.

### Editing a job

`hermes cron edit <job id>` changes one job. `--schedule` changes its schedule. `--add-skill` appends a skill without replacing the list. An empty string clears `--model`, `--provider`, `--reasoning-effort`, `--script` and `--monitor-script` (stated by `hermes cron edit --help`). `hermes cron list` prints no model. The job store is `~/.hermes/cron/jobs.json`. The fields `model`, `provider` and `reasoning_effort` of each job hold its model, provider and effort (read in the harness code: `cron/jobs.py`, its docstring and its job fields; seen in a run). Read only those three fields of each job. Change a job only with `hermes cron edit`.

A job shows its entry mode in the list (read in the harness code). A job in script mode prints a `Script:` line. A job in monitor mode prints a `Monitor:` line. A job with neither line has no entry file.

Translate a job from monitor mode to script mode, or give a job with no entry file its entry, with one call:

```
hermes cron edit <job id> --script lawman-<role>.sh --monitor-script ''
```

- The call sets the entry file and clears the monitor in one update. The harness checks the rules of the modes on the merged record before it writes (read in the harness code).
- The file must exist in the scripts folder, or the call is refused with "Script file not found". The job then stays as it was (read in the harness code: `cron/job_args.py`, `_validate_cron_script_path`, called from `tools/cronjob_tools.py`, `_update_script_fields`).
- A paused job stays paused. Skills, model, provider and delivery stay (read in the harness code: each field is updated by itself).
- Both flags go in one call. A job that keeps its monitor runs the monitor check first. The check can end the run before the script runs (read in the harness code).
- The harness's check function accepts the line (checked with the harness's check function). Not seen in a scheduled run.
- A refusal prints `Failed to update job:` and the reason. The job then still runs in one of its two modes (read in the harness code).

### Schedule forms and time zone

Five-field cron with weekdays and days of the month (stated by the docs). Read the time zone with `hermes config get timezone` (seen in a terminal). The variable `HERMES_TIMEZONE` overrides it. Schedules match that zone's wall clock. When neither the variable nor the config sets a zone, the machine's zone applies (read in the harness code).

### Models

Read the current model with `hermes config get model --json` (stated by the docs). Read the cron defaults with `hermes config get cron.model` and `hermes config get cron.model_provider`. An empty line means unset (seen in a terminal). No command lists models. `hermes model` needs a terminal and writes the default (read in the harness code). The harness stores a name unchecked, in the provider's own form. The provider is a separate flag. At fire time the job's model wins, then `cron.model`, then the main model (read in the harness code). A job with its own model leaves the fallback chain (stated by the docs). `hermes cron create --help` lists the effort levels (stated by `--help`).

### Paused jobs

`--paused` on create. Resume a paused job with:

```
hermes cron resume "[lawman] <role>"
```

A job created paused has no stored slot, so `resume` sets its next future slot. A job paused after it ran keeps its passed slot. The default catch-up setting then starts it once at once (read in the harness code).

### Role entry

This section describes the role entry. The assembly reads it by the name `Role entry`.

The role entry is a file that runs `bin/journal wake --role <role>` before the session. Every role has one, the duty desk included. The duty desk always has work, so its output is never empty (read in the journal code).

A job runs the file in one of two modes, and one file serves both. `--script <file>` puts its output into the prompt. `--monitor-script <file>` compares its output with the last run. `hermes cron create` and `hermes cron edit` take both, and one job may hold both (read in the harness code).

- The assembly creates every job in script mode, with the form under "Scheduling". A job that was created in monitor mode stays in it until the assembly translates it with the form under "Editing a job".
- The file sits in the `scripts` folder next to the file that `hermes config path` prints. Each profile has its own folder. An absolute path is refused at create. At run the path must lie inside that folder (seen in a terminal, read in the harness code).
- The extension picks the interpreter: `.sh` and `.bash` run with `bash`, other files with Python. The interpreter line is ignored. The working folder is the job's `--workdir`, or else the folder of the file (read in the harness code).
- Without work the journal prints nothing. In script mode an empty output skips the model and the delivery. In monitor mode an unchanged output skips the session (read in the harness code).
- With work the journal prints the first part of the role's input. Its first line carries the check time. The output changes at every check. Monitor mode never skips a role with an order (read in the journal code).
- Script mode cuts nothing. It puts the output into the prompt inside a block of three backticks, unescaped. Every line of the law in the input starts with `| `. No line of the law closes the block (read in the harness code, read in the journal code).
- Monitor mode shows at most 8000 characters of the output, from its start, and at most 4000 characters of the change. A change adds the new output to the role's prompt. The first run and any change start the session, a change to an empty output included. The session then starts once more when the work ends (read in the harness code).
- If a job holds both modes, the monitor check runs first. The check can end the run before the script runs (read in the harness code).
- On success the standard error of the file is dropped. A non-zero exit, a timeout or a failed start gives the session a "Script Error" block, and the model runs (read in the harness code). The fallback is the role's: it runs the entry itself as its first call.
- A script may run 3600 seconds by default. The variable `HERMES_CRON_SCRIPT_TIMEOUT` and the key `cron.script_timeout_seconds` change the limit. The entry reads only local files (read in the harness code).
- The output of a script passes Hermes's secret masking before it reaches the prompt. The masking covers tokens with known prefixes, `KEY=value` pairs with secret-like names, JSON and YAML fields, and authorization headers. It also covers private keys, passwords in connection strings, JWTs and phone numbers. A failed masking replaces the whole output with `[REDACTED - redaction failed]`, which carries no first line of the input (read in the harness code). Whether the masking changes a line of the law: not checked.
- The masking also runs on what a role reads and writes in its session. It covers the output of `terminal` and of `read_file`, and the model's own reply as the harness stores it in the history. The model reads that history back on its next turn. The arguments of a tool call stay unmasked on purpose (read in the harness code: `tools/terminal_tool_result.py`, `agent/redact.py`, `tools/file_tools.py`, `agent/chat_completion_helpers.py`). The setting `security.redact_secrets` is on by default (stated by the docs, `website/docs/user-guide/configuration.md` of the harness repository).
- A `password=` is masked to `password=***` when the same line holds a companion key such as `username=` (read in the harness code: `agent/redact_connstr.py`; checked by running the harness's masking function on such a line). A `password=` alone on a line stays whole (checked the same way). So a host-notes record that holds `username=` and `password=` on one line reaches a role with `password=***`. The journal prints the record whole (read in the journal code: `journal/src/role-entry.ts`).
- The assembled prompt, with the skills and the script output, passes a scan for injection phrases, and a match cancels the run. That prompt passes the looser scan, `_scan_cron_skill_assembled`, when it holds skills or injected data such as script output. A prompt with neither passes the strict scan of the create line (read in the harness code: `cron/scheduler_prompt.py`, `_scan_assembled_cron_prompt`; `cron/prompt_scan.py`). The journal's tests check that the local part of no role's input matches them.
- The script gets no job identity, no `GH_TOKEN`, no `GITHUB_TOKEN` and no keys of the model providers. The entry runs no command, so it needs none of them (read in the harness code).
- A manual run with `hermes cron run` runs the file too (read in the harness code).

The check function refuses a heredoc that writes a `.sh` file. It accepts `printf` with a redirect (checked with the harness's check function). Not seen in a scheduled run.

**The size of a part.** The terminal tool returns at most 50 000 characters of a command's output. The notice of a cut adds to the output and does not count toward the limit. The key `tool_output.max_bytes` sets it. A longer output keeps 40 % from the start and 60 % from the end. A line `[OUTPUT TRUNCATED …]` sits between them (read in the harness code). The entry that a role runs itself and the start of the tick come through the terminal. So the safe size of a part is 49 000, which leaves room for the first and the last line of each part:

```
input_chars: 49000
```

The results of one turn add up to at most 200 000 characters. Hermes replaces the largest results with a preview and a path (read in the harness code). So take one part per call.

The form of a role's entry file. Replace the placeholders:

```
mkdir -p "<scripts directory>"
printf '%s\n' '#!/bin/bash' 'exec bin/journal wake --role <role>' > "<scripts directory>/lawman-<role>.sh"
(cd "<installation>" && bash "<scripts directory>/lawman-<role>.sh")
```

### Order and overlap

Same-minute jobs run in parallel. A job still running skips its next slot. The CLI has no chaining, so order comes from the clock (read in the harness code).

### Catch-up

`cron.catch_up_missed` is `true` by default. After an outage the scheduler runs a missed job once, not once per missed slot. With `false`, a late job skips to its next slot.

### Silence

A session with nothing to deliver answers `[SILENT]` alone. Hermes then saves the output locally and delivers nothing. A failed run always delivers.

Hermes suppresses delivery when `[SILENT]` is the whole response, or its own first line or last line, trimmed and ignoring case. A token inside a sentence is delivered (read in the harness code).

Hermes already injects the explanation of `[SILENT]`, of delivery, and of the ban on creating cron jobs into every cron prompt (seen in scheduled runs). That text says never to combine `[SILENT]` with content (read in the harness code). The skills answer the token alone. Skills do not repeat the explanation.

### Delivery targets

`--deliver` takes:

- a platform name, such as `telegram`, `discord`, `slack`, `signal`, `matrix` or `email`, with an optional `:chat_id` or `:thread_id` suffix;
- `local`, which only writes `~/.hermes/cron/output/` and is the CLI default;
- `origin`, the chat that created the job, which is the default on messaging platforms;
- `all`, every connected home channel;
- a comma-separated list, such as `origin,all`.

A role cannot see whether a message arrived. This page names no way to learn which messengers are connected. The assembly labels such a route as not checked.

### Settings for scheduled commands

The six rule keys of the refusal of a remote write, each exact, with the forms it catches (read in the harness code: `approval/detection/remote_vcs.py`, `REMOTE_WRITE_PATTERNS`; stated by the docs, `website/docs/user-guide/security.md` of the harness repository, "Remote repository writes with nobody present"):

- `gh pr merge (merges a pull request)`: `gh pr merge`;
- `gh release create/delete`: `gh release create` and `gh release delete`;
- `gh release edit (changes a published release)`: `gh release edit`;
- `gh api write (POST/PUT/PATCH/DELETE or GraphQL mutation)`: `gh api` with `-X` or `--method` POST, PUT, PATCH or DELETE; `gh api graphql` with a `mutation`; `gh api` with `-f`, `-F`, `--field`, `--raw-field` or `--input` on another endpoint, unless the method is GET or HEAD;
- `git push to main/master (default branch)`: a refspec that names `main` or `master`. The check reads the name, not the repository's default branch;
- `git push --all/--mirror (includes the default branch)`: `--all`, `--mirror` or `--branches`.

A comment sent with `gh api …/issues/<n>/comments -F body=@<file>` met the `gh api write` key (seen in scheduled runs).

Two settings lift the refusals of "Commands in scheduled runs". Both hold for every scheduled job of the profile. No setting holds for one job (read in the harness code: `cron/scheduler.py`, `_CronRunScope`, which marks every job run as cron; `approval/gate.py`, `_unattended_deny`, which reads only the command and the mode).

- Narrow: an entry of `command_allowlist` equal to a rule key lifts that key only. The harness matches the exact string (read in the harness code: `approval/gate.py`, `_is_permanently_approved`, `_approval_scope`). A role's write meets the key of its form, such as the `gh api write` key for a comment sent with `gh api … -F`.
- Wide: `approvals.cron_mode: approve` lifts both refusals, the dangerous forms included (read in the harness code: `approval/gate.py`, `_unattended_deny`). It also lets a scheduled run use the tool `execute_code` (read in the harness code: `approval/gate.py`, `check_execute_code_guard`). It never lifts the floor checks: hardline blocks, deleting the harness runtime, `sudo -S` with a password and `approvals.deny` rules (read in the harness code: `approval/gate.py`, `_floor_block`). It never lifts a command too complex to scan (read in the harness code: `approval/gate.py`, `_scan_incomplete_block`).
- Read the settings with `hermes config get approvals.cron_mode` and `hermes config get command_allowlist --json`. The read uses the merged config, so a key the user never set prints its default, `deny` and `[]` (read in the harness code: `hermes_cli/config.py`, `get_config_value`, `load_config`; `hermes_cli/config_defaults.py`). A mode of `approve`, `off`, `allow` or `yes` lifts, and any other value refuses (read in the harness code: `approval/context.py`, `_binary_approval_mode`).
- Write the wide setting with `hermes config set approvals.cron_mode approve`.
- No command adds one entry to a list. `hermes config set command_allowlist '<list>'` replaces the whole list (read in the harness code: `hermes_cli/config.py`, `_coerce_config_set_value`). So the write carries every entry read before plus the key, as one JSON array, and a second read confirms the value.
- The harness flags an agent's `hermes config set` of an `approvals` key or of `command_allowlist` as dangerous, so in a chat it may ask the user to confirm (read in the harness code: `approval/detection/patterns.py`, the pattern "hermes config set approval settings").

### One-off run

A one-off run is a job that is created, run once, read and removed, in this order.

1. Create the job. The create line prints `Created job: <job id>`. Keep the id.
2. Run it with `hermes cron run <job id>`. The command prints `Triggered job:`, and then an outcome line: `Ran now: succeeded.`, `Ran now: failed.` or the reason the run did not start. It exits 1 when the run failed (read in the harness code: `hermes_cli/cron.py`, `_job_action`, `_run_outcome`).
3. Read the result. "Proof of a command" and "Check of the delivery" say where.
4. Remove the job with `hermes cron remove <job id>`. A finished one-shot job stays in the list as a finished record until the harness prunes it (read in the harness code: `cron/jobs.py`, `_advance_after_run`). So remove it on every outcome, a failed run and a refused run included.

Rules for every one-off job:

- The name never starts with `[lawman] `. The assembly finds the installation by the first job with that prefix.
- The schedule `in 24h` is a one-shot form that fires once, a day after the create (read in the harness code: `cron/jobs.py`, `parse_schedule`). The job is meant to run by the `run` call before that. `--repeat 1` makes the single run explicit.
- The job runs a model, so each run is paid. With no `--model` the job follows `cron.model`, then the main model (stated by `hermes cron create --help`).
- At create, the prompt passes the strict scan (read in the harness code: `tools/cronjob_tools.py`, `_scan_cron_prompt` from `cron/prompt_scan.py`). At run time the assembled prompt passes a looser scan when it holds skills or injected data, and the strict scan when it holds neither (read in the harness code: `cron/scheduler_prompt.py`, `_scan_assembled_cron_prompt`). The prompts below match none of the patterns of the strict scan.
- A paused job is refused by `run`. Do not create a one-off job paused.

#### Proof of a command

The environment of a tick is the terminal of a scheduled agent session. A one-off job reaches it the same way a scheduled job does.

- An agent job does not run in the process of the `hermes cron run` command. The command submits the run to the gateway of the profile and waits for it to end. The gateway starts if none runs. The scheduled run takes the same path inside the gateway. Both open a session with the platform `cron`. Its folder is the job's `--workdir` (read in the harness code: `cron/scheduler.py`, `run_job`; `cron/scheduler_authority.py`, `run_canonical_job`; `gateway/session_cron.py`, `_create`).
- The terminal of that session builds its environment with the function of the terminal tool. That function completes `PATH` with the standard binary directories. The environment of a job's script comes from another function and gets no such completion. So a script, a `--no-agent` job included, does not reach the environment of a tick (read in the harness code: `terminal_backends/local.py`, `_make_run_env`, `_sanitize_subprocess_env`).
- The terminal command of that session passes the approval check of the cron context. The setting `approvals.cron_mode` decides, and the default refuses what the check flags as dangerous or as a write to a remote repository ("Commands in scheduled runs") (read in the harness code: `approval/gate.py`, `_unattended_contexts`).

What runs in it is one terminal command, or a few, that the prompt gives word for word. Each command runs the journal on the throwaway database and writes no output file of its own. The harness keeps the output of each terminal call in the run's session, so the model passes nothing on and paraphrases nothing. The assembly reads that record.

```
hermes cron create "in 24h" "<proof prompt>" \
  --name "lawman-proof-<n>" --workdir "<installation>" --deliver local --repeat 1
```

`<n>` is the number of the proof job in the pass, in three digits from `001`, so no name of the pass contains another.

The proof prompt gives the command and the answer. Replace the placeholders. `<base>` is the folder of the throwaway database. One line stands for each command.

```
Run this command once in the terminal, exactly as written, and answer [SILENT] alone: LAWMAN_DB='<base>/journal.sqlite' bin/journal <journal command>
```

Read the result after the run, with the job's name:

```
hermes sessions export --title "lawman-proof-<n>" --after <time before the run> --format jsonl --redact -
```

- `--title` matches a part of the title, and the title of the run's session holds the job's name (see "Run records"). The filter matches one session when no proof name of the pass contains another. The record must also be read before the next proof job is created. `<time before the run>` takes the forms that "Run records" gives.
- Take the `tool` message whose `tool_call_id` equals the `id` of the `terminal` call that holds the command. Its content is a JSON object. `output` is what the journal printed, with the surrounding whitespace trimmed. `exit_code` is its exit code (seen in a scheduled run; read in the harness code: `tools/terminal_tool_result.py`, `output.strip()`). "Prove a command" in `references/commands.md` of the assembly judges that output.
- A refused command comes back in the shape that "Commands in scheduled runs" gives. No `terminal` call with the command means that the model did not run it. Both are no proof in the environment of a tick.
- `--deliver local` keeps the output in the harness's output folder and sends nothing to a chat.
- `LAWMAN_DB` points the journal at the throwaway database, and the journal finds the commands beside it. The session's folder is the installation, so `bin/journal` resolves as in a tick.
- The answer `[SILENT]` alone is the harness's silence form (see "Silence"). A model that answers otherwise changes nothing in the record of the terminal call.
- The form holds no redirect into a file: the check refuses a redirect whose target is a system path (see "Commands in scheduled runs").
- Each of these lines passed the harness's check function as a role would send it. They are the create line, the create line with the proof prompt filled in, and the export line. The terminal command with a `run` or a `run-installation` form and a `LAWMAN_DB` under a temporary folder passed too (checked with the harness's check function). The proof prompt passes the strict scan of cron prompts (read in the harness code: `cron/prompt_scan.py`, `_scan_cron_prompt`).

Run the job and remove it as the sequence above says.

#### Check of the delivery

The jobs take no skill and no `--workdir`, so no project file reaches the session. `<platform>` is the route the user chose (see "Delivery targets").

The alarm branch:

```
hermes cron create "in 24h" "Answer with exactly this line and nothing else: ALARM delivery-check This is a delivery check, not an alarm." \
  --name "lawman-delivery-alarm" --deliver <platform> --repeat 1
```

The quiet branch:

```
hermes cron create "in 24h" "Answer with exactly the text [SILENT] and nothing else." \
  --name "lawman-delivery-quiet" --deliver <platform> --repeat 1
```

- Run each job with `hermes cron run <job id>`. A manual run delivers by the job's own target (read in the harness code: `tools/cronjob_tools.py`, `_manual_run_delivery_note`).
- The harness reports a delivery it could not make. `hermes cron list --all` prints a `Last run:` line for the job. A delivery that failed reads `ran, but the result was not delivered` with the reason (read in the harness code: `hermes_cli/cron.py`, `_last_run_display`). Arrival is not visible to a role or to the assembly. The user confirms it (see "Delivery targets").
- The harness's check function accepts all four lines: the two create lines, `hermes cron run <job id>` and `hermes cron remove <job id>` (checked with the harness's check function). None of these was seen in a scheduled run.

### Run records

A scheduled run leaves two records. The output file named above holds the prompt and the final answer. The session store holds every turn. Read the session store only with the harness's own commands. Never open its file.

Stated by `hermes sessions export --help`:

- `hermes sessions export --session-id <id> --format jsonl --redact -` prints one session as one JSON object on standard output and writes no file. A JSONL export needs the `-`. `--redact` removes secrets from the content.
- A filter lists the matching sessions with `--dry-run -` and exports nothing. The filters in use are `--source cron`, `--title <text>` (the title contains the text), `--after <time>` and `--before <time>`. A time is a duration ago or an ISO timestamp.
- A filtered export includes pinned and archived sessions.

Read in the harness code:

- The terminal tool appends the standard binary directories and the user's local binary directory to `PATH`.

Seen in a scheduled run, and read in the harness code (`gateway/session_cron.py`, `_create`, which calls `local_session_id` in `persistence/authority/bindings.py`; `cron/scheduler.py`, the session title):

- The id of a scheduled session is a hash with the prefix `local-`. Its title is the job name, cut at 60 characters, and the time, so a role's session title holds `[lawman] <role>`.
- A refused command comes back in the shape that "Commands in scheduled runs" gives.

Seen when the commands ran in a terminal, read only:

- A timestamp that ends in `Z` is read as UTC. The dry-run prints it in local time.
- `hermes sessions list` shows the recent sessions only.
- The session starts a few seconds before the journal's `tick start`.
- The object holds the model, the cost, the working directory and the stored system prompt next to `messages`. A page filters it with `jq` and prints the messages only.
- A message holds `role`, `content`, `reasoning`, `tool_name` and `tool_calls`. A call holds `function.name` and `function.arguments`, a string.
- Home paths occur in message content. A page replaces them with `sed -E`.
- A window whose `--after` is not earlier than `--before` prints `Error: Empty start-time window` and exits with code 0. A window that holds no session prints `Would export 0 session(s)` and exits with code 0. An unknown `--session-id` prints `No session` and exits with code 1.
- A pipeline exits with the code of its last command. A failed `hermes` before `sed` gives code 0 and no data. Under `set -o pipefail` the same pipeline exits with a code other than 0.

`gh` and `jq` are on the `PATH` of a scheduled session (seen in a job's run). Not established: whether it finds `hermes`, and whether the terminal of a scheduled session sees the session id. The journal stores no session id. A tick is matched to its session by the role and a time window.

Checked with the harness's check function: the export commands pass as written.

### Handing a reading

The means of the act "hand a reading to another context" is the `delegate_task` tool (read in the harness code).

- One call carries up to the configured number of tasks and runs them in parallel (read in the harness code).
- A child cannot delegate further (read in the harness code).
- In a scheduled run the call is synchronous. Its result returns inside the job's turn (seen in a scheduled run).
- The child gets only the goal and the context text, and it has a terminal (read in the harness code; seen in a scheduled run).
- Only the child's final summary returns, and the harness caps its length (read in the harness code).
- A summary over the cap returns as its head and its tail, with a footer. The footer marks it as truncated and names the file that keeps the whole summary (read in the harness code). When the answer carries that footer, read that file whole, as the Acts table of the law says.
- The child's own session is stored with the source `subagent`. `hermes sessions export --session-id <id>` reads it (seen in a run).
- For a session record, pass the session id, not the record. The child exports the record in the form that "Run records" gives.

## Isolation

The working directory of every job is the installation. It is never a precinct clone.

File and terminal tools also start there. A directory change outside a subshell stays for the session's later commands, and a precinct's files then become the session's project (seen in scheduled runs). A subshell's change does not stay (read in the harness code: `tools/terminal_tool.py`, `get_session_cwd`).

The working directory keeps a precinct's files out of the session. It does not keep out what the harness adds from its own home and settings. The items below reach the scheduled session of every role.

- The persona file of the harness home takes the first slot of the system prompt. The scheduler loads it for every job (read in the harness code: `cron/scheduler.py`, `load_soul_identity=True`, and `agent/system_prompt.py`, `_identity_parts`). Every recorded system prompt of a scheduled session began with the text of that file (seen in scheduled runs). The code of `cron/` has no switch that drops it. `--ignore-rules` exists for `hermes chat`, and `cron/` does not use it (read in the harness code: `hermes_cli/cli_init_mixin.py`).
- The built-in memory blocks `MEMORY` and `USER PROFILE` enter the system prompt when the profile enables them (read in the harness code: `agent/system_prompt.py`, `_memory_parts`). The scheduler passes `skip_memory=False` (read in the harness code: `cron/scheduler.py`). The scheduler's own guide says that cron sessions skip memory (read in the harness code: `cron/AGENTS.md`). The code decides.
- A memory provider of the profile adds the tool `fact_store` and a block `<memory-context>` of stored facts at the end of the first message. The block holds the facts that fit that message (seen in scheduled runs). The store belongs to the profile, not to a role (stated by the docs, https://hermes-agent.nousresearch.com/docs/user-guide/features/memory-providers; not verified). Roles wrote to it with `fact_store add`, and the call answered `added` (seen in scheduled runs). The write gate `write_approval` is enforced by the `memory` and `skill_manage` tools (read in the harness code: `tools/write_approval.py`). A `fact_store add` passed while the gate was on (seen in scheduled runs). A fact that one role recorded then appeared in the first message of other roles' sessions (seen in scheduled runs). This record reaches roles outside the journal.
- The job holds the tools of the harness, among them `terminal`, `read_file`, `write_file`, `patch`, `search_files`, `browser_exec`, `delegate_task`, `execute_code`, `fact_store`, `memory` and `skill_manage` (seen in scheduled runs). `hermes cron create` and `hermes cron edit` have no flag for a tool set (stated by `--help`, `hermes cron create --help` and `hermes cron edit --help`). A job holds the field `enabled_toolsets`. The agent tool `cronjob` sets it on create and on update. The field restricts the job's agent (read in the harness code: `tools/cronjob_tools.py` and `cron/scheduler.py`). The tool `cronjob` is closed only inside scheduled sessions (read in the harness code: `cron/scheduler.py`). The create line under "Scheduling" sets no tool set, and the job file shows the field empty (seen in the job file). Whether the field limits a Lawman job is (not verified).
- Two per-job states exist. `--continuity` injects the job's previous output into its next run. `hermes cron notepad` reads and writes a durable notepad of the job (stated by `--help`, `hermes cron create --help` and `hermes cron --help`). The create line sets neither.

Hermes has no equivalent of a "bare" mode that suits a Lawman session. The docs for `hermes chat` list `--ignore-rules`, `--ignore-user-config` and `--safe-mode`. They do not describe a bare mode. `--ignore-rules` also drops preloaded skills, so it cannot be combined with `-s`. The docs state none of these flags for `hermes cron create`. So the working directory isolates the session from a precinct's files only. It does not isolate it from the persona, the memory or the tool set above.

Cron sessions cannot create cron jobs. The docs say cron management tools are disabled inside cron runs unless `cron.allow_agent_scheduling` is `true`. Lawman leaves it `false`. The installation assembly creates the cron jobs, so it runs interactively. A scheduled session cannot do it.

## Budget and token

### Turns

`agent.max_turns` is the iteration budget per conversation turn. The docs state it is unlimited by default. A positive integer caps it. On exhaustion Hermes sends one wrap-up message and allows a single grace call. The docs name no per-job or per-session override, so this is a global setting of the developer. Read it with `hermes config get agent.max_turns`. The developer raises it with `hermes config set agent.max_turns <n>` or lifts it with `hermes config unset agent.max_turns`. Settings are written with `hermes config set <key> <value>` and removed with `hermes config unset <key>`, never by editing the file; `hermes config get <key>` reads the resolved value.

### Money

The model is chosen per job with `--model`. Each role has its own model. The docs state no spend cap in money, for cron or for config, so only the model choice and the interval limit spend.

### The token

The host tool uses its own stored login. The probe measured this in a cron session: the tool read the login from the keychain, with no variable set.

`GH_TOKEN` and `GITHUB_TOKEN` cannot replace that login. Hermes removes both from the environment of local terminal commands, and `terminal.env_passthrough` cannot let them through (read in the harness code: `terminal_backends/local_env_policy.py`, `_ALWAYS_STRIP_KEYS`). The token variable of another host tool is not on that list. It reaches the commands from `~/.hermes/.env`, so add it when the keychain is unavailable.

### The TypeSafe key

The key may live in any place that a scheduled session can read. The assembly records that place in `typesafe_key` of `config.yaml`.

`~/.hermes/.env` is one such place. The docs say `.env` values are exported to the process environment. A run of the court's Send step with the key there returned a `jev model=` line (seen in scheduled runs).

Hermes withholds from terminal commands every variable that an installed plugin declares as a secret, unless `terminal.env_passthrough` lists its name (stated by the docs, `apps/docs/content/en/user-guide/security.md` of the harness repository; read in the harness code: `terminal_backends/plugin_secret_env.py`). A withheld variable stands in `.env` and is unset in a terminal command. The developer then adds its name to the list:

- Read the list with `hermes config get terminal.env_passthrough --json`.
- Write it with `hermes config set terminal.env_passthrough '<list>'`. This replaces the whole list, so the write carries every entry read before plus the name, as one JSON array (read in the harness code: `hermes_cli/config.py`, `_coerce_config_set_value`).
- Run `hermes gateway restart`, because a running process keeps the list it read first. The restart ends every running job (read in the harness code: `terminal_backends/env_passthrough.py`, `_load_config_passthrough`; `approval/detection/patterns.py`).

The list has no effect on a variable that Hermes counts as its own credential, such as one that a key field of the Hermes `config.yaml` refers to (read in the harness code: `terminal_backends/env_passthrough.py`, `_is_hermes_provider_credential`).

Hand the key to a request on standard input, or through a process substitution that feeds a header. The page lists process substitution as accepted under "Commands in scheduled runs". Never put the key in the text of a command.

## Asking the developer

The question tool is `clarify` (read in the harness code).

- A call holds 1 to 5 questions (read in the harness code).
- A question holds up to 4 choices. The tool drops extra choices without an error (read in the harness code).
- A question can take several choices (read in the harness code).
- The tool adds its own free-text row (read in the harness code).
