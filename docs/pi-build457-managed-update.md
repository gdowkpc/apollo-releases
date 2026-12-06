# Existing Raspberry Pi nodes upgrading to Build 457
Build 457 adds timed local listening holds and automatic and manual scan resume. Use a managed application update on an existing Pi. The fresh installer remains Build 429.

## Prepare a Build 443 Pi
Before attempting the update, make the dashboard status directory readable by the Apollo service. Run these commands from a terminal on the Pi as an administrator while no update is running.

```sh
printf '%s\n' 'd /run/apollo-dashboard-update 0755 root root -' |
  sudo tee /etc/tmpfiles.d/apollo-dashboard-update.conf >/dev/null
sudo systemd-tmpfiles --create /etc/tmpfiles.d/apollo-dashboard-update.conf
stat -c '%U %G %a' /run/apollo-dashboard-update
```

The last command should print `root root 755`. The directory is readable, but only root may write to it. The updater's authority file remains root-only. Keep your existing receiver setup, registration, and reporting preferences.

## Install the opt-in application update
The default dashboard update remains on Build 443. To opt in after preparing the directory, run the signed updater from a Pi terminal:

```sh
sudo node /opt/apollo-universal-pi-updater/current/scripts/apollo_universal_pi_update.js \
  --updater-authority /var/lib/apollo-universal-pi-updater/updater-authority.json \
  --tag apollo-passive-v2.3.244-build.457 --preflight

sudo node /opt/apollo-universal-pi-updater/current/scripts/apollo_universal_pi_update.js \
  --updater-authority /var/lib/apollo-universal-pi-updater/updater-authority.json \
  --tag apollo-passive-v2.3.244-build.457 --apply
```

Run the apply command after preflight reports a pass. Confirm Build 457 in the local dashboard. The updater fetches and verifies the published archive by tag.
