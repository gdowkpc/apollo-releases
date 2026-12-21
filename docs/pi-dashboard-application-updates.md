# Pi application-only dashboard releases

From Build 512 onward, any supported physical receiver on an approved, registered owner bench may qualify a Pi release. Record the tested profile and bind the same receiver to upgrade, RF progress, reboot and rollback evidence. Keep signature, authentication, state preservation and fresh-card checks. Limit hardware claims to the equipment tested. This supersedes earlier model-specific prerequisites. Configure the role and service profile in `registered_benches` and pin dashboard evidence per target.

Existing Pi updates and the new installer. Signed 511 to 512 dashboard upgrade, RF reception, reboot, authenticated check-in and rollback passed on RSP1B. RTL-SDR hardware and live observation delivery remain unverified. Fresh-card installation has not been tested for Build 512.

Use this qualification scope for a Pi application update that keeps the current
minimum updater version. The public installer and image are published
independently. Changes to the updater requirement, complete installer, or
fresh image continue through their existing qualification paths.

1. Build the exact ARM64 application ZIP and record its immutable release
   provenance. Stage that asset in a private release test environment with the
   same owner dashboard and updater flow used for public updates.
2. Start with an owned, registered RTL bench on the app build currently
   advertised by the public Pi descriptor. Install the candidate from the
   owner dashboard. Retain the dashboard request and terminal response, the
   committed updater transaction, and before/after protected-state evidence.
3. Reboot the upgraded Pi. Verify the candidate is still running, the receiver
   resumes scanning, and the server acknowledges a new authenticated check-in.
   Retain scope-appropriate health samples and the check-in event fingerprint.
4. Restore the same original baseline in a separate disposable test branch of
   the bench. Request the same candidate through the dashboard, induce a
   controlled activation failure, and verify the canonical updater rolls back.
   Retain the distinct dashboard trace and failed transaction, the restored
   application archive identity, protected-state comparison, and resumed
   receiver processing. Repointing the catalog or manually copying the old app
   does not exercise on-device rollback.
5. Have the trusted qualification signer check the raw evidence and issue the
   attestation below. Keep raw protected state private. Stage the attestation,
   the target provenance and the Pi stable pointer for review. CI verifies the
   signature, target, and predecessor. Publish the immutable application
   artifact and verify anonymous retrieval with the existing updater before the
   stable pointer is merged.

The same ZIP and checksum can be used for an opt-in test before stable
promotion. This qualification scope does not configure a test channel, change
public reporting choices, or claim fresh installation or live RF reporting.

## Attestation format

The public record belongs at
**qualifications/apollo-passive-vVERSION-build.BUILD.dashboard-update.json**.
The envelope includes four fields.

| Field | Value |
| --- | --- |
| schema_version | apollo-pi-dashboard-application-update-v1-attestation |
| key_id | The ID of a trusted qualification key from the release policy |
| payload | Canonical compact JSON encoded as standard, padded base64 |
| signature | Ed25519 signature encoded as standard, padded base64 |

Sign the ASCII string **apollo-pi-dashboard-application-update-v1** followed
by one LF byte and the exact decoded payload bytes. Serialize the payload with
JSON.stringify and no trailing newline. The signer checks the original traces
and receipts. The public validator checks their hash bindings and the signed
claims, without reading private bench logs.

The payload schema is **apollo-pi-dashboard-application-update-v1**. It
contains the schema version, registered bench role, UTC start and completion
times, exact predecessor and target identities, and evidence for the
successful upgrade, reboot, and failed-activation rollback. Each release
identity includes version, build, source commit, archive SHA-256, byte size and
minimum Pi updater version. Use SHA-256 over the original retained bytes for
every evidence digest. The signed test fixture shows all field names and the
phase ordering.

Use the same protected-state inventory in each phase. Include configuration,
registration and owner reporting preferences, and verify that pre-existing
history and queued evidence remain intact. For mutable stores, hash the
retained baseline records by ID so legitimate new records created by scanning
do not change the comparison. Preserve existing private credential custody
and permissions. Only evidence digests belong in the public record.
