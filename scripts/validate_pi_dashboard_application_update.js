"use strict";

const { verify } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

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

function assertPayload(p, stable, predecessor, policy, now = Date.now()) {
  requireProof(policy.allowed_qualification_scopes?.includes(SCOPE), "scope");
  requireProof(exact(p, ["schema_version", "target", "predecessor", "lab_role", "started_at", "completed_at", "upgrade", "reboot", "rollback"])
    && p.schema_version === SCHEMA && p.lab_role === policy.required_lab_role, "payload");
  requireProof(validIdentity(p.target) && canonical(p.target) === canonical(identity(stable)), "target");
  requireProof(validIdentity(p.predecessor) && p.predecessor.build < p.target.build
    && newerVersion(p.target.version, p.predecessor.version)
    && p.predecessor.minimum_pi_updater_version === stable.minimum_pi_updater_version, "predecessor_or_updater_changed");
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
  requireProof(exact(envelope, ["schema_version", "key_id", "payload", "signature"])
    && envelope.schema_version === SCHEMA + "-attestation", "envelope");
  const key = policy.trusted_keys?.[envelope.key_id];
  requireProof(typeof key === "string", "untrusted_key");
  const payload = decode(envelope.payload, 128 * 1024);
  const signature = decode(envelope.signature, 64);
  requireProof(signature.length === 64 && verify(null, Buffer.concat([DOMAIN, payload]), key, signature), "signature");
  const parsed = JSON.parse(payload.toString("utf8"));
  requireProof(JSON.stringify(parsed) === payload.toString("utf8"), "noncanonical_payload");
  assertPayload(parsed, stable, predecessor, policy, now);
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
  const file = updateEvidencePath(stable);
  if (!fs.existsSync(path.join(root, file))) return false;
  verifyDescriptor(stable, tag => readJson(root, "provenance/" + tag + ".json"));
  const evidence = validateAttestation(readJson(root, file), stable, predecessor, policy);
  const prior = evidence.predecessor;
  const provenance = readJson(root, "provenance/apollo-passive-v" + prior.version + "-build." + prior.build + ".json");
  requireProof(provenance.release.version === prior.version && provenance.release.build === prior.build
    && provenance.release.platform === "linux" && provenance.release.architecture === "arm64"
    && provenance.source.commit === prior.source_commit && provenance.package.sha256 === prior.sha256
    && provenance.package.byte_size === prior.byte_size, "predecessor_provenance");
  return true;
}

function checkPromotionBase(root, predecessor) {
  const stable = readJson(root, STABLE);
  if (canonical(stable) === canonical(predecessor)) return;
  const policy = readJson(root, "policy/pi-live-qualification.json");
  validateDashboardUpdate(root, stable, policy, predecessor);
}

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

module.exports = { DOMAIN, SCHEMA, SCOPE, checkPromotionBase, updateEvidencePath, validateAttestation, validateDashboardUpdate };
