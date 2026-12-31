# No Man's Sky, side by side

![Two players on one screen: the game's menu for player 1 above, Steam's sign-in for player 2 below](split-screen.jpg)

*Player 1 is in the game, and player 2 still has to sign in. The code is blurred here.*

* It does not start without the real Steam, so side by side opens a separate Steam for each player. **Everyone needs their own Steam account with their own copy of the game.** It is installed once.
* Start **Side by side** as usual. A player who is not signed in gets Steam's sign-in in their part of the screen first (their phone can scan the QR code), and then the game. The first time, Steam also downloads itself and Proton: a bit over 1 GB per person, which takes up about 6 GB. Steam may also fetch ready-made shaders for the game, up to 8 GB more. The game starts without them, so they can be skipped, or turned off for good: **Shader downloads** under **Steam accounts**.
* **Sign-ins belong to people, not to player numbers.** **Start game** asks who is playing, for every player, player 1 too. It suggests whoever was there last time. Pick anyone who has signed in here before, or **Someone new**, for example a friend you are visiting. They are remembered under the name they have on Steam.
* **Steam accounts**, above the games in the **Saves** tab, lists everyone who has signed in. There you can remove someone's saves, their shaders or their whole account from this PC. **Forget someone…**, where you pick who plays, does the latter too.
* **Proton** in the lobby picks the version for all players, and shows [what works for others](../../../docs/guide.md#proton-version). **Automatic** leaves it to Steam.
* Quit the game to close that player's Steam.
* To play together, join each other in the game, through its own online multiplayer.
* Saves are in each player's own Steam, so the game's own **Saves** page does not show them. All of it is in `~/.local/share/chimera-launcher/steam-homes/`.
* If your own Steam updates the game, let it finish before you play.
