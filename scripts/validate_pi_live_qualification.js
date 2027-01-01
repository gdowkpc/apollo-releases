"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const {validateBridgeRepository} = require("./validate_pi_bridge_compatibility");
const {validateDashboardUpdate, dashboardReplacementRecord} = require("./validate_pi_dashboard_application_update");
const ROOT = path.resolve(__dirname, "..");
const DOMAIN = Buffer.from("apollo-pi-live-qualification-v1\n", "utf8");
const ONBOARDING_DOMAIN = Buffer.from("apollo-pi-onboarding-qualification-v1\n", "utf8");
const ERRORS = ["failed_sweeps", "helper_crashes", "sample_stream_stalls", "usb_disconnects", "unrecovered_timeout_sweeps", "scheduled_sweep_failures"];
const hash = b => crypto.createHash("sha256").update(b).digest("hex");
const fingerprint = v => hash(JSON.stringify(Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))));
const hex = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const integer = v => Number.isSafeInteger(v) && v >= 0;
function requireGate(ok, code) { if (!ok) throw Error("pi_live_qualification_" + code); }
function exact(v, keys) { return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)); }
function epoch(value) {
  requireGate(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value), "timestamp");
  const valueMs = Date.parse(value); requireGate(Number.isFinite(valueMs), "timestamp"); return valueMs;
}
function decode(value, maximum) {
  requireGate(typeof value === "string" && value.length <= maximum * 2 && /^[A-Za-z0-9+/]*={0,2}$/.test(value), "base64");
  const b = Buffer.from(value, "base64"); requireGate(b.length <= maximum && b.toString("base64") === value, "base64"); return b;
}
function parse(bytes) {
  // Signed documents are emitted as canonical JSON by the trusted collector.
  const s = Buffer.from(bytes).toString("utf8"); const v = JSON.parse(s);
  requireGate(JSON.stringify(v) === s, "noncanonical_json"); return v;
}
function validatePhase(p, release, start, end, requireReport = true) {
  requireGate(exact(p, ["started_at", "completed_at", "boot_fingerprint", "checkin", "report", "samples"]), "phase_fields");
  const a = epoch(p.started_at), b = epoch(p.completed_at);
  requireGate(a >= start && b <= end && b > a && hex(p.boot_fingerprint), "phase_interval");
  requireGate(exact(p.checkin, ["received_at", "event_fingerprint"]) && hex(p.checkin.event_fingerprint), "checkin");
  requireGate(epoch(p.checkin.received_at) >= a && epoch(p.checkin.received_at) <= b, "fresh_checkin");
  if (requireReport) {
  requireGate(exact(p.report, ["received_at", "observed_at", "event_fingerprint", "source_version"])
    && hex(p.report.event_fingerprint) && p.report.source_version === release.version, "report");
  requireGate(epoch(p.report.observed_at) >= a && epoch(p.report.observed_at) <= b
    && epoch(p.report.received_at) >= a && epoch(p.report.received_at) <= b
    && epoch(p.report.observed_at) <= epoch(p.report.received_at) + 300000, "fresh_real_report");
  } else requireGate(p.report === null, "onboarding_cannot_claim_rf_report");
  requireGate(Array.isArray(p.samples) && p.samples.length >= 3 && p.samples.length <= 20, "rf_samples");
  let prior = null, indexes = null;
  for (const sample of p.samples) {
    requireGate(exact(sample, ["at", "accepted_captures", "errors", "windows"])
      && epoch(sample.at) >= a && epoch(sample.at) <= b && integer(sample.accepted_captures)
      && exact(sample.errors, ERRORS) && ERRORS.every(k => integer(sample.errors[k])), "rf_sample");
    requireGate(Array.isArray(sample.windows) && sample.windows.length > 0 && sample.windows.length <= 128, "rf_windows");
    const found = sample.windows.map(w => {
      requireGate(exact(w, ["index", "sweeps", "sampled_at"]) && integer(w.index) && integer(w.sweeps)
        && w.sweeps > 0 && epoch(w.sampled_at) <= epoch(sample.at) && epoch(w.sampled_at) >= a, "rf_window");
      return w.index;
    }).sort((x,y) => x-y);
    requireGate(new Set(found).size === found.length && (!indexes || JSON.stringify(indexes) === JSON.stringify(found)), "rf_window_set");
    indexes = found;
    if (prior) requireGate(epoch(sample.at) > epoch(prior.at) && sample.accepted_captures >= prior.accepted_captures
      && ERRORS.every(k => sample.errors[k] === prior.errors[k]), "receiver_errors_or_reset");
    prior = sample;
  }
  const first = p.samples[0], last = p.samples.at(-1);
  requireGate(epoch(last.at) - epoch(first.at) >= 120000 && last.accepted_captures > first.accepted_captures, "sustained_rf");
  for (const w of last.windows) {
    const old = first.windows.find(v => v.index === w.index);
    requireGate(w.sweeps > old.sweeps && epoch(w.sampled_at) > epoch(old.sampled_at), "stalled_window");
  }
}
function validateEvidence(envelope, expected, policy, now = Date.now()) {
  return validateSignedEvidence(envelope, expected, policy, now, false);
}
function validateOnboardingEvidence(envelope, expected, policy, now = Date.now()) {
  requireGate(policy.allowed_qualification_scopes?.includes("installer_onboarding"), "onboarding_scope_not_authorized");
  return validateSignedEvidence(envelope, expected, policy, now, true);
}
function validateSignedEvidence(envelope, expected, policy, now, onboarding) {
  const prefix = onboarding ? "apollo-pi-onboarding-qualification" : "apollo-pi-live-qualification";
  requireGate(exact(envelope, ["schema_version", "key_id", "payload", "signature"])
    && envelope.schema_version === prefix + "-attestation-v1", "attestation");
  const publicKey = policy.trusted_keys?.[envelope.key_id]; requireGate(typeof publicKey === "string", "untrusted_signer");
  const bytes = decode(envelope.payload, 128 * 1024), signature = decode(envelope.signature, 64);
  requireGate(signature.length === 64 && crypto.verify(null, Buffer.concat([onboarding ? ONBOARDING_DOMAIN : DOMAIN, bytes]), publicKey, signature), "signature");
  const p = parse(bytes);
  requireGate(exact(p, ["schema_version", "release", "lab", "started_at", "completed_at", "install", "pre_reboot", "post_reboot", "backend", ...(onboarding ? ["onboarding", "live_rf_reporting"] : [])])
    && p.schema_version === prefix + "-v1", "payload");
  if (onboarding) {
    requireGate(exact(p.live_rf_reporting, ["qualified", "reason"]) && p.live_rf_reporting.qualified === false
      && p.live_rf_reporting.reason === "separate_live_rf_qualification_required", "live_rf_status");
    const proof = p.onboarding;
    requireGate(exact(proof, ["application_source_commit", "website_test_source_commit", "website_test_sha256", "runtime_modules_sha256", "test_log_sha256", "server_checks", "runtime_tests", "production_records_mutated"])
      && proof.application_source_commit === expected.source_commit
      && /^[a-f0-9]{40}$/.test(proof.website_test_source_commit || "")
      && [proof.website_test_sha256, proof.runtime_modules_sha256, proof.test_log_sha256].every(hex)
      && integer(proof.server_checks) && proof.server_checks >= 32
      && integer(proof.runtime_tests) && proof.runtime_tests > 0
      && proof.production_records_mutated === false, "onboarding_test_evidence");
  }
  requireGate(exact(p.release, ["version", "build", "source_commit", "application_sha256", "updater_version", "updater_sha256", "installer_sha256", "installer_bytes", "agent_sha256"]), "release_fields");
  for (const key of ["version", "build", "source_commit", "application_sha256", "updater_version", "updater_sha256", "installer_sha256", "installer_bytes"])
    requireGate(p.release[key] === expected[key], "artifact_mismatch_" + key);
  requireGate(hex(p.release.agent_sha256) && exact(p.lab, ["role", "receiver_kind", "registered_before_install"])
    && typeof p.lab.receiver_kind === "string" && Object.hasOwn(policy.registered_benches || {}, p.lab.role)
    && policy.registered_benches[p.lab.role] === p.lab.receiver_kind && p.lab.registered_before_install === true, "owned_registered_lab");
  requireGate(exact(p.backend, ["host", "authority_revision", "client_binding_verified"])
    && p.backend.host === "www.repeaterbook.com" && integer(p.backend.authority_revision)
    && p.backend.authority_revision > 0 && p.backend.client_binding_verified === true, "backend");
  const a = epoch(p.started_at), b = epoch(p.completed_at);
  requireGate(b > a && b <= now + 300000 && b-a <= 7200000, "run_interval");
  requireGate(exact(p.install, ["before_state_sha256", "after_state_sha256", "repeat_state_sha256", "activated_agent_sha256", "updater_version", "transaction_recorded"])
    && hex(p.install.before_state_sha256) && p.install.before_state_sha256 === p.install.after_state_sha256
    && p.install.after_state_sha256 === p.install.repeat_state_sha256
    && p.install.activated_agent_sha256 === p.release.agent_sha256
    && p.install.updater_version === p.release.updater_version && p.install.transaction_recorded === true, "installation_preservation");
  validatePhase(p.pre_reboot, p.release, a, b, !onboarding); validatePhase(p.post_reboot, p.release, a, b, !onboarding);
  const windowSet = phase => phase.samples[0].windows.map(w => w.index).sort((x,y) => x-y);
  requireGate(JSON.stringify(windowSet(p.pre_reboot)) === JSON.stringify(windowSet(p.post_reboot)), "reboot_window_set_changed");
  requireGate(epoch(p.post_reboot.started_at) > epoch(p.pre_reboot.completed_at)
    && p.pre_reboot.boot_fingerprint !== p.post_reboot.boot_fingerprint
    && p.pre_reboot.checkin.event_fingerprint !== p.post_reboot.checkin.event_fingerprint
    && (onboarding || p.pre_reboot.report.event_fingerprint !== p.post_reboot.report.event_fingerprint), "reboot_or_replayed_evidence");
  return p;
}
function read(root, relative) {
  requireGate(typeof relative === "string" && /^[A-Za-z0-9_./-]+\.json$/.test(relative) && !relative.split("/").includes(".."), "record_path");
  const resolved = path.resolve(root, relative); requireGate(resolved.startsWith(path.resolve(root) + path.sep), "record_path");
  const stat = fs.lstatSync(resolved); requireGate(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 512*1024, "record_file");
  return fs.readFileSync(resolved);
}
function expectedRelease(record) {
  const updater = record.updater?.unchanged_asset_hashes?.[`ApolloUniversalPiUpdater-${record.updater?.version}-linux-arm64.zip`];
  return {version: record.target?.version, build: record.target?.build, source_commit: record.target?.source_commit,
    application_sha256: record.target?.sha256, updater_version: record.updater?.version, updater_sha256: updater?.sha256,
    installer_sha256: record.installer?.sha256, installer_bytes: record.installer?.bytes};
}
function validateRecord(record, relative, root, policy) {
  const clean545 = require("./validate_pi545_clean_exception");
  if (relative === clean545.RECORD) return clean545.validateRecord(record, relative, root, policy);
  const clean508 = require("./validate_pi508_clean_exception");
  if (relative === clean508.RECORD) return clean508.validateRecord(record, relative, root, policy);
  const existing547 = require("./validate_pi547_existing_installations");
  if (relative === existing547.RECORD) return existing547.validateRecord(record, relative, root, policy);
  const existing545 = require("./validate_pi545_existing_installations");
  if (relative === existing545.RECORD) return existing545.validateRecord(record, relative, root, policy);
  const existing542 = require("./validate_pi542_existing_installations");
  if (relative === existing542.RECORD) return existing542.validateRecord(record, relative, root, policy);
  const existing541 = require("./validate_pi541_existing_installations");
  if (relative === existing541.RECORD) return existing541.validateRecord(record, relative, root, policy);
  const existing538 = require("./validate_pi538_existing_installations");
  if (relative === existing538.RECORD) return existing538.validateRecord(record, relative, root, policy);
  const existing537 = require("./validate_pi537_existing_installations");
  if (relative === existing537.RECORD) return existing537.validateRecord(record, relative, root, policy);
  const existing530 = require("./validate_pi530_existing_installations");
  if (relative === existing530.RECORD) return existing530.validateRecord(record, relative, root, policy);
  const existing527 = require("./validate_pi527_existing_installations");
  if (relative === existing527.RECORD) return existing527.validateRecord(record, relative, root, policy);
  const existing523 = require("./validate_pi523_existing_installations");
  if (relative === existing523.RECORD) return existing523.validateRecord(record, relative, root, policy);
  const existing521 = require("./validate_pi521_existing_installations");
  if (relative === existing521.RECORD) return existing521.validateRecord(record, relative, root, policy);
  const existing520 = require("./validate_pi520_existing_installations");
  if (relative === existing520.RECORD) return existing520.validateRecord(record, relative, root, policy);
  const existing519 = require("./validate_pi519_existing_installations");
  if (relative === existing519.RECORD) return existing519.validateRecord(record, relative, root, policy);
  const existing518 = require("./validate_pi518_existing_installations");
  if (relative === existing518.RECORD) return existing518.validateRecord(record, relative, root, policy);
  const existing516 = require("./validate_pi516_existing_installations");
  if (relative === existing516.RECORD) return existing516.validateRecord(record, relative, root, policy);
  const existing515 = require("./validate_pi515_existing_installations");
  if (relative === existing515.RECORD) return existing515.validateRecord(record, relative, root, policy);
  const existing514 = require("./validate_pi514_existing_installations");
  if (relative === existing514.RECORD) return existing514.validateRecord(record, relative, root, policy);
  const existing513 = require("./validate_pi513_existing_installations");
  if (relative === existing513.RECORD) return existing513.validateRecord(record, relative, root, policy);
  const current = require("./validate_pi512_owner_exception");
  if (relative === current.RECORD) return current.validateRecord(record, relative, root, policy);
  const existing511 = require("./validate_pi511_existing_installations");
  if (relative === existing511.RECORD) return existing511.validateRecord(record, relative, root, policy);
  const existing509 = require("./validate_pi509_existing_installations");
  if (relative === existing509.RECORD) return existing509.validateRecord(record, relative, root, policy);
  const existing508 = require("./validate_pi508_existing_installations");
  if (relative === existing508.RECORD) return existing508.validateRecord(record, relative, root, policy);
  const existing507 = require("./validate_pi507_existing_installations");
  if (relative === existing507.RECORD) return existing507.validateRecord(record, relative, root, policy);
  const existing506 = require("./validate_pi506_existing_installations");
  const existing504 = require("./validate_pi504_existing_installations");
  if (relative === existing506.RECORD) return existing506.validateRecord(record, relative, root, policy);
  if (relative === existing504.RECORD) return existing504.validateRecord(record, relative, root, policy);
  const existing503 = require("./validate_pi503_existing_installations");
  if (relative === existing503.RECORD) return existing503.validateRecord(record, relative, root, policy);
  const existing502 = require("./validate_pi502_existing_installations");
  if (relative === existing502.RECORD) return existing502.validateRecord(record, relative, root, policy);
  const existing501 = require("./validate_pi501_existing_installations");
  if (relative === existing501.RECORD) return existing501.validateRecord(record, relative, root, policy);
  if (relative === "installers/apollo-pi-installer-v2.3.287-build.500-updater.1.0.138.json")
    return require("./validate_pi500_existing_installations").validateRecord(record, relative, root);
  const existing499 = require("./validate_pi499_existing_installations");
  if (existing499.matches(relative, record))
    return existing499.validateRecord(record, relative, root, policy, {read});
  if (record.qualification_scope === "dashboard_updater_replacement")
    return dashboardReplacementRecord(record, relative, root);
  const bytes = read(root, relative);
  if (policy.held_installer_sha256_lf?.[relative] === hash(bytes.toString("utf8").replace(/\r\n/g,"\n"))) return {held: true, record};
  if (record.schema_version === "apollo-pi-installer-distribution-v5"
    || (record.schema_version === "apollo-pi-installer-distribution-v3" && record.qualification_scope === "fresh_install"))
    return require("./validate_pi_fresh_install").validateRecord(record,relative,root,policy,{read,expectedRelease,validateRecord});
  if (record.schema_version === "apollo-pi-installer-distribution-v4")
    return require("./validate_pi_installer_maintenance").validateRecord(record,relative,root,policy,{read,expectedRelease,validateRecord});
  // Build 404 requires the v3 qualified wire fields. Owner exceptions still
  // require the exact pinned record and existing exception evidence.
  if (record.schema_version === "apollo-pi-installer-owner-exception-v1" || record.qualification_scope === "owner_release_exception")
    return require("./validate_pi416_owner_exception").validateRecord(record,relative,root,policy,{read});
  const onboarding = record.schema_version === "apollo-pi-installer-distribution-v3";
  requireGate((onboarding || record.schema_version === "apollo-pi-installer-distribution-v2") && record.publication_status === "qualified", "installer_contract");
  if (onboarding) requireGate(record.qualification_scope === "installer_onboarding"
    && exact(record.live_rf_reporting, ["qualified", "reason"]) && record.live_rf_reporting.qualified === false
    && record.live_rf_reporting.reason === "separate_live_rf_qualification_required"
    && !Object.hasOwn(record, "live_qualification"), "installer_scope");
  const expected = expectedRelease(record);
  requireGate(typeof expected.version === "string" && /^\d+\.\d+\.\d+$/.test(expected.version)
    && integer(expected.build) && expected.build > 0 && /^[a-f0-9]{40}$/.test(expected.source_commit || "")
    && [expected.application_sha256,expected.updater_sha256,expected.installer_sha256].every(hex)
    && integer(expected.installer_bytes) && expected.installer_bytes > 0 && /^\d+\.\d+\.\d+$/.test(expected.updater_version || ""), "installer_identity");
  const revision = record.installer_revision;
  requireGate(revision === undefined || (integer(revision) && revision >= 2), "installer_revision");
  const suffix = revision === undefined ? "" : `-revision.${revision}`;
  const tag = `apollo-pi-installer-v${expected.version}-build.${expected.build}-updater.${expected.updater_version}${suffix}`;
  requireGate(record.release_tag === tag && relative === `installers/${tag}.json`
    && record.installer.filename === `Apollo-Pi-Installer-${expected.version}-build.${expected.build}-updater.${expected.updater_version}${suffix}-linux-arm64.zip`, "installer_tag");
  const provenance = JSON.parse(read(root, `provenance/apollo-passive-v${expected.version}-build.${expected.build}.json`));
  requireGate(provenance.source?.commit === expected.source_commit && provenance.package?.sha256 === expected.application_sha256, "application_provenance");
  const reference = onboarding ? record.onboarding_qualification : record.live_qualification;
  requireGate(exact(reference, ["path", "sha256"]) && reference.path === `qualifications/${tag}.${onboarding ? "onboarding" : "live"}.json` && hex(reference.sha256), "evidence_required");
  const evidence = read(root, reference.path); requireGate(hash(evidence) === reference.sha256, "evidence_digest");
  (onboarding ? validateOnboardingEvidence : validateEvidence)(JSON.parse(evidence), expected, policy);
  return {held: false, record, scope: onboarding ? "installer_onboarding" : "live_rf"};
}
function requireFreshInstallFor(root, stable, policy) {
  const directory = path.join(root, "installers");
  const files = fs.existsSync(directory) ? fs.readdirSync(directory) : [];
  const expectedName = `apollo-pi-installer-v${stable.version}-build.${stable.build}-updater.${stable.minimum_pi_updater_version}.json`;
  const matching = files.some(name => {
    if (name !== expectedName) return false;
    const relative = "installers/" + name;
    const record = JSON.parse(read(root, relative));
    const target = record.target;
    // Already-installed Pi dashboards require the unsuffixed v3 record to obtain a newer updater.
    if (record.schema_version !== "apollo-pi-installer-distribution-v3"
      || record.updater?.version !== stable.minimum_pi_updater_version || !target
      || target.version !== stable.version || target.build !== stable.build
      || target.source_commit !== stable.source_commit || target.sha256 !== stable.sha256) return false;
    const validated = validateRecord(record, relative, root, policy);
    return !validated.held && validated.scope === "fresh_install";
  });
  requireGate(matching, "stable_requires_matching_qualified_fresh_install");
}

function stableInstallerEligible(v) { return !v.held && ["live_rf", "installer_onboarding", "installer_maintenance", "owner_release_exception"].includes(v.scope); }
function exactBuild443UpdateOnlyException(stable, root) {
  if (stable.build !== 443) return false;
  const record = read(root, "qualifications/pi-build443-update-only-owner-exception.json").toString("utf8").replace(/\r\n/g, "\n");
  requireGate(hash(record) === "872b2dad7a659c09b22e6f9d1c9d8432886dad3ea07e3173b0aa588b2d019aca", "build443_update_only_exception_changed");
  const { published_at: _publishedAt, ...target } = stable;
  return fingerprint(target) === fingerprint(JSON.parse(record).target);
}
function validateRepository(root = ROOT) {
  const policy = JSON.parse(read(root,"policy/pi-live-qualification.json"));
  requireGate(Object.keys(policy.registered_benches || {}).length > 0 && Object.keys(policy.trusted_keys || {}).length > 0, "trust_policy");
  const records = fs.readdirSync(path.join(root,"installers")).filter(n => n.endsWith(".json"));
  requireGate(Object.keys(policy.held_installer_sha256_lf || {}).every(n => records.includes(n.replace(/^installers\//,""))), "historical_record_missing");
  const validated = records.map(n => ({...validateRecord(JSON.parse(read(root,`installers/${n}`)),`installers/${n}`,root,policy),relative:`installers/${n}`}));
  const bridges = validateBridgeRepository(root,policy,validated);
  const stable = JSON.parse(read(root,"stable/apollo-passive-receive-linux-arm64.json"));
  if (stable.build === 547) {
    require("./validate_pi547_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 545) {
    require("./validate_pi545_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 542) {
    require("./validate_pi542_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 541) {
    require("./validate_pi541_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 538) {
    require("./validate_pi538_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 537) {
    require("./validate_pi537_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 530) {
    require("./validate_pi530_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 523) {
    require("./validate_pi523_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 521) {
    require("./validate_pi521_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 520) {
    require("./validate_pi520_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 519) {
    require("./validate_pi519_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 518) {
    require("./validate_pi518_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 516) {
    require("./validate_pi516_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 515) {
    require("./validate_pi515_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 514) {
    require("./validate_pi514_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 513) {
    require("./validate_pi513_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 512) {
    require("./validate_pi512_owner_exception").validatePromotion(root, stable, policy);
  } else if (stable.build === 511) {
    require("./validate_pi511_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 509) {
    require("./validate_pi509_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 508) {
    require("./validate_pi508_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 507) {
    require("./validate_pi507_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 506) {
    require("./validate_pi506_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 504) {
    require("./validate_pi504_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 503) {
    require("./validate_pi503_existing_installations").validatePromotion(root, stable, policy);
  } else if (stable.build === 502) {
    require("./validate_pi502_existing_installations").validatePromotion(root, stable, policy);
  } else if (fingerprint(stable) !== policy.held_stable_fingerprint) {
    requireGate(validated.some(v => (stableInstallerEligible(v) || v.scope === "dashboard_updater_replacement") && v.record.target?.build === stable.build
      && v.record.target?.source_commit === stable.source_commit && v.record.target?.sha256 === stable.sha256
      && v.record.target?.version === stable.version && v.record.updater?.version === stable.minimum_pi_updater_version)
      || bridges.some(v=>v.record.release.build===stable.build && v.record.release.source_commit===stable.source_commit
        && v.record.release.application_sha256===stable.sha256 && v.record.release.version===stable.version
        && v.record.minimum_updater_version===stable.minimum_pi_updater_version)
      || exactBuild443UpdateOnlyException(stable, root)
      || (stable.build === 500 && require("./validate_pi500_existing_installations").validatePromotion(root, stable))
      || (stable.build === 501
        ? require("./validate_pi501_existing_installations").validatePromotion(root, stable, policy)
        : validateDashboardUpdate(root, stable, policy)), "stable_requires_matching_qualified_installer");
  }
  return {records: validated.length, signed: validated.filter(v => !v.held && !v.owner_exception).length};
}
// The CLI can call the other validator, which imports this module in turn.
module.exports = {DOMAIN, ONBOARDING_DOMAIN, ERRORS, hash, fingerprint, validateEvidence, validateOnboardingEvidence, expectedRelease, validateRecord, requireFreshInstallFor, stableInstallerEligible, validateRepository};

if (require.main === module) {
  try { console.log("pi-live-qualification: PASS " + JSON.stringify(validateRepository())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
