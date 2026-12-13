<!--
Shared PR template: identical in tiny-transit, showbook and vacation-price-tracker.
Change it in all three together. Fill in every section; write "None" rather than deleting one.
Human contributors can write "None" under "What the agent decided".
-->

## Summary

<!-- What changed, in one to three bullets a reviewer can read in ten seconds. -->

## Why

<!-- The problem or request behind it. Link the issue, brain note or earlier PR if there is one. -->

## Before and after

<!--
Required for any visible change, on every surface it touches (web, mobile app).
Before = main, after = this branch: same screen, same data, same crop.
Phone width (390x844) at least; desktop too if the layout differs.
Say which data the shots use (live, a fixture, seed data).
Use the table, or stacked full-width images labelled Before and After if that reads better.
Add rows for light and dark, or for each surface, as needed.
Host images on the repo's screenshot branch (named in its CLAUDE.md or PR skill),
never on main or this branch. From a fork, drag the images into the PR instead.
No visible change: replace the table with "No visible change."
-->

| Before | After |
|---|---|
|  |  |

## Decisions

**What the user decided:**
<!-- Calls the user made for this PR, quoted or closely paraphrased. "None" if there were none. -->

**What the agent decided:**
<!-- Calls the agent made on its own (approach, trade-offs, naming, what to leave out), so the user can overrule any of them. -->

## Scope

<!-- Surfaces touched (web, mobile, API, worker, data). Anything deliberately left out, and where it is tracked. -->

## Checks run

<!-- Commands and results (typecheck, tests, build, e2e), plus anything checked by eye. -->

## Not verified

<!-- What wasn't checked and why. Known risks. -->
