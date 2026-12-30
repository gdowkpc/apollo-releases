"use strict";

// Existing Pi updates only. Require the exact signed transition and unchanged updater.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { validate } = require("./validate_pi_updater_requirement");
const RECORD = "installers/apollo-pi-installer-v2.3.329-build.542-updater.1.0.159.json";
const DIGEST = "2bd13e8076cda771fc886534f5d47ef6d58831e35a1f1c18fdc677e4b94794aa";
const SCOPE = "pi542_existing_installations";

function check(ok, field) {
  if (!ok) throw Error("pi542_existing_installations_" + field);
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
  const prior = pinned(root, "installers/apollo-pi-installer-v2.3.328-build.541-updater.1.0.159.json", "3423a84ccfefbe03c65071e900d7315409b4dda28c148a9464f4d414219c5ec1");
  check(equal(prior.updater, record.updater) && record.installer.sha256 === "eb2dcbdb2243d640fdb50a468cdbff1088ddd35c0f9606b0b593f48a8b92d198"
    && record.installer.bytes === 394203, "transport");
  const read = tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8"));
  validate(decision.predecessor, read);
  check(decision.predecessor.build === 541 && decision.target.build === 542, "transition");
  const dashboard = require("./validate_pi_dashboard_application_update");
  const proof = decision.dashboard_qualification;
  check(proof.path === dashboard.updateEvidencePath(decision.target), "proof_path");
  const envelope = pinned(root, proof.path, proof.sha256);
  const evidence = dashboard.validateAttestation(envelope, decision.target, decision.predecessor, policy);
  check(decision.fresh_install_verified === false && decision.observation_delivery_verified === true
    && decision.airspy_hardware_verified === false && decision.new_install_listing_build === 512
    && decision.rtl_sdr_verified === false && decision.new_install_listing_unchanged === true
    && equal(decision.bench, policy.dashboard_updater_benches[proof.path]) && decision.release_notes.includes("Fresh-card installation has not been tested for Build 542.") && evidence.schema_version === dashboard.SCHEMA, "proof_scope");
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
