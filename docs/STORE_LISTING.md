# Chrome Web Store listing text

Copy each block into the matching field of the developer dashboard.

## Name

PS Review

## Summary (132 characters or fewer)

Review your Pokemon Showdown Random Battles turn by turn. Independent tool, not affiliated with Pokemon Showdown or Nintendo.

## Category

Fun (or Games)

## Description

PS Review is a game review for Pokémon Showdown Random Battles, in the style of a chess game review.

What it does
• Records every singles game you play on Pokémon Showdown and keeps the log in your browser, including games you forfeit.
• Shows a review page for each game: results, rating change, form over your recent games and the turning points of the game.
• Step through the game turn by turn on a board, with a win-chance bar beside it, as you would on a chess site.
• Optional engine review: grades every move for both players with a verdict and a 0 to 100 score, grades Terastallization separately, and flags the turns where a player "got read". The engine runs in a free helper program on your own computer.

Your data stays with you
• No account, no server of ours, no analytics, no ads.
• Games and reviews are stored in your browser only.
• The optional helper listens on your own computer and accepts requests only from this extension.

The engine review needs the helper, which is a separate download (Windows). Without it, everything else works.

Currently supports Gen 9 Random Battles (singles). PS Review is an independent project and is not affiliated with, endorsed by or sponsored by Pokémon Showdown, Nintendo, Game Freak or The Pokémon Company. Pokémon and Pokémon character names are trademarks of their respective owners.

## Single purpose

Review a user's own Pokémon Showdown battles: record them, show how each game went and, optionally, grade each move.

## Permission justifications

- **storage**: keeps the user's list of games, battle logs, replay ids and engine reviews in the browser.
- **unlimitedStorage**: every game's log is kept so that games can be reviewed after they end, which can exceed the default storage quota over many games.
- **Host access to https://play.pokemonshowdown.com/\***: the content scripts read the battle messages of the Showdown client, and send the replay-saving commands when a game ends. This is the extension's single purpose.
- **Remote code**: none. All code is in the package.

## Data usage disclosures

- Personally identifiable information: the Showdown username, read from the page, stored locally only. Declare "Personally identifiable information" as handled.
- Website content: battle messages, stored locally only. Declare "Website content".
- Not collected: health, financial, authentication, location, personal communications, user activity (keystrokes, clicks, mouse position), web history.
- Certify: no sale of user data; no use or transfer for purposes unrelated to the single purpose; no use for creditworthiness or lending.

## Privacy policy URL

https://github.com/AdityaSinghEz/showdown-extension/blob/main/PRIVACY.md

## Screenshots (take real ones, 1280×800)

1. The review screen on a real game with the board, win-chance bar and a verdict visible.
2. The games list and overview.
3. The move scores and biggest mistakes.
4. The engine panel before the helper is started.

Do not use mock-up or demo-data screenshots: store policy requires that screenshots show the real product.
