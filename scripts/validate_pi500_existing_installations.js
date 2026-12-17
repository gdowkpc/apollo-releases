"use strict";

// Release-specific owner decision. This never returns an attestation or fresh-install result.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { validate } = require("./validate_pi_updater_requirement");
const RECORD = "installers/apollo-pi-installer-v2.3.287-build.500-updater.1.0.138.json";
const DIGEST = "d098956198476ef2bd743a8d79965b7db3109b390bdbe9681b255e4d580936c6";
const SCOPE = "pi500_existing_installations";

function check(ok, field) {
  if (!ok) throw Error("pi500_existing_installations_" + field);
}

function pinned(root, relative, digest) {
  const file = path.join(root, relative);
  check(fs.lstatSync(file).isFile(), "regular_file");
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  check(createHash("sha256").update(text).digest("hex") === digest, "digest");
  return JSON.parse(text);
}

function validateRecord(record, relative, root) {
  check(relative === RECORD && equal(record, pinned(root, RECORD, DIGEST)), "record");
  const ref = record.owner_exception;
  const decision = pinned(root, ref.path, ref.sha256);
  const read = tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8"));
  validate(decision.predecessor, read);
  const dashboard = require("./validate_pi_dashboard_application_update");
  dashboard.verifyPredecessor(root, decision.target);
  dashboard.verifyPredecessor(root, decision.predecessor);
  check(equal(record.updater, pinned(root, "installers/apollo-pi-installer-v2.3.286-build.499-updater.1.0.138.json", "d7ffd5e5241fdc3d714805a680a8bfc02dc207b524a5b39e94a05354da0d5146").updater), "updater");
  return { held: false, scope: SCOPE, record, owner_exception: decision };
}

function validatePromotion(root, stable, predecessor) {
  const record = pinned(root, RECORD, DIGEST);
  const decision = validateRecord(record, RECORD, root).owner_exception;
  const { published_at, ...target } = stable;
  check(equal(target, decision.target), "target");
  if (predecessor !== undefined) check(equal(predecessor, decision.predecessor), "predecessor");
  validate(stable, tag => JSON.parse(fs.readFileSync(path.join(root, "provenance", tag + ".json"), "utf8")));
  check(Date.parse(published_at) > Date.parse(decision.predecessor.published_at), "publication_time");
  return true;
}

module.exports = { RECORD, SCOPE, validateRecord, validatePromotion };
