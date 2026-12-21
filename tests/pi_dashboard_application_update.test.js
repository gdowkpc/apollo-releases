"use strict";

const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DOMAIN, SCHEMA, SCOPE, checkPromotionBase, updateEvidencePath, validateAttestation, validateDashboardUpdate } =
  require("../scripts/validate_pi_dashboard_application_update");

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const policy = { allowed_qualification_scopes: [SCOPE], registered_benches: {"owned-rtl-bench":"rtl_sdr","owned-rsp1b-bench":"existing_ka9q_rsp1b"}, required_lab_role: "owned-rtl-bench",
  trusted_keys: { test: publicKey.export({ type: "spki", format: "pem" }) } };
const hex = value => value.repeat(64);
const at = minute => "2026-12-05T01:" + String(minute).padStart(2, "0") + ":00Z";
const previous = { version: "2.3.230", build: 443, source_commit: "a".repeat(40),
  sha256: hex("a"), byte_size: 100, minimum_pi_updater_version: "1.0.120" };
const candidate = { version: "2.3.231", build: 444, source_commit: "b".repeat(40),
  sha256: hex("b"), byte_size: 105, minimum_pi_updater_version: "1.0.120" };
const tag = value => "apollo-passive-v" + value.version + "-build." + value.build;
const name = value => "ApolloPassiveReceive-" + value.version + "-build." + value.build + "-linux-arm64.zip";
const origin = "https://github.com/gdowkpc/apollo-releases/releases/";
const stable = { schema_version: "apollo-stable-release-v2", product_id: "apollo-passive-receive",
  platform: "linux", architecture: "arm64", ...candidate, published_at: at(7),
  release_page_url: origin + "tag/" + tag(candidate), artifact_download_url: origin + "download/" + tag(candidate) + "/" + name(candidate),
  artifact_filename: name(candidate), short_release_notes: "Signal History update." };
const good = {
  schema_version: SCHEMA, lab_role: "owned-rtl-bench", predecessor: previous, target: candidate,
  started_at: at(0), completed_at: at(6),
  upgrade: { owner_dashboard_http_trace_sha256: hex("2"), activated_archive_sha256: candidate.sha256,
    committed_transaction_sha256: hex("3"), protected_state_before_sha256: hex("4"), protected_state_after_sha256: hex("4"),
    boot_fingerprint: hex("5"), completed_at: at(2) },
  reboot: { boot_fingerprint: hex("6"), receiver_trace_sha256: hex("7"), checkin_event_sha256: hex("8"),
    checkin_at: at(3), completed_at: at(4), application_sha256: candidate.sha256, protected_state_sha256: hex("4") },
  rollback: { owner_dashboard_http_trace_sha256: hex("9"), attempted_archive_sha256: candidate.sha256,
    failed_transaction_sha256: hex("c"), restored_archive_sha256: previous.sha256, protected_state_before_sha256: hex("4"),
    restored_state_sha256: hex("4"), receiver_trace_sha256: hex("d"), completed_at: at(5) }
};

function envelope(record, signingDomain = DOMAIN) {
  const payload = Buffer.from(JSON.stringify(record));
  return { schema_version: SCHEMA + "-attestation", key_id: "test", payload: payload.toString("base64"),
    signature: sign(null, Buffer.concat([signingDomain, payload]), privateKey).toString("base64") };
}

function provenance(release) {
  return { release_tag: tag(release), release_repository: { full_name: "gdowkpc/apollo-releases" },
    source: { repository: "gdowkpc/apollo", commit: release.source_commit },
    release: { version: release.version, build: release.build, platform: "linux", architecture: "arm64" },
    package: { filename: name(release), byte_size: release.byte_size, sha256: release.sha256 },
    qualification: { status: "qualified" } };
}

test("a signed dashboard update needs fresh install evidence for promotion", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-update-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, value) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(value));
  }
  write("stable/apollo-passive-receive-linux-arm64.json", stable);
  write("policy/pi-live-qualification.json", policy);
  assert.equal(validateDashboardUpdate(root, stable, policy), false);
  write("provenance/" + tag(previous) + ".json", provenance(previous));
  write("provenance/" + tag(candidate) + ".json", provenance(candidate));
  write(updateEvidencePath(stable), envelope(good));
  assert.equal(validateDashboardUpdate(root, stable, policy), true);
  assert.doesNotThrow(() => checkPromotionBase(root, stable));
  assert.throws(() => checkPromotionBase(root, previous), /stable_requires_matching_qualified_fresh_install/);
  assert.throws(() => checkPromotionBase(root, { ...previous, sha256: hex("e") }), /stale_predecessor/);
  write("provenance/" + tag(previous) + ".json", provenance({ ...previous, sha256: hex("0") }));
  assert.throws(() => validateDashboardUpdate(root, stable, policy), /predecessor_provenance/);
});

test("untrusted, tampered and differently scoped signatures are rejected", () => {
  const signed = envelope(good);
  assert.throws(() => validateAttestation({ ...signed, key_id: "other" }, stable, previous, policy), /untrusted_key/);
  assert.throws(() => validateAttestation({ ...signed, payload: Buffer.from("{}").toString("base64") }, stable, previous, policy), /signature/);
  assert.throws(() => validateAttestation(envelope(good, Buffer.from("installer-proof\n")), stable, previous, policy), /signature/);
  assert.throws(() => validateAttestation(signed, stable, previous, { ...policy, allowed_qualification_scopes: [] }), /scope/);
});

test("the same signed qualification cannot apply to changed bytes or updater requirements", () => {
  assert.throws(() => validateAttestation(envelope(good), { ...stable, sha256: hex("e") }, previous, policy), /target/);
  const target = { ...candidate, minimum_pi_updater_version: "1.0.121" };
  assert.throws(() => validateAttestation(envelope({ ...good, target }), { ...stable, ...target }, previous, policy), /predecessor_or_updater_changed/);
});

test("rollback and reboot must be observed, separate from the successful upgrade", () => {
  const cases = [
    [{ ...good, rollback: null }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, failed_transaction_sha256: good.upgrade.committed_transaction_sha256 } }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, restored_archive_sha256: candidate.sha256 } }, /failed_activation_rollback/],
    [{ ...good, rollback: { ...good.rollback, restored_state_sha256: hex("e") } }, /failed_activation_rollback/],
    [{ ...good, reboot: { ...good.reboot, boot_fingerprint: good.upgrade.boot_fingerprint } }, /reboot/],
    [{ ...good, reboot: { ...good.reboot, checkin_at: at(1) } }, /phase_order/]
  ];
  for (const [payload, expected] of cases) {
    assert.throws(() => validateAttestation(envelope(payload), stable, previous, policy), expected);
  }
});

// These two templates only exist under fixtures. Never install the disposable
// key or the synthetic traces in policy or in the release evidence tree.
function example499(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi499-review-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const decision = structuredClone(require("../fixtures/pi499-review/decision.template.json"));
  const record = structuredClone(require("../fixtures/pi499-review/installer.template.json"));
  const { target, predecessor, bench } = decision;
  const relative = "installers/" + record.release_tag + ".json";
  const receipt = updateEvidencePath(target);
  const dashboard = require("../scripts/validate_pi_dashboard_application_update");
  const live = require("../scripts/validate_pi_live_qualification");
  const localPolicy = {
    ...policy, allowed_qualification_scopes: [SCOPE, "dashboard_updater_change"],
    trusted_keys: { [bench.key_id]: policy.trusted_keys.test },
    dashboard_updater_benches: { [receipt]: structuredClone(bench) }
  };
  const next = { ...stable, ...target, artifact_filename: name(target),
    release_page_url: origin + "tag/" + tag(target),
    artifact_download_url: origin + "download/" + tag(target) + "/" + name(target) };
  const radio = bench.receiver_sha256;
  const proof = {
    ...structuredClone(good), schema_version: dashboard.CHANGE_SCHEMA, predecessor, target,
    lab_role: bench.lab_role, registered_before_install: true,
    receiver: { service_profile: bench.service_profile, upgrade_sha256: radio,
      reboot_sha256: radio, rollback_sha256: radio },
    updater_change: structuredClone(decision.updater_change)
  };
  proof.upgrade.activated_archive_sha256 = proof.reboot.application_sha256 =
    proof.rollback.attempted_archive_sha256 = target.sha256;
  proof.rollback.restored_archive_sha256 = predecessor.sha256;
  function write(file, value) {
    const filePath = path.join(root, file);
    fs.mkdirSync(path.dirname(filePath), {recursive: true});
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n");
  }
  function seal() {
    const signed = envelope(proof, dashboard.CHANGE_DOMAIN);
    signed.key_id = bench.key_id;
    signed.schema_version = dashboard.CHANGE_SCHEMA + "-attestation";
    write(receipt, signed);
  }
  write("stable/apollo-passive-receive-linux-arm64.json", next);
  write("policy/pi-live-qualification.json", localPolicy);
  for (const release of [target, predecessor]) write("provenance/" + tag(release) + ".json", provenance(release));
  write(relative, record);
  write(record.owner_exception.path, decision);
  seal();
  const publish = () => live.validateRecord(record, relative, root, localPolicy);
  const promote = () => checkPromotionBase(root, predecessor);
  return {root, record, proof, decision, relative, next, localPolicy, live, write, seal, publish, promote, receipt};
}

test("both validator commands handle the 499 transition and reject an invalid signature", t => {
  const {spawnSync} = require("node:child_process");
  const f = example499(t);
  const scripts = path.join(f.root, "scripts");
  fs.cpSync(path.resolve(__dirname, "../scripts"), scripts, {recursive: true});
  const run = file => spawnSync(process.execPath, [path.join(scripts, file)], {
    input: JSON.stringify(f.proof.predecessor), encoding: "utf8", timeout: 15000, windowsHide: true, shell: false
  });
  const entries = ["validate_pi_live_qualification.js", "validate_pi_dashboard_application_update.js"];
  for (const file of entries) {
    const result = run(file);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /circular dependency/i);
  }
  const bad = JSON.parse(fs.readFileSync(path.join(f.root, f.receipt)));
  bad.signature = Buffer.alloc(64).toString("base64");
  f.write(f.receipt, bad);
  for (const file of entries) {
    const result = run(file);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /pi_dashboard_application_update_signature/);
  }
});

test("499 accepts only the existing-installation scope and never reports a fresh install", t => {
  const f = example499(t);
  assert.equal(f.publish().scope, "pi499_existing_installations");
  assert.equal(f.live.stableInstallerEligible(f.publish()), false);
  assert.doesNotThrow(f.promote);
  assert.equal(f.live.validateRepository(f.root).records, 1);
  const archive = path.join(f.root, f.record.installer.filename);
  fs.writeFileSync(archive, Buffer.alloc(f.record.installer.bytes));
  assert.throws(() => require("../scripts/publish_pi_installer").prepare(
    f.root, f.record.release_tag, archive), /qualified_installer_bytes_mismatch/);
  assert.throws(() => f.live.requireFreshInstallFor(f.root, f.next, f.localPolicy), /fresh_install/);
  assert.throws(() => checkPromotionBase(f.root, previous), /stale_predecessor/);
  assert.throws(() => f.live.validateRecord(f.record, f.relative.replace("499", "500"), f.root, f.localPolicy));
});

for (const [reason, change] of [
  ["wrong receiver", f => { f.proof.receiver.reboot_sha256 = hex("9"); f.seal(); }],
  ["different replacement receipt", f => { f.proof.updater_change.replacement_receipt_sha256 = hex("7"); f.seal(); }],
  ["changed signed installer size", f => { f.proof.updater_change.installer_bytes++; f.seal(); }],
  ["altered updater asset", f => { Object.values(f.proof.updater_change.updater.unchanged_asset_hashes)[0].bytes++; f.seal(); }],
  ["missing approval", f => { delete f.localPolicy.dashboard_updater_benches[f.receipt]; f.write("policy/pi-live-qualification.json", f.localPolicy); }],
  ["unregistered baseline", f => { f.proof.registered_before_install = false; f.seal(); }],
  ["missing signature", f => f.write(f.receipt, {})],
  ["missing attestation", f => fs.unlinkSync(path.join(f.root, f.receipt))],
  ["unapproved predecessor", f => { f.proof.predecessor = previous; f.seal(); }],
  ["changed protected state", f => { f.proof.rollback.restored_state_sha256 = hex("8"); f.seal(); }],
  ["forged signature", f => {
    const signed = JSON.parse(fs.readFileSync(path.join(f.root, f.receipt)));
    signed.signature = Buffer.alloc(64).toString("base64");
    f.write(f.receipt, signed);
  }],
  ["different build", f => { f.record.target.build++; f.write(f.relative, f.record); }],
  ["changed ZIP", f => { f.record.installer.sha256 = hex("1"); f.write(f.relative, f.record); }],
  ["false fresh-install claim", f => { f.decision.fresh_card_qualified = true; f.write(f.record.owner_exception.path, f.decision); }],
  ["missing rollback", f => { delete f.proof.rollback; f.seal(); }],
  ["wrong target provenance", f => { f.write("provenance/" + tag(f.next) + ".json", provenance({...f.next, sha256: hex("8")})); }]
]) test("499 refuses " + reason + " for both installer publication and promotion", t => {
  const f = example499(t);
  change(f);
  assert.throws(f.publish);
  assert.throws(f.promote);
});

test("500 binds one update decision and cannot supply fresh-install or signed bench evidence", t => {
  const limited = require("../scripts/validate_pi500_existing_installations");
  const live = require("../scripts/validate_pi_live_qualification");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi500-review-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function copy(relative) {
    const dest = path.join(root, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(__dirname, "..", relative), dest);
    return JSON.parse(fs.readFileSync(dest));
  }
  function write(relative, value) { fs.writeFileSync(path.join(root, relative), JSON.stringify(value, null, 2) + "\n"); }
  const localPolicy = copy("policy/pi-live-qualification.json");
  const record = copy(limited.RECORD);
  const decision = copy(record.owner_exception.path);
  const prior = decision.predecessor;
  copy("installers/apollo-pi-installer-v2.3.286-build.499-updater.1.0.138.json");
  copy("provenance/apollo-passive-v2.3.286-build.499.json");
  const targetPath = "provenance/" + record.target.release_tag + ".json";
  const source = copy(targetPath);
  const stable = { ...decision.target, published_at: "2026-12-17T08:00:00Z" };
  const file = "stable/apollo-passive-receive-linux-arm64.json";
  fs.mkdirSync(path.join(root, "stable"));
  write(file, stable);
  assert.doesNotThrow(() => checkPromotionBase(root, prior));
  const result = live.validateRecord(record, limited.RECORD, root, localPolicy);
  assert.equal(result.scope, limited.SCOPE);
  assert.equal(live.stableInstallerEligible(result), false);
  assert.throws(() => live.requireFreshInstallFor(root, stable, localPolicy), /fresh_install/);
  assert.equal(validateDashboardUpdate(root, stable, localPolicy, prior), false);
  assert.throws(() => checkPromotionBase(root, { ...prior, sha256: hex("1") }), /predecessor/);
  assert.throws(() => checkPromotionBase(root, { ...prior, build: 480 }), /predecessor/);
  for (const change of [{ sha256: hex("2") }, { source_commit: "1".repeat(40) },
    { byte_size: 1 }, { minimum_pi_updater_version: "1.0.139" }, { artifact_download_url: "https://example.org/x" },
    { short_release_notes: "Hardware verified" }, { published_at: prior.published_at }]) {
    write(file, { ...stable, ...change });
    assert.throws(() => checkPromotionBase(root, prior));
  }
  write(file, stable);
  write(targetPath, { ...source, package: { ...source.package, sha256: hex("a") } });
  assert.throws(() => checkPromotionBase(root, prior), /provenance/);
  copy(targetPath);
  write(record.owner_exception.path, { ...decision, hardware_verification: { reboot: true } });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
  copy(record.owner_exception.path);
  write(limited.RECORD, { ...record, installer: { ...record.installer, bytes: 1 } });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
});

for (const [build, limited, previousInstaller, published_at] of [
  [501, require("../scripts/validate_pi501_existing_installations"), "installers/apollo-pi-installer-v2.3.287-build.500-updater.1.0.138.json", "2026-12-17T23:50:00Z"],
  [502, require("../scripts/validate_pi502_existing_installations"), "installers/apollo-pi-installer-v2.3.288-build.501-updater.1.0.138.json", "2026-12-18T03:35:00Z"],
  [503, require("../scripts/validate_pi503_existing_installations"), "installers/apollo-pi-installer-v2.3.289-build.502-updater.1.0.138.json", "2026-12-18T16:30:00Z"],
  [504, require("../scripts/validate_pi504_existing_installations"), "installers/apollo-pi-installer-v2.3.290-build.503-updater.1.0.138.json", "2026-12-19T00:42:00Z"],
  [506, require("../scripts/validate_pi506_existing_installations"), "installers/apollo-pi-installer-v2.3.291-build.504-updater.1.0.138.json", "2026-12-19T15:08:00Z"],
  [507, require("../scripts/validate_pi507_existing_installations"), "installers/apollo-pi-installer-v2.3.293-build.506-updater.1.0.138.json", "2026-12-19T19:00:00Z"],
  [508, require("../scripts/validate_pi508_existing_installations"), "installers/apollo-pi-installer-v2.3.294-build.507-updater.1.0.138.json", "2026-12-20T16:30:00Z"],
  [509, require("../scripts/validate_pi509_existing_installations"), "installers/apollo-pi-installer-v2.3.294-build.507-updater.1.0.138.json", "2026-12-20T18:52:00Z"]
]) test(build + " requires signed dashboard evidence and cannot qualify a fresh install", t => {
  const live = require("../scripts/validate_pi_live_qualification");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi" + build + "-review-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function copy(relative) {
    const dest = path.join(root, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(__dirname, "..", relative), dest);
    return JSON.parse(fs.readFileSync(dest));
  }
  function write(relative, value) { fs.writeFileSync(path.join(root, relative), JSON.stringify(value, null, 2) + "\n"); }
  const localPolicy = copy("policy/pi-live-qualification.json");
  const record = copy(limited.RECORD);
  const decision = copy(record.owner_exception.path);
  const prior = decision.predecessor;
  const transport = copy(previousInstaller);
  assert.equal(prior.build, build === 506 ? 504 : build === 509 ? 507 : build - 1);
  assert.equal(decision.target.build, build);
  const proof = copy(decision.dashboard_qualification.path);
  copy("provenance/apollo-passive-v" + prior.version + "-build." + prior.build + ".json");
  const targetPath = "provenance/" + record.target.release_tag + ".json";
  const source = copy(targetPath);
  const stable = { ...decision.target, published_at };
  const file = "stable/apollo-passive-receive-linux-arm64.json";
  fs.mkdirSync(path.join(root, "stable"));
  write(file, stable);
  assert.doesNotThrow(() => checkPromotionBase(root, prior));
  const result = live.validateRecord(record, limited.RECORD, root, localPolicy);
  assert.equal(result.scope, limited.SCOPE);
  assert.equal(live.stableInstallerEligible(result), false);
  assert.throws(() => live.requireFreshInstallFor(root, stable, localPolicy), /fresh_install/);
  assert.equal(validateDashboardUpdate(root, stable, localPolicy, prior), true);
  if (build === 508) {
    // Only the actual 508 feed can be withdrawn to the exact 507 predecessor.
    const withdrawn = { ...stable, published_at: "2026-12-20T16:10:10Z" };
    const decision507 = copy(transport.owner_exception.path);
    copy("installers/apollo-pi-installer-v2.3.293-build.506-updater.1.0.138.json");
    copy("provenance/apollo-passive-v2.3.293-build.506.json");
    const proof507 = copy(decision507.dashboard_qualification.path);
    write(file, prior);
    assert.doesNotThrow(() => checkPromotionBase(root, withdrawn));
    assert.throws(() => checkPromotionBase(root, stable), /withdrawal_identity/);
    assert.throws(() => checkPromotionBase(root, { ...withdrawn, build: 509 }), /pi507_predecessor/);
    write(file, { ...prior, published_at });
    assert.throws(() => checkPromotionBase(root, withdrawn), /withdrawal_identity/);
    write(file, prior);
    for (const [ref, envelope] of [[decision507.dashboard_qualification, proof507],
      [decision.dashboard_qualification, proof]]) {
      write(ref.path, { ...envelope, signature: "" });
      assert.throws(() => checkPromotionBase(root, withdrawn), /digest/);
      copy(ref.path);
    }
    write(file, stable);
    assert.equal(record.publication_status, "owner_authorized_exception");
    assert.throws(() => limited.validateRecord({ ...record, publication_status: "pending_owner_review" },
      limited.RECORD, root, localPolicy), /publication_status/);
  }
  if (build === 509) {
    assert.equal(decision.new_install_listing_build, 508);
    assert.equal(decision.rtl_sdr_verified, false);
    assert.equal(decision.fresh_install_verified, false);
    assert.throws(() => checkPromotionBase(root, { ...prior, build: 508 }), /predecessor/);
    assert.throws(() => limited.validateRecord({ ...record, publication_status: "pending_owner_review" }, limited.RECORD, root, localPolicy), /publication_status/);
  }
  if (build === 506 || build === 507 || build === 508 || build === 509) {
    assert.throws(() => checkPromotionBase(root, { ...prior, build: 505 }), /predecessor/);
    assert.match(result.owner_exception.release_notes, /no fresh-install launcher/);
  }
  assert.throws(() => checkPromotionBase(root, { ...prior, sha256: hex("1") }), /predecessor/);
  assert.throws(() => checkPromotionBase(root, { ...prior, build: 480 }), /predecessor/);
  for (const change of [{ sha256: hex("2") }, { source_commit: "1".repeat(40) },
    { byte_size: 1 }, { minimum_pi_updater_version: "1.0.139" }, { artifact_download_url: "https://example.org/x" },
    { short_release_notes: "Hardware verified" }, { published_at: prior.published_at }]) {
    write(file, { ...stable, ...change });
    assert.throws(() => checkPromotionBase(root, prior));
  }
  write(file, stable);
  write(targetPath, { ...source, package: { ...source.package, sha256: hex("a") } });
  assert.throws(() => checkPromotionBase(root, prior), /provenance/);
  copy(targetPath);
  assert.throws(() => limited.validateRecord(record, limited.RECORD, root, { ...localPolicy, trusted_keys: {} }), /untrusted_key/);
  write(decision.dashboard_qualification.path, { ...proof, signature: Buffer.alloc(64).toString("base64") });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
  copy(decision.dashboard_qualification.path);
  for (const change of [{ new_install_listing_build: build }, { observation_delivery_verified: true }, { rtl_sdr_verified: true }, { fresh_install_verified: true }]) {
    write(record.owner_exception.path, { ...decision, ...change });
    assert.throws(() => checkPromotionBase(root, prior), /digest/);
  }
  write(record.owner_exception.path, { ...decision, fresh_install_verified: true });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
  copy(record.owner_exception.path);
  write(previousInstaller, { ...transport, updater: { ...transport.updater, version: "1.0.139" } });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
  fs.unlinkSync(path.join(root, previousInstaller));
  assert.throws(() => checkPromotionBase(root, prior), /ENOENT/);
  copy(previousInstaller);
  write(limited.RECORD, { ...record, installer: { ...record.installer, bytes: 1 } });
  assert.throws(() => checkPromotionBase(root, prior), /digest/);
});
