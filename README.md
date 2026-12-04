# Recipe Manufacturing Manager

A simple full-stack recipe management app for importing spreadsheet formulas, editing draft recipes, calculating batch quantities, publishing locked recipe versions, and printing final recipe cards.

Repository:

```text
https://github.com/Jmetschke/recipe-workbook.git
```

## Run Locally

```bash
npm install
npm start
```

Then open:

```text
http://localhost:3000
```

## What Is Included

- Express backend with SQLite local database.
- Plain HTML/CSS/JavaScript frontend.
- XLSX import preview using the `xlsx` package.
- Flexible import handlers for:
  - Stick/topical workbooks with `recipe`, `ingredient list`, `SOP instructions`, and `ingredient and cost` sheets.
  - Gummy / melt-to-make workbooks with multiple formula variant sheets.
- Draft recipe editing.
- Batch, yield, active ingredient, percentage, and cost calculations.
- Publish-only version history.
- Locked published version snapshots.
- Printable browser recipe card.
- Starter seed data for one topical stick rub and one gummy formula.

## Resin Blend Calculator

Choose **New Recipe → Resin Blend Calculator**. Use **Add Distillate** and **Add Resin** to enter at least two oils in any combination, then enter the jar count under **Mix vessels used**. Each line records its total grams across all jars. Potency %, terpene %, and Metrc numbers are optional for each oil. Percentages use 0–100, including values below 1 (0.5 means 0.5%).

Set **Target total terpene %** to the desired terpene content of the finished mix, including terpenes already in the distillates and resins. Enter every oil’s terpene % to use this target (0 for a known zero). Leave the target blank to blend oils without adding terpenes.

For starting oil mass `O`, existing terpene mass `E`, and target fraction `T`, required pure terpene addition is `(T × O - E) / (1 - T)`. The calculator shows the addition for the whole batch and each jar. Targets below the starting content or at/above 100% cannot be achieved by adding pure terpenes.

Add one or more terpene lines and split the required addition using **% of terpene blend**; these shares must total 100%. Added lines assume pure terpenes with no potency. All ingredients are divided evenly across jars, with no processing loss deducted. Estimated potency is weighted by mass and accounts for dilution from added terpenes. Missing percentages remain unknown.

Previously saved recipes retain their recorded addition percentages. **Use Target Total Terpene %** converts their line percentages to blend shares and, when starting terpene content is known, carries forward the equivalent final target. Published snapshots retain their original calculations.

Use **Print Jar Recipe** for the identical recipe to repeat in every jar. Save drafts, lock/unlock the formula, publish snapshots, and export/import templates as usual. Published cards and PDFs preserve the original inputs and per-jar amounts.

Run calculation and isolated database tests with `npm test`.

## Import Flow

1. Open Import.
2. Upload an `.xlsx` workbook.
3. Review detected format, sheets, and normalized recipe variants.
4. Correct recipe name, product type, flavor, batch size, potency, target mg, and notes.
5. Create draft recipes.

Imported recipes remain editable drafts until you click **Publish New Version**.

## Versioning Rules

- Saving a draft does not create a version record.
- Publishing creates the first version as `v1.0`.
- Later publishes increment as `v1.1`, `v1.2`, `v1.3`, and so on.
- Published version snapshots are read-only and stored in `recipe_versions`.
- Editing a previously published recipe marks it as draft work with unpublished changes.

## Database

Local development uses:

```text
data/recipes.db
```

The schema uses simple SQLite-compatible tables:

- `recipes`
- `recipe_ingredients`
- `recipe_steps`
- `recipe_versions`
- `import_jobs`
- `ingredients_master`
- `settings`

## Turso Notes

The app uses a libSQL-compatible database client. Local development writes to SQLite at `data/recipes.db`. On Render, it automatically writes to Turso when both Turso environment variables are present.

Render environment variables:

```text
TURSO_DATABASE_URL=
TURSO_DATABASE_TOKEN=
DATABASE_PATH=
PORT=
```

`DATABASE_PATH` is only needed for local SQLite overrides. Render should use `TURSO_DATABASE_URL` and `TURSO_DATABASE_TOKEN`.

For local SQLite override:

```bash
DATABASE_PATH=/path/to/recipes.db npm start
```

## Progressive Web App

The Express static frontend lives in `public/` and is installable as an internal PWA when served over HTTPS (as it is on Render). Its PWA pieces are:

- `public/manifest.json`: app identity, standalone display settings, colors, and install icons.
- `public/icons/icon-192.png` and `public/icons/icon-512.png`: Android and iOS Home Screen artwork.
- `public/service-worker.js`: a deliberately small online-first app-shell worker.
- `public/index.html`: manifest, theme, mobile-web-app, and Apple Home Screen metadata.
- `public/app.js`: service-worker registration after page load.

The service worker never intercepts `/api/` requests or cross-origin requests. Recipe data therefore continues to come directly from the live Express/Render routes backed by Turso and is not stored in the browser cache. Only same-origin frontend assets have an offline fallback.

### Test installation

Use the deployed Render HTTPS URL for device testing. Localhost can verify registration on a development computer, but a phone must use a secure reachable URL.

On iPhone or iPad Safari:

1. Open the Render URL in Safari and let the page load.
2. Tap **Share**.
3. Tap **Add to Home Screen**, confirm the name, and tap **Add**.
4. Launch the new Home Screen icon. Confirm it opens without Safari browser chrome.
5. Open a recipe and save a harmless test change to confirm live API/Turso access still works.

On Android Chrome:

1. Open the Render URL in Chrome and let the page load.
2. Open the Chrome menu and choose **Install app** or **Add to Home screen**.
3. Confirm installation, then launch the icon from the Home Screen or app drawer.
4. Confirm the app opens in standalone mode and a normal API-backed view loads and saves.

After deploying a service-worker change, existing installations may need one normal online reload before the newly activated worker and app-shell cache take control.

## COA PDFs and email alerts

Save the recipe, then use **Certificates of Analysis (COAs)** to attach one or more PDF files, up to 4 MB per file. Select a PDF and use its print icon. **Open PDF** opens the file in the browser's PDF viewer, where the viewer's print control is also available. COAs are stored with the recipe in the database and are available when viewing its published cards.

In **Alerts**, save a recipient email address, then select it when creating a rule. Choose **Upcoming recipes**, **Recipe changes saved**, or **Recipe published**. Upcoming reminders use the published recipe's production date and run once per rule and production date. Enter the number of calendar days before production in Central Time, or enter 0 for the day of production. A published recipe already within the reminder window can trigger the next time the server checks.

For delivery, set `RESEND_API_KEY` and `ALERT_EMAIL_FROM` in the server environment. The sender must be authorized by Resend. The running server checks for pending alerts every minute, and failed sends are retried. Use an always-running instance to send reminders on time. See [Resend's send email documentation](https://resend.com/docs/api-reference/emails/send-email).
