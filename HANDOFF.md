# Tasks for the next Claude session

Read `CLAUDE.md`, `README.md`, `qol-01.md` and `gcode-ui.md` first.

## State

- Live page: https://jagerwayne.github.io/lathe/ (from `main`). Version 0.9 is live.
- Work branch: `claude/trusting-albattani-mxix8p`.
- Version 0.10 (speed: keep 60 frames per second while cutting) is in progress in the cloud session.
  Check `config/version.json` on `main`. If it shows 0.10, it is finished.

## Task

Do all 74 improvements in `qol-01.md`, most important first. Use subagents for every task.
Work in small releases, in the order of the table "Suggested order, in small releases".
`qol-01.md` calls its first release 0.10. The speed fix takes 0.10, so start the list at 0.11.

## Release rules

1. Raise `version` in `config/version.json` by one step (0.10, 0.11, ...).
2. Run `node --test tests/*.test.mjs`.
3. Test the change in a browser at 360x640 and 412x915.
4. If the tests pass, push to the work branch and to `main`. The owner approved this.
5. Check the live page shows the new version with no errors.

## Watch out

- The inline loader list in `index.html` must name every file. `tests/loader.test.mjs` checks it.
- Content blockers block some file names on `github.io`, for example `fullscreen.js`.
- Settings belong in `config/*.json`.
- The browser test scripts of the cloud session are not in the repo. Write your own Playwright tests.
