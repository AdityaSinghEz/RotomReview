import { defineConfig } from 'wxt';

/**
 * WXT build configuration.
 *
 * The extension runs content scripts on the Pokemon Showdown client origin and
 * keeps a list of the account's games, so it asks for the `storage` permission.
 * It also asks for `unlimitedStorage`, because every game's log is kept so that
 * forfeited and abandoned games can still be looked at. Everything stays in the browser.
 */
export default defineConfig({
  manifest: {
    name: 'RotomReview',
    // Store text: keep within 132 characters, and keep the independence statement (see docs/STORE_LISTING.md).
    description: 'Review your Pokemon Showdown Random Battles turn by turn. Independent tool, not affiliated with Pokemon Showdown or Nintendo.',
    permissions: ['storage', 'unlimitedStorage'],
  },
});
