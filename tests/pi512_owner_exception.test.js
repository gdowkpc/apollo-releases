"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const root = require("node:path").resolve(__dirname, "..");
const live = require("../scripts/validate_pi_live_qualification");
const gate = require("../scripts/validate_pi512_owner_exception");
const dashboard = require("../scripts/validate_pi_dashboard_application_update");
const policy = require("../policy/pi-live-qualification.json");
const record = require("../" + gate.RECORD);
const decision = require("../" + record.owner_exception.path);
const target = { ...decision.target, published_at: "2026-12-21T23:10:00Z" };
test("512 requires signed 511 transition and cannot claim fresh-card verification", () => {
  assert.equal(live.validateRecord(record, gate.RECORD, root, policy).scope, gate.SCOPE);
  assert.ok(dashboard.validateDashboardUpdate(root, target, policy, decision.predecessor));
  assert.throws(() => live.requireFreshInstallFor(root, target, policy));
  assert.throws(() => gate.validatePromotion(root, target, policy, { ...decision.predecessor, build: 499 }));
  assert.throws(() => gate.validatePromotion(root, { ...target, minimum_pi_updater_version: "1.0.138" }, policy));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, dashboard_updater_benches: {} }));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, trusted_keys: {} }));
  assert.throws(() => gate.validatePromotion(root, target, { ...policy, registered_benches: {} }));
  assert.throws(() => gate.validatePromotion(root, { ...target, short_release_notes: "" }, policy));
  for (const field of ["installer", "updater", "owner_exception"]) {
    assert.throws(() => live.validateRecord({ ...record, [field]: {} }, gate.RECORD, root, policy));
  }
});
