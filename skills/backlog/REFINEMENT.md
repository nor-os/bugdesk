# `/backlog refine` — the refinement pass

Refinement is the one operation in the backlog that has a **definition**, not
just a convention. Everything else is judgment; this is a gate.

It is a gate in the literal sense too: **an unrefined item does not get worked
on.** See "Working on an item — the sequence" in [SKILL.md](SKILL.md) — this
pass is step 0 of it, and it is pushed on its own before anything is claimed.

```
/backlog refine                 refine the draft items that are ready to be refined
/backlog refine <ref>           refine one item
/backlog refine <epic>          refine the epic and everything under it
/backlog refine phase <name>    refine every draft in a phase
```

**Tasks are not refined.** A task has no `refined` state at all — it goes
`draft → in-progress → done`, so there is no transition for this pass to run it
through.

That is about the LADDER, not about the criteria. **A task does not inherit its
parent's acceptance criteria**; it has its own, or none. Writing criteria on a
task is perfectly reasonable when what "done" means for that step is worth
stating. What tells you a task is really a story is the SIZE of what you are
writing — an independent estimate, and criteria that describe an outcome
somebody outside the work would notice.

An item is **refined** when someone has answered three questions about it:

1. **What does done look like?** → acceptance criteria
2. **How big is it?** → an estimate
3. **What does it belong to?** → a parent

Until all three are answered, nobody can pick the item up without first
re-deriving the answers themselves, which is the actual cost of an unrefined
backlog: not that it's untidy, but that every item is re-thought by whoever
touches it next.

## The checks

These five are enforced identically by the BugDesk UI (`REFINEMENT_RULES` in
`ui/js/ticketdesk/backlog_data.js`) and by you. **They must agree** — an agent
that marks something refined which the UI still lists as incomplete is worse
than no check at all, because now the two disagree in front of the user.

| # | Check | Fails when |
|---|---|---|
| 1 | Has a title that names the outcome | title is under 8 characters |
| 2 | Has a description | description is empty, or still the `_(no description provided)_` placeholder |
| 3 | Has at least one acceptance criterion | `## Acceptance criteria` is empty or still `_(not refined yet)_` |
| 4 | Has an estimate | `points:` is empty — unless the type hides `points` |
| 5 | Sits under a parent | `parent:` is empty — **epics are exempt**, and so are projects and any type of the project's own whose `parents` is `[]` |

A type of the project's own is refined only when its lifecycle has a status
holding the `ready` role (see *Record types* in [SKILL.md](SKILL.md)); the pass
moves it there, not to `refined`, and runs the same five checks.

If any check fails, the item stays `draft`. Say which check failed and what you
need in order to pass it; don't quietly promote it anyway, and don't invent an
estimate to satisfy check 4.

## Writing acceptance criteria

This is the part that actually takes thought. The rest is bookkeeping.

**One observable outcome per line, written from outside the system.**

```markdown
## Acceptance criteria

- [ ] An unauthenticated user hitting /app is redirected to the IdP
- [ ] A successful callback creates a session and lands on the page they asked for
- [ ] Revoking the grant at the IdP logs the user out within 60s
```

Not:

```markdown
- [ ] Add an OIDC client            ← a task, not an outcome
- [ ] Auth works                    ← unfalsifiable
- [ ] Refactor SessionManager       ← an implementation detail
- [ ] Fast                          ← no threshold, so nobody can ever tick it
```

Tests to apply to each line:

- **Could someone who didn't build it check this?** If only the author can tell,
  it's an implementation note.
- **Is there a number where there should be one?** "within 60s", "under 200ms",
  "for up to 10k rows". A performance criterion without a threshold cannot be
  met or missed.
- **What happens when it goes wrong?** The unhappy path is where the
  disagreement always turns out to be. At least one criterion should cover it.
- **Is this the story's job?** If a criterion belongs to a sibling story, move
  it there — that is a refinement outcome too.

Three to seven criteria is the usual range. One is suspicious. More than about
eight usually means the item is really two items, and **splitting it is the
right refinement result** — file the second story, parent it the same way, and
say so in a comment on the original.

## Estimating

`points:` is free text; use whatever the project already uses (look at the
other items before inventing a scale). What matters:

- Estimate the **whole** item, including review and the unhappy paths.
- If you can't estimate it, that is a finding, not a failure: the item needs
  splitting or a spike. Say so, leave it `draft`, and write the reason in a
  comment.
- Don't re-estimate an item that is already `in-progress` to make a number look
  better. The original estimate is the record of what was believed at the time.

## Parenting

An unparented story is the single most common thing refinement fixes, and the
most consequential — it's why work disappears from a phase report.

- Story → its epic. Task → its story (or an epic directly, if a task genuinely
  needs no story around it).
- If nothing fits, the missing thing is usually an epic. Propose it; don't
  force the story under the nearest epic that half-matches.
- Never set `phase:` on a story or task to compensate for a missing parent. The
  phase is inherited, and a hand-copied one drifts.

## The pass, end to end

For each item you're refining:

1. **Read it,** and read its siblings under the same parent. Most refinement
   problems are visible only in context: two stories that overlap, a criterion
   that belongs next door, an epic that's really a phase.
2. **Run the five checks.** Note which fail.
3. **Fill the gaps you can fill** from the description, the linked bugs, and
   the code. Write the criteria first — they usually change the estimate.
4. **Ask about the gaps you can't.** An estimate you invented and a criterion
   you guessed are worse than a `draft` that says what it's waiting on.
5. **Split if it wants to split.** Write the new item, parent it, refine it too.
6. **Set `status: refined`** only when all five checks pass, append the matching
   `## History` line (`- <date> · <your agent> · status: draft -> refined`), bump
   `updated`, and **leave a comment** recording what you did:

   ```markdown
   ### 2026-09-10 · norman_agent

   Refined: 3 acceptance criteria (added the revoke case, which the description
   didn't mention), 5 points, parented to EPIC-0001. Split out STORY-0009 for
   the admin-side revocation UI — it needs a different reviewer.
   ```

   That comment is the record of a decision. "Refined." on its own is not.

7. **Commit and push it, on its own** — ahead of claiming anything:

   ```
   STORY-0007: refined

   3 acceptance criteria, 5 points, parented to EPIC-0001
   ```

   Separate from the work because it is a different kind of decision, and the
   one the human is most likely to want to change. An agent that writes its own
   acceptance criteria and then satisfies them has marked its own homework;
   pushing them first, on their own, is what keeps that honest.

8. **Report back** in one block: what you refined, what you split, and what is
   still `draft` and why. The last list is the useful one — it is the agenda
   for the next conversation with the human. **Say what criteria you wrote** —
   if the user is there, this is their moment to correct them, before anything
   has been built against them.

## When NOT to refine

- **An item nobody plans to build.** Refining the whole backlog is busywork;
  refine the next phase. `/backlog refine phase <name>` exists for this.
- **An item already past `refined`.** Editing criteria on something
  `in-progress` moves the goalposts mid-flight. If the criteria are genuinely
  wrong, say so in a comment and get agreement before changing them.
- **An epic, beyond checks 1, 2 and 4.** An epic's acceptance criteria are its
  stories. Give it a description worth reading and a phase, and refine the
  stories underneath.
- **A task, at all.** It has no `refined` state, and the UI rejects the
  transition — but you are writing the file, so nothing stops you except this
  rule. Give it criteria if they are worth writing; that is not refinement, it
  is just saying what done means. See the note at the top.
