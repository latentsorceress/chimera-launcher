# No Man's Sky, side by side

![Two players on one screen: the game's menu for player 1 above, Steam's sign-in for player 2 below](split-screen.jpg)

*Player 1 is in the game, and player 2 still has to sign in. The code is blurred here.*

* It does not start without the real Steam, so side by side opens a separate Steam for each player. **Everyone needs their own Steam account with their own copy of the game.** It is installed once.
* Start **Side by side** as usual. A player who is not signed in gets Steam's sign-in in their part of the screen first (their phone can scan the QR code), and then the game. The first time, Steam also downloads itself, Proton and shaders: several minutes and about 9 GB per player. **Fixes > Set up this player's Steam** does the same for one player beforehand.
* Quit the game to close that player's Steam.
* To play together, join each other in the game, through its own online multiplayer.
* Saves are in each player's own Steam, so the **Saves** page does not show them. All of it is in `~/.local/share/chimera-launcher/steam-homes/`.
* If your own Steam updates the game, let it finish before you play.
