"use strict";

const { createHash, verify } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const existing499 = require("./validate_pi499_existing_installations");
const SCOPE = "dashboard_application_update";
const SCHEMA = "apollo-pi-dashboard-application-update-v1";
const DOMAIN = Buffer.from(SCHEMA + "\n");
const STABLE = "stable/apollo-passive-receive-linux-arm64.json";
const { validate: verifyDescriptor } = require("./validate_pi_updater_requirement");

function requireProof(condition, code) {
  if (!condition) throw new Error("pi_dashboard_application_update_" + code);
}

function exact(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === fields.length
    && fields.every(field => Object.hasOwn(value, field));
}

function sha(value) { return typeof value === "string" && /^[0-9a-f]{64}$/.test(value); }

function canonical(value) {
  return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
}

function decode(value, maxBytes) {
  requireProof(typeof value === "string" && value.length <= 2 * maxBytes, "encoding");
  const bytes = Buffer.from(value, "base64");
  requireProof(bytes.length <= maxBytes && bytes.toString("base64") === value, "encoding");
  return bytes;
}

function time(value) {
  requireProof(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value)), "time");
  return Date.parse(value);
}

const identityFields = ["version", "build", "source_commit", "sha256", "byte_size", "minimum_pi_updater_version"];
function identity(value) {
  return Object.fromEntries(identityFields.map(field => [field, value[field]]));
}

function validIdentity(value) {
  return exact(value, identityFields) && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value.version)
    && value.version.split(".").every(part => Number.isSafeInteger(Number(part)))
    && /^[0-9a-f]{40}$/.test(value.source_commit) && sha(value.sha256)
    && Number.isSafeInteger(value.build) && value.build > 0
    && Number.isSafeInteger(value.byte_size) && value.byte_size > 0;
}

function newerVersion(target, baseline) {
  const targetParts = target.split(".").map(Number);
  const baselineParts = baseline.split(".").map(Number);
  const difference = targetParts.findIndex((part, index) => part !== baselineParts[index]);
  return difference >= 0 && targetParts[difference] > baselineParts[difference];
}

const CHANGE_SCOPE = "dashboard_updater_change";
const CHANGE_SCHEMA = "apollo-pi-dashboard-updater-change-v1";
const CHANGE_DOMAIN = Buffer.from(CHANGE_SCHEMA + "\n");

function validUpdater(value) {
  return typeof value === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
    && value.split(".").every(n => Number.isSafeInteger(Number(n)));
}

// A replacement uses a separate signed domain. Pin the owned bench for this
// exact target; no lab profile is implicitly authorized by the signing key.
function validateBench(p, policy, keyId, approval = policy.dashboard_updater_benches?.[updateEvidencePath(p.target)]) {
  const receiver = p.receiver;
  requireProof(exact(approval, ["key_id", "lab_role", "service_profile", "receiver_sha256"])
    && typeof keyId === "string" && approval.key_id === keyId && approval.lab_role === p.lab_role
    && exact(receiver, ["service_profile", "upgrade_sha256", "reboot_sha256", "rollback_sha256"])
    && receiver.service_profile === approval.service_profile && p.registered_before_install === true, "bench_approval");
  requireProof(policy.registered_benches?.[p.lab_role] === receiver.service_profile
    && /^owned-[a-z0-9-]+-bench$/.test(p.lab_role) && /^[a-z0-9_]+$/.test(receiver.service_profile), "bench_profile");
  requireProof(sha(approval.receiver_sha256) && receiver.upgrade_sha256 === approval.receiver_sha256
    && receiver.reboot_sha256 === approval.receiver_sha256
    && receiver.rollback_sha256 === approval.receiver_sha256, "bench_receiver");
}

function validateChange(p, policy) {
  const before = p.predecessor.minimum_pi_updater_version, after = p.target.minimum_pi_updater_version;
  requireProof(policy.allowed_qualification_scopes?.includes(CHANGE_SCOPE)
    && validUpdater(before) && validUpdater(after) && newerVersion(after, before), "updater_change");
  const change = p.updater_change;
  requireProof(exact(change, ["updater", "installer_sha256", "installer_bytes", "replacement_receipt_sha256"])
    && sha(change.installer_sha256) && Number.isSafeInteger(change.installer_bytes) && change.installer_bytes > 0
    && sha(change.replacement_receipt_sha256)
    && exact(change.updater, ["version", "unchanged_asset_hashes"]) && change.updater.version === after, "replacement");
  const files = change.updater.unchanged_asset_hashes;
  const names = ["-linux-arm64.zip", ".authority.json", ".controller-capsule.json"]
    .map(suffix => "ApolloUniversalPiUpdater-" + after + suffix);
  requireProof(exact(files, names) && names.every(name => exact(files[name], ["bytes", "sha256"])
    && Number.isSafeInteger(files[name].bytes) && files[name].bytes > 0 && sha(files[name].sha256)), "replacement_assets");
}

// A new updater has no earlier installer to inherit from. Instead the fresh
// record pins the signed dashboard proof for these exact bytes and target.
function matchChange(p, record) {
  const change = p.updater_change;
  requireProof(p.schema_version === CHANGE_SCHEMA && record.schema_version === "apollo-pi-installer-distribution-v3"
    && record.qualification_scope === "fresh_install"
    && change.installer_sha256 === record.installer.sha256 && change.installer_bytes === record.installer.bytes
    && require("node:util").isDeepStrictEqual(change.updater, record.updater), "replacement_pair");
}

function validateFreshUpdater(envelope, record, provenance, root, policy) {
  const target = { version: record.target.version, build: record.target.build, source_commit: record.target.source_commit,
    sha256: record.target.sha256, byte_size: provenance.package.byte_size, minimum_pi_updater_version: record.updater.version };
  const proof = validateAttestation(envelope, target, undefined, policy);
  verifyPredecessor(root, proof.predecessor);
  matchChange(proof, record);
}

function assertPayload(p, stable, predecessor, policy, now = Date.now(), schema = SCHEMA, keyId) {
  requireProof(policy.allowed_qualification_scopes?.includes(SCOPE), "scope");
  const changing = schema === CHANGE_SCHEMA;
  const fields = ["schema_version", "target", "predecessor", "lab_role", "started_at", "completed_at", "upgrade", "reboot", "rollback"];
  // Build 508 only. The app-only exception binds all phases to the reviewed RSP1B run.
  const rsp508 = !changing && stable.build === 508 && p?.lab_role === "owned-rsp1b-bench";
  if (changing) fields.push("updater_change");
  const rsp509 = !changing && stable.build === 509 && p?.lab_role === "owned-rsp1b-bench";
  const approved = stable.build >= 512;
  if (approved || changing || rsp508 || rsp509) fields.push("receiver", "registered_before_install");
  requireProof(exact(p, fields) && p.schema_version === schema && (approved || changing || rsp508 || rsp509 || p.lab_role === policy.required_lab_role), "payload");
  requireProof(validIdentity(p.target) && canonical(p.target) === canonical(identity(stable)), "target");
  requireProof(validIdentity(p.predecessor) && p.predecessor.build < p.target.build
    && newerVersion(p.target.version, p.predecessor.version)
    && (changing || p.predecessor.minimum_pi_updater_version === stable.minimum_pi_updater_version), "predecessor_or_updater_changed");
  if (approved || changing) validateBench(p, policy, keyId);
  if (changing) validateChange(p, policy);
  if (rsp508) {
    validateBench(p, policy, keyId, {
      key_id: "owned-rtl-lab-3bf54ad6d4986de4", lab_role: "owned-rsp1b-bench",
      service_profile: "existing_ka9q_rsp1b",
      receiver_sha256: "8cae7844ef88608479f68652874965cef01370c049c1f95eaf98ac08ae158ed9"
    });
    requireProof(p.predecessor.build === 507 && p.target.minimum_pi_updater_version === "1.0.138"
      && createHash("sha256").update(JSON.stringify(p)).digest("hex") ===
        "3f250e6b031018252fdb0680393f421656703dc70bf6ccaa928158fa59b7c036", "pi508_run");
  }
  if (rsp509) {
    validateBench(p, policy, keyId, {
      key_id: "owned-rtl-lab-3bf54ad6d4986de4", lab_role: "owned-rsp1b-bench",
      service_profile: "existing_ka9q_rsp1b",
      receiver_sha256: "0836baaae893cf5274626ba6d8a498308ecdf2e75f1ee2c92ea1eb04b34cceee"
    });
    requireProof(p.predecessor.build === 507 && p.target.minimum_pi_updater_version === "1.0.138"
      && createHash("sha256").update(JSON.stringify(p)).digest("hex") ===
        "5c58a1c58a05f802e7ceae9f5431dd68353dfcb0143ed693f85c75c5ae678100", "pi509_run");
  }
  if (predecessor) requireProof(canonical(p.predecessor) === canonical(identity(predecessor)), "stale_predecessor");

  const start = time(p.started_at), end = time(p.completed_at);
  requireProof(end > start && end <= now + 300000 && end - start <= 7200000, "run_interval");
  const { upgrade, reboot, rollback } = p;
  requireProof(exact(upgrade, ["owner_dashboard_http_trace_sha256", "activated_archive_sha256", "committed_transaction_sha256",
    "protected_state_before_sha256", "protected_state_after_sha256", "boot_fingerprint", "completed_at"])
    && [upgrade.owner_dashboard_http_trace_sha256, upgrade.committed_transaction_sha256,
      upgrade.protected_state_before_sha256, upgrade.boot_fingerprint].every(sha)
    && upgrade.activated_archive_sha256 === p.target.sha256
    && upgrade.protected_state_after_sha256 === upgrade.protected_state_before_sha256, "upgrade");
  requireProof(exact(reboot, ["boot_fingerprint", "receiver_trace_sha256", "checkin_event_sha256", "checkin_at",
    "application_sha256", "protected_state_sha256", "completed_at"])
    && [reboot.boot_fingerprint, reboot.receiver_trace_sha256, reboot.checkin_event_sha256].every(sha)
    && reboot.boot_fingerprint !== upgrade.boot_fingerprint && reboot.application_sha256 === p.target.sha256
    && reboot.protected_state_sha256 === upgrade.protected_state_before_sha256, "reboot");
  requireProof(exact(rollback, ["owner_dashboard_http_trace_sha256", "attempted_archive_sha256", "failed_transaction_sha256",
    "restored_archive_sha256", "protected_state_before_sha256", "restored_state_sha256", "receiver_trace_sha256", "completed_at"])
    && [rollback.owner_dashboard_http_trace_sha256, rollback.failed_transaction_sha256,
      rollback.protected_state_before_sha256, rollback.receiver_trace_sha256].every(sha)
    && rollback.failed_transaction_sha256 !== upgrade.committed_transaction_sha256
    && rollback.owner_dashboard_http_trace_sha256 !== upgrade.owner_dashboard_http_trace_sha256
    && rollback.attempted_archive_sha256 === p.target.sha256 && rollback.restored_archive_sha256 === p.predecessor.sha256
    && rollback.restored_state_sha256 === rollback.protected_state_before_sha256
    && rollback.protected_state_before_sha256 === upgrade.protected_state_before_sha256, "failed_activation_rollback");
  requireProof(time(upgrade.completed_at) > start && time(reboot.checkin_at) > time(upgrade.completed_at)
    && time(reboot.completed_at) >= time(reboot.checkin_at)
    && time(rollback.completed_at) > time(reboot.completed_at) && time(rollback.completed_at) <= end, "phase_order");
}

function validateAttestation(envelope, stable, predecessor, policy, now) {
  const changing = envelope?.schema_version === CHANGE_SCHEMA + "-attestation";
  const schema = changing ? CHANGE_SCHEMA : SCHEMA;
  requireProof(exact(envelope, ["schema_version", "key_id", "payload", "signature"])
    && envelope.schema_version === schema + "-attestation", "envelope");
  const key = policy.trusted_keys?.[envelope.key_id];
  requireProof(typeof key === "string", "untrusted_key");
  const payload = decode(envelope.payload, 128 * 1024);
  const signature = decode(envelope.signature, 64);
  requireProof(signature.length === 64 && verify(null, Buffer.concat([changing ? CHANGE_DOMAIN : DOMAIN, payload]), key, signature), "signature");
  const parsed = JSON.parse(payload.toString("utf8"));
  requireProof(JSON.stringify(parsed) === payload.toString("utf8"), "noncanonical_payload");
  assertPayload(parsed, stable, predecessor, policy, now, schema, envelope.key_id);
  return parsed;
}

function readJson(root, file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
}

function updateEvidencePath(stable) {
  requireProof(/^[0-9.]+$/.test(stable.version) && Number.isSafeInteger(stable.build) && stable.build > 0, "invalid_target");
  return "qualifications/apollo-passive-v" + stable.version + "-build." + stable.build + ".dashboard-update.json";
}

function validateDashboardUpdate(root, stable, policy, predecessor) {
  return Boolean(validatedScope(root, stable, policy, predecessor));
}

function validatedScope(root, stable, policy, predecessor) {
  const file = updateEvidencePath(stable);
  if (!fs.existsSync(path.join(root, file))) return false;
  verifyDescriptor(stable, tag => readJson(root, "provenance/" + tag + ".json"));
  const evidence = validateAttestation(readJson(root, file), stable, predecessor, policy);
  verifyPredecessor(root, evidence.predecessor);
  if (evidence.schema_version === CHANGE_SCHEMA) {
    const name = "apollo-pi-installer-v" + stable.version + "-build." + stable.build
      + "-updater." + stable.minimum_pi_updater_version + ".json";
    const relative = "installers/" + name;
    const record = readJson(root, relative);
    const existing547 = require("./validate_pi547_existing_installations");
    if (relative === existing547.RECORD) {
      existing547.validatePromotion(root, stable, policy, predecessor);
      return existing547.SCOPE;
    }
    const existing545 = require("./validate_pi545_existing_installations");
    if (relative === existing545.RECORD) {
      existing545.validatePromotion(root, stable, policy, predecessor);
      return existing545.SCOPE;
    }
    const existing541 = require("./validate_pi541_existing_installations");
    if (relative === existing541.RECORD) {
      existing541.validatePromotion(root, stable, policy, predecessor);
      return existing541.SCOPE;
    }
    const existing538 = require("./validate_pi538_existing_installations");
    if (relative === existing538.RECORD) {
      existing538.validatePromotion(root, stable, policy, predecessor);
      return existing538.SCOPE;
    }
    const existing537 = require("./validate_pi537_existing_installations");
    if (relative === existing537.RECORD) {
      existing537.validatePromotion(root, stable, policy, predecessor);
      return existing537.SCOPE;
    }
    const existing530 = require("./validate_pi530_existing_installations");
    if (relative === existing530.RECORD) {
      existing530.validatePromotion(root, stable, policy, predecessor);
      return existing530.SCOPE;
    }
    const existing527 = require("./validate_pi527_existing_installations");
    if (relative === existing527.RECORD) {
      existing527.validatePromotion(root, stable, policy, predecessor);
      return existing527.SCOPE;
    }
    const existing523 = require("./validate_pi523_existing_installations");
    if (relative === existing523.RECORD) {
      existing523.validatePromotion(root, stable, policy, predecessor);
      return existing523.SCOPE;
    }
    const existing521 = require("./validate_pi521_existing_installations");
    if (relative === existing521.RECORD) {
      existing521.validatePromotion(root, stable, policy, predecessor);
      return existing521.SCOPE;
    }
    const existing520 = require("./validate_pi520_existing_installations");
    if (relative === existing520.RECORD) {
      existing520.validatePromotion(root, stable, policy, predecessor);
      return existing520.SCOPE;
    }
    const existing519 = require("./validate_pi519_existing_installations");
    if (relative === existing519.RECORD) {
      existing519.validatePromotion(root, stable, policy, predecessor);
      return existing519.SCOPE;
    }
    const existing518 = require("./validate_pi518_existing_installations");
    if (relative === existing518.RECORD) {
      existing518.validatePromotion(root, stable, policy, predecessor);
      return existing518.SCOPE;
    }
    const existing516 = require("./validate_pi516_existing_installations");
    if (relative === existing516.RECORD) {
      existing516.validatePromotion(root, stable, policy, predecessor);
      return existing516.SCOPE;
    }
    const existing515 = require("./validate_pi515_existing_installations");
    if (relative === existing515.RECORD) {
      existing515.validatePromotion(root, stable, policy, predecessor);
      return existing515.SCOPE;
    }
    const existing514 = require("./validate_pi514_existing_installations");
    if (relative === existing514.RECORD) {
      existing514.validatePromotion(root, stable, policy, predecessor);
      return existing514.SCOPE;
    }
    const existing513 = require("./validate_pi513_existing_installations");
    if (relative === existing513.RECORD) {
      existing513.validatePromotion(root, stable, policy, predecessor);
      return existing513.SCOPE;
    }
    const current = require("./validate_pi512_owner_exception");
  if (relative === current.RECORD) {
    current.validatePromotion(root, stable, policy, predecessor);
    return current.SCOPE;
  }
  const existing511 = require("./validate_pi511_existing_installations");
    if (relative === existing511.RECORD) {
      existing511.validatePromotion(root, stable, policy, predecessor);
      return existing511.SCOPE;
    }
    if (existing499.matches(relative, record)) {
      // The signed comparison above checks the actual promotion base. The
      // publisher also checks the frozen 480 predecessor and installer bytes.
      const { validateRecord } = require("./validate_pi_live_qualification");
      return validateRecord(record, relative, root, policy).scope;
    }
    const policyEntry = policy.fresh_install_releases?.[relative];
    requireProof(policyEntry?.updater_record_path === file, "replacement_reference");
    matchChange(evidence, record);
    require("./validate_pi_live_qualification").requireFreshInstallFor(root, stable, policy);
  }
  return evidence.schema_version === CHANGE_SCHEMA ? CHANGE_SCOPE : SCOPE;
}

function verifyPredecessor(root, prior) {
  const provenance = readJson(root, "provenance/apollo-passive-v" + prior.version + "-build." + prior.build + ".json");
  requireProof(provenance.release.version === prior.version && provenance.release.build === prior.build
    && provenance.release.platform === "linux" && provenance.release.architecture === "arm64"
    && provenance.source.commit === prior.source_commit && provenance.package.sha256 === prior.sha256
    && provenance.package.byte_size === prior.byte_size, "predecessor_provenance");
}

function dashboardReplacementRecord(record, relative, root) {
  // Build 443 reads the legacy v3 wire format when replacing its updater. The
  // published ZIP contains the three signed payload files only.
  const expectedPath = "installers/apollo-pi-installer-v2.3.244-build.457-updater.1.0.129.json";
  const exactRecordSha = "a46892c2ef882648180c63ec83cfd4564b950a6cf67ec227f4b88ab731ae802d";
  const normalizedHash = file => createHash("sha256").update(fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n")).digest("hex");
  requireProof(relative === expectedPath && normalizedHash(relative) === exactRecordSha
    && record.schema_version === "apollo-pi-installer-distribution-v3" && record.publication_status === "qualified",
  "dashboard_replacement_record");
  const evidence = record.dashboard_qualification;
  requireProof(normalizedHash(evidence.path) === evidence.sha256, "dashboard_replacement_evidence");
  const p = readJson(root, `provenance/apollo-passive-v${record.target.version}-build.${record.target.build}.json`);
  requireProof(p.source.commit === record.target.source_commit && p.package.sha256 === record.target.sha256,
    "dashboard_replacement_application_provenance");
  return {held: false, record, scope: "dashboard_updater_replacement"};
}

function checkPromotionBase(root, predecessor) {
  const stable = readJson(root, STABLE);
  if (canonical(stable) === canonical(predecessor)) return;
  const policy = readJson(root, "policy/pi-live-qualification.json");
  if (stable.build === 547) {
    requireProof(predecessor?.build === 545, "pi547_predecessor");
    require("./validate_pi547_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 545) {
    requireProof(predecessor?.build === 542, "pi545_predecessor");
    require("./validate_pi545_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 542) {
    requireProof(predecessor?.build === 541, "pi542_predecessor");
    require("./validate_pi542_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 541) {
    requireProof(predecessor?.build === 538, "pi541_predecessor");
    require("./validate_pi541_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 538) {
    requireProof(predecessor?.build === 537, "pi538_predecessor");
    require("./validate_pi538_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 537) {
    requireProof(predecessor?.build === 530, "pi537_predecessor");
    require("./validate_pi537_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 530) {
    requireProof(predecessor?.build === 523, "pi530_predecessor");
    require("./validate_pi530_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 523) {
    requireProof(predecessor?.build === 521, "pi523_predecessor");
    require("./validate_pi523_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 521) {
    requireProof(predecessor?.build === 520, "pi521_predecessor");
    require("./validate_pi521_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 520) {
    requireProof(predecessor?.build === 519, "pi520_predecessor");
    require("./validate_pi520_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 519) {
    requireProof(predecessor?.build === 518, "pi519_predecessor");
    require("./validate_pi519_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 518) {
    requireProof(predecessor?.build === 516, "pi518_predecessor");
    require("./validate_pi518_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 516) {
    requireProof(predecessor?.build === 515, "pi516_predecessor");
    require("./validate_pi516_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 515) {
    requireProof(predecessor?.build === 514, "pi515_predecessor");
    require("./validate_pi515_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 514) {
    requireProof(predecessor?.build === 513, "pi514_predecessor");
    require("./validate_pi514_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 513) {
    requireProof(predecessor?.build === 512, "pi513_predecessor");
    require("./validate_pi513_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 512) {
    requireProof(predecessor?.build === 511, "pi512_predecessor");
    require("./validate_pi512_owner_exception").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 511) {
    requireProof(predecessor?.build === 509, "pi511_predecessor");
    require("./validate_pi511_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 509) {
    requireProof(predecessor?.build === 507, "pi509_predecessor");
    require("./validate_pi509_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 508) {
    requireProof(predecessor?.build === 507, "pi508_predecessor");
    require("./validate_pi508_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 507) {
    // Emergency withdrawal only. Bind both full descriptors, including publication
    // times, then authenticate the signed predecessor chain for both releases.
    if (predecessor?.build === 508) {
      const digest = value => createHash("sha256").update(canonical(value)).digest("hex");
      requireProof(digest(predecessor) === "c3794faa243971797b8ed13e44df3566a64e1a95ce820e658f976d0afc96f779"
        && digest(stable) === "6878b42c582d29611876e8d03b2e129cb0a17753d291d1b859fa54a751e7023e",
        "pi508_withdrawal_identity");
      require("./validate_pi508_existing_installations").validatePromotion(root, predecessor, policy, stable);
      require("./validate_pi507_existing_installations").validatePromotion(root, stable, policy);
      return;
    }
    requireProof(predecessor?.build === 506, "pi507_predecessor");
    require("./validate_pi507_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 506) {
    requireProof(predecessor?.build === 504, "pi506_predecessor");
    require("./validate_pi506_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 504) {
    requireProof(predecessor?.build === 503, "pi504_predecessor");
    require("./validate_pi504_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 503) {
    requireProof(predecessor?.build === 502, "pi503_predecessor");
    require("./validate_pi503_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 502) {
    requireProof(predecessor?.build === 501, "pi502_predecessor");
    require("./validate_pi502_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  const { requireFreshInstallFor } = require("./validate_pi_live_qualification");
  const updater = stable.minimum_pi_updater_version;
  if (typeof updater === "string" && /^\d+\.\d+\.\d+$/.test(updater)) {
    updateEvidencePath(stable);
    const relative = `installers/apollo-pi-installer-v${stable.version}-build.${stable.build}-updater.${updater}.json`;
    if (fs.existsSync(path.join(root, relative))) {
      const record = readJson(root, relative);
      if (record.qualification_scope === "dashboard_updater_replacement") {
        verifyDescriptor(stable, tag => readJson(root, "provenance/" + tag + ".json"));
        dashboardReplacementRecord(record, relative, root);
        const prior = readJson(root, record.dashboard_qualification.path).predecessor;
        requireProof(prior.build === predecessor.build && prior.version === predecessor.version
          && prior.sha256 === predecessor.sha256, "dashboard_replacement_predecessor");
        requireFreshInstallFor(root, stable, policy);
        return;
      }
    }
  }
  if (stable.build === 501) {
    requireProof(predecessor?.build === 500, "pi501_predecessor");
    require("./validate_pi501_existing_installations").validatePromotion(root, stable, policy, predecessor);
    return;
  }
  if (stable.build === 500) {
    requireProof(predecessor?.build === 499, "pi500_predecessor");
    require("./validate_pi500_existing_installations").validatePromotion(root, stable, predecessor);
    return;
  }
  const scope = validatedScope(root, stable, policy, predecessor);
  requireProof(scope, "upgrade_evidence_required");
  if (scope !== existing499.SCOPE) requireFreshInstallFor(root, stable, policy);
}

// The CLI can call the other validator, which imports this module in turn.
module.exports = { verifyPredecessor, CHANGE_SCHEMA, CHANGE_DOMAIN, validateFreshUpdater, DOMAIN, SCHEMA, SCOPE, dashboardReplacementRecord, checkPromotionBase, updateEvidencePath, validateAttestation, validateDashboardUpdate };

if (require.main === module) {
  try {
    requireProof(process.argv.length === 2, "usage");
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    checkPromotionBase(path.resolve(__dirname, ".."), input);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
