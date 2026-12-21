"use strict";

// The fresh-card exception applies only to this pinned installer.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { validate } = require("./validate_pi_updater_requirement");
const RECORD = "installers/apollo-pi-installer-v2.3.299-build.512-updater.1.0.140.json";
const DIGEST = "9c2df04ab3628d1ce431f4b45b29c211fe2f8c449921612075748774d1185d56";
const SCOPE = "pi512_owner_exception";

function check(ok, field) {
  if (!ok) throw Error("pi512_owner_exception_" + field);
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
  const prior = pinned(root, "installers/apollo-pi-installer-v2.3.298-build.511-updater.1.0.140.json", "2f37fd1938d49a7c09f7eb3386c9e2cc46df146eda911db9f710337d5c1ff7fd");
  check(equal(prior.updater, record.updater) && record.installer.sha256 === "3e3709e21f2d122e39351661fecfcfc9c5c481f3028fe927a99bc74dbe3967d8"
    && record.installer.bytes === 386494, "transport");
  const read = tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8"));
  validate(decision.predecessor, read);
  const dashboard = require("./validate_pi_dashboard_application_update");
  const proof = decision.dashboard_qualification;
  check(proof.path === dashboard.updateEvidencePath(decision.target), "proof_path");
  const envelope = pinned(root, proof.path, proof.sha256);
  const evidence = dashboard.validateAttestation(envelope, decision.target, decision.predecessor, policy);
  check(decision.fresh_install_verified === false && decision.observation_delivery_verified === false
    && decision.rtl_sdr_verified === false && decision.new_install_listing_build === 512
    && equal(decision.bench, policy.dashboard_updater_benches[proof.path]) && decision.release_notes.includes("Fresh-card installation has not been tested for Build 512.") && evidence.schema_version === dashboard.SCHEMA, "proof_scope");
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
