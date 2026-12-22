# Existing-installation exception review for Build 517

**Hold.** Build 518 superseded the proposed 517 rollout. Stable advanced directly from 516 to 518 in [releases #377](https://github.com/gdowkpc/apollo-releases/pull/377). The live descriptor requires updater 1.0.141. Leave new installations on Build 512.

The signed trial covers 516 → 517 on an owned RSP1B. The upgrade, scanning, post-reboot authenticated check-in and separate forced rollback passed. The harness preserved the RAM-backed guest across a real host reboot. A separate running Build 499 dashboard with a reconstructed failed 509 rollback recovered on its automatic timer. Both trials used staged inputs and a supplied catalog with reporting off.

The complete installer contained the same three signed files as the staged bundles. Stock dashboards 429, 457, 480, 499 and 512 through 516 verified the files and rejected modified ZIPs using local responses. Physical Airspy recovery, an RTL-to-Airspy swap, production download, live observation delivery and fresh installation remain unverified. The reconstructed case cannot establish recovery on a customer node.

The ARM64 validator with the proposed receiver binding in memory verified the signed evidence against 516 and rejected both a changed signature and the 518 predecessor. The repository bench policy is unchanged.

## Historical scope only

The proposed exception would cover existing installations only, with fresh installation and observation delivery unverified. The predecessor has changed, so this proposal cannot be activated. No exception is granted. The signed evidence is stored alongside this review outside active qualification paths.

- Predecessor 2.3.303 Build 516 · 25032cc6a4caf462b871b8cbe1af2132fde3b823a9e2d7ca54612e71bd6458f8
- Target 2.3.304 Build 517 · c4fb1ba22941a09684a79d7036bab691fd97cb6a73aaad027849f46625a03a8a
- Updater 1.0.143 · 8f58ac6609bb740107d881db734e45574f5b2a51d8969746b3c24f0398758112
- Complete installer · a6dc91871f23eaf5892cdb8a84318ec4528f013345a81a6df0e3b6b2cc6a4143
- Canonical evidence payload · 5c91455dccce8739addae4ea69f4cbdbf8e65cca71760871b43632d35eb7ab30
- [Signed historical trial](pi517-historical.dashboard-update.json) · 2cbf0b97f51f24db4a3dd82fc033b3ea4ac9b9a31cb1fbf114e798b4385326bf

A newer release needs independent qualification from the live predecessor. Do not repoint stable to 517.
