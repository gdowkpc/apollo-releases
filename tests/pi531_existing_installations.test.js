"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const root = require("node:path").resolve(__dirname, "..");
const live = require("../scripts/validate_pi_live_qualification");
const gate = require("../scripts/validate_pi531_existing_installations");
const dashboard = require("../scripts/validate_pi_dashboard_application_update");
const policy = require("../policy/pi-live-qualification.json");
const record = require("../" + gate.RECORD);
const decision = require("../" + record.owner_exception.path);
const target = { ...decision.target, published_at: "2026-12-28T01:00:00Z" };
test("531 accepts only the signed 530 transition and cannot authorize fresh installs", () => {
  assert.equal(live.validateRecord(record, gate.RECORD, root, policy).scope, gate.SCOPE);
  assert.ok(dashboard.validateDashboardUpdate(root, target, policy, decision.predecessor));
  assert.throws(() => live.requireFreshInstallFor(root, target, policy));
  assert.throws(() => gate.validatePromotion(root, target, policy, { ...decision.predecessor, build: 499 }));
  assert.throws(() => gate.validatePromotion(root, { ...target, minimum_pi_updater_version: "1.0.141" }, policy));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, dashboard_updater_benches: {} }));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, trusted_keys: {} }));
  for (const field of ["installer", "updater", "owner_exception"]) {
    assert.throws(() => live.validateRecord({ ...record, [field]: {} }, gate.RECORD, root, policy));
  }
});
test("531 rejects changed signed evidence, fresh claims and transport bytes", () => {
  const envelope = require("../" + decision.dashboard_qualification.path);
  const validate = value => dashboard.validateAttestation(value, target, decision.predecessor, policy);
  const proof = validate(envelope);
  assert.equal(proof.target.minimum_pi_updater_version, "1.0.156");
  assert.equal(proof.predecessor.build, 530);
  assert.equal(proof.target.build, 531);
  assert.notEqual(proof.reboot.boot_fingerprint, proof.upgrade.boot_fingerprint);
  assert.equal(require("node:crypto").createHash("sha256").update(Buffer.from(envelope.payload, "base64")).digest("hex"),
    "ec6ad854b6e7acc8d99636b85061d5b775b136bf4e70a19203ec5c06f548d252");
  assert.equal(decision.fresh_install_verified, false);
  assert.equal(decision.airspy_hardware_verified, false);
  assert.equal(decision.rtl_sdr_verified, false);
  assert.equal(decision.observation_delivery_verified, false);
  assert.equal(decision.new_install_listing_unchanged, true);
  assert.equal(proof.updater_change.installer_sha256, record.installer.sha256);
  const bytes = Buffer.from(envelope.signature, "base64");
  bytes[0] ^= 1;
  assert.throws(() => validate({ ...envelope, signature: bytes.toString("base64") }), /signature/);
  const altered = { ...record, installer: { ...record.installer, sha256: "0".repeat(64) } };
  assert.throws(() => live.validateRecord(altered, gate.RECORD, root, policy));
  assert.throws(() => dashboard.validateDashboardUpdate(root, target, policy, { ...decision.predecessor, build: 521 }));
});
test("531 rejects a different application, a stale publication or a modified predecessor", () => {
  const validate = (item, prior) => gate.validatePromotion(root, item, policy, prior);
  assert.throws(() => validate({ ...target, sha256: "f".repeat(64) }, decision.predecessor), /_target/);
  assert.throws(() => validate({ ...target, published_at: decision.predecessor.published_at }, decision.predecessor), /_publication_time/);
  assert.throws(() => validate(target, { ...decision.predecessor, version: "2.3.0" }), /_predecessor/);
});
