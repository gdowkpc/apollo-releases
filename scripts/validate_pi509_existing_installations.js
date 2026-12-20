"use strict";

// This decision authorizes a dashboard transport only. It never qualifies a fresh installer.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { validate } = require("./validate_pi_updater_requirement");
const RECORD = "installers/apollo-pi-installer-v2.3.296-build.509-updater.1.0.138.json";
const DIGEST = "e337c19321285d2a179918005636934186c6993e4d71c29683516c9da9c1fa29";
const SCOPE = "pi509_existing_installations";

function check(ok, field) {
  if (!ok) throw Error("pi509_existing_installations_" + field);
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
  const prior = pinned(root, "installers/apollo-pi-installer-v2.3.294-build.507-updater.1.0.138.json", "94719a078bfd5f7020cdad4c2d27bf90884f2690d7e0cd67af8014a1bdeaa58c");
  check(equal(prior.updater, record.updater) && prior.installer.sha256 === record.installer.sha256
    && prior.installer.bytes === record.installer.bytes, "transport");
  const read = tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8"));
  validate(decision.predecessor, read);
  const dashboard = require("./validate_pi_dashboard_application_update");
  const proof = decision.dashboard_qualification;
  check(proof.path === dashboard.updateEvidencePath(decision.target), "proof_path");
  const envelope = pinned(root, proof.path, proof.sha256);
  const evidence = dashboard.validateAttestation(envelope, decision.target, decision.predecessor, policy);
  check(decision.fresh_install_verified === false && decision.observation_delivery_verified === false
    && decision.rtl_sdr_verified === false && decision.new_install_listing_build === 508
    && evidence.lab_role === "owned-rsp1b-bench" && evidence.schema_version === dashboard.SCHEMA, "proof_scope");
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
