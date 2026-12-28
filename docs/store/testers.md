# Notes to the testers

For the box "Notes for certification". Restricted capabilities have a box of their own.

## How to try it
No account is needed. At the first start, press Continue to use the suggested folder. Then choose "Look at an example" for a made-up family with 21 people.

The program opens in a window of its own (Electron). Closing the window closes everything.

Atavus has no generative AI. Under Settings, AI assistants, people can connect an AI app they already have, through a server for the Model Context Protocol on their own computer. The app can read the tree and suggest changes. Suggestions are shown to the person, who approves or removes each. It is off until they set it up.

The trees are ordinary files on the person's own computer, in a folder they choose, as documents are in a word processor. They are not sent to us.

## Why runFullTrust is needed
Atavus is a desktop program. It starts a small server that answers only to this computer (127.0.0.1), shows it in its window, and reads and writes family trees, photos and backups in a folder that the person chooses, also on another drive.
