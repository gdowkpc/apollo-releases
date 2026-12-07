# Windows stable Build 462

Apollo 2.3.249 Build 462 uses the canonical release tag `apollo-passive-v2.3.249-build.462`. The frozen Windows x64 archive has 53,146,595 bytes and SHA-256 `838cdcb64da2b52ea9bb292bdcbd89897efd8e3d35ff68d886c60de79a6b7a68`.

The [qualification record](../qualifications/apollo-passive-v2.3.249-build.462-windows-x64.package.json) binds the archive, its executable, and the evidence to source `567523200c46267e56c0252d60abd4ba2390b4ed`. [Apollo PR #1164](https://github.com/gdowkpc/apollo/pull/1164) integrated that source.

## Windows x64

- Signal History uses Mike Walker (VA3MW)’s Apollo Signal Logger layout, with live signal cards, Every signal and By frequency views, duplicate filtering, and CSV export.
- The Windows receive runtime supports RTL-SDR Blog V4 tuning.

The Windows archive passed its offline package checks and a 30-minute live Office-PC soak after applying Apollo’s device-specific RTL-SDR USB stability settings. All four scan windows advanced through 254 sweeps, with zero failed sweeps or stalls during the retest.

Download the Windows x64 ZIP. The release includes its SHA-256 checksum and qualification record.
