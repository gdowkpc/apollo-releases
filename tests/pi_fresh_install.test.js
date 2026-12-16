"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const main=require('../scripts/validate_pi_live_qualification'),fresh=require('../scripts/validate_pi_fresh_install'),{prepare}=require('../scripts/publish_pi_installer');
const source=path.resolve(__dirname,'..'),tag='apollo-pi-installer-v2.3.198-build.411-updater.1.0.116',relative='installers/'+tag+'.json',clone=v=>JSON.parse(JSON.stringify(v));
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-fresh-install-'));
 for(const dir of ['policy','provenance','installers','qualifications'])fs.cpSync(path.join(source,dir),path.join(root,dir),{recursive:true});
 const record=JSON.parse(fs.readFileSync(path.join(root,relative))),policy=JSON.parse(fs.readFileSync(path.join(root,'policy/pi-live-qualification.json'))),old=JSON.parse(fs.readFileSync(path.join(root,record.fresh_install_qualification.path)));
 const payload=JSON.parse(Buffer.from(old.payload,'base64'));policy.trusted_keys.fixture=publicKey.export({type:'spki',format:'pem'});
 const archive=path.join(root,record.installer.filename),bytes=Buffer.from('fixture exact installer');fs.writeFileSync(archive,bytes);record.installer.sha256=fresh.hash(bytes);record.installer.bytes=bytes.length;
 payload.release=main.expectedRelease(record);policy.fresh_install_releases[relative].release=clone(payload.release);
 return {root,record,policy,payload,archive};
}
function save(f,domain=fresh.DOMAIN){
 const recordPath=f.relative??relative;
 const bytes=Buffer.from(JSON.stringify(f.payload)),envelope={schema_version:'apollo-pi-fresh-install-qualification-attestation-v1',key_id:'fixture',payload:bytes.toString('base64'),signature:crypto.sign(null,Buffer.concat([domain,bytes]),privateKey).toString('base64')},text=JSON.stringify(envelope,null,2)+'\n';
 f.record.fresh_install_qualification.sha256=fresh.hash(text);f.policy.fresh_install_releases[recordPath].evidence_sha256=fresh.hash(text);
 fs.writeFileSync(path.join(f.root,f.record.fresh_install_qualification.path),text);fs.writeFileSync(path.join(f.root,recordPath),JSON.stringify(f.record));fs.writeFileSync(path.join(f.root,'policy/pi-live-qualification.json'),JSON.stringify(f.policy));return envelope;
}
function check(f){return main.validateRecord(f.record,relative,f.root,f.policy);}
function withFixture(fn){const f=fixture();try{return fn(f);}finally{const resolved=path.resolve(f.root);assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));assert.match(path.basename(resolved),/^apollo-fresh-install-/);fs.rmSync(resolved,{recursive:true,force:true});}}
test('the real repository accepts the exact signed fresh-card record without claiming stable eligibility',()=>{const result=main.validateRepository();assert.ok(result.records>0);const record=JSON.parse(fs.readFileSync(path.join(source,relative)));const policy=JSON.parse(fs.readFileSync(path.join(source,'policy/pi-live-qualification.json')));const checked=main.validateRecord(record,relative,source,policy);assert.equal(checked.scope,'fresh_install');assert.equal(main.stableInstallerEligible(checked),false);});
test('exact signed fresh install prepares publication and preserves qualified updater reference',()=>withFixture(f=>{save(f);assert.equal(check(f).scope,'fresh_install');assert.equal(prepare(f.root,tag,f.archive).record.qualification_scope,'fresh_install');}));
const invalid={
 'populated Apollo baseline':p=>p.baseline.apollo_paths_present=['/opt/apollo-passive-receive'],
 'installed Node prerequisite':p=>p.baseline.packages.nodejs='installed',
 'preexisting Apollo unit':p=>p.baseline.apollo_units=['apollo-node-agent.service'],
 'simulated physical card':p=>p.lab.physical_fresh_card=false,
 'attached receiver':p=>p.lab.receiver_attached=true,
 'wrong release':p=>p.release.build=410,
 'missing retry':p=>delete p.states.after_retry,
 'retry changes configuration bytes':p=>p.states.after_retry.configuration.sha256='a'.repeat(64),
 'retry changes owner':p=>p.states.after_retry.configuration.uid=1234,
 'reboot changes permissions':p=>p.states.after_reboot.configuration.mode=0o644,
 'no actual reboot':p=>p.states.after_reboot.boot_fingerprint=p.baseline.boot_fingerprint,
 'credential created':p=>p.states.after_reboot.registered_credentials=true,
 'missing service':p=>p.states.after_reboot.units['nginx.service']='failed',
 'install failure':p=>p.checks.install_retry_exit_code=1,
 'private grant as public authority':p=>p.checks.normal_public_authority_verified=false,
 'wrong Windows build':p=>p.checks.windows_http.build=404,
 'default nginx page':p=>p.checks.windows_http.default_nginx_page=true,
 'missing evidence':p=>delete p.evidence.install_log,
 'registered recovery claim':p=>p.limitations.registered_node_recovery=true,
 'RF claim':p=>p.limitations.live_rf_reporting=true,
 'cooling issue relabeled resolved':p=>p.limitations.builder_cooling_resolved=true,
 'extra unrestricted readiness claim':p=>p.limitations.production_ready=true,
 'invalid time interval':p=>p.completed_at=p.started_at
};
for(const [name,mutate]of Object.entries(invalid))test('rejects '+name,()=>withFixture(f=>{mutate(f.payload);save(f);assert.throws(()=>check(f),/pi_fresh_install_/);}));
test('rejects missing exact-release authorization',()=>withFixture(f=>{save(f);delete f.policy.fresh_install_releases[relative];assert.throws(()=>check(f),/exact_release_not_authorized/);}));
test('rejects a changed archive after qualification',()=>withFixture(f=>{save(f);fs.appendFileSync(f.archive,'changed');assert.throws(()=>prepare(f.root,tag,f.archive),/qualified_installer_bytes_mismatch/);}));
test('rejects a changed record digest or source outside its exact allowlist',()=>withFixture(f=>{save(f);f.record.launcher_source.commit='a'.repeat(40);assert.throws(()=>check(f),/reviewed_identity/);}));
test('rejects signature domain replay from another qualification family',()=>withFixture(f=>{save(f,Buffer.from('apollo-pi-onboarding-qualification-v1\n'));assert.throws(()=>check(f),/signature/);}));
test('rejects a receipt signed by an untrusted key',()=>withFixture(f=>{save(f);delete f.policy.trusted_keys.fixture;assert.throws(()=>check(f),/signer/);}));
test('does not allow a fresh-only installer to satisfy stable promotion',()=>withFixture(f=>{save(f);const file=path.join(f.root,'stable');fs.cpSync(path.join(source,'stable'),file,{recursive:true});const stablePath=path.join(file,'apollo-passive-receive-linux-arm64.json'),stable=JSON.parse(fs.readFileSync(stablePath));Object.assign(stable,{version:f.record.target.version,build:f.record.target.build,source_commit:f.record.target.source_commit,sha256:f.record.target.sha256,minimum_pi_updater_version:f.record.updater.version});fs.writeFileSync(stablePath,JSON.stringify(stable));assert.throws(()=>main.validateRepository(f.root),/stable_requires_matching_qualified_installer/);}));

test('rejects a changed application release tag',()=>withFixture(f=>{save(f);f.record.target.release_tag='apollo-passive-v2.3.191-build.404';assert.throws(()=>check(f),/application_tag/);}));
test('rejects extra nested readiness claims',()=>withFixture(f=>{save(f);f.record.target.production_ready=true;assert.throws(()=>check(f),/nested_record_fields/);}));
test('paired promotion requires fresh-card proof in the v3 record accepted by installed dashboards',()=>withFixture(f=>{
 const target={...f.record.target,minimum_pi_updater_version:f.record.updater.version};
 save(f);
 assert.throws(()=>main.requireFreshInstallFor(f.root,target,f.policy),/stable_requires_matching_qualified_fresh_install/);
 f.record.schema_version='apollo-pi-installer-distribution-v3';
 save(f);
 assert.equal(check(f).scope,'fresh_install');
 assert.equal(prepare(f.root,tag,f.archive).record.schema_version,'apollo-pi-installer-distribution-v3');
 assert.doesNotThrow(()=>main.requireFreshInstallFor(f.root,target,f.policy));
 assert.throws(()=>main.requireFreshInstallFor(f.root,{...target,sha256:'a'.repeat(64)},f.policy),/stable_requires_matching_qualified_fresh_install/);
 assert.throws(()=>main.requireFreshInstallFor(f.root,{...target,minimum_pi_updater_version:'1.0.129'},f.policy),/stable_requires_matching_qualified_fresh_install/);
 f.payload.lab.physical_fresh_card=false;
 save(f);
 assert.throws(()=>main.requireFreshInstallFor(f.root,target,f.policy),/pi_fresh_install_lab/);
}));

test('fresh proof can reuse the exact updater bytes from a qualified dashboard replacement',()=>withFixture(f=>{
 const priorPath='installers/apollo-pi-installer-v2.3.244-build.457-updater.1.0.129.json';
 const priorBytes=fs.readFileSync(path.join(f.root,priorPath),'utf8');
 f.record.updater=JSON.parse(priorBytes).updater;
 f.record.schema_version='apollo-pi-installer-distribution-v3';
 const newTag=tag.replace('1.0.116','1.0.129');
 f.relative='installers/'+newTag+'.json';
 f.record.release_tag=newTag;
 f.record.installer.filename=f.record.installer.filename.replace('1.0.116','1.0.129');
 f.record.fresh_install_qualification.path='qualifications/'+newTag+'.fresh-install.json';
 f.payload.release=main.expectedRelease(f.record);
 f.policy.fresh_install_releases[f.relative]={
  ...f.policy.fresh_install_releases[relative],release:clone(f.payload.release),
  updater_record_path:priorPath,updater_record_sha256_lf:fresh.hash(priorBytes.replace(/\r\n/g,'\n'))
 };
 save(f);
 assert.equal(main.validateRecord(f.record,f.relative,f.root,f.policy).scope,'fresh_install');
 f.record.updater.unchanged_asset_hashes['ApolloUniversalPiUpdater-1.0.129.authority.json'].sha256='a'.repeat(64);
 assert.throws(()=>main.validateRecord(f.record,f.relative,f.root,f.policy),/unchanged_qualified_updater/);
}));

const dashboard = require("../scripts/validate_pi_dashboard_application_update");
function changedUpdater(f) {
  const readJson = file => JSON.parse(fs.readFileSync(path.join(f.root, file)));
  const target = JSON.parse(fs.readFileSync(path.join(source, "stable/apollo-passive-receive-linux-arm64.json")));
  // Keep this fixture on the archived 480 pairing when the live pointer moves.
  const old = "apollo-pi-installer-v2.3.267-build.480-updater.1.0.129";
  const original = "installers/" + old + ".json";
  f.record = readJson(original);
  f.payload = JSON.parse(Buffer.from(readJson(f.record.fresh_install_qualification.path).payload, "base64"));
  const receipt = dashboard.updateEvidencePath(f.record.target);
  const run = JSON.parse(Buffer.from(readJson(receipt).payload, "base64"));
  const prior = clone(run.predecessor);
  const next = old.replace("1.0.129", "1.0.130");
  f.relative = "installers/" + next + ".json";
  f.record.release_tag = next;
  f.record.installer.filename = f.record.installer.filename.replace("1.0.129", "1.0.130");
  f.record.fresh_install_qualification.path = "qualifications/" + next + ".fresh-install.json";
  f.record.updater = JSON.parse(JSON.stringify(f.record.updater).replaceAll("1.0.129", "1.0.130"));
  run.schema_version = dashboard.CHANGE_SCHEMA;
  const receiver = fresh.hash("fixture run-bound receiver");
  const bench = f.policy.dashboard_updater_benches[receipt] = {
    key_id: "fixture", lab_role: run.lab_role, service_profile: "rtl_sdr", receiver_sha256: receiver
  };
  run.registered_before_install = true;
  run.receiver = { service_profile: bench.service_profile, upgrade_sha256: receiver,
    reboot_sha256: receiver, rollback_sha256: receiver };

  run.target.minimum_pi_updater_version = "1.0.130";
  run.updater_change = {
    updater: clone(f.record.updater), installer_bytes: f.record.installer.bytes,
    installer_sha256: f.record.installer.sha256, replacement_receipt_sha256: fresh.hash("fixture transaction")
  };
  const app = f.record.target.release_tag;
  const filename = readJson("provenance/" + app + ".json").package.filename;
  const url = "https://github.com/gdowkpc/apollo-releases/releases/";
  Object.assign(target, run.target, { artifact_filename: filename, release_page_url: url + "tag/" + app,
    artifact_download_url: url + "download/" + app + "/" + filename });
  fs.mkdirSync(path.join(f.root, "stable"));
  fs.writeFileSync(path.join(f.root, "stable/apollo-passive-receive-linux-arm64.json"), JSON.stringify(target));
  f.payload.release = main.expectedRelease(f.record);
  const pin = f.policy.fresh_install_releases[f.relative] = {
    ...f.policy.fresh_install_releases[original], release: clone(f.payload.release), updater_record_path: receipt
  };
  function seal(domain = dashboard.CHANGE_DOMAIN) {
    const bytes = Buffer.from(JSON.stringify(run));
    const envelope = { schema_version: dashboard.CHANGE_SCHEMA + "-attestation", key_id: "fixture",
      payload: bytes.toString("base64"), signature: crypto.sign(null, Buffer.concat([domain, bytes]), privateKey).toString("base64") };
    const text = JSON.stringify(envelope);
    pin.updater_record_sha256_lf = fresh.hash(text);
    fs.writeFileSync(path.join(f.root, receipt), text);
    save(f);
  }
  return { run, bench, seal, pin, prior, verify: () => dashboard.checkPromotionBase(f.root, prior) };
}

test("a higher updater floor requires both signatures against the same installer and three assets", () => withFixture(f => {
  const { seal, verify, prior } = changedUpdater(f);
  seal();
  assert.doesNotThrow(verify);
  prior.sha256 = "c".repeat(64);
  assert.throws(verify, /stale_predecessor/);
  f.payload.lab.physical_fresh_card = false;
  save(f);
  assert.throws(() => main.validateRecord(f.record, f.relative, f.root, f.policy), /fresh_install_lab/);
}));

test("a new updater rejects another signature domain and an unpinned envelope", () => withFixture(f => {
  const { seal, pin, verify } = changedUpdater(f);
  seal(dashboard.DOMAIN);
  assert.throws(verify, /signature/);
  seal();
  pin.updater_record_sha256_lf = "0".repeat(64);
  save(f);
  assert.throws(verify, /updater_reference_digest/);
}));

for (const [reason, change, failure] of [
  ["missing updater transaction", r => delete r.updater_change.replacement_receipt_sha256, /replacement/],
  ["substituted installer", r => r.updater_change.installer_sha256 = "a".repeat(64), /replacement_pair/],
  ["changed authority", r => r.updater_change.updater.unchanged_asset_hashes["ApolloUniversalPiUpdater-1.0.130.authority.json"].sha256 = "b".repeat(64), /replacement_pair/],
  ["missing capsule", r => delete r.updater_change.updater.unchanged_asset_hashes["ApolloUniversalPiUpdater-1.0.130.controller-capsule.json"], /replacement_assets/],
  ["downgrade", r => r.predecessor.minimum_pi_updater_version = "1.0.131", /updater_change/],
  ["same boot", r => r.reboot.boot_fingerprint = r.upgrade.boot_fingerprint, /reboot/],
  ["failed rollback", r => r.rollback.restored_archive_sha256 = r.target.sha256, /failed_activation_rollback/]
]) test("updater change rejects " + reason, () => withFixture(f => {
  const { run, seal, verify } = changedUpdater(f);
  change(run);
  seal();
  assert.throws(verify, failure);
}));

function rspBench(f) {
  const trial = changedUpdater(f);
  trial.bench.lab_role = trial.run.lab_role = "owned-rsp1b-bench";
  trial.bench.service_profile = trial.run.receiver.service_profile = "existing_ka9q_rsp1b";
  return trial;
}

test("a specifically approved RSP1B bench can qualify a paired updater change", () => withFixture(f => {
  const { seal, verify } = rspBench(f);
  seal();
  assert.doesNotThrow(verify);
  assert.equal(f.policy.required_lab_role, "owned-rtl-bench");
  f.payload.lab.receiver_attached = true;
  save(f);
  assert.throws(verify, /fresh_install_lab/);
}));

for (const [reason, change, failure] of [
  ["missing per-release grant", (t, f) => { f.policy.dashboard_updater_benches = {}; }, /bench_approval/],
  ["different signing key", t => t.bench.key_id = "other", /bench_approval/],
  ["unregistered receiver", t => t.run.registered_before_install = false, /bench_approval/],
  ["wrong role", t => t.run.lab_role = "owned-rtl-bench", /bench_approval/],
  ["incorrectly labelled hardware", t => t.bench.service_profile = t.run.receiver.service_profile = "rtl_sdr", /bench_profile/],
  ["unknown radio", t => t.bench.service_profile = t.run.receiver.service_profile = "other", /bench_profile/],
  ["unexpected receiver", t => t.bench.receiver_sha256 = "a".repeat(64), /bench_receiver/],
  ["changed radio after reboot", t => t.run.receiver.reboot_sha256 = "b".repeat(64), /bench_receiver/],
  ["changed rollback radio", t => t.run.receiver.rollback_sha256 = "c".repeat(64), /bench_receiver/],
  ["missing registration proof", t => delete t.run.registered_before_install, /payload/],
  ["reused boot", t => t.run.reboot.boot_fingerprint = t.run.upgrade.boot_fingerprint, /reboot/],
  ["early rollback", t => t.run.rollback.completed_at = t.run.reboot.completed_at, /phase_order/],
  ["stale check-in", t => t.run.reboot.checkin_at = t.run.upgrade.completed_at, /phase_order/],
  ["failed state restoration", t => t.run.rollback.restored_state_sha256 = "d".repeat(64), /failed_activation_rollback/]
]) test("RSP1B updater change rejects " + reason, () => withFixture(f => {
  const trial = rspBench(f);
  change(trial, f);
  trial.seal();
  assert.throws(trial.verify, failure);
}));
