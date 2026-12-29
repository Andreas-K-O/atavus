# Running it in Docker

One container, one folder with data. Nothing else is needed: no database
server, no reverse proxy and no login service.

> **Make your account right after starting it.** The first person to open the
> address becomes the owner. Use it on your own network or through a VPN, or
> put https in front (below): over plain http, passwords can be read by others
> on the same network.

## Start

You need Docker with Compose on an ordinary PC or server or on ARM, such as a
Raspberry Pi with a 64-bit system. Make a folder for it and put
[compose.yaml](../docker/compose.yaml) in it:

```
mkdir atavus && cd atavus
curl -fLO https://raw.githubusercontent.com/Andreas-K-O/atavus/main/docker/compose.yaml
docker compose up -d
```

Open `http://<the machine>:5181` and make your account. Start a tree there, look at the example
family, or import a file (GEDCOM, Gramps, or a backup from this program).

Settings go in a file `.env` beside `compose.yaml`:

```
ATAVUS_PORT=5181        # the port to open it on
TZ=Europe/London      # your time zone, for the names of exports
ATAVUS_VERSION=latest   # or one version, such as 0.1.0-test.11, to stay on it
```

### From the code

To build it yourself, get this repository and in its folder:

```
docker compose up -d --build
```

Both keep the trees in the same place, so you can go from one to the other: stop
the first with `docker compose down` in its folder then start the other. If you have a
`.env` or `compose.override.yaml`, copy them along.

## Who may come in

Everyone has an account of their own. In the app, Settings › People and access:
make a link for someone, choose what they may do and send them the link. They
choose their own user name and password. A link works once, for seven days.

| | |
|---|---|
| Can look | sees the tree, makes charts and reports, changes nothing |
| Can edit | also adds, changes and removes people, photos and sources, and exports |
| Owner | everything: also backups, making and removing trees, and who may come in |

"Can look" and "can edit" are for all trees or for some of them. **Living
people are hidden from those who can only look** unless you turn on "Sees
living people" for them. The tree then says "Living" where someone living is,
without name, dates, photos or notes; that happens on the server, so nothing
about them is sent. Whoever can edit sees everyone.

What you mark **private** (a person, a fact, a note, a photo, a source, a place) is only for those
who can edit. The others don't get it, also when they see the living, and are
not told that something is left out. A person the family hangs together by is
shown to them without a name.

Those who can only look can **suggest a change** to someone also on a phone. It
waits under Lists & charts › Suggestions until someone who can edit approves it
or says no.

What you wrote about someone who has died can still tell something about the
living. A line with the full name of a living person is left out, but not a line
that says "my sister Maya", or a name someone who has died had too. Someone
living whose dates are wrong can look long dead: Settings › Dates and ages
helps to find those.

For relatives who only want to look there is a **link without an account**:
Settings › People and access › Make a link. It opens one tree for whoever has
it, until you take it back or its time is up. Living people are hidden unless
you say otherwise when you make it. It works only where people can reach the
server; a sign-in page in front of the program (forward auth) stops it too.

Someone who has forgotten their password gets a new link from an owner. If you
are the owner and can't sign in, make a link on the machine itself:

```
docker exec atavus node reset.mjs         # the accounts
docker exec atavus node reset.mjs <user>  # a link
```

`ATAVUS_LOGIN=off` in `.env` turns signing in off: whoever can open the address
can then do everything. Only do that where nobody else can reach it or where
something in front already decides who gets in.

### Calendars to follow

An owner can give relatives the address of a calendar with birthdays and
anniversaries, from the report of that name ("Let relatives follow…"). Their
calendar app fetches it by itself, without an account, until it is taken back
under Settings › People and access. The address is the key: whoever has it sees
what is in it. People marked private never are.

The app must be able to reach the server. Google Calendar and Outlook on the
web fetch from the internet, so they can't use a server that is only at home.

## AI assistants

An owner can connect an AI app of their own, such as Claude Desktop, Claude Code, Codex or
LM Studio, under **Settings > AI assistants**. The page gives what to put in each app: an
address and a key to one tree, or an extension file for Claude Desktop. With the key the app
can look, and suggest if you allow it, with sources and scans. It can never change the tree,
and what is private is never shown.

The app connects over MCP (Streamable HTTP) at `/t/<tree>/api/mcp`, with the key in the header
`x-atavus-key`, or as a Bearer token. The computer with the app must reach Atavus at that
address. If a proxy in front asks everyone to sign in (Authelia and the like), use the address
on your own network instead. The websites of Claude, ChatGPT and Gemini can't be connected.

The keys are in `assistants.json` in the folder with the trees, as hashes only; they are not
in the backups, so after moving to a new server you make new ones.

## The data

Everything is in the volume `atavus-data`, `/data` in the container: a folder for
each tree with its photos and backups, the place lists, and the accounts
(`accounts.sqlite`). The container
itself can be thrown away and made again.

To keep it in a folder of your own instead, make the folder first. It must
belong to user 1000, which the program runs as:

```
sudo install -d -o 1000 -g 1000 /srv/atavus
```

and in `compose.yaml` put `/srv/atavus:/data` in place of `atavus-data:/data`. If
the folder can't be written to, the container stops and its log says why.

**Not on a network share.** The trees are SQLite databases, and those can be
damaged on SMB or NFS. Use a disk in the machine and the share for backups.

## Backups

There are two kinds for different troubles:

- **Automatic backups**, beside the tree in `/data`: for a bad import or a change
  you regret. Made while you work, and small, as the photos are not in them.
- **A second copy**, of the tree and every photo, in a folder you choose: for when
  the server fails. It should be on another machine, such as a NAS, or on a
  drive of its own; not on the disk that `/data` is on.

For the second copy, give the container a folder and choose it in the app:

1. Next to `compose.yaml`, make `compose.override.yaml` (it stays as it is when
   you update):

   ```
   services:
     atavus:
       volumes:
         - /mnt/nas/family-tree:/backups
   ```

   User 1000 must be able to write there. Any name after the colon will do,
   and there may be several.
2. `docker compose up -d`
3. In the app, Settings › Backups: *Choose a folder…* shows the folders the
   container was given and suggests one in it for this tree.

The app says so when that folder is on the same disk as the trees. Then it is
no help if the disk fails or the network share was not connected.

**Have a backup system already?** Choose *I back this up another way* and let
it take the whole of `/data`.

Every week the newest backup here and in that folder is opened and read, as if
the tree had to be brought back from it. If one can't be used, a red *Backups!*
button says so. *Restore from a file…* on the same page goes back to a backup
you have downloaded also from another computer.

**The accounts** are backed up too, within an hour of a change: in
`/data/accounts-backups` and in `accounts/` with the second copy of each tree.
Passwords are scrambled in them, and who is signed in is left out. To bring them
back, on the machine itself, while the program runs:

```
docker exec atavus node restore.mjs         # the backups there are
docker exec atavus node restore.mjs <file>  # go back to one
```

Everyone then has to sign in again.

If you back up the machine's disks some other way, back up the whole of
`/data`: each tree's own `backups/` folder holds copies that are safe to take
while the program runs.

## Updating

```
docker compose pull
docker compose up -d
```

Built from the code: `git pull`, then `docker compose up -d --build`. Your trees stay
where they are. An older version may not be able to open a tree that a newer one has
used, so keep a second copy before you update.

## Behind a reverse proxy

Optional. It needs no special settings: send a name of its own (not a folder
of another site) to the port. Allow large uploads, as trees with photos are
imported through the browser. In `.env`:

```
ATAVUS_URL=https://family.example.org   # the address people use
ATAVUS_TRUST_PROXY=172.16.0.0/12        # the proxy, as the container sees it
```

The second one makes the limit on wrong passwords count for each visitor, and
not for everyone behind the proxy together. Only name addresses that nobody but
your proxy has and close the direct port.

If the proxy itself asks people to sign in before they reach Atavus, let
`/api/calendar/` through without: calendar apps can't sign in. The proxy may
write these addresses, which are secrets, in its log.

## Signing in through Authelia, Authentik, Keycloak and the like

Also optional: the program's own accounts always work. Any service that speaks
OpenID Connect will do. There, make a client with:

- address to return to: `https://family.example.org/api/sso/callback`
- confidential, with a secret; authorization code with PKCE (S256)
- scopes `openid`, `profile`, and `groups` if you want to use groups

and in `.env`:

```
ATAVUS_URL=https://family.example.org
ATAVUS_OIDC_ISSUER=https://auth.example.org   # exactly as the service calls itself
ATAVUS_OIDC_CLIENT_ID=atavus
ATAVUS_OIDC_CLIENT_SECRET=…
ATAVUS_OIDC_NAME=Authelia                     # on the button
ATAVUS_OIDC_OWNERS=family-admins              # groups, with commas between; may be left out
ATAVUS_OIDC_EDITORS=
ATAVUS_OIDC_VIEWERS=family
```

The secret can also be in a file: give the container the file, and `ATAVUS_OIDC_CLIENT_SECRET_FILE`
with its path in place of `ATAVUS_OIDC_CLIENT_SECRET`, both in `compose.override.yaml`.

Someone in one of the groups gets an account by signing in and follows the
group from then on for all trees. Someone in none of them can only use it with
an account they already have: sign in here with the password, open the menu
with your initial and choose "Sign in with … too". An account with a password
keeps the access an owner gave it.

## E-mail about suggestions

Optional too and off until there is a mail server to send with. In `.env`:

```
ATAVUS_URL=https://family.example.org     # for the link in the message
ATAVUS_MAIL_HOST=smtp.example.org
ATAVUS_MAIL_PORT=587                      # or 465
ATAVUS_MAIL_USER=tree@example.org
ATAVUS_MAIL_PASSWORD=…                    # often an "app password"
ATAVUS_MAIL_FROM=tree@example.org         # may be left out when it is the user
```

Then everyone can give their address under Settings › My account (E-mail), and
send themselves a test. Whoever edits a tree is told when someone suggests a
change, and whoever suggested it when it has been answered. What happens within
five minutes comes in one message. It says who and how many, never about which
person in the tree. A password is only sent over an encrypted connection.
