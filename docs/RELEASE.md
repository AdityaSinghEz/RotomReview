# Release checklist

## One-time

1. Register a Chrome Web Store developer account at https://chrome.google.com/webstore/devconsole (one-time fee; the developer email cannot be changed later, so pick the right one).
2. Turn on two-step verification for the Google account.
3. Make the repository public so the privacy policy URL and the helper download work.

## Each release

1. Commit everything. Make sure `git status` is clean.
2. Set the version (store versions must increase on every upload):
   ```
   npm pkg set version=1.0.0
   ```
3. Check: `npm run typecheck`, then `npm test`.
4. Build the store package: `npm run zip`. The file is `.output/ps-review-<version>-chrome.zip`.
5. Load the unzipped build (`.output/chrome-mv3`) in `brave://extensions` or `chrome://extensions`, play one game, and confirm the review page opens and the sprites load.
6. Upload the zip in the dashboard, fill the listing from `docs/STORE_LISTING.md`, add real screenshots, and submit for review.

## The helper release

1. Commit `tools/engine/model-rich.json` once (copy it from `data/model-rich.json`).
2. Tag and push: `git tag helper-v1.0.0` then `git push origin helper-v1.0.0`.
3. The workflow `Windows helper` builds `rotomreview-helper-windows.zip` and attaches it to a GitHub release. Download it on a clean Windows machine, extract it to a short path (for example `C:\RotomReview`), run `Start RotomReview Helper.bat`, and review one game before announcing.
4. Mark the release as "latest" so `releases/latest` (the link in the review page) opens it.
