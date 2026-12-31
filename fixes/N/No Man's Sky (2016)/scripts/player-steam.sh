#!/usr/bin/env bash
# Title: Set up this player's Steam
# About: Needed once per player, before playing side by side. They sign in with their own account, then the game starts as a test.
exec bash "$(dirname "$(realpath "$0")")/../../../../runtime/player-steam.sh"
