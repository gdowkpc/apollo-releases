"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const root = require("node:path").resolve(__dirname, "..");
const live = require("../scripts/validate_pi_live_qualification");
const gate = require("../scripts/validate_pi523_existing_installations");
const dashboard = require("../scripts/validate_pi_dashboard_application_update");
const policy = require("../policy/pi-live-qualification.json");
const record = require("../" + gate.RECORD);
const decision = require("../" + record.owner_exception.path);
const target = { ...decision.target, published_at: "2026-12-24T15:00:00Z" };
test("523 accepts only the signed 521 transition and cannot authorize fresh installs", () => {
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
test("523 rejects changed signed evidence, fresh claims and transport bytes", () => {
  const envelope = require("../" + decision.dashboard_qualification.path);
  const validate = value => dashboard.validateAttestation(value, target, decision.predecessor, policy);
  const proof = validate(envelope);
  assert.equal(proof.target.minimum_pi_updater_version, "1.0.147");
  assert.equal(proof.predecessor.build, 521);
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
  assert.throws(() => dashboard.validateDashboardUpdate(root, target, policy, { ...decision.predecessor, build: 516 }));
});

test("523 feed activation requires the exact 521 predecessor and signed target", t => {
  const fs = require("node:fs");
  const path = require("node:path");
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pi523-feed-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const file of ["policy/pi-live-qualification.json", gate.RECORD, record.owner_exception.path,
    decision.dashboard_qualification.path, ...[decision.predecessor, target].map(
      item => "provenance/apollo-passive-v" + item.version + "-build." + item.build + ".json")]) {
    fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(tmp, file));
  }
  fs.mkdirSync(path.join(tmp, "stable"));
  const feed = path.join(tmp, "stable/apollo-passive-receive-linux-arm64.json");
  fs.writeFileSync(feed, JSON.stringify(target));
  dashboard.checkPromotionBase(tmp, decision.predecessor);
  assert.throws(() => dashboard.checkPromotionBase(tmp, { ...decision.predecessor, build: 520 }));
  assert.throws(() => dashboard.checkPromotionBase(tmp, { ...decision.predecessor, sha256: "0".repeat(64) }));
  fs.writeFileSync(feed, JSON.stringify({ ...target, sha256: "0".repeat(64) }));
  assert.throws(() => dashboard.checkPromotionBase(tmp, decision.predecessor));
});
