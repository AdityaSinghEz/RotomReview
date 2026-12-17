# PS Review privacy policy

Last updated: December 2026

PS Review is a browser extension that helps you review your own Pokémon Showdown battles. It is an independent project and is not affiliated with or endorsed by Pokémon Showdown, Nintendo, Game Freak or The Pokémon Company.

**The short version:** your battles stay in your browser. The extension has no server, no account, no analytics and no advertising, and the author never receives your data.

## What the extension reads

On `play.pokemonshowdown.com` the extension reads the battle messages that the Showdown client already receives for the games you play or watch, and the name of the account you are logged in as. It uses them to list your games, work out your results and rating changes, and draw the review page.

## What it stores

It stores the following in your browser's extension storage (`storage.local`) on your computer:

- the list of your games (opponent name, format, result, rating, time);
- the battle log of each game, so that a game can be shown again after it ends;
- the replay id of each game, when Showdown saved one;
- the engine review of a game, if you ran one.

This data never leaves your browser through the extension. You can delete it at any time by removing the extension, which clears its storage.

## What it sends, and where

- **Replays on Pokémon Showdown.** When a game ends, the extension types the Showdown commands that hide and save the game's replay, so that a private replay link exists. This is a message from you to Showdown, the same as typing the commands yourself, and is covered by Showdown's own privacy policy.
- **Images.** The review page shows Pokémon pictures loaded from `play.pokemonshowdown.com`. Loading an image tells that site your IP address, as any website does.
- **The optional helper.** The engine review is run by a separate program that you download and start on your own computer. The review page talks to it only at `127.0.0.1` (your own computer). The helper accepts requests only from this extension. To review a game it downloads that game's replay from `replay.pokemonshowdown.com` and, the first time a Showdown version is needed, downloads that version's source code from GitHub. It sends no data to the author. If you never install the helper, none of this happens.

The extension does not sell, share, or transfer user data to anyone, and does not use it for advertising, credit or lending decisions, or any purpose unrelated to its single purpose of reviewing your battles.

## Contact

Questions: open an issue at https://github.com/AdityaSinghEz/showdown-extension/issues
