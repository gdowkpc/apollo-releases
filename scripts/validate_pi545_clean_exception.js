"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");
const dashboard = require("./validate_pi545_existing_installations");

const RECORD = "installers/apollo-pi-installer-v2.3.332-build.545-updater.1.0.163.json";
const DIGEST = "4508c5421ec005e0b33c2f0589821e0eff89aa3f60a993e94a1a175736ccfb2d";

// Only the pinned standalone ZIP may be listed. It supplies no evidence for the fresh-card gate.
function validateRecord(record, relative, root, policy) {
  const file = path.join(root, RECORD);
  if (relative !== RECORD || !fs.lstatSync(file).isFile()) throw Error("pi545_clean_path");
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (createHash("sha256").update(text).digest("hex") !== DIGEST ||
      !equal(record, JSON.parse(text)) || record.fresh_install_verified !== false)
    throw Error("pi545_clean_record");

  const prior = JSON.parse(fs.readFileSync(path.join(root, dashboard.RECORD), "utf8"));
  dashboard.validateRecord(prior, dashboard.RECORD, root, policy);
  if (!equal(prior.target, record.target) || record.updater.version !== "1.0.163"
      || record.release_tag === prior.release_tag || record.installer.sha256 === prior.installer.sha256)
    throw Error("pi545_clean_target");
  return { held: false, scope: record.qualification_scope, record, owner_exception: record };
}

module.exports = { RECORD, validateRecord };
