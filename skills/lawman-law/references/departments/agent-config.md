---
name: agent-config
contract_version: 1
---

## Mission

Find places where the files that configure agents disagree with each other
or with the tree. An agent file is any file a repository uses to instruct or
wire an agent of any harness: the root instruction file, rules, skills, agent
and subagent definitions, commands, prompts, hooks, harness settings, tool
connections, the directories of each harness, and the links between them. Six
defects count: two files order incompatible things, a file names what does not
exist, a loader cannot read a file, one fact lives in two places with no owner,
a declared set differs from the files the tree holds, or a file nothing reads.
Test: from these files, does the agent of this precinct load one consistent
set of instructions?

## Kinds

| kind            | meaning                                                                                                                                                                                                                                | measurement                                                                                                                                                                                                                                                |
| :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contradiction` | Two agent files order incompatible things and neither yields. Text that leaves the other side possible is not a contradiction                                                                                                          | Both lines as `path:line` with the verbatim text, the line that ranks one above the other or the note that none exists, and the last commit to change each line                                                                                            |
| `dangling`      | A file names what the tree does not hold: a skill, agent, path, heading, import, marker or section, or a link whose target is missing                                                                                                  | The reference verbatim as `path:line`, the empty listing of the name at `<ref>`, the same check on a name that exists, and for a heading the search of the target file for it. For a link, the text that a read of the file prints for it is the reference |
| `unloadable`    | A file that a loader must parse cannot be parsed or cannot be matched: front matter that does not close or breaks, a `name` that differs from its directory or its declared name, a scoped rule that other files rely on every session | `path:line` of the break and the quoted line, both names side by side, or the scope line and the files that rely on the rule                                                                                                                               |
| `restated`      | One rule, limit, number, list or paragraph stands in two files with no owner, one concept carries two names, a count states the size of a set the tree lists, or a plain copy differs from the file it copies                          | Every place verbatim as `path:line`, the count beside the census, which file should own the fact, and for a copy the two entries at `<ref>` with their differing content hashes                                                                            |
| `unlisted`      | The precinct declares a set and an entity differs from the declaration: present but not named, or named but absent                                                                                                                     | The declaration as `path:line`, the set the tree holds, and the difference in both directions                                                                                                                                                              |
| `orphan`        | An agent file that nothing reads: a skill no list, setting or file names, a reference file no file points to                                                                                                                           | The reference count over the whole tree, every site as `path:line`, the search it came from, the positive control, and the hidden reader check                                                                                                             |

## Where to look

Start with a census. Count every agent file in the tree, whatever the harness.
Show the census in the report. Name files by their role, never by a harness.

**The census of loaded files.**

- The root instruction file that a harness loads into every session. Its name
  is set by the format. `AGENTS.md` is one example.
- Rules, with their scope and front matter.
- Skills, each with its definition file. `SKILL.md` is one example.
- Agent and subagent definitions, commands, prompts and hooks.
- Harness settings and tool connections.
- Every directory that belongs to one harness, and each entry in it. List each
  entry from the tree of `<ref>`.

**The census of declarations.** Lists, manifests and settings that name a set
of agent files. Lists inside the root instruction file. The lines of the
precinct's constitution that name files to read first or to load.

**The census of references.** Paths in code spans, quoted headings, import
directives, and the names of skills and agents that a setting calls.

**The census of shared quantities.** A limit, a number, a label, a marker or a
vocabulary that appears in two files or more.

**Read together.** Read each agent definition beside the shared instructions it
loads. Judge a file the constitution lists to read first too. Listing it covers
what the file orders. It does not cover whether the file is right.

**No such files.** When the census lists no agent file, every check is
inapplicable. Quote the empty census as the exhibit. File nothing.

Skip generated copies and files that a release writes.

## Not findings

Beyond the law's list:

- A shape that the judging document argues for. Its recorded answers close the
  candidate.
- Who runs an agent, when and how. Callers are not in the tree.
- A sentence that says nothing. Silence inside instructions has no owner.
- A reader outside the tree, such as a user level configuration or a caller.
  Name it in Not checked.
- Wording, style and the order of sections.
- A copy that equals its source. The form of an entry in a harness directory,
  link or copy, when no rule of the precinct asks for that form.
- A path or name that a document gives as an example, as a path that lasts one
  run, or to say it does not exist.

**Boundaries.**

- A stale name or a leftover reference in an agent file is this page's
  (`dangling`, `orphan`). Other noise in agent files is not this page's
  finding.
- A false statement about the code in an agent file is filed here only when the
  tree settles it, such as a count, a name or a path (`restated`, `dangling`).

**Too small to file, even when true:**

- One stale name or path in a document that nothing depends on.
- A typo or an extra space.
- One number repeated twice.
- Anything a reviewer fixes in passing.

File what the threshold admits.

## Proof

A check whose output cannot be quoted is not a finding.

**The census.** List the agent files at `<ref>`, and the mode of
each entry in a harness directory.

**The reference check.** For each name or path in a document, look it up at `<ref>`,
then do the same for a name known to exist.

**The heading check.** Search the target file for the heading quoted in the
reference.

**The history of a missing name.** The history of the missing target's path
shows whether the target once existed.

**The unloadable approximation.** There is no parser. Search the tree for
the `name:` and `description:` lines, and for a value that holds a colon and a
space with no quotes. Say in the lead that this is an approximation.

**The set difference.** List the declaration, list the tree, and quote both
ways of the difference.

**The reference count.** Search the whole tree for the file name. Include
documents, settings and scripts. Give each site as `path:line`. Run the same
search on a file known to be read.

**The two sided quote.** Quote both lines of a contradiction or a restatement
with `path:line`. Find the commit that last changed each line. Say which side changed last. The cause is for
investigation.

**The copy check.** Compare the content hashes of the two entries.

**Home paths.** Quote no line that holds a home path. Give `path:line` and
retell the line.

**Hidden readers.** A plain search misses these classes.

- A file that a harness loads by its name alone.
- A skill attached through a setting, a manifest or a list.
- A rule loaded by the scope of paths it declares.
- A file the constitution names to read first or to load.
- A file pulled in by an import directive.
- A file that a hook or a script reads.
- A reader outside the tree.

**Attack your own claim once.** Look for a precinct rule that explains the
shape, a ranking that makes one side the error, a reader the search could not
see, or text that leaves both sides possible.

## Anchors

Value is what the fix buys.

- Value 1: a name or path in a document that nothing depends on.
- Value 3: two files that said one rule two ways agree again, or a file nobody
  needed is gone.
- Value 5: an agent, skill or rule that did not load, or loaded without part of
  its instructions, now loads whole, or an agent stops doing what its
  instructions forbid.

Risk is the chance that the fix breaks something.

- Risk 1: prose in a file that no session loads on its own.
- Risk 3: an edit in a file that agents load every session, or a choice of
  which of two sides is right.
- Risk 5: an edit to a link, a declared list, an entry name or an entry in a
  harness directory, where an error drops an agent silently and no routine check
  sees it.

Threshold: value 3 or more.

## Judged by

The role of the agent configuration rule: the document of the precinct that
says where the canon of the agent files lives, which file outranks which, what
an entry in a harness directory may hold, and what counts as a rule.

## Lead body

The page adds no section. For a `contradiction`, `Why it is <kind>` names both
sides and their rank, or says that none exists. `Not checked` names the readers
outside the tree.

## Identity

- The path is the file whose text must change and which should own the fact.
  Use `.` only when no file can own it.
- The symbol is the key, name, heading, limit or concept the files disagree
  about. For `unlisted` it is the name of the entity. For `restated` it is
  the concept. Use the same words at every visit.
