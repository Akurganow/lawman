---
name: abstractions
contract_version: 1
---

## Mission

Find abstractions that cost a maintainer reading time and buy nothing. An
abstraction is any named unit a reader must learn: a function, class, type,
interface, module, constant, subcommand, job or workflow, or one concept
modelled in several places. Four defects count: the unit is dead, it is
superfluous indirection, its seam is cut in the wrong place, or it duplicates
another. Test: does the removal change
the shape a maintainer holds in their head?

## Kinds

| kind          | meaning                                                                                                                                                                                                                                                                                                                                                                   | measurement                                                                                                                                                   |
| :------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dead`        | A unit that no entry point reaches, or one reached only by other dead code. This includes a declared dependency that no unit uses, and an error case or variant that nothing constructs                                                                                                                                                                                   | The definition as `path:line`, the reference count with the search it came from, every site as `path:line`, the positive control, and the hidden caller check |
| `superfluous` | Indirection that buys nothing. Where to look lists the shapes                                                                                                                                                                                                                                                                                                             | The indirection quoted beside the one thing it forwards to, and every call site                                                                               |
| `wrong`       | The seam sits in the wrong place: a flag that switches two behaviours, a return value of which callers use half, two files kept in step by convention, cases that force every consumer to handle states that cannot occur, an implementation that stubs half of an interface, an interface that leaks its only implementation, a name visible wider than any caller needs | Both halves quoted, and the callers that adapt to the seam                                                                                                    |
| `duplicated`  | Three or more places model one concept: parallel types or enumerations of the same states, two configuration types that parse one input, one algorithm written twice, competing error types                                                                                                                                                                               | Every site quoted, what differs between them, and the one place that should own the concept                                                                   |

## Where to look

Sweep wide with cheap reads first. Then go deep on the best suspects. Take the
list of units to sweep from the tree's own manifests, never from a list kept on
a page.

**A census of definitions.** List every function, class, type, constant and
exported name. List every job, step, input, output and secret in the automation
definitions. Count the references of each across the whole tree.

**Entry points.** Everything needs a caller. Each subcommand needs a caller in
automation or in a document that tells a person to run it. Each job needs a
reader. Each template or data file needs a reader. Each script that a
package installs needs a caller or a stated user. Each declared dependency
needs a unit that uses it.

**Public surface.** A name visible wider than its callers, with no reference
outside its own unit and no re-export. It is dead or wrongly public, unless a
recorded answer defends it.

**Checks that hide dead code.**

- A suppression of an unused-code warning. One without a written reason is a
  candidate. One with a reason is closed by it.
- A condition that no longer holds, or a deprecation marker that nothing
  removed.
- Code compiled only in a configuration or on a platform that nobody builds.

**Indirection that buys nothing.**

- A function whose body forwards its arguments to one other call.
- A class with one method.
- A dispatch table with one entry.
- An interface with one implementation, no test double and no recorded second
  implementation.
- A type parameter that every use binds to the same type.
- A wrapper type that holds no invariant and is unwrapped at every use.
- A builder with one construction path.
- A module that only re-exports.
- A reusable CI block with one caller and no other trigger.

**Near duplicates.**

- Parallel functions or classes with the same shape.
- Parallel enumerations of the same states, and same-shaped types in different
  modules.
- The same list derived from one source in more than one place.
- A multi step block repeated across jobs or workflows.
- Repeated parsing, validation, quoting or error mapping helpers.

Skip generated copies and files that a release writes.

## Not findings

Beyond the law's list:

- A shape that the judging document argues for. Engage its recorded answer on
  its own terms, or do not file.
- Several layers that enforce one rule. The overlap is the design. Two guards on
  one forbidden dependency are not duplication.
- Test code, fixtures and a seam that exists only so a test can reach the unit.
- A type that only tests use and that lives in a separate test support unit.
- A generated copy of its source, and a file that a release writes.
- A unit whose only fault is a missing or stale comment.
- A wrapper that changes the result. It is not a pass through.
- A closed set of members that each do their own work behind one interface. The
  dispatch is the interface, not a pass through.
- Formatting, taste in names, and anything the references cannot back.

**Too small to file, even when true:**

- One unused function, constant, import or private item inside a file that is
  otherwise live.
- One suppression on one line.
- A five line helper duplicated twice.
- A wrapper used in one file.
- A step block repeated in two jobs.
- Anything a reviewer fixes in passing.

File only a whole class, type, interface, subcommand, module, dependency, job
or workflow, or a concept modelled in three or more places.

## Proof

**The reference count.** Search the whole tree for the name. Include documents,
automation definitions, configuration and every script. Give each site as
`path:line`. Say what search the count came from.

**A positive control.** Run the same search on a unit known to be called.

**Hidden callers.** A plain text search misses these classes.

- A name chosen from a table at run time.
- A function or value passed as a default argument.
- Reflection, or lookup of a name built from a string.
- A subcommand reached through the dispatch of a command line parser.
- A method reached only through the interface it implements, by dynamic
  dispatch.
- A function registered by name as a handler or callback.
- A caller generated at build time: code produced from an annotation, a
  declaration or a template, or a file included as text.
- A call by a registered name or selector inside a framework.
- Code reached only in another build configuration or on another platform.
- A caller in a document or an example that a tool runs.
- Code that a build tool's plugin or a package manifest names.
- A caller outside the tree: the public interface of a published package, or a
  script a package installs on a user's machine.
- An automation value read through a job dependency, a matrix, the environment
  or the inputs of a reusable block.
- A file that a tool's configuration names.
- A file read at run time: a template, a fixture, a data file.

**History.** For `dead`, read the last 20 commits at `<ref>` that touched the file
that defines the unit. List each with its short hash, date, subject and changed
file names. Find the commit that last changed the lines around its
last use. Quote the
commit that removed the last caller. When these reads do not name it, put the
missing commit in `Not checked`. Say whether the unit was ever wired in or
was cut loose.

**What counts as a caller.** Where the judging document gives a rule, take it. An
interface that is used without its caller is not kept alive by its own tests.
Nor is it kept alive by examples that ship with it, or by a binary built from it.

**Name the symptom.** Where the judging document names symptoms, use its words.
Otherwise use the words of the Kinds table. An objection with no symptom is
withdrawn.

## Anchors

Value is what the removal buys.

- Value 1: a line or a constant saved.
- Value 3: a flag or a parameter that a reader no longer has to hold, with the
  branches it drives.
- Value 5: a class, subcommand, job, reusable workflow or layer is gone.

Risk is the chance that the removal breaks something.

- Risk 1: no reference exists outside the definition, and no hidden caller
  class applies.
- Risk 3: callers in one program need edits, and a routine check covers them.
- Risk 5: the removal touches a path that no routine check runs, such as a
  release job, a name that other packages import, or a script that a package
  installs on a user's machine.

Threshold: value 4 or more. Value 4 is the smallest finding that Not findings
says to file.

## Judged by

The role of the design vocabulary: the document of the precinct that names the
symptoms, the rules of judgement, what counts as a caller, and the shapes the
precinct has already argued for.

## Lead body

The page adds no section. `Not checked` says that no remedy was designed.

## Identity

- The path is the file that defines the unit, or the workflow file.
- The symbol is the function, class, type or constant. For automation it is the
  job, or `<job>/<step name>`. For a `duplicated` lead it is the concept. Use
  the same words at every visit. An unused declared dependency: `dep/<name>`.
