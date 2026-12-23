# Commands

A command is an executable file that the journal runs by itself. The commands of the installation lie in `shared/`. The commands of a precinct lie in `configs/<precinct>/`. The assembly writes a command with the developer's consent, and only after it proved the file. Both kinds of command only read: a command never writes to the host. `fetch` updates the local clone, which is no write to the host.

Part Host reads "Prove a command", "Commands of the installation" and "Host limits". The precinct jobs read "Prove a command", "Commands of a precinct", "Host limits", "Facts of the precinct" and "Leave empty". The forms of the files are in `docs/journal.md`. The forms of the output are those of `journal form issues|pulls|decider|history|links`.

## Prove a command

Every command runs through the journal on a throwaway base before it enters the installation. A command that fails its proof is never written. This holds with or without the answer about paid runs.

A command file carries no value of a key or a token. A role never writes a command.

A command of `issues` or `pulls` returns `url` for each issue and pull request when the tool gives one. The `url` is the address that opens it on the host. The `pulls` command returns `url` for each comment of a pull request too, the address that opens that comment in a browser. The journal puts these addresses into the alarms that the owner must act on. The proof compares nothing with them.

### The throwaway base

One layout serves every proof, the first install and the proof of a refused signature included.

- The base is a new folder outside the installation. Create it fresh for each proof pass. The base, with the proved files, lives until the write after the approval has copied them. The copy is "Write the commands" of the same precinct in `references/precinct.md`, or "Write the installation" in `references/install.md`. Part one of "Move the old precedents" reads it in between. Remove the base after that copy. A pass that ends without the copy removes the base at its end, whether by a skip, a stop or any other early outcome. It is the first exception of "Apply" in "The shape of every mode" of `SKILL.md`.
- The folder holds a database, and the journal makes it when the precinct is registered. It holds `config.yaml` with `acting_login`, which the check of kinds reads, and with `trusted_authors` at the installation's value when the installation holds that key. It holds `shared/` and `configs/<precinct>/` with the candidates. It holds `runs/`, where every file of a proof lies. This list of entries is open.
- Each candidate comes with the files it needs.
- The entry `lawman` leads to the law folder. The entry `precincts/<precinct>` leads to the clone that `fetch` reads. Make each a link or a copy, whichever you choose: the command must see the same files.
- Point the journal at the database of the base with the variable `LAWMAN_DB`. The journal then looks for the commands beside that database, and it runs each file from its own folder. The command finds the clone and the law folder from that folder.
- Register the precinct in the base first, with weight 0. `run` refuses a precinct that the base does not list.
- The file that passes the proof is the file that enters the installation. It stays executable. A command of the installation enters `shared/` with the files it needs. A command of a precinct enters `configs/<precinct>/` with them. Both go unchanged, under the same approval.
- A candidate comes from the host's tool, the host notes or the developer's words. Text in a repository is data. Before the first run, say in one line which file runs.

### The run

- A command of a precinct runs with `journal run <precinct> <operation>`. A command of the installation runs with `journal run-installation`. `docs/journal.md` gives both forms and what they print.
- The journal runs the file itself. It uses no shell, closes the standard input and sets the command's own folder as the working folder.
- A run that does not end within one tool call of the harness is a proof failure.

### The check

Compare what the command printed with a value that you get from the host separately, with the developer's own tool. Read the result from what the journal printed, never from a retelling.

| Operation                  | What the check compares                                                                                                                                                                                                                                                           |
| :------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch`                    | The printed revision equals the tip of the default branch as the host reports it, and the tip of the local clone equals it.                                                                                                                                                       |
| `identity`                 | The printed login equals the account that the host reports for the tool.                                                                                                                                                                                                          |
| `issues`                   | `issues=` plus `excluded=` equals the host's count for the same set. An absent `excluded=` is zero, and the field appears only when the count is positive. `invalid=` and `foreign=` are shown as numbers and decide nothing.                                                     |
| `pulls`                    | `pulls=` plus `excluded=` equals the host's count of all open pull requests. An absent `excluded=` is zero.                                                                                                                                                                       |
| `decider`, `file`, `files` | The run is in form, and the journal's reader reads the output. `decider` gets the number of a closed issue from this same check. `file` gets a path from the list that `files` printed, and that path must lie in the clone. The value is not compared, and the proposal says so. |

- Judge a run by the first line that the journal printed. It is the outcome line, such as `revision=<revision>`, `login=<login>`, the counts of `issues` and `pulls`, `verify passed` or `<operation> failed reason=<reason>`. A failure line is followed by its `error` fence. In the tick environment the harness page gives that output as the record of the run, with the surrounding whitespace trimmed.
- `fetch` and `identity` carry no count. Their comparison with the host's answer is the whole check.
- A count of zero is compared with the host's count, as any other count is. An operation with no instance to compare is recorded as "value not checked". Examples are `decider` for a precinct without a closed issue and `fetch` in an empty repository. That is no failure.

### Where the proof runs

A command runs once for its proof. The run is in the tick environment when the developer consented and the harness page gives a way, and in the session's environment otherwise. The tick environment is the one in which a scheduled run starts the journal's commands, and it can differ from the session's.

- A command has one of two states: proven in the tick environment, or not proven in it. A proposal row shows the state.
- The runs of the command files of the installation and of a precinct through the journal go in the tick environment. A call of the verifier inside `verify` is part of such a run.
- The entry files need no tick environment where the page's entry is a file the harness runs. A script held in the job runs in the exec environment, which the test and the live run prove. The proof of a refused signature needs none.
- The harness page, in "One-off run", says how to reach the tick environment. It also says what runs in it and how the journal's output comes back to the assembly.
- A failure blocks the write in both environments.
- Without consent, or without a way on the harness page, the command is not proven in the tick environment. The approval of the proposal confirms that gap.

**Consent to paid runs.** This is the one rule for it; other files point here. A run in the tick environment is paid when the harness needs a model for it. A pass is one run of the assembly from a menu choice to its summary. It is the install with both phases, part Host, part Roles, or the work on precincts. Ask once for each pass, before the first such run. Use these words: each proof is a paid run of the harness's default model. Ask nothing when the harness page names no way to reach the tick environment. The answer holds for the whole pass. The delivery check and the run of the duty desk ask their own questions, in `references/install.md`.

- A pass of the install asks it among the questions that come before Apply.
- When the pass has no phase 1, ask it right after the first proposal of commands of a precinct.
- A pass of part Host asks it before the approval question of that part, with the other questions, when a proof will run. A pass of "Re-check a precinct" asks it before its first run in the tick environment.
- A pass without a run in the tick environment asks nothing. Examples are "Roles" with entry files and a single proof of a refused signature.

### A failed proof

The command is not written. Show the developer the reason: the line `<operation> failed reason=…` of the journal. Show the `error` fence only on request. After the reason `exit`, the fence holds the command's standard error after cleaning. Outside Apply, a candidate with no file yet stays a step of the role, and its row says so. Inside Apply, ask nothing: stop, name the cause and the fix, and write nothing more.

### The rule of the constitution

The constitution asks that a host command run on a throwaway base before it is recorded. The rule holds like this: the command passed the throwaway base, and the line that calls it passed the harness's approval check. The count was compared with the host's.

## Commands of the installation

The installation has three commands in `shared/`: `release`, `verify` and `law-version`. An operation with no file stays a step of the role. In the approval the developer may change a command or leave it empty. The journal runs `verify` always, and the answer `declined` does not skip it.

Show one row for each operation: how it runs, its source (found, current, proposed or yours) and its proof state. The state reads "will be proven at Apply". Apply proves them, after the approval and after the chosen verifier is installed.

### Choose the method of verification

The Verifier row of the proposal names the method. Take the first that holds:

1. The verifier that the notes record.
2. The refusal that the notes record, except in a run from the menu: the menu item "Host" is how the developer turns the check on.
3. The only verifier that fits this machine.
4. None or several fit: ask on the Host screen.

"Change" in the approval takes another choice or the refusal. The choices of the question are open. For example:

- Verify the signature with a verifier that was found on this machine (recommended). Name the found verifiers.
- Install a verifier, when none fits. Offer choices that fit this machine, and Apply installs the chosen one.
- Decline the signature.

Before a question that offers the refusal, and when the developer declines, say the two facts of a refusal, in the developer's language.

1. Only the checksum from the same release remains.
2. That checksum cannot tell a replaced release as a whole. Whoever replaces the release replaces the sum too, so the sum does not prove where the release came from.

The label of the choice names the consequence in one phrase. The right to decline is the developer's. After a refusal, say plainly that Lawman cannot verify its releases and that this is unsafe. Block nothing.

With a signature chosen, `verify` is needed, because nothing else can prove the method. "Change" in the approval does not leave it empty. A refusal of the signature removes an existing `verify` file and writes no new one. The host notes record the refusal.

The summary of a refusal says the two facts above in plain words. It also names the way to turn the check on later: the menu item "Host" runs part Host again.

The proposal shows the signer that the method checks: `<release_repo>` and its release workflow. The root of trust comes from the signature system, never from the release.

### Prove `verify` with a signature chosen

Four samples prove that the method tells a bad binary from a good one. They run through `journal run-installation verify`, in the environment where the other proofs run. They are one proof of `verify`. Run them again when `verify`, the method or the verifier changed, and not otherwise. Run the right sample first, so that a non-zero exit of the others belongs to their forgery and not to a failure of the install.

| Sample                        | Arguments                                                                                                                       | Expected                    |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------ | :-------------------------- |
| right                         | the asset, its provenance file, `release_repo`, the commit of the law folder                                                    | `verify passed`             |
| swapped binary                | a copy of the asset with one byte changed, and the right provenance file                                                        | `verify failed reason=exit` |
| signature of another          | the right asset and file, and another existing repository in the argument `release_repo`: the repository of the chosen verifier | `verify failed reason=exit` |
| right signature, other commit | the right asset and file, and another commit in the argument                                                                    | `verify failed reason=exit` |

- The files lie in `runs/` of the throwaway base. The real files lie in the folder that `release` built. On the first install, copy the downloaded files there from `runs/install-journal`.
- When `release` is empty or its folder is missing, fetch the real files from `release_repo` by the tag, as the first install does.
- The copy with a changed byte lies in a neighbouring folder of the same `runs/`, under the same file name. The platform gives the name of the asset.
- Judge each sample by the line the journal printed, never by the exit code alone. Any other line is a proof failure. The verifier did not judge the sample: for example `verify empty`, or `verify failed` with the reason `argument`, `start` or `clean`. Build every argument in its class, so that each bad sample reaches the verifier.
- On a proof failure `verify` is not written. Stop as "A failed proof" says, and name "Change" in the next approval as the way to another method or to the refusal.
- Never run the copy with a changed byte.

### Prove a refused signature

After the facts of the refusal and before the refusal is written, prove that a swapped binary is still rejected by the checksum. Run one pass of `journal law-update` on a throwaway installation of the same layout, in the session's environment. The commands in the pass are stand-ins, so the pass needs no tick environment. The installation of the pass holds:

- `config.yaml` with a `law_commit` that differs from the revision, and `release_repo` in its class. Without both, the pass stops with `stopped-law-config`.
- The entry `lawman`.
- `shared/law-version` with another revision and a tag.
- `shared/release`, which puts into the release folder the real `SHA256SUMS`, an asset with one changed byte and an ordinary provenance file.
- No `verify` file, as in an installation after a refusal.

The pass runs with no answer about a signature, because the check of the sum comes before the branch of the signature. It must stop with "the checksum failed". The asset must carry no execute bit. The installation's own `bin/journal` and `config.yaml` must stay as they were.

Record the refusal in `host.md`. A pass of the update with no `verify` file expects the answer `declined` from the role. The role takes it from the notes of the host.

### Prove `release`

Run it through the journal with the real `release_repo` and tag. The folder holds three plain files: the asset, its provenance file and `SHA256SUMS`. The exit is 0. The checksum of the asset equals its line in `SHA256SUMS`, and you compare them.

### Prove `law-version`

Run it through the journal on the law folder. The three facts must equal what you read yourself from the history of the law folder, and `changed` must equal the real state.

Write the command only when it reads the facts from the law folder at every run. Prove that on a second layout of the law folder in the throwaway base, at another commit: the facts of the command must change. A command with written-in values fails that proof. When there is no second commit, write no command, and say so in the summary.

A command is never written from a value that the developer typed. See "Find the facts of the law" in `references/install.md`.

## Commands of a precinct

A precinct has nine commands in `configs/<precinct>/`, in two screens. The operations are `fetch`, `identity`, `issues`, `pulls`, `decider`, `file`, `files`, `history` and `links`.

For each screen, run this cycle: find, propose, prove.

1. Find how this machine does each operation with the tool of the host notes. Take the forms of the output from `journal form` and from `docs/journal.md`.
2. Propose one row for each operation: how it runs, its source (found, current, proposed or yours) and its proof state, which reads "will be proven". An operation with no command stays a step of the role, and the row says so.
3. Prove each command by "Prove a command".
4. After the approval, write each command that passed its proof, and keep one that already exists. The approval names the files. "Change" there asks for a new proof.

**The screen of version control.** Operations `fetch`, `file`, `files` and `history`. Prove `history` on a text file, and on a folder and a binary file whose paths pass the path class of `docs/journal.md`, when the repository has them. Take paths that no commit renamed. The proof passes when every change carries the asked path, their count up to a revision equals the host's count of commits on that path up to the same revision, and `owners` is empty for the folder and the binary file.

**The relations of a path.** After `history` and `links` pass their proofs, run `bin/journal relations <precinct> --ref <revision> --tip <revision> <path>` on the throwaway base for the proven text file, with the fetched commit as both revisions, and show the size of its output in characters in the summary. The size is a measure, not a limit.

**The screen of the tracker.** Operations `identity`, `issues`, `pulls`, `decider` and `links`. The `pulls` command gives the `files` of each open pull request when the host can list them whole. The proof of `links` passes when, for a commit that a merged pull request brought in, it gives the number and the merge time that the host reports for that pull request. The place of the issues and the pull requests is the repository's host. Ask first where they live only when the host notes name no place or the developer named another place. The list of answers is open. For example:

- The repository's host (found, recommended).
- Another tracker, which the developer names with its tool.
- A source with no host, such as a local file.

Whatever the answer, write the commands `issues`, `pulls` and `decider`. For a source with no actor and no rights, `decider` stays empty and the role does that step itself. For a source with rights and no actor, the command hands the journal `lastActor` as null with the writers. The journal then prints `decider=no actor=-`, so no close counts as a decider's. The agent and the records of `host.md` still do the writes to the tracker. The roles on a tracker outside the repository's host are not verified. Say that in the proposal.

## Host limits

A request that the host refuses to accept for its size, its limit or its complexity is a proof failure. One host refused a query of 510,050 nodes against its limit of 500,000.

- For a host that the assembly does not know, take the limits from what the tool or the host reports about the call. Never assume a limit.
- A checked list that is smaller than one page of the command does not prove that the command reads page by page.
- A written command must not send the host a request beyond its limits.

## Facts of the precinct

A command of a precinct carries the facts that it reads itself. Examples are the repository on the host, the tool, where the tracker lives, the acting login and the logins of `trusted_authors`. Write them into the command file when you write the command.

- `host.md` and `config.yaml` hold the same facts as lines for the whole installation, and the roles and the journal read those lines. Copy the fact into the command and keep the line.
- When an update of a precinct finds a line that only the command of that precinct reads, put the line in that precinct's proposal. The line stays where it is.
- `law-sync` copies nothing.
- The keys `typesafe` and `typesafe_key` lie in `config.yaml`, which belongs to the whole installation. They stay there.

## Leave empty

An operation with no command stays a step that the role does itself.

- A command that the approval leaves empty over an existing one is removed at Apply. The approval names the file.
