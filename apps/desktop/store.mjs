// Makes the folder a package for the Microsoft Store is made from: the program of
// `pnpm portable`, with a manifest and icons.
//   pnpm msstore        (pnpm portable is done first)
// To try it here, with Developer Mode on in Windows:
//   Add-AppxPackage -Register release\Store\AppxManifest.xml
// Name and publisher are given by Partner Center when the app's name is reserved
// there (store.json). The Store signs the package itself.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../.."), from = join(root, "release/Atavus"), out = join(root, "release/Store");
const sharp = createRequire(join(root, "apps/api/package.json"))("sharp");
if (!existsSync(join(from, "Atavus.exe"))) throw new Error("Make the program first: pnpm portable");
const s = JSON.parse(readFileSync(join(here, "store.json"), "utf8"));
if (!/^[1-9]\d*\.\d+\.\d+\.0$/.test(s.version)) throw new Error("The Store wants a version such as 1.2.3.0: not 0 first, and 0 last.");
rmSync(out, { recursive: true, force: true });

cpSync(from, out, { recursive: true, filter: (f) => !f.endsWith("Read me.txt") });
mkdirSync(join(out, "Assets"));

// ---- icons: the tree on nothing, with room around it on the large ones
const svg = join(root, "apps/web/public/icon.svg");
const icon = async (name, w, h, part) => {
  const size = Math.round(Math.min(w, h) * part), image = await sharp(svg, { density: 600 }).resize(size, size).png().toBuffer();
  await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: image, gravity: "centre" }]).png().toFile(join(out, "Assets", `${name}.png`));
};
await Promise.all([icon("StoreLogo", 200, 200, 1), icon("Square44x44Logo", 176, 176, 1), icon("Square150x150Logo", 600, 600, 0.6), icon("Wide310x150Logo", 1240, 600, 0.6)]);

const x = (t) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
writeFileSync(join(out, "AppxManifest.xml"), `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities" IgnorableNamespaces="uap rescap">
  <Identity Name="${x(s.name)}" Publisher="${x(s.publisher)}" Version="${s.version}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${x(s.title)}</DisplayName>
    <PublisherDisplayName>${x(s.publisherTitle)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-US" />
    <Resource Language="nb-NO" />
  </Resources>
  <Applications>
    <Application Id="Atavus" Executable="Atavus.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${x(s.title)}" Description="${x(s.description)}" BackgroundColor="transparent" Square150x150Logo="Assets\\Square150x150Logo.png" Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`);
console.log(`Made ${out}  (${s.name} ${s.version})`);
