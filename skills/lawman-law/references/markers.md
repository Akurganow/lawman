# Marker grammar

Lawman roles record state as HTML-comment markers in issue bodies, issue comments and pull request comments on the host. Labels carry no state. The journal parses markers deterministically.

This file is the single definition of the grammar. The journal parser checks the fields of `lead` and `return`. For other stages it keeps the values as they are. The test fixture mirrors the examples below.

## Line shape

```
<!-- lawman: role=<role> stage=<stage> [key=value ...] at=<UTC> -->
```

- A marker is one line. It starts with `<!-- lawman: ` and ends with ` -->`.
- Fields sit between them, separated by single spaces. No other whitespace is allowed.
- A field is `key=value`. Fields may appear in any order. Writers use the order shown above.
- `role`, `stage` and `at` are required. Each appears once.
- Split text on `\n`. Drop one trailing `\r` from each line.
- A candidate line matches `^<!-- lawman: K=V( K=V)* -->$`, with `K = [a-z][a-z0-9_]*` and `V = [A-Za-z0-9.:_/%+-]+`.

## Fields

- `role` and `stage` match `[a-z][a-z0-9-]*`.
- `at` is `YYYY-MM-DDThh:mm:ssZ`, in UTC. It is for humans. It never orders markers. The parser checks its shape only. A role writes no `at`. The body check `bin/journal lint-body` adds it as the last field, with the time of the check.
- A key matches `[a-z][a-z0-9_]*`.
- A duplicate key makes the marker invalid.
- A value is a non-empty token of ASCII letters, digits, `.`, `:`, `_`, `/`, `%`, `+` and `-`.
- The sequence `--` is forbidden in a value. So is the character `>`.
- The sequence `::` is allowed only inside the value of `id`.
- Unknown keys and unknown stages are parsed and kept. They never make a marker invalid.

## The `id` value

`id` has three parts joined by `::`.

```
id=<path>::<symbol>::<kind>
```

- Percent-encode every byte of a part outside `[A-Za-z0-9._/-]`.
- Use uppercase hex digits. Never encode a safe byte.
- A space is `%20`. The symbol `Foo::bar` is `Foo%3A%3Abar`.
- The value matches `^P::P::P$`, with `P = ([A-Za-z0-9._/-]|%[0-9A-F]{2})+`.
- Parsing requires the canonical form. Decode each part to bytes, encode it again, and compare. A difference makes the marker invalid.
- Lowercase hex (`%3a`) and an encoded safe byte (`%41`) are not canonical.
- `-` is a safe byte and stays bare, with one exception. In a run of two or more hyphens, every hyphen after the first is encoded as `%2D`. So `a--b` is written `a-%2Db`, and `a---b` is written `a-%2D%2Db`. This keeps `--` out of every value.
- Canonical form follows the same rule. Decoding `a-%2Db` gives `a--b`, and encoding it again gives `a-%2Db`.

## When a marker counts

A marker counts only when all of these hold:

1. The line starts at column 0. A tab, a space, a `>` or any text before `<!--` disqualifies it.
2. The marker occupies the whole line. Nothing follows ` -->`, not even a space.
3. The line lies outside a fenced block.
4. The line is not indented by 4 or more spaces.
5. The line is not inside a blockquote.
6. The line is in an issue body or in a comment, and a trusted author wrote that body or comment. A comment on a pull request counts under the same rules as a comment on an issue.
7. The marker is valid.

A marker quoted anywhere else counts for nothing. An invalid marker is ignored. It displaces no older marker.

Rules 1, 4 and 5 follow from column 0, so the parser needs no blockquote state. The fixture still tests each of those rules.

A trusted author is the installation's acting login or a login that `trusted_authors` names. Compare logins ignoring ASCII case.

### Fenced blocks

- A fence opens with 3 or more backticks or 3 or more tildes. It may be indented up to 3 spaces.
- A backtick fence has no backtick in its info string. An indent of 4 or more spaces makes a line no fence.
- A fence closes with the same character, at least as many as the opening, indented up to 3 spaces, and only whitespace after.
- An unclosed fence runs to the end of its body or comment. Fence state resets for each carrier.

## Which marker wins

The ordering key of a marker is the triple:

1. The creation time of its carrier, from the host.
2. The carrier rank. The issue body has rank 0. Comment number `i` (0-based, in creation order) has rank `1 + i`.
3. The line number within the carrier.

The body's creation time is the issue's. A comment's is its own.

- The newest marker of one role on one issue is the one with the greatest key. It wins over older markers of that role, whatever their stages.
- Nobody edits an old marker. A role writes a new one.
- The lead origin of an issue is the counting marker with `stage=lead` and the smallest key.
- A later marker of another role never displaces the lead origin.

## Defined markers

A stage that leaves the case standing (lead, case, charge, defence, conviction, referral, spec, ready) carries `sha`. It holds a revision of the class `^(?!-)[A-Za-z0-9._/:+-]+$`: the analysed commit, or the pushed head for `ready`. A stage that hands the case on or closes it (return, decline, refute, acquittal) carries none. The clerk stages `entry`, `no-entry`, `final`, `handoff`, `handed`, `shut`, `settled` and `kept` and the response-unit stages `await` and `out` carry none either.

Each marker is the last line of the issue body or comment that its role writes.

| Role                       | Stage                                 | Written in                                                                                                                                                            | Fields beyond `role`, `stage` and `at`                           |
| :------------------------- | :------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| `patrol`                   | `lead`                                | the body of the issue patrol files                                                                                                                                    | `department`, `id`, `sha`, and `of` when the defect has returned |
| `oversight`                | `lead`                                | the body of the issue oversight files                                                                                                                                 | `department`, `id`, `sha`, and `of` when the defect has returned |
| `investigation`            | `case`                                | the `Case` comment                                                                                                                                                    | `sha`                                                            |
| `prosecutor`               | `charge`                              | the decision comment                                                                                                                                                  | `sha`                                                            |
| `prosecutor`               | `decline`                             | the decision comment                                                                                                                                                  | none                                                             |
| `prosecutor` or `defender` | `return`                              | the comment that returns a case                                                                                                                                       | `to`, `round`                                                    |
| `defender`                 | `defence`                             | the defence comment                                                                                                                                                   | `sha`                                                            |
| `defender`                 | `refute`                              | the defence comment                                                                                                                                                   | none                                                             |
| `court`                    | `conviction`                          | the ruling comment                                                                                                                                                    | `sha`, `priority`                                                |
| `court`                    | `acquittal`                           | the ruling comment                                                                                                                                                    | none                                                             |
| `court`                    | `referral`                            | the ruling comment that refers a requirement to a decider                                                                                                             | `sha`                                                            |
| `response-unit`            | `lead`                                | the lead comment on the issue it takes in                                                                                                                             | `department`, `id`, `sha`                                        |
| `response-unit`            | `await`                               | the comment that asks the author of the issue for facts                                                                                                               | none                                                             |
| `response-unit`            | `out`                                 | the comment that sends an issue out of the funnel                                                                                                                     | none                                                             |
| `clerk`                    | `entry`                               | the comment after it opens a precedent pull request                                                                                                                   | `pull`, `issue`                                                  |
| `clerk`                    | `no-entry`                            | the comment when no precedent file changes                                                                                                                            | `issue`                                                          |
| `clerk`                    | `final`                               | the comment after the decider settles a precedent pull request                                                                                                        | `pull`                                                           |
| `clerk`                    | `handoff`                             | the hand-over comment on a pull request                                                                                                                               | none                                                             |
| `clerk`                    | `brief`                               | the brief on the owner's pull request, and the comment on the issue after it                                                                                          | `pull`                                                           |
| `clerk`                    | `handed`, `shut`, `settled` or `kept` | the comment on a source issue after the clerk acts on the pair. A `kept` without `issue` follows the close of a precedent pull request by someone who decides nothing | `pull`, `issue`                                                  |
| `spec-writer`              | `spec`                                | the `Spec` comment on a pull request                                                                                                                                  | `sha`                                                            |
| `executor`                 | `ready`                               | the `Executor` comment on a pull request                                                                                                                              | `sha`                                                            |

- `priority` is `P0`, `P1`, `P2` or `P3`. A missing or other value reads as `P2`. The parser keeps it as it is.
- `pull` is a positive decimal integer without leading zeros. Otherwise the marker names no pull request. `issue` is `open` or `closed`, the state in which the clerk left the issue.
- `entry` and `no-entry` follow a ruling whose Precedent section holds a line other than `none`. They also follow a close for which the journal gave the clerk the precedent job. The journal gives no such job for a close while an `entry` or `no-entry` marker of the issue carries `issue=closed`. The assembly also writes `no-entry` on the issue of a ruling whose precedent it moved into a file.
- `kept` without `issue` is no pair marker. It records that a precedent pull request closed with no decision. The pair stages carry `pull` and `issue` together.
- `department` is a value token. `id` follows "The `id` value".
- `of` is a positive decimal integer without leading zeros. It names the issue closed as completed whose defect has returned.
- `stage=lead` is valid only with `role=patrol`, `role=response-unit` or `role=oversight`, and all of `department`, `id`, `sha`. Otherwise the marker is invalid.
- The response-unit lead writes `department=-` and `id=<path>::<symbol>::<kind>`. The kind is `reported` for a defect and `required` for a requirement. `-` is a value token, also as the path or the symbol.
- The oversight lead writes `department=-`. For a finding about one text, the path is that text and the symbol is the heading that holds the line, or `-`. For a finding about two texts, the path is the one whose path sorts first by bytes and the symbol is the path of the other. The kind is `duplicate`, `conflict` or `stale`. For another fault oversight chooses a word of the value class, and its report says so.
- `paths` lists paths of the precinct, joined by `+`. A path holds ASCII letters, digits, `.`, `_`, `/` and `-`, starts with neither `/` nor `-`, has no `..` part and is not `.`. A writer leaves out a path outside this class, and a path with `--`, which a value cannot hold. With no path left, the marker carries no `paths` field. Investigation writes it on `case`, the court on a ruling, the spec writer on `spec`, and the list of writers stays open. The journal reads it as paths of the work and relates other cases by it. It drops a part outside the class, and the marker still counts.
- `to` matches `[a-z][a-z0-9-]*`. `round` is a positive decimal integer without leading zeros.
- `stage=return` is valid only with `to` and `round`. Otherwise the marker is invalid.
- The prosecutor and the defender write `return`, both with `to=investigation` and `round` equal to the round in which it returns.

A stage not defined here is parsed and kept.

## Precedent

The section `## Precedent` of a court ruling holds its precedent lines. A ruling is a comment with a `conviction` or an `acquittal` marker. No other role writes the section.

- The journal reads every `## Precedent` section of the ruling, in order. A body runs to the next heading of level 2 or higher.
- A fenced block hides a heading. A marker line and an HTML comment belong to no body.
- A list item is one line. A paragraph with one line is one line. Any other non-empty node is a line that fits no form.
- The line `none` means the ruling adds no precedent. `None`, `none.` and any other word fit no form.

| Line                                   | Result                                           |
| :------------------------------------- | :----------------------------------------------- |
| `new <gist>: <rule>`                   | a new precedent                                  |
| `new <gist> for <departments>: <rule>` | a new precedent that binds the named departments |
| `refine <name>: <rule>`                | the rule text of an existing precedent changes   |
| `cancel <name>`                        | an existing precedent is deleted                 |

- `<gist>` matches `[a-z0-9]+(-[a-z0-9]+)*`. `<name>` matches `[A-Za-z0-9][A-Za-z0-9._-]*`. `<rule>` is non-empty text to the end of the line.
- `<departments>` is a list of department names separated by commas, or the word `all`. It stands before the first colon, so no character of the rule reads as a name, and the rule keeps every character after `: `. The names never enter the rule.
- A `new` line without names is a valid line.
- The list of a new precedent is the named departments the journal knows. Without one it knows, the list is the department of the case, or every department when the case has none. Jev may add a department when its probability for that department reaches the threshold that the journal holds, and never removes one from the list.
- `all` is reserved: it means every department and never names a department called `all`. A list that holds `all` beside names means every department too, and its other names count for nothing.
- An empty element in `<departments>` makes a line that fits no form.
- The journal checks each name against the departments the precedent may serve. A name that is none of them is dropped and reported, and it counts as no name. The file holds the list only as the department of the case, when no other name counts.
- `refine` and `cancel` carry no names.
- A `cancel` whose name is outside the class of `<name>` cancels nothing. The journal reports it as `cancel` with no name and `missing`.
- A line that fits no form becomes a new precedent. Its text is the rule. The journal never drops a precedent.
- The journal writes the files. The writer never numbers, names or copies a rule into a file.

Example:

```
## Precedent

- new empty-test-double-conformances for dead-code: An empty conformance of a test double to a protocol is not dead code.
- cancel 2026-09-02-unused-parameter-in-callbacks
```

## Examples

Labels are stable. The test fixture mirrors them.

Valid. `E1` is a lead: the symbol is `Foo::bar` and the path has a space. `E2` is a return.

```
<!-- lawman: role=patrol stage=lead department=core id=src/my%20file.rs::Foo%3A%3Abar::dead-code sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-14T09:30:00Z of=42 -->
<!-- lawman: role=judge stage=return to=patrol round=2 at=2026-10-14T10:05:00Z -->
```

Invalid, in this order. `E3`: duplicate key `round`. `E4`: `--` in `department`. `E5`: lowercase hex in `id`.

```
<!-- lawman: role=judge stage=return to=patrol round=1 round=2 at=2026-10-14T10:05:00Z -->
<!-- lawman: role=patrol stage=lead department=core--api id=src/a.rs::f::dead-code sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-14T09:30:00Z -->
<!-- lawman: role=patrol stage=lead department=core id=src/a.rs::Foo%3a%3abar::dead-code sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-14T09:30:00Z -->
```

`E6`, invalid, inside a fence. The marker is a valid return, but the fence hides it. The outer fence has four backticks:

````
```
<!-- lawman: role=judge stage=return to=patrol round=1 at=2026-10-14T10:05:00Z -->
```
````

Valid. `E7` is a `case` stage, `E8` a charge, `E9` a decline.

```
<!-- lawman: role=investigation stage=case sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-14T11:00:00Z -->
<!-- lawman: role=prosecutor stage=charge sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-14T11:30:00Z -->
<!-- lawman: role=prosecutor stage=decline at=2026-10-14T11:30:00Z -->
```

Valid. `E10` is a defence, `E11` a refute.

```
<!-- lawman: role=defender stage=defence sha=4f1c9a2b7d3e58061a9c4e7b2d0f3a6c8e5b1d94 at=2026-10-15T08:20:00Z -->
<!-- lawman: role=defender stage=refute at=2026-10-15T08:40:00Z -->
```

Valid. `E12` is a conviction, `E13` an acquittal.

```
<!-- lawman: role=court stage=conviction sha=7e3a91c5d0b842f6a1e9c37d58b20f4a6c1e9d37 at=2026-10-16T10:00:00Z -->
<!-- lawman: role=court stage=acquittal at=2026-10-16T10:30:00Z -->
```

Valid. `E14` is an entry, `E15` a no-entry, `E20` a final, `E21` a kept without `issue`.

```
<!-- lawman: role=clerk stage=entry pull=7 issue=open at=2026-10-16T10:45:00Z -->
<!-- lawman: role=clerk stage=no-entry issue=open at=2026-10-16T11:00:00Z -->
<!-- lawman: role=clerk stage=final pull=7 at=2026-10-16T11:30:00Z -->
<!-- lawman: role=clerk stage=kept pull=7 at=2026-10-16T11:45:00Z -->
```

Valid. `E16` is a response-unit lead, `E17` an await, `E18` an out.

```
<!-- lawman: role=response-unit stage=lead department=- id=src/a.rs::run::reported sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-16T12:00:00Z -->
<!-- lawman: role=response-unit stage=await at=2026-10-16T12:10:00Z -->
<!-- lawman: role=response-unit stage=out reason=feature at=2026-10-16T12:20:00Z -->
```

Valid. `E19` is a response-unit requirement lead.

```
<!-- lawman: role=response-unit stage=lead department=- id=SECURITY.md::-::required sha=0123456789abcdef0123456789abcdef01234567 at=2026-10-26T12:10:00Z -->
```
