Apollo 2.3.263 Build 476 adds Mike Walker’s (VA3MW) **Signal Log** to the Raspberry Pi dashboard. View the receiver’s own observations, group by frequency, filter repeat hits, and export CSV. Open **Signal Log** from the same dashboard you already use.

### Before updating from Build 457

If the dashboard status directory is missing or only root can read it, apply the published Build 457 preparation once. On the Pi, run these commands while no update is in progress.

```sh
printf '%s\n' 'd /run/apollo-dashboard-update 0755 root root -' |
  sudo tee /etc/tmpfiles.d/apollo-dashboard-update.conf >/dev/null
sudo systemd-tmpfiles --create /etc/tmpfiles.d/apollo-dashboard-update.conf
stat -c '%U %G %a' /run/apollo-dashboard-update
```

When the last command prints `root root 755`, use **Check for updates** and **Install** in the Apollo dashboard. The setup applies to existing Raspberry Pi installations using the managed updater.
