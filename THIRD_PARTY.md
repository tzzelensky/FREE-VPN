# FREE-VPN · Лицензии зависимостей / Dependency licenses

Код панели распространяется по [AGPL-3.0-only](LICENSE). У сторонних компонентов свои лицензии. Для исходного дерева с установкой зависимостей через npm и pip явных несовместимостей по проверенным метаданным не обнаружено. Ниже перечислены условия и границы проверки.

**Scope.** This review covers the source repository with dependencies installed separately. No conflicting terms were identified for that delivery model in the reviewed package metadata. It does not clear a prebuilt image, installer bundle or a particular hosted deployment. Third-party code remains under its original terms.

## Реестры / Inventories

| Inventory | Scope | Evidence |
| --- | --- | --- |
| [npm](docs/npm-licenses.csv) | 713 backend and 300 frontend lockfile entries, including nested, development and optional packages | 879 installed manifests and 134 platform-specific registry manifests, with registry integrity values checked against the locks |
| [Python](docs/python-licenses.csv) | 39 resolutions across three environments, 29 distinct name/version pairs | pip dry runs on CPython 3.12, macOS arm64, including transitive dependencies |

The counts refer to package entries, including repeated versions in different paths. The review includes the exact versions in both npm lockfiles. The Python snapshot covers `tests/requirements.txt`, `backend/test/containers/requirements.txt` and the separate Paramiko tool in `scripts/smoke-ru-front.py`. Python ranges, platform markers and unpinned tools can resolve differently. Repeat the check on the target platform before redistributing binaries.

## Условия / Conditions

- **GPLv3.** `telegram@2.26.22` (MIT) depends on `@cryptography/aes@0.1.1` (GPL-3.0-or-later). Use the GPLv3 option. Section 13 of [GPLv3](https://www.gnu.org/licenses/gpl-3.0.html#section13) and [AGPLv3](LICENSE) permits this combination. The GPL part stays GPL. Include its corresponding source when required, including in the source offer for a modified network service. A minified dependency alone is insufficient.
- **Network access.** If users interact remotely with your modified version, prominently offer those users the corresponding source of that version, at no charge. Include relevant build and installation scripts. Provide an accessible archive or repository for the deployed revision. A link to an inaccessible private repository is insufficient. Never ship secrets, live databases or user uploads.
- **Browser code.** Vite generates `dist/LICENSES.txt` from the license and notice files of modules actually included in the chunks. Keep it with the deployed frontend. The reviewed build includes jsQR under Apache-2.0 and nine MIT packages. Preserve applicable copyright, attribution, modification and NOTICE statements. A license file does not replace a source offer.
- **Permissive terms.** MIT, MIT/X11, ISC, BSD, 0BSD, MIT-0, Unlicense, Apache-2.0, Zlib and Blue Oak packages have their own notice and attribution rules. Preserve the relevant license texts and notices when redistributing. For Blue Oak include its [license or link](https://blueoakcouncil.org/license/1.0.0). Use the MIT option for JSZip and retain both MIT and Zlib terms for pako. See [Apache compatibility guidance](https://www.apache.org/licenses/GPL-compatibility.html).
- **Native runtime.** Sharp is Apache-2.0. Platform builds of `@img/sharp-libvips` and some Sharp binaries include LGPLv3 components. Before bundling them, preserve notices, provide required library sources and permit replacement or relinking as applicable under [LGPLv3](https://www.gnu.org/licenses/lgpl-3.0.html). Check the [native distribution](https://github.com/lovell/sharp-libvips) for the actual target. The reviewed macOS package also lists Cairo under MPL-1.1, AOM patent terms and additional font, codec and library notices. Do not assume the npm wrapper license alone covers these files. Reassess bundled or statically linked native builds separately.
- **Build and test only.** `caniuse-lite` carries [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for its data. Attribute it if you ship the data. The Python environments include certifi (MPL-2.0), Paramiko (LGPL-2.1, standalone diagnostic tool), PSF-2.0 and permissive components. These environments are separate from the panel runtime. Preserve upstream terms if packaging them, including file-level source duties for MPL-covered files.

### Missing or nonstandard npm metadata

The `LICENSE` files in ssh2 1.17.0, cpu-features 0.0.10 and buildcheck 0.0.7 contain MIT terms. For buffers 0.1.1, the published npm archive lacks a license field. The [Debian copyright record](https://sources.debian.org/copyright/license/node-buffers/0.1.1-2/) identifies the [upstream MIT declaration](https://github.com/substack/node-buffers/commit/1b745ee35d33eb166e15ef1866073a07c6d7de87). Preserve that evidence and the author's notice if vendoring. Chainsaw declares MIT/X11. Rimraf 2.2.8 uses an object with type MIT in its manifest.

## Внешние компоненты / External components

The following services or executables are loaded or installed separately. Their licenses and service terms continue to apply. This repository does not grant rights to their trademarks or redistribute their server binaries.

| Component | Review notes |
| --- | --- |
| GitHub Actions and scanner | checkout v4, setup-node v4, setup-python v5 and Gitleaks v8.30.1 declare MIT. Action major tags can change. |
| Telegram and fonts | Telegram's externally hosted Mini App SDK and Bot API are subject to [Telegram developer terms](https://telegram.org/tos/bot-developers). DM Sans and JetBrains Mono are loaded from Google Fonts under SIL OFL 1.1. Include the relevant notices if self-hosting font files. |
| Optional server software | Hysteria app/v2.6.1 (MIT), RealiTLScanner v0.2.3 and Xray-core (MPL-2.0), Xray-install and OpenFlux node-v1.3.1 (GPLv3). Check the actual release and installer before bundling. |
| Test containers | The [Redis license](https://redis.io/legal/licenses/) depends on the version. The floating redis:7-alpine tag can resolve to 7.4 with RSALv2/SSPLv1 terms. The optional test starts a separate container. Do not label its image AGPL or include it in a release without a separate review. |
| System and third-party tools | Node.js, Python, the browser, database, Docker, Nginx, UFW, Certbot, OpenVPN, Easy-RSA, WireGuard, iptables and other OS packages are independently installed. Distribution builds, external APIs, linked clients and installer downloads are not fixed by the npm lockfiles. Verify the selected versions, notices and terms for the actual deployment. |

## Повторная проверка / Rechecking

Run `node scripts/check-licenses.mjs` to compare npm inventory with the checked-in locks. CI rejects unexpected changes. After reviewing new versions and licenses, generate the candidate inventory with `node scripts/check-licenses.mjs --print > npm-review.csv`, review the diff and replace `docs/npm-licenses.csv`. The comparison detects drift, not upstream license accuracy.

For Python, use a temporary virtual environment and run `python -m pip install --dry-run --ignore-installed --report report.json -r requirements.txt` separately for each requirements file, and likewise for `paramiko`. Compare name, version and license metadata with the Python inventory. Do not commit raw reports containing local paths or registry details.

This is a dependency compatibility review. It does not establish ownership of prior contributions, provide legal advice or audit every file embedded in third-party binaries.
