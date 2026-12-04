# What an Apollo node does

## Scope

This overview follows Apollo 2.3.227 Build 440 on Linux Mint 22.x (x86‑64), using an SDRplay RSPduo and KA9Q `radiod`. It covers the installed node from startup through local reception and RepeaterBook delivery. Other Apollo receivers use different capture adapters and may provide different measurements. The published Build 440 notes document offline installer tests and simulated upgrade and rollback tests. This analysis uses those notes and the source, with no new physical receiver or live delivery test. [Build 440 release notes](https://github.com/gdowkpc/apollo-releases/releases/tag/apollo-linux-x64-build440-offline-beta.1)

## 1. What gets installed

The Mint `.deb` is an upgrade of the Apollo node. It contains the Apollo application and packaged receiver runtime. It relies on host components such as Node.js, Python, and systemd, plus SDRplay’s Linux Hardware API for the RSPduo. “Offline” describes how the package is installed and how local reception and history can operate. Registration, check-ins, and report delivery need a connection to RepeaterBook.

The published Build 440 upgrade supports managed Builds 436 through 439. The package preserves the managed node’s registration, receiver settings, and reporting choice. Removing the beta package through Mint’s package manager is the documented rollback procedure and restores the installation it upgraded from. The package notes identify physical receiver testing as pending. [Build 440 installation and rollback](https://github.com/gdowkpc/apollo-releases/releases/tag/apollo-linux-x64-build440-offline-beta.1)

| Component | Responsibility on Mint |
| --- | --- |
| SDRplay RSPduo and Linux Hardware API | Supply samples from the tuned radio and make the physical receiver available to the host runtime. |
| KA9Q `radiod` | Tune and demodulate channels within the active RF window. Expose channel state and audio streams used by the Apollo receiver adapter. |
| Apollo receiver runtime | Own the scan plan, request windows, interpret receiver results, track detections, and build local observations. |
| Apollo local web app and API | Present settings, scan status, Signals Now, local history, and delivery diagnostics. The main dashboard listens on loopback, normally `127.0.0.1:17882`. |
| Linux node agent | Hold and use the managed node credential, check in, request reporting authority, submit receiver verification, and handle authenticated submissions on supported paths. Apollo communicates with the agent locally. |
| RepeaterBook | Authorize the node and reporting, validate submitted evidence, match or route it for review, and decide what appears downstream. |

## 2. Startup, identity, and receiver readiness

Apollo loads the saved node and receiver settings, opens its local dashboard, and starts the configured receiver when the applicable startup conditions are met. The receiver path checks for the selected hardware and whether the native runtime can actually use it. USB enumeration, a running `radiod` process, and fresh channel activity represent different stages of readiness. For SDRplay hardware whose USB descriptor omits a serial, the Mint path can supplement USB detection with the receiver identity reported by the SDRplay API.

Separately, the Linux node agent works with the managed node identity. The node’s account registration and last acknowledged check-in can be healthy while receiver verification or the reporting grant is pending. The saved receiver location is an input to evidence reporting. Seeing it in the local Tools map confirms the saved setting. The effective reporting grant reflects the server’s separate authorization decision.

## 3. How it scans

1. Apollo reads the active scan plan. A plan can use a single range, a supported preset, or custom ranges across bands. Editing a draft plan and activating it are separate operations.
2. The scheduler converts the selected ranges into a sequence of windows that fit the receiver profile. With a custom 2 m and 70 cm plan, Apollo works through the configured windows and repeats. Frequencies outside the current window wait for another visit.
3. With KA9Q, the receiver adapter manages the active demodulator channels and reads their status and stream activity. The native event path requires a verified channel stream with advancing activity. Diagnostic IF power can support troubleshooting, but a power reading alone does not establish a KA9Q RF event.
4. Apollo attaches the supported measurements to the detection. They can include frequency, timing, duration, signal strength where available, and tone evidence. PL/CTCSS analysis needs suitable audio and enough usable signal. A missing tone result leaves the tone unknown. A detected frequency and tone provide clues for matching.

The configured plan describes what Apollo intends to scan. Recently sampled windows and the time of the last successful scan show what it has actually covered. Those are the fields to check when confirming that both bands run.

## 4. Detections, local history, and the Signals Now fix

A **detection** tracks an episode of activity on a frequency. Apollo can update it across visits. When the radio moves elsewhere, a retained detection may show **Awaiting covered revisit**. A covered revisit with activity can continue the episode. A covered revisit that confirms carrier-down can end it. Time spent tuned away provides no fresh measurement of the signal.

A **local observation** is a saved piece of evidence. The runtime applies evidence and duplicate checks before adding observations or making them eligible to send. Some eligible observations can be formed while a signal is still active. There is also a guard against repeatedly reporting a stable carrier. The runtime keeps active state, an RF event log, and observation history as distinct data. Local history and event logs have bounded storage.

**Signal History** in Build 440 presents retained local observations by frequency or individual hit. It supports time, band, signal strength, and tone filtering, plus a filtered CSV export. This view works with Public Reporting off. A detection may appear in Signals Now before it becomes a saved observation, so the two views can show different counts.

In the 440.000 MHz example, the card showed that the event was awaiting a covered revisit. The screenshot did not establish why no decisive revisit was recorded. The proposed change expires a waiting detection 15 minutes after the last observation of that signal. It creates no carrier-down measurement or report and leaves previously saved history intact. This change is tracked separately from Build 440. [Signals Now expiry PR](https://github.com/gdowkpc/apollo/pull/1134)

## 5. What happens when Public Reporting is enabled

| Stage | What it establishes |
| --- | --- |
| Local reporting preference saved | The operator permits Apollo to share qualifying observations. Local scanning can run with this preference off. |
| Registered node and check-in | The managed node has an identity and can reach the RepeaterBook service. A check-in carries operational status. |
| Receiver verification and effective grant | The server has the receiver and node information it needs and has granted a mode. A current live grant permits eligible live delivery. `local_only` or a paused grant can leave scanning working with delivery held. |
| Eligible observation and queue | Apollo has gathered enough evidence and passed the local checks for a submission. A queue count records pending work. |
| Sender attempt and acknowledgment | The sender prepares the submission, checks its delivery authority, and sends through the configured path. Retryable failures can leave work queued for bounded retries. The last outcome identifies whether intake accepted, rejected, or deferred the submission. |
| RepeaterBook review and map | Intake validates and deduplicates evidence and passes it into matching or review. Evidence review and the activity map are separate views with their own display conditions. |

A submission can include the observed frequency, reception time and duration, supported measurements and tone information, receiver identity, node location, and technical information needed to interpret the evidence. Apollo can describe what it heard. RepeaterBook owns the final association with a directory entry and any downstream directory or operational-status decision.

Audio evidence takes a separate path. It has its own opt-in, protected policy, receiver and capture checks, and queue. Turning Public Reporting off stops new public delivery and blocks queued uploads, including audio. An in-flight request may finish. Saved local data can remain when delivery is disabled. The presence of a queued clip establishes that a clip is pending. It provides no delivery acknowledgment.

## 6. How to tell where the node is succeeding or blocked

| Question | Where to look | What to verify |
| --- | --- | --- |
| What build is actually running? | Dashboard version or `GET /api/version` | Compare the running build with the installer you applied. |
| Is it scanning both bands? | Dashboard and `GET /api/status` | Check active plan, band order, sampled windows, timestamps, and last successful scan. |
| Is it seeing activity locally? | Signals Now or `GET /api/live` | Look for fresh detections and distinguish them from cards awaiting a revisit. |
| Did it save observations? | Signal History or `GET /api/signal-history` | Check timestamps, frequencies, and filters. Export the filtered rows using `GET /api/signal-history.csv`. |
| Why is delivery held? | Reporting card and `GET /api/receiver-health` | Check the effective grant, receiver verification, authority refresh failure, reporting hold, queue depth, and last send outcome together. |
| Did RepeaterBook receive it? | Last successful delivery and server evidence review | Match a specific accepted observation by node and time. Check the map separately for visibility. |

The dashboard and Signal History use data from the local runtime. A tool such as Mike’s signal logger can read the same API while Apollo continues to control the radio. Flutter is a separate presentation layer in the broader project. Its available screens depend on the app and the node contract it connects to. The Mint `.deb` in this overview installs the local web dashboard.

## Source references

The release behavior is anchored to Build 440’s published notes and Mint source lineage. Shared behavior was cross-checked against Apollo main at `5dade7dce9549d5513a51188d8f3c012ec59fc10`. Repository links below may require access to Apollo’s source.

- [Build 440 workflow and qualification steps](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/.github/workflows/apollo-linux-mint-build440.yml)
- [Mint application startup, local routes, scan execution, and reporting integration](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/server.js)
- [Scan planning](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/core/sweep_plan.js) and [KA9Q channel evidence](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/ka9q/channel_evidence.js)
- [Observation store](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/core/observation_store.js) and [Signal History](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/core/signal_history.js)
- [Linux node agent](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/pi/apollo_node_agent.py) and [evidence forwarder](https://github.com/gdowkpc/apollo/blob/993336b132f3d462799129bc60fe1d7a1da24179/tools/rb_rig_agent_uniden/apollo_passive_receive/src/reporting/evidence_forwarder.js)
- [Apollo product and architecture guardrails](https://github.com/gdowkpc/apollo/blob/5dade7dce9549d5513a51188d8f3c012ec59fc10/docs/APOLLO_PRODUCT_AND_ARCHITECTURE_GUARDRAILS.md)
