"use strict";

const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DOMAIN, SCHEMA, SCOPE, checkPromotionBase, updateEvidencePath, validateAttestation, validateDashboardUpdate } =
  require("../scripts/validate_pi_dashboard_application_update");

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const policy = { allowed_qualification_scopes: [SCOPE], required_lab_role: "owned-rtl-bench",
  trusted_keys: { test: publicKey.export({ type: "spki", format: "pem" }) } };
const hex = value => value.repeat(64);
const at = minute => "2026-12-05T01:" + String(minute).padStart(2, "0") + ":00Z";
const previous = { version: "2.3.230", build: 443, source_commit: "a".repeat(40),
  sha256: hex("a"), byte_size: 100, minimum_pi_updater_version: "1.0.120" };
const candidate = { version: "2.3.231", build: 444, source_commit: "b".repeat(40),
  sha256: hex("b"), byte_size: 105, minimum_pi_updater_version: "1.0.120" };
const tag = value => "apollo-passive-v" + value.version + "-build." + value.build;
const name = value => "ApolloPassiveReceive-" + value.version + "-build." + value.build + "-linux-arm64.zip";
const origin = "https://github.com/gdowkpc/apollo-releases/releases/";
const stable = { schema_version: "apollo-stable-release-v2", product_id: "apollo-passive-receive",
  platform: "linux", architecture: "arm64", ...candidate, published_at: at(7),
  release_page_url: origin + "tag/" + tag(candidate), artifact_download_url: origin + "download/" + tag(candidate) + "/" + name(candidate),
  artifact_filename: name(candidate), short_release_notes: "Signal History update." };
const good = {
  schema_version: SCHEMA, lab_role: "owned-rtl-bench", predecessor: previous, target: candidate,
  started_at: at(0), completed_at: at(6),
  upgrade: { owner_dashboard_http_trace_sha256: hex("2"), activated_archive_sha256: candidate.sha256,
    committed_transaction_sha256: hex("3"), protected_state_before_sha256: hex("4"), protected_state_after_sha256: hex("4"),
    boot_fingerprint: hex("5"), completed_at: at(2) },
  reboot: { boot_fingerprint: hex("6"), receiver_trace_sha256: hex("7"), checkin_event_sha256: hex("8"),
    checkin_at: at(3), completed_at: at(4), application_sha256: candidate.sha256, protected_state_sha256: hex("4") },
  rollback: { owner_dashboard_http_trace_sha256: hex("9"), attempted_archive_sha256: candidate.sha256,
    failed_transaction_sha256: hex("c"), restored_archive_sha256: previous.sha256, protected_state_before_sha256: hex("4"),
    restored_state_sha256: hex("4"), receiver_trace_sha256: hex("d"), completed_at: at(5) }
};

function envelope(record, signingDomain = DOMAIN) {
  const payload = Buffer.from(JSON.stringify(record));
  return { schema_version: SCHEMA + "-attestation", key_id: "test", payload: payload.toString("base64"),
    signature: sign(null, Buffer.concat([signingDomain, payload]), privateKey).toString("base64") };
}

function provenance(release) {
  return { release_tag: tag(release), release_repository: { full_name: "gdowkpc/apollo-releases" },
    source: { repository: "gdowkpc/apollo", commit: release.source_commit },
    release: { version: release.version, build: release.build, platform: "linux", architecture: "arm64" },
    package: { filename: name(release), byte_size: release.byte_size, sha256: release.sha256 },
    qualification: { status: "qualified" } };
}

test("a signed dashboard update needs fresh install evidence for promotion", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-update-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, value) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(value));
  }
  write("stable/apollo-passive-receive-linux-arm64.json", stable);
  write("policy/pi-live-qualification.json", policy);
  assert.equal(validateDashboardUpdate(root, stable, policy), false);
  write("provenance/" + tag(previous) + ".json", provenance(previous));
  write("provenance/" + tag(candidate) + ".json", provenance(candidate));
  write(updateEvidencePath(stable), envelope(good));
  assert.equal(validateDashboardUpdate(root, stable, policy), true);
  assert.doesNotThrow(() => checkPromotionBase(root, stable));
  assert.throws(() => checkPromotionBase(root, previous), /stable_requires_matching_qualified_fresh_install/);
  assert.throws(() => checkPromotionBase(root, { ...previous, sha256: hex("e") }), /stale_predecessor/);
  write("provenance/" + tag(previous) + ".json", provenance({ ...previous, sha256: hex("0") }));
  assert.throws(() => validateDashboardUpdate(root, stable, policy), /predecessor_provenance/);
});

test("untrusted, tampered and differently scoped signatures are rejected", () => {
  const signed = envelope(good);
  assert.throws(() => validateAttestation({ ...signed, key_id: "other" }, stable, previous, policy), /untrusted_key/);
  assert.throws(() => validateAttestation({ ...signed, payload: Buffer.from("{}").toString("base64") }, stable, previous, policy), /signature/);
  assert.throws(() => validateAttestation(envelope(good, Buffer.from("installer-proof\n")), stable, previous, policy), /signature/);
  assert.throws(() => validateAttestation(signed, stable, previous, { ...policy, allowed_qualification_scopes: [] }), /scope/);
});

test("the same signed qualification cannot apply to changed bytes or updater requirements", () => {
  assert.throws(() => validateAttestation(envelope(good), { ...stable, sha256: hex("e") }, previous, policy), /target/);
  const target = { ...candidate, minimum_pi_updater_version: "1.0.121" };
  assert.throws(() => validateAttestation(envelope({ ...good, target }), { ...stable, ...target }, previous, policy), /predecessor_or_updater_changed/);
});

test("rollback and reboot must be observed, separate from the successful upgrade", () => {
  const cases = [
    [{ ...good, rollback: null }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, failed_transaction_sha256: good.upgrade.committed_transaction_sha256 } }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, restored_archive_sha256: candidate.sha256 } }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, restored_state_sha256: hex("e") } }, /failed_activation_rollback/],
    [{ ...good, reboot: { ...good.reboot, boot_fingerprint: good.upgrade.boot_fingerprint } }, /reboot/],
    [{ ...good, reboot: { ...good.reboot, checkin_at: at(1) } }, /phase_order/]
  ];
  for (const [payload, expected] of cases) {
    assert.throws(() => validateAttestation(envelope(payload), stable, previous, policy), expected);
  }
});
