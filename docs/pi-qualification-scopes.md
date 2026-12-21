# Pi installer qualification scopes

From Build 512 onward, any supported physical receiver on an approved, registered owner bench may qualify a Pi release. Record the tested profile and bind the same receiver to upgrade, RF progress, reboot and rollback evidence. Keep signature, authentication, state preservation and fresh-card checks. Limit hardware claims to the equipment tested. This supersedes earlier model-specific prerequisites. Configure the role and service profile in `registered_benches` and pin dashboard evidence per target.

Existing Pi updates and the new installer. Signed 511 to 512 dashboard upgrade, RF reception, reboot, authenticated check-in and rollback passed on RSP1B. RTL-SDR hardware and live observation delivery remain unverified. Fresh-card installation has not been tested for Build 512.

The owner authorized independent installer/onboarding and live RF qualification
on 2026-10-18. Both use the existing trusted owned-bench signing key and exact
installer, application and updater identities. They use different signature
domains and closed payload schemas.

- Existing v2 installer records keep their full live RF requirement unchanged.
- A v3 `installer_onboarding` record requires signed installation/retry/state
  preservation, real reboot, fresh authenticated check-ins and sustained receiver
  processing across every configured window before and after reboot. Its
  committed one-approval integration and runtime tests must pass against
  disposable storage and matching source. Test source, runtime inventory and
  logs are hashed in the attestation.
- V3 records must state `live_rf_reporting.qualified: false` with reason
  `separate_live_rf_qualification_required`. Phase reports are null. Publication
  and a matching stable update pointer may proceed under this explicit scope;
  release notes must say that live RF reporting qualification remains pending.
- Full live RF qualification still requires new real observations and server
  receipts in both phases. Quiet processing, check-ins, onboarding fixtures or
  an onboarding signature cannot substitute for that proof.

Neither scope changes receiver detection, sampling/error checks, production
authentication, node ownership, Live authority, observation quality, review or
directory rules. Historical frozen records and their existing hash exceptions
are preserved. No new per-release bypass or unqualified allowlist is added.

Installer-only corrections may retain the immutable application and signed
updater while setting `installer_revision` to an integer of at least 2. The
release tag and ZIP filename must include the matching `-revision.N` suffix.
An omitted revision keeps the historical names unchanged. Each changed ZIP
requires its own exact-artifact signed qualification and publication record;
an earlier installer's evidence cannot qualify different bytes. Revisions do
not replace published assets, change application build ordering, or relax any
installation, preservation, reboot, check-in or receiver-progress requirement.

## Installer-only maintenance

An explicitly allowlisted installer-only revision with identical application and
all updater payloads may use [installer-maintenance qualification](pi-installer-maintenance-qualification.md).
It has a separate signed receipt and inherits an unchanged fully qualified
predecessor record. It does not claim new fresh-card, registration, backend or RF
qualification and cannot authorize a new runtime release.

## Dashboard upgrades that replace the updater

For an increased minimum updater version, use the dashboard evidence path for
the target application. Sign the complete dashboard upgrade, reboot and forced
rollback payload using schema `apollo-pi-dashboard-updater-change-v1` and its
own signature domain (the schema name plus a newline). Use that schema with
the `-attestation` suffix for the envelope. Keep the exact stable predecessor,
protected-state checks and real check-in. The application-only signature remains
valid only for unchanged updater versions.

Use a registered, owned RTL-SDR or RSP1B bench for the replacement scope.
Run the upgrade, physically reboot and confirm a fresh authenticated check-in,
then force an activation failure in the independent rollback guest. Require
the same receiver across all three phases and confirm restored host services.
Check registration before the run and sign `registered_before_install: true`
only when that check succeeds.

The reviewed policy must include an entry in `dashboard_updater_benches`
under the exact dashboard evidence path for the target. The entry has four
fields. Set `key_id` to the approved trusted signer and `receiver_sha256` to
the run-specific digest verified in all three phases. Use one of these pairs.

| lab_role | service_profile |
| --- | --- |
| `owned-rtl-bench` | `rtl_sdr` |
| `owned-rsp1b-bench` | `existing_ka9q_rsp1b` |

Copy the verified `receiver` object into the signed payload. It contains
`service_profile`, `upgrade_sha256`, `reboot_sha256` and `rollback_sha256`.
Keep the per-run salt, serial, machine identity and private grant off the
public repository. An empty approval map authorizes no replacement. Other
qualification scopes retain their existing lab requirements.

Include `updater_change` in the signed payload. Its fields are the exact v3
installer record's `updater` object with all three asset sizes and SHA-256
digests, `installer_bytes`, `installer_sha256` and `replacement_receipt_sha256`
from the actual updater replacement. Verify the installed updater against those
assets before signing. The reviewed fresh-install policy must pin the path and
LF-normalized digest of this dashboard attestation in `updater_record_path`
and `updater_record_sha256_lf`. Submit both proofs and the matching unsuffixed
v3 installer record together. The physical fresh-card run still needs its own
signature. Neither signature can substitute for the other.

## Build 499 on existing installations

The proposed exception concerns only the exact 2.3.286 Build 499 installer
with updater 1.0.138 after stable 480. The two files in
`fixtures/pi499-review/` are test inputs. They confer no approval.
The production installer path, LF-normalized record and declaration digests,
receiver binding, replacement receipt, all three updater assets and both
application identities must match. The reviewed receiver entry and a trusted
dashboard updater-change signature are mandatory. No fresh-install claim is
accepted. Other releases keep their ordinary qualification requirements.

Separate owner approval is required for the exact policy and release records.
Installing the rule alone publishes nothing. The dashboard needs public access
to the installer ZIP. Stable promotion would reach eligible automatic-update
clients, including older versions. Keep the new-install page on 480 pending a
physical fresh-card test. This exception does not verify a first boot or
guarantee recovery if a 480 node exhausts the 499 download attempt.
