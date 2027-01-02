# Journey tests

A journey test does what a person does (save a show, close the browser, come
back) against the real server, a real Postgres database and the real job
worker, and then checks the database itself. Nothing of ours is mocked. The
outside companies are: Ticketmaster, Google Places, setlist.fm, Groq and the
rest get canned answers, and any other address is refused.

They prove that the app keeps what it says it kept. They don't prove that the
app works with the real outside services, or that it works on a signed build on
a real phone.

## Run them

```bash
pnpm --filter web build   # the journeys run the built app; `pnpm build` can skip it and leave an old one
pnpm test:journey     # about 20 seconds; needs the dev Postgres on port 5433
pnpm test:journey -g 00B
pnpm test:journey:plans   # the same, on a server with Free, Pass and Pro switched on
```

`apps/web/test-results/journeys/index.json` lists every result.
`apps/web/test-results/journey-stack/` has `server.log` and
`outside-calls.jsonl`, each call the server tried to make to somebody else.
CI runs them in the `Build + Lint + Typecheck` job, where a failure blocks the
merge.

To see that they can fail, `JOURNEY_FAULT=discard-save pnpm test:journey -g 00A`
makes the server say a show was saved and throw it away. The run must end with
`LOST OR DUPLICATED SAVE`.

## On an iPhone

`apps/mobile/e2e/ios-journey/run.mjs` runs the same stack next to an iPhone
simulator: save a show in the app, find it in the database, edit it on the
website, start the app again and read the change; open a notification from a
cold start; sign out, sign in as someone else and go offline without seeing
the first person's show or seat; update a widget; start tonight's Live Activity,
hide its details and see it end. The `Save on a real server (iOS 26)` job in
`.github/workflows/mobile-ios.yml` runs it nightly and on ready PRs that change
native code or the journey itself, and its steps are the commands to repeat it
on a Mac. Its `ios-journey` artifact has the screenshots, Maestro's log and the
server's.

Apple can't deliver to a simulator there, so a stand-in for Apple hands what
the server sent to `simctl push`. The app it builds has native code the store
builds don't ([preview build](push-notifications.md#the-preview-build)), so use
a throwaway checkout. The launch checks in the same workflow use the store
builds' code and made-up answers, and say nothing about saving.

## Use the stack by hand

```bash
pnpm journey:stack                            # starts at http://localhost:3014
pnpm journey:stack token pro_user             # a session for that account
pnpm journey:stack clock +3h                  # moves the server's time; 0 puts it back
pnpm journey:stack run shows/nightly          # runs a job in the app's own worker
pnpm journey:stack fault drop-ack shows.create
pnpm journey:stack signin-as pro_user         # who the iPhone app signs in as next
```

The session goes in the `authjs.session-token` cookie, or in the phone app's
`Authorization: Bearer` header. The database, `showbook_journey`, is dropped
and made again on every start; the stack refuses one that isn't on this
machine. `JOURNEY_PORT` changes the port.

## How it is put together (`apps/web/journeys/`)

| File | What it does |
|---|---|
| `stack.mjs` | Makes the database, starts the built app and its worker, and has the controls above |
| `personas.mjs` | The test accounts, one for each kind of access |
| `preload.cjs` | Loaded into the server before the app: answers outside calls, writes them down, and moves `Date` |
| `fault-proxy.mjs` | Sits in front of the server and breaks one chosen request |
| `observe.mjs` | Reads the database on its own connection, never through the app |
| `*.journey.ts` | The stories |
| `*.plans.ts` | The stories that need Free, Pass and Pro, which are off on the live site |

The app has no switch for any of this. Faults are in a separate process and
the clock is in the preload file, so there is nothing to leave on in
production.

The faults: `discard` answers "saved" without saving, `reject` answers 503
without saving, and `drop-ack` saves and then cuts the line before the answer
is through.

`deliverEmail` posts a message signed the way the mail Worker signs it, and
`modelAnswers` sets what the AI model says about it (`'down'` for an outage).

## Rules

- Check the result in the database through `observe.mjs`, not in the page that
  did the saving. Then open it again in a new browser context.
- Setup may create accounts. Everything after that goes through the app.
- No retries. A save that works the second time is the bug.
  The one exception is opening a tab on the iPhone: about one run in four, the
  system tab bar opened another tab than the one tapped, right after launch.
  The flow taps again, keeps a `wrong-tab-*` screenshot and prints a warning.
- Every new kind of journey gets a control that breaks it on purpose.
- Test accounts have `.test` addresses. A live server refuses those
  (`apps/web/lib/test-identity.ts`) unless its sign-in list names them.
