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
    name: 'PS Review',
    description:
      'Rating context and performance review for Pokemon Showdown battles.',
    permissions: ['storage', 'unlimitedStorage'],
  },
});
