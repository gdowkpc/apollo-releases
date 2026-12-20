"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");
const dashboard = require("./validate_pi508_existing_installations");

const RECORD = "installers/apollo-pi-installer-v2.3.295-build.508-updater.1.0.138-revision.2.json";
const DIGEST = "c432432dfe56a99e92d228ccbce3ce7286a95f8f6ac0af3de50de1d7f332053e";

// Only this second ZIP may be listed. It supplies no evidence for the fresh-card gate.
function validateRecord(record, relative, root, policy) {
  const file = path.join(root, RECORD);
  if (relative !== RECORD || !fs.lstatSync(file).isFile()) throw Error("pi508_clean_path");
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (createHash("sha256").update(text).digest("hex") !== DIGEST ||
      !equal(record, JSON.parse(text)) || record.fresh_install_verified !== false)
    throw Error("pi508_clean_record");

  const prior = JSON.parse(fs.readFileSync(path.join(root, dashboard.RECORD), "utf8"));
  dashboard.validateRecord(prior, dashboard.RECORD, root, policy);
  if (!equal(prior.target, record.target) || !equal(prior.updater, record.updater) ||
      record.installer_revision !== 2 || record.release_tag !== prior.release_tag + "-revision.2")
    throw Error("pi508_clean_target");
  return { held: false, scope: record.qualification_scope, record, owner_exception: record };
}

module.exports = { RECORD, validateRecord };
