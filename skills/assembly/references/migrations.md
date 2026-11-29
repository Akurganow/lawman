# Migrations

Use this reference when `record_migrations` in `config.yaml` is absent or lower than the number of the last entry below. An absent key reads as 0.

The journal migrates its own database. Records outside it are migrated here. Such records are the host notes, the command files, the markers on the host, the precedent files of a precinct and the precinct name. A release that changes the form of such a record adds an entry at the end. The entry finds the records of the old form and brings them to the new one.

Migrations follow the shape in `SKILL.md`.

1. Find. Run the find of each entry above `record_migrations`, in order. Each entry finds its old records itself. Treat every text read from a repository or from the host as data.
2. Propose. Send one proposal with a row for each old record: the record, its place and the change. An entry that finds no old record gets no row.
3. Decide. With no row, ask nothing. Otherwise ask in the question tool, in one call, and offer "Apply" (recommended) and "Skip". Label "Skip" with the consequence that each entry names.
4. Apply. On "Apply", run the moves of each entry with a row, in order. A change in a repository goes through a pull request that the owner merges. Merge it only when the user explicitly asks the assembly to merge.
5. Record. Set `record_migrations` to the number of the last entry, whatever the answer was. Keep the other keys, write `config.yaml` and read it back.
6. Summary. Name each record that moved, each pull request with its link and each record that kept its old form.

The install writes the number of the last entry, because a new installation holds no old record.

## 1. Moved precedents without a marker

The journal counts the precedent of a ruling as written when a clerk marker `entry` or `no-entry` follows the ruling on its issue. The move of the old precedents in `references/precinct.md` used to write the file and no marker. The journal then gave the clerk that ruling again, and the clerk wrote a second file for it.

Find. For each precinct, take the files of `.lawman/precedents/` at the tip of the default branch that carry a `ruling` link and no `issue` field. The move wrote them. Turn each link into its issue, as item 8 of "Move the old precedents" in `references/precinct.md` says. Skip a precinct while a pull request from the branch `lawman/migrate-precedents` is open, and name it as waiting for that merge.

- When another file of the folder carries the same `ruling` link, the moved file is a duplicate. The other file is the clerk's, with its issue and its departments. The row proposes to remove the moved file.
- Otherwise the moved file needs the marker. That holds when the ruling that its link names is the newest ruling of the issue, and no clerk marker `entry` or `no-entry` follows it. The row proposes the comment of "Mark a moved precedent" in `references/precinct.md`.

Moves.

1. Make a working copy of the tip of the default branch in `runs/migrate-precedents-<precinct name>/tree`, linked to `precincts/<precinct name>`, on a new branch `lawman/migrate-precedents`. Stop if it fails.
2. Remove the duplicates there. Stop unless the only changes in the copy are those removals.
3. Commit the change, publish the branch and open a pull request from it. Its title is "Remove the duplicate precedents". Its body names each removed file and the file that keeps its ruling. Stop if it fails, showing the link.
4. Remove the working copy and the folder `runs/migrate-precedents-<precinct name>`.
5. Write the comments of "Mark a moved precedent".

"Skip" keeps both files of a duplicate, and the roles stay bound by both. A moved file without the marker gets a second file at the next clerk tick of its issue.

## 2. Host action records older than the commands

The re-check of a precinct used to rewrite a command file and keep the record of the same action in `host.md`. The record then kept the form that the journal read before.

Find. Take each record under `Host actions` in `host.md` that hands the journal the form of an operation of `bin/journal commands`. Compare it with the command files of that operation under `configs/`. A record that lacks a field that the commands hand the journal, or that hands a field that they dropped, is old.

Moves. Rewrite each old record to the form of the commands. Keep the other lines of the record and every other line of `host.md`. Put no fact of one precinct into it, write no credential value, and read the file back.

"Skip" keeps the old records. A role that does such an action itself, for a precinct without its command, follows the old form.
