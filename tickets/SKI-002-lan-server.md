---
id: SKI-002
title: Serve the game to other devices on the local network
status: for-review
priority: P1
created: 2026-12-25
updated: 2026-12-25
depends_on: [SKI-001]
spec: –
adrs: []
---

## Summary
Lets phones and tablets on the same network play the build before it is published.

## Context
Operator (chat, 2026-12-25): "Please make it accessible from the lan, you can stop the existing server on 5190 if you like".

## Acceptance criteria
- [x] AC1 — The game loads and plays from this computer's network address.
- [x] AC2 — Where the browser allows it, other devices get WebGPU, which needs HTTPS.
- [x] AC3 — Nothing outside the game's own files can be fetched over the network.

## Out of scope
- Changing trust stores or firewall settings; starting the server at login.

## Activity

### 2026-12-25 12:05 — Opus 5.6 — Decision
**SKI-002 D1:** Serve HTTP on 8123 and HTTPS on 8443 with a mkcert certificate in `.lan/` (ignored by git). **Rejected:** HTTP only (browsers switch off WebGPU and service workers away from localhost). **Reverse by:** deleting `.lan/`. **Review:** none

### 2026-12-25 12:05 — Opus 5.6 — Decision
**SKI-002 D2:** Left the server on 5190 running. It belongs to another project and the ports do not clash. **Review:** none

### 2026-12-25 12:05 — Opus 5.6 — Decision
**SKI-002 D3:** The server now gives out only the shipped files. Before, it served the whole folder, git history included, which was harmless on localhost only. Attack cases (path traversal, encoding, private files) were run by the author and are in the suite; no subagent, as this is a small development tool. **Review:** none

### 2026-12-25 12:05 — Opus 5.6 — Test evidence
Chromium and WebKit from this computer's network address, one run started in each:
```
chromium  http   secure false  WebGL 2  playing  no errors
webkit    http   secure false  WebGL 2  playing  no errors
chromium  https  secure true   WebGPU   playing  service worker refused: certificate not trusted
webkit    https  secure true   WebGPU   playing  no errors
```
`playwright test`:  58 passed (52.8s)

### 2026-12-25 12:05 — Opus 5.6 — What shipped
Behaviour: `npm run lan` prints addresses other devices can open.
Files: `tools/serve.mjs`, `tools/build-sw.mjs`, `tests/serve.spec.mjs`, `package.json`, `README.md`, `.gitignore`.
Known limits: tested only from this computer, not from a second device. Offline install needs each device to trust the mkcert root. The server does not restart after a reboot.

### 2026-12-25 15:26 — operator — Decision
"Please ensure all is commited and merged to main. Please check and ensure no private details are in the folder such as ip or names etc. i'll push to github and deploy to pages."

### 2026-12-25 15:26 — Opus 5.6 — Decision
**SKI-002 D4:** SKI-001 merged to `main` with its history; SKI-002 squashed into one commit, because its branch commit names a local network address and another project. **Rejected:** a normal merge (publishes that commit) and rewriting the branch (needs approval, and gains nothing if the branch is never pushed). **Consequence:** push `main` only. **Review:** none
