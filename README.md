# Workout-Master / Body Sculpt 2.0

This upgrade preserves the original Supabase project, email/password accounts,
and the `public.body_sculpt_profiles` table. It adds stable IDs, transactional
per-account IndexedDB storage, history, routines, calculator and plate options,
recovery snapshots, and the offline PWA shell.

## Run and test
Serve over HTTPS or localhost, not `file://`:
```sh
npm start
npm run check
npm test
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
node tests/browser.mjs
```
The browser test uses a mocked Supabase SDK and disposable accounts, not the live
database. GitHub Actions runs source and model/storage/cloud tests and a Chromium
mobile-viewport workflow. Before deploying, test a real Supabase test account
and Safari/iOS on your configured GitHub Pages origin.

## Supabase and migration

The existing project URL and browser-safe publishable key are in
`js/cloud-config.js`. No service-role key is needed or permitted. Existing
`supabase-setup.sql` defines the original profile table and user-only RLS
policies; do not rerun it unnecessarily on an existing project. No database
migration or production record modification is required by this branch.

On login v2 fetches that user's profile before making workouts visible. The
older `schemaVersion: 1` cloud data is migrated in memory to stable IDs, preserving
weights, reps, group/exercise names, settings and compatible images. A later edit
or explicit sync writes schemaVersion 2 to the same user row. An account's
first profile is only created after a successful lookup confirms there is no row.
Unowned legacy browser records are **not** imported into an account automatically.
If there are unsynced values from v1, log into the old app, export them and import
that backup after upgrading. All existing v1 cloud data is read without making
up historical sessions. Unsupported images or invalid legacy entries are noted.
V1 backups and v4/v2 local exports are supported; v5 backups include history.

**Before deployment:** export backups from the previous app, close old app tabs
and avoid using the older code after a profile has been upgraded. Older clients
are unaware of the new schema and can overwrite a cloud row with old data; the
new client detects conflicting versions but cannot prevent an old client from
writing. Do not deploy v1 and v2 to the same accounts in parallel.

## Sync and privacy

Each authenticated UUID uses a separate IndexedDB database. Sign-out hides the
workout data and closes that account's local database; a different account
cannot open it through the UI. Local account caches remain on the device for
offline/unsynchronized data and are **not encrypted**; avoid shared devices
where another person has operating-system or developer-tools access.
Offline use requires a previously cached account and a locally available
Supabase session/SDK; new login and expired-session refresh require connectivity.
On online edits, a local transaction commits then a debounced cloud save runs.
The client compares the server's `updated_at` value before writing; mismatched
remote changes show an explicit resolution dialog with both backup options.
No silent last-writer-wins overwrite is performed by v2. The original server
RLS remains essential; the app does not use admin credentials.

Recovery retains one previous local snapshot before destructive operations.
Export regular JSON backups and store them safely. Do not rely on local storage
alone if the device is cleared or lost. Rest timers, charts, completed sets and
routines are part of the migrated application, but old latest-value data is not
fabricated into workout history.

## PWA and calculator

The app shell is cached for offline reload after first successful access on
HTTPS/localhost; the Supabase browser SDK is cached too. Authentication/API
responses and remote images are never cached by the service worker. Installation
varies by browser. The shared calculator estimates 1RM, supports configurable
rounding, and applies plans by exercise ID. Swipe left on Home to open the standalone plate calculator, swipe right to return, or use the Calculator and Home buttons. Plate calculations never change workout data; exercise rows show only set, reps, weight and (during a workout) completion. Only actual
completed rows enter history. The dark/gold layout restores the uncluttered muscle-group grid and press-and-hold Edit/Delete controls. Groups also have keyboard-accessible options (Shift+F10 or Muscle Group List). Account, sync, layout and backup tools live in Settings; exercise options are tucked into a compact menu.

The v2 implementation is modular under `js/` with styles in `css/`.
The old `body-sculpt-cloud-configured.js` filename is retained as a compatibility
notice; its project configuration is now in `js/cloud-config.js`, and
authentication and sync code live in `js/cloud.js` and `js/app.js`.
