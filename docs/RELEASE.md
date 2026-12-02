# Release packaging

OpenFill ships as a normal Manifest V3 extension folder. The release builder
produces a zip with `manifest.json` at its root, which works for **Load
unpacked** (after unzipping) and for a Chrome Web Store upload.

## Build

```bash
node tools/build-release.js          # public BYOK build
node tools/test-release.js           # verify the zip
```

Output:

```
dist/
  openfill-<version>/                # unpacked folder
  openfill-<version>.zip             # distributable zip
  openfill-<version>.zip.sha256      # checksum sidecar
```

The version comes from `extension/manifest.json`. Bump it before a release; the
builder refuses anything that is not `x.y.z`.

## Public build vs local build

The repository's `extension/src/secrets.js` is gitignored and may contain live
API keys for local testing. A public build **replaces it with a keyless stub**,
so:

- the manifest stays valid (`src/secrets.js` is still listed as a content
  script),
- `background.js` can still `importScripts` it,
- every install starts with bring-your-own-key setup in **Settings**.

`--with-secrets` copies the real local file instead. That build is for personal
use only. **Never share or upload a zip built with `--with-secrets`.** The
builder warns when it includes keys, and `test-release.js` asserts the public
zip contains no `sk_…` values.

## Install from the zip

1. Unzip `openfill-<version>.zip`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. **Load unpacked** → select the unzipped folder (the one containing
   `manifest.json`).
4. Pin **OpenFill**, open **Settings**, paste a Mercury, Cline or Groq key, and
   press **Test AI models**.

## Store checklist

- [ ] `node tools/test-release.js` passes.
- [ ] `node tools/test-job-search.js` passes.
- [ ] `node tools/e2e-form.js`, `e2e-form-hard.js`, `e2e-site-memory.js`,
      `e2e-assistant.js`, `e2e-jobs.js`, and `e2e-options.js` pass.
- [ ] With `OF_EXT=dist/openfill-<version>`, `e2e-jobs.js` and the core form
      suites still pass against the packaged folder.
- [ ] **Settings → Run the built-in self-test** reports 68/68 with no console
      errors.
- [ ] **Settings → Demo application** fills the form from the sample profile and
      leaves the intentional blanks empty.
- [ ] A fresh install opens the demo automatically (`demo.html?welcome=1`), the
      toolbar popup links to it, and the self-test header links to it.
- [ ] Version in `manifest.json` is new.
- [ ] Public zip contains no `sk_…` key and no `src/secrets.js` values.
- [ ] Zip opens with `manifest.json` at the root, not inside an `extension/`
      folder.
- [ ] Icon sizes 16/32/48/128 exist.
- [ ] Load the unzipped folder once and confirm the panel, Options page, and
      popup open without console errors.
- [ ] Description and screenshots reflect the current UI.
- [ ] Privacy policy matches the code: storage is local; the only network call
      is the user-configured AI endpoint.

## What is excluded

The builder walks `extension/` only. It excludes `docs/`, `tools/`, `.git/`,
`node_modules/`, source maps, and OS metadata. Test pages and audit scripts are
not part of the extension.

## Verifying a zip by hand

```bash
node -e "const fs=require('fs'),z=require('./extension/src/zipLite.js');const f=fs.readdirSync('dist').find(n=>n.endsWith('.zip'));const m=z.unzip(fs.readFileSync('dist/'+f));console.log(f);console.log([...m.keys()].sort().join('\n'))"
```

The listing should start with `manifest.json`, include `popup.html`,
`options.html`, `dashboard.html`, `icons/…`, and the `src/…` files named in the
manifest. It must not include `src/secrets.js` with a key.
