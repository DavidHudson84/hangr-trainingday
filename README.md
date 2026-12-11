# Hangr TrainingDay

Staff training for Hangr businesses: courses with quizzes, guides, hands-on sign-off by a named trainer, and a who-is-trained matrix.
Live at https://trainingday.hangr.au/ (a push to `main` is a live deploy).

Office and managers sign in with their Hangr login and authenticator code. Plant and drivers sign in with their SameDay name and PIN (`#/pin`); a PIN session opens only that person's own training and signs out after 10 minutes idle.

All data lives in the Hangr Ops Supabase project, schema `training`, which the browser can't read directly. Everything goes through the `public.tr_*` functions (hangr-ops migrations 0086-0087); quizzes are marked in the database and the answers never reach the browser. Guide pictures come from the `trainingday-files` function as one-hour signed links.

No staff names, PINs or keys belong in this repo. The key in `app.js` is the publishable key, which grants nothing by itself.

How-to guides published to Hangr Ops Training appear here automatically as guides (hangr-ops migration 0105). This app's own guides are `trainingday-staff` and `trainingday-trainers` (sources in the AIOS workspace, `outputs/hangr-guides/`); update them when a screen they show changes.
