---
name: vulnerabilities
contract_version: 1
---

## Mission

Find a dependency whose pinned version a catalog record names as affected. The
journal checks the precinct's list of pinned dependencies against the catalog
and prints the matches. A match is the finding. The patrol guesses nothing about
vulnerabilities. Test: does the catalog name a record for the version that the
tree pins at this place?

## Kinds

| kind       | meaning                                                                    | measurement                                                                                                                                                                                              |
| :--------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `advisory` | A place in the tree pins a release that a catalog record names as affected | The journal's output for the match, verbatim, whose identity carries the place. In Not checked, one line `Source: catalog <record identifier> <package>`, with the package named as the catalog names it |

## Where to look

Every place in the precinct's tree that lists dependencies, as the
installation's record for the precinct says. The patrol takes the list by that
record, sends it through the journal and files each new match the journal prints.
Read a dependency list even when Not judged lists its path.

## Not findings

Severity filters nothing. A match of any severity is filed. It is filed also
when the precinct asks for private reports of vulnerabilities, because the
catalog has already published the record. The law and the
recorded answers exclude the rest.

## Proof

The list sent through the journal replaces the pattern search and its positive
control. Quote the journal's output for every part sent, and the number of
entries sent.

A match with a record is a confirmed fact. No step of doubt, attack or
confidence cuts it. Only a recorded reason closes a candidate: a precinct's
recorded answer. A precedent keeps a candidate out only as the
law's Precedents section says, and the lead names the precedents that fit it.

An empty list for a tree that names dependencies proves nothing. Report it in
Blockers, and Coverage names the tree as not reached.

Coverage says whether the list was sent and whether the empty-list rule above held.
A dependency that the recorded reading did not name is beyond this check. State
the class you could not check.

## Anchors

No value threshold and no order by value apply. The Cost and risk line reads
from the match alone. Confidence is `confirmed`. Effort and Risk each get one
value, with a stated reason drawn from the match alone. The patrol reads no
fixed version, so the page claims none.

## Judged by

none

## Lead body

Add one section, `Where it lands here`, after `Why it is advisory`: the place
in the tree that pins the version. `What` names the place, the package and the
record that names its version. `Why it is advisory` gives the record identifier
and the pinned version. Confidence is `confirmed`.

## Identity

`<place>::<record identifier>/<package>::advisory`.

- The place is what the reading reports for the entry, as the journal prints it.
- The record identifier and the package are as the catalog names them.

No version, line number or count enters the identity.
