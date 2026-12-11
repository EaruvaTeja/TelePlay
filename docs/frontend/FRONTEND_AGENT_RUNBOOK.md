# Frontend agent runbook (E-plan)

Read this before any E-task. It applies on top of the rules in `docs/frontend/FRONTEND_UPDATE_PLAN.md`.

## Owner instruction on PRs (dated 2026-12-11)

The older rule in `PROGRESS.md` says the agent never creates or merges PRs. For the frontend update only, the owner has instructed: the agent creates a PR for each finished E-task into `frontend-production`, and the owner reviews and merges it. The agent never merges. The agent never pushes to `main`.

## Steps for every task

1. **Read the state.** Open `FRONTEND_PROGRESS.md` and `FRONTEND_UPDATE_PLAN.md`. Find the first unchecked E-task whose prerequisites are merged. Do not start a task whose decision (D1 to D6) is not approved.
2. **Cut the branch.** From the latest `origin/frontend-production`, create `E<n>/<work-name>`. Never reuse a branch that a previous task used.
3. **Do the sub-tasks in order.** For each sub-task:
   - change only the files on its allow-list;
   - run the gates it names;
   - tick its box in `FRONTEND_PROGRESS.md`;
   - commit with the message `E<n>.<x>.<y>: <short description>`.
4. **Run the full gates** from plan section 3 on the branch.
5. **Check the boundary.** Confirm no change under `backend/` or `deploy/`, and that `main` is not in the push target.
6. **Push the branch** to `origin` under the same name.
7. **Open the PR** into `frontend-production` with the PR template below.
8. **Stop.** Wait for the owner to review and merge. Do not start the next E-task until the previous PR is merged.

## PR template

Title: `E<n>: <work name>`

```
## Summary
<one paragraph: what this group changes and why>

## Sub-tasks
- [ ] E<n>.x.y: <description> (commit <sha>)

## Files changed
<list each path, grouped by sub-task>

## Gates
- typecheck: pass / fail
- lint: pass / fail
- tests: <count> pass (previous <count>)
- build: pass / fail
- visual suite: <screens and viewports> pass / fail / not yet applicable

## Boundary checks
- backend/ and deploy/ unchanged: yes / no
- MediaPlayer.tsx changed: no / yes (E4 only, colour strings only, diff attached)

## Review notes for the owner
<anything the owner should look at first, including screenshots of the diff>
```

## Forbidden actions

- Pushing to `main`, merging any PR, or deleting a branch that someone else owns.
- Touching `backend/`, `deploy/`, database schema, env files or any API route.
- Changing `MediaPlayer.tsx` outside E4, or outside the colour-only scope of E4.
- Deleting or editing anything in `design/` except the E4.2.1 addition.
- Writing a token, password or secret into any repo file, commit message, PR text or log. Use the session's credentials; never paste them.
- Renaming a storage key or an exported function.

## When a check fails

- Stop the task. Do not skip a gate.
- Record the failure and its cause in the progress log.
- Fix on the same branch and re-run the whole gate set.
- If the fix needs a decision, stop and ask the owner. Do not decide it yourself.
