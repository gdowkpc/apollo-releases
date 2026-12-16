"use strict";

// Only this record can use the registered-bench evidence in place of a new
// physical card. It may never satisfy the general fresh-install gate.
const { createHash } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");
const RECORD = "installers/apollo-pi-installer-v2.3.286-build.499-updater.1.0.138.json";
const DIGEST = "d7ffd5e5241fdc3d714805a680a8bfc02dc207b524a5b39e94a05354da0d5146";
const SCOPE = "pi499_existing_installations";

function matches(relative, record) {
  return relative === RECORD && record?.schema_version === "apollo-pi-installer-owner-exception-v1";
}

function check(ok, field) {
  if (!ok) throw Error("pi499_existing_installations_" + field);
}

function validateRecord(record, relative, root, policy, { read }) {
  check(matches(relative, record), "path");
  function pinned(file, digest) {
    const text = read(root, file).toString("utf8").replace(/\r\n/g, "\n");
    check(createHash("sha256").update(text).digest("hex") === digest, "digest");
    return JSON.parse(text);
  }
  const expected = pinned(RECORD, DIGEST);
  check(equal(record, expected), "record");
  const decision = pinned(expected.owner_exception.path, expected.owner_exception.sha256);
  const file = decision.dashboard_qualification;
  check(equal(policy.dashboard_updater_benches?.[file], decision.bench), "bench");

  const dashboard = require("./validate_pi_dashboard_application_update");
  const envelope = JSON.parse(read(root, file));
  const proof = dashboard.validateAttestation(envelope, decision.target, decision.predecessor, policy);
  check(proof.schema_version === dashboard.CHANGE_SCHEMA
    && equal(proof.updater_change, decision.updater_change), "replacement");
  dashboard.verifyPredecessor(root, decision.predecessor);
  dashboard.verifyPredecessor(root, decision.target);
  return { held: false, scope: SCOPE, record, owner_exception: decision };
}

module.exports = { RECORD, SCOPE, matches, validateRecord };
