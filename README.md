![Ten robots in Old West dress pose on a frontier street at dusk, under the title LAWMAN and the line "The only lawman that actually works".](docs/assets/banner.png)

# Lawman

**The only lawman that actually works.**

[Install](#install) · [How it works](#how-it-works) · [Roles and stages](docs/pipeline.md) · [Design](docs/design.md) · [Changelog](CHANGELOG.md)

An executive branch for software repositories. Eleven roles take a finding from a lead towards a pull request that is ready for review:

- **Duty desk** writes the orders for the other roles.
- **Patrol** files leads as issues.
- **Response unit** makes a lead from an issue that a human filed.
- **Oversight** files leads for faults in the precedents, the constitution and the department pages of a precinct. It also tells you of faults in how the roles work.
- **Investigation** builds the case.
- **Prosecutor** decides whether to charge.
- **Defender** argues against the charge.
- **Court** rules.
- **Clerk** carries the verdict to a draft pull request.
- **Spec writer** writes the spec for that pull request.
- **Executor** builds the approved change.

Lawman runs inside the agent harness a developer already uses, on that harness's own schedule. It has no server, no dashboard and no access to a repository host of its own.

A repository under patrol is a precinct. It carries one file, `LAWMAN.md`, its constitution. Everything repository-specific lives there, never in the law.

## How it works

### The pipeline

Each role is an Agent Skill. The scheduler starts a role. The role takes a few orders, does one job for each and exits. A duty desk writes the orders. Patrol and oversight, and a response unit for issues a human filed, produce leads. Oversight is on or off. [The plans](docs/pipeline.md#the-plans) say how you choose. Any ticket that a human writes enters as a defect or a requirement. Each later stage costs more per case and sees fewer cases.

[Roles and stages](docs/pipeline.md)

### Harnesses

Lawman installs as an Agent Plugins package, with one manifest at the repository root and one skill folder per role. Only Hermes Agent is Supported. Every other harness in the table of the harnesses page is TBD. OpenClaw has a page and install steps. A live run proved the install, the agent and a paused job. No live run has proved the assembly or a role yet.

[Harnesses and layout](docs/harnesses.md)

### Configuration

The installation keeps its settings in `config.yaml`, plain `key: value` lines. It holds, among others, the harness, the law commit, the release, the acting login, the delivery routes, the TypeSafe, catalog and license answers. It never holds the value of a token or a key.

[config.yaml](docs/configuration.md)

### The journal

The journal is one program on Bun with SQLite. It compiles to a binary per platform, which each release publishes and the installation keeps as `bin/journal`. It holds the orders, the ticks, the alarms and a cache of the tracker with the cleaned texts of issues, pull requests and comments. It also keeps the comments of each closed pull request that had a spec. It runs your read commands for a precinct when the installation has them. It cleans the text that others wrote before a role reads it, and it checks the text a role writes.

[Journal commands](docs/journal.md)

### Departments

A department is a page, not an agent. One generic patrol reads the page and sweeps its subject. Thirteen shared departments ship with the law: abstractions, agent-config, claims, dependencies, licenses, logic, privacy, proportion, security, surplus, tests, text-residue and vulnerabilities. The `licenses` department is off by default. A precinct rotates it only after you answer yes to the assembly question for that precinct. It checks dependencies, datasets and foreign code against the license of the project itself. The `vulnerabilities` department checks the pinned dependencies of a precinct against the OSV catalog of known vulnerabilities. A precinct adds its own pages in `.lawman/departments/`.

[Departments](docs/departments.md)

[Special departments of a precinct](docs/precinct-departments.md)

### The constitution

A precinct's `LAWMAN.md` states what is true of that repository and of no other. The assembly writes a draft once for a repository without one, and the owner reviews it. Later amendments come from the owner, and from the assembly when the contract version moves. The file also names the labels that mean something, among them the one that marks an issue for a person. The court applies that label when it refers a requirement to a decider, and removes it when it rules.

[Writing a constitution](docs/constitution.md)

## Install

Lawman runs inside an agent harness, on that harness's own schedule. You need to be signed in to your repository host as the one account every role uses, with access to github.com for Lawman's release. The assembly skill finds the rest, including a way to verify Lawman's release, a check you may decline. After a plugin update, the journal updates itself with the same checks.

Every role acts on the host as one identity, the login in `acting_login`, and every tick stops when the host reports another. Your personal account is a fine identity. A separate one is recommended: Lawman's comments, issues and commits read as their own, and its access stays to the repositories you give it. A bot identity of the host, such as a GitHub App, is one way to get it. How the identity signs in is yours and your agent's to set up. It needs the access that [configuration](docs/configuration.md#the-access-of-the-identity) lists, the checks of pull requests and their logs included. Lawman holds no credential and reads only what the host reports. An installation that moves to another identity names the login it acted as before in `trusted_authors`, and keeps what that login wrote. See [configuration](docs/configuration.md).

### Hermes Agent

Hermes Agent runs each role as a scheduled job. It needs its gateway running.

1. Install and enable the plugin in a terminal:

   ```bash
   hermes plugins install Akurganow/lawman --enable
   ```

2. In a Hermes chat, in the terminal or the desktop app, type the assembly command:

   ```
   /agent-plugin-lawman-492e59eb:assembly
   ```

The assembly finds what it can by itself, then sends one message for each part of the setup. You decide with choices, then approve before it writes. Each repository then gets its own calls and its own approval.

After you approve, the assembly writes the host notes in `host.md` and installs the [journal](docs/journal.md). It proves the commands of the installation, which update the journal, and writes them into `shared/`. It writes [`config.yaml`](docs/configuration.md), the entry file of each role and one paused job for each role of the [pipeline](docs/pipeline.md). Where the harness allows it, each job starts with its entry file.

For each chosen repository the assembly proves the commands of the [precinct](docs/journal.md#commands-of-the-installation-and-the-precincts) on a temporary database, then writes them into `configs/<precinct>/`. A command that fails its proof is never written, and an operation without a command stays a step of the role. The issues and the pull requests may live in another tracker than the repository host. A proof in the scheduler's environment is a paid run of the harness's default model. The assembly asks once for each pass whether it may run it.

For each chosen repository without a [constitution](docs/constitution.md), the assembly opens a pull request with a draft. A repository whose constitution is already in place joins at weight 1, and the assembly offers to resume the jobs. When the constitution holds old numbered lines under `## Precedents`, the assembly asks whether to move them into files in `.lawman/precedents`. A move opens the pull request "Move the precedents to files". It also comments on the issue of each moved line that has one, so that the clerk does not write the same precedent again. An open pull request of the old form gets the files by a commit in its branch. If you keep them as notes, nothing is written.

At the end of the install the assembly offers a delivery check, when a route delivers anything. It runs two short paid jobs on the default model of the harness. One sends a synthetic alarm to your route and the other ends silently. You say whether the alarm arrived and whether the silent run sent nothing.

TypeSafe Jev is off by default. See [configuration](docs/configuration.md).

The catalog check is off by default, and the assembly asks for your consent at install and again for each repository. When you say yes, the names and versions of the pinned packages of that repository, a private one too, go to the OSV service at every visit, and the service sees the installation's address. The Hermes page carries a send form today. On a harness without one, the patrol finds its own way to send the same request. See [configuration](docs/configuration.md#what-leaves-the-machine).

The license department is off by default. The assembly asks once for each repository. It reads the repository first. It asks how people get the project and what it earns only when the repository does not show the answer. An answer taken from the repository shows in the approval with its path and line, and "Change" asks both questions. A license source gets data only after a separate yes for that source. The assembly sends nothing to a source. The patrol finds the way to read it. See [configuration](docs/configuration.md#what-leaves-the-machine).

Run the assembly again to change the installation. Its menu offers keep as is, roles, precincts or host. Roles covers the entry files, the limits, the jobs and the setting for scheduled commands. Precincts covers a repository's commands, proved again, and, when you ask, the late move of old precedents. It also [removes a repository](docs/configuration.md#stop-watching-a-repository) that you no longer want to watch. Host covers the host notes and the commands of the installation.

#### Update

Update the plugin in a terminal with the harness update command:

```bash
hermes plugins update lawman
```

The next tick of any role completes the update, and so does the assembly when you run it first. The sync downloads the journal of the new release, checks it and records the new commit. When the release changes the constitution contract, the assembly amends the precinct constitutions.

After this update, run the assembly. It offers the amendment pull request for each precinct that is behind, and asks about old precedents there. After the run, merge each pull request that the assembly opened. When the run names a precinct that waits for a merge, run the assembly again after that merge. An older pull request that got precedent files from the assembly keeps its path, and the assembly never merges it, as [the constitution page](docs/constitution.md#how-it-changes) says. The run then asks what is still unanswered, brings the records of the older release to the new form and ends at the menu, unless you skip or cancel a part. The menu names what the earlier release left behind and recommends the choice that mends it, again after each part. Then choose Host once: it rewrites `host.md`, which the menu does not check.

After this update, a close of a lead leaves no dismissal. Only a court acquittal that leaves no rule does. An open dismissal pull request stays for you to merge or close.

After the update that adds oversight, the role has no job until you run the assembly. The session that synced the update tells you so, in a line that starts with `Oversight:` and asks you, in your language, to run the assembly. Its orders wait, one for each precinct, and no alarm rises. `bin/journal status` shows them as the queue of the role.

After an update, the session that synced the law tells you to run the assembly. You answer the license question for each precinct without an answer. A yes or a no removes that line. The session also names Host when `host.md` lacks the record `Commit and publish`, and the migrations when records of an older release wait for them. Until the assembly writes that record, the clerk and the executor stop with `stopped-no-host-record` and commit nothing.

An installation that predates the catalog check has no answer to its consent question. Run the assembly. It sees which answers are missing and asks only those. Until you answer, the check does not run and no role stops.

#### Uninstall

TBD

### Kiro

TBD

### OpenClaw

OpenClaw runs each role as a scheduled job with an entry script. It needs its gateway running. A live run proved steps 1 and 3 and the update command. No live run has proved the assembly or a role yet.

1. Install and enable the plugin in a terminal:

   ```bash
   openclaw plugins install lawman --marketplace Akurganow/lawman
   ```

   OpenClaw asks whether you accept a source outside ClawHub, then whether you accept the skills of the plugin. Answer yes to both. Without a terminal, add `--force --accept-capabilities`.

2. In an OpenClaw chat, run the skill `assembly`. The OpenClaw docs name the forms `$assembly` and `/assembly` (not verified).

3. The assembly asks you to create one OpenClaw agent whose workspace is the installation folder. It shows the lines and waits, because creating an agent changes OpenClaw's settings. You apply them:

   ```bash
   openclaw agents add <agent id> --workspace "<installation>" --non-interactive
   ```

The assembly then goes on as it does on Hermes Agent. The OpenClaw page has no send form for the catalog check, so the patrol finds its own way to send it. The assembly writes one paused job for each role, with the entry script of that role and the model you chose. A job holds a copy of its script. A change to the script reaches a job only when the assembly writes the job again.

#### Update

Stop the gateway, update the plugin, then start the gateway:

```bash
openclaw gateway stop
openclaw plugins update lawman
openclaw gateway start
```

OpenClaw refuses the update while the gateway runs. It asks again whether you accept the skills of the plugin. Without a terminal, add `--accept-capabilities` to the update. No tick runs while the gateway is stopped. Then run the assembly, as after a Hermes update.

#### Uninstall

TBD

### Oh-My-Pi

TBD

### Claude Code

TBD

### Codex

TBD

### GitHub Copilot CLI

TBD

## What an installation holds

The installation lives outside the plugin, so a plugin update never touches it. [Configuration](docs/configuration.md) and [Harnesses](docs/harnesses.md#what-lives-outside-the-plugin) name what it holds.

Identity: every role uses one account on the repository host, the one that the host notes name. The assembly never asks for a token value.

## How the repository is laid out

- `skills/`: one Agent Skill per role (`duty-desk`, `response-unit`, `patrol`, `investigation`, `prosecutor`, `defender`, `court`, `clerk`, `spec-writer`, `executor`, `oversight`), `assembly`, and `lawman-law`, which is not a role.
- `skills/lawman-law/references/`: what every role shares. It holds the law, the contracts for constitutions and departments, and the marker grammar. It also holds the tick steps, the exhibit rules, the shared department pages and one page per harness.
- `journal/`: the journal program, with its `package.json`, `bun.lock`, `tsconfig.json`, `entitlements.plist` and `src/`.
- `biome.jsonc`: the Biome configuration for the whole repository.
- `plugin.json` and `.claude-plugin/marketplace.json`: the manifests that make this repository an Agent Plugins package and a marketplace.
- `docs/`: one page per concept of "How it works", and [the design page](docs/design.md) with the goals, the principles and the rejected alternatives. `docs/assets/` holds the banner of this page.
- `LAWMAN.md` and `.lawman/`: the constitution of Lawman itself and its own department page. Lawman is a precinct of itself.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
