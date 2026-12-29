"use strict";

// This decision authorizes a dashboard transport only. It never qualifies a fresh installer.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { validate } = require("./validate_pi_updater_requirement");
const RECORD = "installers/apollo-pi-installer-v2.3.325-build.538-updater.1.0.158.json";
const DIGEST = "cbf67d56ed1b4aa39a1d7b1123c786f37dc431ae93294bd8aabe6f3e525d5cce";
const SCOPE = "pi538_existing_installations";

function check(ok, field) {
  if (!ok) throw Error("pi538_existing_installations_" + field);
}

function pinned(root, relative, digest) {
  const file = path.join(root, relative);
  check(fs.lstatSync(file).isFile(), "regular_file");
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  check(createHash("sha256").update(text).digest("hex") === digest, "digest");
  return JSON.parse(text);
}

function validateRecord(record, relative, root, policy) {
  // Shipped dashboards reject draft records even when their digest is pinned.
  check(record?.publication_status === "owner_authorized_exception", "publication_status");
  check(relative === RECORD && equal(record, pinned(root, RECORD, DIGEST)), "record");
  const ref = record.owner_exception;
  const decision = pinned(root, ref.path, ref.sha256);
  check(equal(policy.dashboard_updater_benches?.[decision.dashboard_qualification.path], decision.bench), "bench");
  check(decision.schema_version === "apollo-pi538-existing-installations-v1"
    && decision.target.build === 538 && decision.predecessor.build === 537, "transition");
  const read = tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8"));
  validate(decision.predecessor, read);
  const dashboard = require("./validate_pi_dashboard_application_update");
  const proof = decision.dashboard_qualification;
  check(proof.path === dashboard.updateEvidencePath(decision.target), "proof_path");
  const envelope = pinned(root, proof.path, proof.sha256);
  const evidence = dashboard.validateAttestation(envelope, decision.target, decision.predecessor, policy);
  check(decision.fresh_install_verified === false && decision.observation_delivery_verified === false
    && decision.rtl_sdr_verified === false && decision.new_install_listing_unchanged === true
    && decision.airspy_hardware_verified === false
    && evidence.lab_role === "owned-rsp1b-bench" && evidence.schema_version === dashboard.CHANGE_SCHEMA
    && equal(evidence.updater_change, decision.updater_change)
    && equal(evidence.updater_change.updater, record.updater)
    && evidence.updater_change.installer_sha256 === record.installer.sha256
    && evidence.updater_change.installer_bytes === record.installer.bytes, "proof_scope");
  dashboard.verifyPredecessor(root, decision.target);
  dashboard.verifyPredecessor(root, decision.predecessor);
  return { held: false, scope: SCOPE, record, owner_exception: decision };
}

function validatePromotion(root, stable, policy, predecessor) {
  const record = pinned(root, RECORD, DIGEST);
  const decision = validateRecord(record, RECORD, root, policy).owner_exception;
  const { published_at, ...target } = stable;
  check(equal(target, decision.target), "target");
  if (predecessor !== undefined) check(equal(predecessor, decision.predecessor), "predecessor");
  validate(stable, tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8")));
  check(Date.parse(published_at) > Date.parse(decision.predecessor.published_at), "publication_time");
  return true;
}

module.exports = { RECORD, SCOPE, validateRecord, validatePromotion };
