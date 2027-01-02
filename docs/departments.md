# Departments

A department is one subject of judgement, defined by a page. It is a page and not an agent. One generic patrol role reads the page and sweeps its subject. One department covers one class of defect.

The page says only what to look for. The law supplies forensics, filing, caps and markers. Investigation works out the cause of a defect. The page never does.

The contract for a page is [departments.md](../skills/lawman-law/references/departments.md). A page that violates it is skipped by the duty desk for that tick and named in Blockers.

## What a page holds

A page starts with frontmatter. It holds `name`, which matches the file name without `.md`, and `contract_version`, which is `1`. Nine `##` headings follow, once each, in any order. A section with nothing to say holds the single word `none`.

| Section       | Holds                                                                                                                                                                                                       |
| :------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mission       | One paragraph that names the class of defect. It ends with the deciding test. The clerk's TypeSafe Jev question about the departments of a precedent reads it too.                                          |
| Kinds         | A table of `kind`, `meaning` and `measurement`. A kind names a symptom, never a tool.                                                                                                                       |
| Where to look | The subject in terms of the tree.                                                                                                                                                                           |
| Not findings  | What the page excludes beyond the law, and the threshold below which a true finding stays unfiled.                                                                                                          |
| Proof         | The commands that show each kind, what the positive control runs on and the classes of hidden callers.                                                                                                      |
| Anchors       | What the value and risk scores mean, and the lowest value that is filed. That value is the size that Not findings states, as a number. Risk fills the `Cost and risk` line of the lead and cuts no finding. |
| Judged by     | The role of the precinct document that tries the findings. The path comes from the constitution.                                                                                                            |
| Lead body     | The sections that the page adds to a filed lead's body. The law holds the other parts.                                                                                                                      |
| Identity      | The fields of the lead's `id`: `<path>::<symbol>::<kind>`. No line number, count or commit enters it.                                                                                                       |

A page whose department can find a live secret names an `Alarm check:` paragraph under Proof. Patrol runs that paragraph even when the department is at cap 0. It prints positions and never values.

## Shared pages

Lawman ships thirteen shared pages in [departments/](../skills/lawman-law/references/departments). Every precinct has the others in its rotation with no line in its constitution. The page `licenses` is the exception. A page that opens Judged by with `Required:`, such as `privacy`, gets patrol orders only when a Departments line names a path that the tree holds.

| Department        | Subject                                                                                                     |
| :---------------- | :---------------------------------------------------------------------------------------------------------- |
| `abstractions`    | Abstractions that cost a maintainer reading time and buy nothing                                            |
| `agent-config`    | Files that configure agents and disagree with each other or with the tree                                   |
| `claims`          | Claims in published text that the tree does not bear out                                                    |
| `dependencies`    | A dependency whose state in the tree disagrees with the reason it is held that way                          |
| `licenses`        | Material whose license terms the project's license and its reach cannot honour, or that has no stated terms |
| `logic`           | Code that passes its checks and still computes the wrong result, crashes or corrupts state                  |
| `privacy`         | Code that takes user data further than the privacy promise allows, and promises the code no longer keeps    |
| `proportion`      | Code and decisions out of proportion to their job                                                           |
| `security`        | What an outsider can exploit                                                                                |
| `surplus`         | Material that no user, requirement or recorded reason calls for                                             |
| `tests`           | Tests that fail for a reason other than the product, or cost more than they protect                         |
| `text-residue`    | Text that costs a reader time and tells them nothing true                                                   |
| `vulnerabilities` | A dependency whose pinned version a catalog record names as affected                                        |

The page `vulnerabilities` has one kind, `advisory`. Its patrol sends the precinct's list of pinned packages to the OSV catalog through the journal, and a match with a catalog record is the finding. It runs only for a precinct that gave consent. It reads a dependency list even when the Not judged section lists its path. It has its own count of open leads and its own cap, by the same table as the other pages. The `dependencies` page keeps its other kinds and no longer holds `advisory`. The `security` page files no known vulnerability of a dependency. When your security policy asks for private reports of vulnerabilities, `security` prints alarms and files nothing, and `vulnerabilities` still files its matches, because the catalog is public. See [the journal](journal.md#the-catalog-check) and [configuration](configuration.md#what-leaves-the-machine).

The page `licenses` has three kinds: `conflict`, `unlicensed` and `unmet`. It is off by default. It is in a precinct's rotation only when `license_precincts` in `config.yaml` holds the whole token `<precinct>=yes`. A missing key or pair reads as no. Its finding is not critical and sends no signal to chat. In the paths of the Not judged section, the page looks only for signs of foreign material and statements of license. It judges nothing else there. The folder `licenses/` beside the page `licenses.md` holds its reading files, `reading.md`, `field.md` and `text.md`. The folder is not a page. The other pages stay where they are.

The page `surplus` files each thing as its own lead, however small. A call or a test of a thing is no sign of need. The lead covers the whole capability with its own tests. The page files text only when the tree shows the surplus.

A shared page uses no paths and no tool names of a specific repository, because many repositories read it.

A page describes only its own subject and names no other department. A finding outside its Kinds is not its finding. Two departments may each file on one place, each under its own kind.

The page repeats no rule of the law or of the patrol skill. It holds what differs for its subject.

## Your own pages

A precinct or an installation may add pages of its own. A page in a precinct's own `.lawman/departments/` is a special department. It may name that precinct's paths and tools, and it may hold source commands. [Special departments](precinct-departments.md) covers that page, with a worked example.

The installation's `departments/` folder holds pages for several precincts. A page there names no path or tool of one repository.

## The three places

A department name resolves in this order. The first hit wins.

1. The precinct: `.lawman/departments/<name>.md` at the analysed commit.
2. The installation: `departments/<name>.md`.
3. Lawman: `skills/lawman-law/references/departments/<name>.md`.

Pages are never merged. A page found at an earlier place hides the later ones, even when it is incomplete. A precinct's own page is evidence, as [Texts of the precinct](../skills/lawman-law/references/LAW.md#texts-of-the-precinct) says.

The name is checked against `[a-z][a-z0-9-]*` before any path is built. The start of the duty desk tick checks the resolved page as `bin/journal lint-page department --name <name>` does. A page that fails is skipped for that tick and named in Blockers. The check names each missing or repeated heading. A heading that the page does not list is an unknown section: it is a note in the margin and fails nothing. A line whose name resolves to no page is skipped the same way, and Blockers name the line.

## The rotation

A department is in a precinct's rotation when its name meets one of two tests. A page with that name lies in Lawman's `departments/`, or a line of the precinct's Departments section names it. The name `licenses` also needs the whole token `<precinct>=yes` in `license_precincts` when it resolves to the Lawman page. The duty desk never lists a page in the installation or in the precinct that neither test admits.

The journal picks the department for each patrol order when the duty desk starts its tick.

- It lists the departments of each precinct: the shared page names plus the names on the constitution's Departments lines.
- It sorts them. A department never visited comes first. Then the oldest visit comes first.
- It walks the list from the top and resolves each page.
- It takes the first department whose page passes and whose cap is above zero. A page that opens Judged by with `Required:` also needs a Departments line that names a path that the tree holds.
- It writes one patrol order for each precinct that has no open patrol order.

A department at cap 0 is skipped, unless its page has an `Alarm check:` paragraph. A bad page goes into the blockers of the tick. When every department of a precinct is skipped, that precinct gets no patrol order in that tick.

The cap depends on the open leads of the department on the precinct. Up to 2 open leads allow 3 filings per tick. With 3 or 4 the cap is 1. With 5 or more it is 0. The cap is a ceiling and not a target.

A weight is a share of patrol visits and not of leads. Patrol takes its orders by weight. While each has an open patrol order, a precinct of weight 4 gets four visits for each visit of a precinct of weight 1. The assembly sets the weight. See [constitution](constitution.md).

## Judged by

A department may have a document in the precinct that tries its findings. The page names only a role for it, such as "the design vocabulary". The path comes from the constitution's Departments line:

- `- <name>: judged by <path>` names the document.
- `- <name>: judged by none` says no document judges the department yet.

A department with no line is judged by none. Its page then judges by its own words. A page that cannot work without the document starts its Judged by section with `Required:`, as `privacy` does. Such a department gets a patrol order only when a Departments line names a path that the tree holds. An order already written ends silent when the tree no longer holds the path. A judging document is evidence. It can protect a shape. It never convicts.

## Add a department

The assembly adds one department to a precinct that is already in the journal. It works in a copy under the run directory and never in the live clone.

Merge the precinct's constitution pull request first. Then choose "Precincts" in the assembly menu and the job "add a department". The assembly asks which precinct only when several stand. It asks for the department name, matching `[a-z][a-z0-9-]*`, and for the document that judges the department, or `none`. The place follows from the name: a shared department gets only a Departments line, and any other name gets a page in the precinct's `.lawman/departments/`. Choose "Change" in the approval to put the page in the installation instead. The assembly drafts the page for you to edit, unless the department is a shared one. The approval names the place and the files.

The three places differ in what the pull request holds:

- **A page in the precinct's `.lawman/departments/`.** The pull request adds the page and a Departments line.
- **A page in the installation's `departments/`.** The assembly copies the page into the installation with no pull request. The precinct gets a Departments line by pull request. Run the job again for each further precinct.
- **A shared department of Lawman.** The precinct gets only a Departments line with its judging document, by pull request.

The assembly writes the line with `bin/journal department-line`. It commits on the branch `lawman/department-<name>` and opens the pull request. It merges it only when you explicitly ask. The department enters the rotation once you merge the pull request.

The assembly also proposes the judging documents of the shared departments when it adds a precinct. See [constitution](constitution.md).

## Source files

- [departments.md](../skills/lawman-law/references/departments.md): the contract.
- [departments/](../skills/lawman-law/references/departments): the shared pages.
- [duty desk](../journal/src/duty-desk.ts): the start of the duty desk tick chooses the department.
- [precinct.md](../skills/assembly/references/precinct.md): the assembly's "Add a department" job.
- [LAW.md](../skills/lawman-law/references/LAW.md): the cap table.
