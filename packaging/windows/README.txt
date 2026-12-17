RotomReview helper for Windows
============================

This program runs the engine review for the RotomReview browser extension. It works on your own
computer, listens on 127.0.0.1 only, and answers only the extension.

Set up (once)
  1. Extract this whole folder to a short path, for example C:\RotomReview
     (do not run it from inside the zip, and avoid deep folders: Windows limits path length).
  2. Double-click "Start RotomReview Helper.bat". Leave its window open.
  3. In the extension's review page, open a game and choose "Run engine review".

The first game on a new Showdown version takes longer (a few minutes) while that version is
downloaded from GitHub and built. Later games on the same version are faster. A review takes about
three minutes in total.

Windows may show "Windows protected your PC" the first time, because this program is not signed.
Choose "More info", then "Run anyway", only if you downloaded it from the project's GitHub releases page.

To start the helper automatically when you sign in, run "Start helper when I sign in.bat".

Where things are kept: %LOCALAPPDATA%\RotomReviewHelper (reviews, replays, Showdown versions).
Delete that folder and this one to remove everything.

Needs: Windows 10 or 11 (64-bit) and an internet connection for the first review of each Showdown version.
Source and issues: https://github.com/AdityaSinghEz/RotomReview
