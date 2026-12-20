"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const live = require("../scripts/validate_pi_live_qualification");
const clean = require("../scripts/validate_pi508_clean_exception");
const root = path.resolve(__dirname, "..");
const policy = require("../policy/pi-live-qualification.json");
const record = require(path.join(root, clean.RECORD));
const validate = (value, trust = policy) => live.validateRecord(value, clean.RECORD, root, trust);

test("508 revision 2 remains separate from dashboard and physical qualification", () => {
  const result = validate(record);
  assert.equal(result.scope, "pi508_clean_install_exception");
  assert.equal(live.stableInstallerEligible(result), false);
  assert.match(record.release_notes, /not been tested on a fresh SD card/);
  assert.throws(() => validate(record, { ...policy, trusted_keys: {} }), /untrusted_key/);
  assert.throws(() => clean.validateRecord(record, clean.RECORD.replace("-revision.2", ""), root, policy), /clean_path/);
  for (const change of [{fresh_install_verified:true}, {installer_revision:3},
    {target:{...record.target,build:509}}, {updater:{...record.updater,version:"1.0.139"}},
    {installer:{...record.installer,sha256:"0".repeat(64)}}, {release_notes:""}]) {
    assert.throws(() => validate({...record,...change}), /clean_record/);
  }
});
