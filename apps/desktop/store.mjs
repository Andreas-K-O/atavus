// Makes the folder a package for the Microsoft Store is made from: the program of
// `pnpm portable`, with a manifest and icons.
//   pnpm msstore        (pnpm portable is done first)
// To try it here, with Developer Mode on in Windows:
//   Add-AppxPackage -Register release\Store\AppxManifest.xml
// Name and publisher are given by Partner Center when the app's name is reserved
// there (store.json). The Store signs the package itself.
// With the App Certification Kit of the Windows SDK here, the file to send in is
// made as well: release/Atavus.msix
// makepri.exe, for icons in several sizes, is looked for in release/sdk. It is in
// Microsoft.Windows.SDK.BuildTools on nuget.org, under bin/<version>/x64.

import { execFileSync } from "node:child_process";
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

mkdirSync(join(out, "Assets"), { recursive: true });

// ---- icons: the tree on nothing, with room around it on the large ones. Each in
// several sizes, so that it is sharp on every screen; resources.pri says which are there
const makepri = join(root, "release/sdk/makepri.exe"), sizes = existsSync(makepri);
const svg = join(root, "apps/web/public/icon.svg");
const icon = async (name, w, h, part) => {
  const size = Math.round(Math.min(w, h) * part), image = await sharp(svg, { density: 600 }).resize(size, size).png().toBuffer();
  await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: image, gravity: "centre" }]).png().toFile(join(out, "Assets", `${name}.png`));
};
const scaled = (name, w, h, part) => (sizes ? [100, 125, 150, 200, 400] : [100]).map((s) => icon(sizes ? `${name}.scale-${s}` : name, Math.round((w * s) / 100), Math.round((h * s) / 100), part));
await Promise.all([
  ...scaled("StoreLogo", 50, 50, 1), ...scaled("Square44x44Logo", 44, 44, 1), ...scaled("Square150x150Logo", 150, 150, 0.6), ...scaled("Wide310x150Logo", 310, 150, 0.6),
  // the taskbar and lists ask for these; "unplated" is without a coloured square behind
  ...(sizes ? [16, 24, 32, 48, 256] : []).flatMap((n) => ["", "_altform-unplated"].map((form) => icon(`Square44x44Logo.targetsize-${n}${form}`, n, n, 1))),
]);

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
// before the program is copied in, or all its files would be listed too
if (sizes) {
  const config = join(root, "release/priconfig.xml");
  writeFileSync(config, `<?xml version="1.0" encoding="utf-8"?>
<resources targetOsVersion="10.0.0" majorVersion="1">
  <index root="\\" startIndexAt="\\">
    <default><qualifier name="Language" value="en-US" /><qualifier name="Scale" value="200" /></default>
    <indexer-config type="folder" foldernameAsQualifier="true" filenameAsQualifier="true" qualifierDelimiter="." />
  </index>
</resources>
`);
  execFileSync(makepri, ["new", "/pr", out, "/cf", config, "/mn", join(out, "AppxManifest.xml"), "/of", join(out, "resources.pri"), "/o"], { stdio: ["ignore", "ignore", "inherit"] });
  rmSync(config);
} else console.log("Icons in one size only: makepri.exe is not in release/sdk.");
cpSync(from, out, { recursive: true, filter: (f) => !f.endsWith("Read me.txt") });
console.log(`Made ${out}  (${s.name} ${s.version})`);

const makeappx = join(process.env["ProgramFiles(x86)"] ?? "", "Windows Kits/10/App Certification Kit/makeappx.exe"), file = join(root, "release/Atavus.msix");
rmSync(file, { force: true });
if (existsSync(makeappx)) {
  execFileSync(makeappx, ["pack", "/o", "/h", "SHA256", "/d", out, "/p", file], { stdio: ["ignore", "ignore", "inherit"] });
  console.log(`Made ${file}`);
} else console.log("No .msix: that needs the App Certification Kit of the Windows SDK.");
