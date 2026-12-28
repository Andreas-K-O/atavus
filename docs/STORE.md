# The Microsoft Store

The Store signs a package for free, so Windows doesn't warn about it. It is the
same program as the zip, and both use the same folder with trees (`.atavus` in
the user folder says which).

`pnpm store` makes `release/Store`: the program with a manifest and icons. What
Partner Center decides (name, publisher) and the version are in
`apps/desktop/store.json`; those there now are for trying only.

## To try it on this computer

Developer Mode has to be on (Windows Settings, search for "developer"). Then, in PowerShell:

    Add-AppxPackage -Register release\Store\AppxManifest.xml

and to take it away again, which leaves the trees:

    Get-AppxPackage Atavus.Test | Remove-AppxPackage

## Before it can be sent in

Nothing has been sent in yet.

**Ready**
- [x] Tried from inside a package (2026-12-27): the first question, the window in Edge, reports, chart PDFs, photos, import,
      backups, a second start, moving the trees to another disk, closing, and removing the package, which leaves the trees
- [x] The questions of the .exe are translated with everything else. A program must be, in full, or say where it isn't (policy 10.7)
- [x] Drafts in `docs/store/`: the privacy policy, the page in English and Norwegian with pictures, and notes to the
      testers with why `runFullTrust` is needed

**Can be done before**
- [ ] The same trial again: the window is Electron's now, in place of Edge's; also with an AI app connected
- [ ] New Norwegian pictures if words in them change

**To send it in**
- [ ] A developer account, made by the owner: individual, with a personal Microsoft account. Publisher name, kind of
      account and country can't be changed later
- [ ] The name reserved, and `store.json` filled in from Partner Center
- [ ] A contact address for the privacy policy and for support: a web page is enough, such as the issues on GitHub
- [ ] The privacy policy: the rules ask for a web address, the form also takes the text itself
- [ ] The package file (`.msix`), with makeappx from the Windows SDK, and a run of the Windows App Certification Kit
- [ ] Private audience first: once it has been public, it can't go back to that

**What the testers may ask about**
- Trees are not encrypted by Atavus, and policy 10.5.4 wants personal information stored "securely, by using modern
  cryptography methods". They are the user's own files, as in a word processor: said in the notes and in the privacy policy
- AI apps that people connect themselves, against policy 11.16 on generative AI: said in the notes
