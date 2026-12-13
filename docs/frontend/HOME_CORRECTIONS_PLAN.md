# Home screen corrections (H-plan): plan only, no code yet

Date: 2026-12-13
Status: **PLAN.** No code is changed by this document. Work starts after the owner approves the decisions in section 4.
Base: `frontend-production` at `3c8f180` (E3 merged, PR #59).
Scope: the home screen only (`web/src/components/FileBrowser.tsx` and its `home/` modules). No backend, database, API, login or player change.
Live check: the preview at `https://frontend-production.teleplay.pages.dev/` works with the server CORS list updated (see `docs/DEPLOYMENT.md` for the origin list). The corrections below were found on that preview.

## 1. What the owner reported (the list so far)

| # | Report | Where it lives | Current behaviour (from code reading, to be confirmed on the preview) |
|---|---|---|---|
| R1 | The loading state is wrong, on first load and whenever the page is loading | `SkeletonGrid`, `FileBrowser` loading branch | A grid of eight placeholder cards only on the first load. No indication while a refresh or a page loads. |
| R2 | The delete popup is wrong | `DeleteConfirmModal.tsx` (single file, global, from App.tsx) and `BatchConfirm` (several files, in FileBrowser.tsx) | Two different dialogs for the same action. Neither follows the approved design's dialog. |
| R3 | Refresh does not work | `refresh()` in `FileBrowser.tsx`, the Refresh button in the admin header and the More menu | `refresh()` only refetches the lists. It shows no progress and no result, so it looks as if nothing happened. |
| R4 | Manage: delete is not built correctly | Manage mode: the batch bar, the card's Delete button, the dialogs | The card's first press only focuses its Delete button; the batch flow is a separate dialog; there is no clear "delete" path for one card in several-select. The design's manage behaviour is not matched. |
| R5 | The Thumbnails switch should be inside Manage | Header `admin-inline`, More menu, and the Manage area | Today the switch is in the header (all roles) and in the More menu. The owner asks for it inside Manage. See decision D9. |
| R6 | The footer is not built correctly | `HomeFooter.tsx`, placed at the end of the scrolling `<main>` | The footer sits after the library inside the scroll area, so it appears only at the bottom of a long list, and its text is not the design's layout. |
| R7 | Remove the Continue watching section; only All videos remains | `FileBrowser.tsx` continue section, `continueWatching` query, `design/hearth-home-v6.html` | The design v6 contains the continue section. This is a design change, not only a code change. See decision D10. |
| R8 | "And so on, many things" | to be listed by the owner in the next chat | Not yet listed. The owner will add each item; each new item gets an ID (R9, R10, ...) and a section here. |

## 2. How the work is organised

- **H0 (this document):** the plan and decisions. Docs only.
- **H1 design amendment (v7):** a copy of `hearth-home-v6.html` with the changes the owner approves (R5, R6, R7 and any later ones). The owner approves the rendered v7 before any code, the same gate as E3.0.0.
- **H2 to H7:** one task per report, each on its own branch `H<n>/<work-name>`, base `frontend-production`, PR to `frontend-production`. The owner reviews and merges each PR. Nothing goes to `main` from this plan.
- Each task has an acceptance test before its PR opens, and the whole-screen comparison with the approved design (`home.visual.spec.ts`) is updated to the new design (v7) in H1.

## 3. Tasks (after approval)

**H1 Design amendment v7 (branch `H1/design-v7`).** Copy v6 to `design/hearth-home-v7.html`. Apply only the approved changes (R5 placement, R6 footer, R7 remove continue section). Add the loading state design (R1) and the delete dialog design (R2) if the owner approves them. Acceptance: owner approves the rendered v7 at tv, laptop and phone, for admin and guest.

**H2 Loading state (R1).** Branch `H2/loading-state`. A visible loading indicator while a page loads and while Refresh is running (not only on the first load), matching the design's loading state. Acceptance: test that a slow page request shows the indicator, and that it disappears when the data arrives or fails.

**H3 Refresh (R3).** Branch `H3/refresh`. Refresh shows progress while it runs and a clear result when it finishes ("Library updated" or the error with Try again). It refetches the library and the continue data (if still shown). Acceptance: test that clicking Refresh shows progress, that a successful refresh shows the result, and that a failed refresh shows the error.

**H4 Delete dialog (R2).** Branch `H4/delete-dialog`. One dialog for single and batch deletes, built to the design (v7). Cancel takes focus, Escape cancels, and the title names the file or the count. The old `DeleteConfirmModal` is replaced on this screen. Acceptance: tests for one file and for several files, Cancel focus, Escape, and that exactly one request is sent.

**H5 Manage and delete (R4, R5).** Branch `H5/manage`. Manage mode works as the design specifies: the batch bar, select several, select all, and delete for one card and for several, all through the H4 dialog. The Thumbnails switch moves inside Manage (R5, per D9). Acceptance: tests for manage on/off, one-card delete, batch delete, and the switch inside Manage at tv, laptop and phone.

**H6 Footer (R6).** Branch `H6/footer`. The footer sits at the bottom of the screen in the design's place (v7), not inside the scroll area. Its text follows the design. Acceptance: visual comparison of the footer region with the design at all three sizes.

**H7 Remove Continue watching (R7).** Branch `H7/remove-continue`. The continue section, its query and its rail are removed from the home screen. The All videos section becomes the only library section. Acceptance: no continue section in the DOM; the library behaves as before; the whole-screen comparison passes against v7.

**H8 Further items (R8, R9, ...).** Added here when the owner lists them.

Each task ends with: typecheck, lint, unit tests, build, the full visual and behaviour suite at tv, laptop and phone, and the PR with the owner's review checklist.

## 4. Decisions the owner must make

**D8 (still open from E2): show or mask the typed digits on the login screen.** The design shows the digits; the previous screen masked them with dots. Recommendation: mask them (dots) — a family code on screen while it is typed is a privacy risk on a shared screen. Needs owner approval; the login screen is not part of H1–H7 unless the owner asks.

**D9: Thumbnails switch inside Manage.** The owner asked for the switch to be inside Manage. The approved design (D7) also gives guests the switch, and guests have no Manage. Options:
- **A (recommended):** The switch is inside the Manage area for admins, and guests keep a switch in their own More menu (D7 is kept for guests). Admins get one place to manage the library display; guests keep their viewing choice.
- **B:** The switch is inside Manage only, and guests lose it. This reverses D7, which the owner approved in this PR.
Recommendation: A. Needs the owner's choice.

**D10: remove the continue section.** This changes the approved design (v6) and the E3 acceptance. Recommendation: approve, because the owner asked for it explicitly. The design becomes v7 (H1). The continue data (`continue-watching` endpoint) stays in the backend; only the home screen stops showing it.

**D11: footer content.** The design's two lines are "Private family library." and "Up to N devices can stream at once." Recommendation: keep both, placed at the bottom of the screen (H6). Needs confirmation of the wording.

**D12: one delete dialog.** Recommendation: one dialog for single and batch deletes (H4), built to the design. The old global `DeleteConfirmModal` is then used only where it is still needed elsewhere (to be checked in H4); if nothing else uses it, it is removed.

## 5. Risks and checks

- **Preview only:** all reports are from the preview. Each fix is checked on the preview after its PR is merged to `frontend-production`.
- **TV and phone:** the owner's devices are the final test; the automated tests cover the browser only.
- **The preview origin list:** the server's `CORS_ORIGINS` must keep `https://frontend-production.teleplay.pages.dev` (done in the last step). Any new preview alias needs the same change.
- **Rollback:** each task is one PR; `git revert` of its merge commit restores the previous behaviour.

## 6. Out of scope

Backend, database, the login screen (except D8 if approved), the media player (E4, owner-run in its own branch), and `main`.
