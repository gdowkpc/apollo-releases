"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const live = require("../scripts/validate_pi_live_qualification");
const clean = require("../scripts/validate_pi545_clean_exception");
const root = path.resolve(__dirname, "..");
const policy = require("../policy/pi-live-qualification.json");
const record = require(path.join(root, clean.RECORD));
const validate = (value, trust = policy) => live.validateRecord(value, clean.RECORD, root, trust);

test("545 standalone installer remains separate from dashboard and physical qualification", () => {
  const result = validate(record);
  assert.equal(result.scope, "pi545_clean_install_exception");
  assert.equal(live.stableInstallerEligible(result), false);
  assert.match(record.release_notes, /Fresh-card installation has not been tested for Build 545/);
  assert.throws(() => validate(record, { ...policy, trusted_keys: {} }), /untrusted_key/);
  assert.throws(() => clean.validateRecord(record, clean.RECORD.replace("1.0.162", "1.0.161"), root, policy), /clean_path/);
  for (const change of [{fresh_install_verified:true}, {qualification_scope:"owner_release_exception"},
    {target:{...record.target,build:546}}, {updater:{...record.updater,version:"1.0.161"}},
    {installer:{...record.installer,sha256:"0".repeat(64)}}, {release_notes:""}]) {
    assert.throws(() => validate({...record,...change}), /clean_record/);
  }
});
