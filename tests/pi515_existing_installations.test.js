"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const root = require("node:path").resolve(__dirname, "..");
const live = require("../scripts/validate_pi_live_qualification");
const gate = require("../scripts/validate_pi515_existing_installations");
const dashboard = require("../scripts/validate_pi_dashboard_application_update");
const policy = require("../policy/pi-live-qualification.json");
const record = require("../" + gate.RECORD);
const decision = require("../" + record.owner_exception.path);
const target = { ...decision.target, published_at: "2026-12-22T18:41:00Z" };
test("515 accepts only the signed 514 transition and cannot authorize fresh installs", () => {
  assert.equal(live.validateRecord(record, gate.RECORD, root, policy).scope, gate.SCOPE);
  assert.ok(dashboard.validateDashboardUpdate(root, target, policy, decision.predecessor));
  assert.throws(() => live.requireFreshInstallFor(root, target, policy));
  assert.throws(() => gate.validatePromotion(root, target, policy, { ...decision.predecessor, build: 499 }));
  assert.throws(() => gate.validatePromotion(root, { ...target, minimum_pi_updater_version: "1.0.140" }, policy));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, dashboard_updater_benches: {} }));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, trusted_keys: {} }));
  for (const field of ["installer", "updater", "owner_exception"]) {
    assert.throws(() => live.validateRecord({ ...record, [field]: {} }, gate.RECORD, root, policy));
  }
});

test("515 rejects a modified dashboard signature or receiver binding", () => {
  const proof = require("../" + decision.dashboard_qualification.path);
  const signature = Buffer.from(proof.signature, "base64");
  signature[0] ^= 1;
  assert.throws(() => dashboard.validateAttestation({ ...proof, signature: signature.toString("base64") },
    target, decision.predecessor, policy), /signature/);
  const bench = { ...decision.bench, receiver_sha256: "0".repeat(64) };
  const changed = { ...policy, dashboard_updater_benches: { [decision.dashboard_qualification.path]: bench } };
  assert.throws(() => dashboard.validateAttestation(proof, target, decision.predecessor, changed));
});
