# CLAUDE.md — debrid-remote

Drive Alldebrid from anywhere while every API call and byte leaves from the home IP : a Node
server at home + a Svelte webapp on GitHub Pages (`meitogi/minidebrid`), linked by WebRTC over a
signaling relay. Overview : [README.md](README.md) ; setup, deploy, troubleshooting : [GUIDE.md](GUIDE.md).

## Commands

Run from this directory (`wtf debrid test` has no `cwd: .` : from `server/` it fails).

- `wtf debrid test` — server offline suite (`npm --prefix server test`)
- `wtf debrid test-live` — live test with the real key (home connection only, never from here)
- `npm --prefix web ci` / `npm --prefix web test` / `npm --prefix web run build` / `npm --prefix web run dev` (port 25700)
- Home machine only : `wtf debrid start` (foreground), `wtf debrid agent install|uninstall|start|restart|stop|status|logs`
  (macOS launchd), `wtf debrid up|down|logs` (Linux container), `wtf debrid token add|list|revoke`
- Relay on the VPS : `wtf signal start|stop|logs` (in `apps/server-kevledev-mini`)

## Layout

- `server/src/` — home server : `alldebrid.js` (API client), `peer.js` (relay + WebRTC, werift), `rpc.js`,
  `http.js` (signed stream links on :8098), `tokens.js` / `access.js` (access tokens), `stream-token.js`
- `server/bin/token.js` — token CLI ; `server/live/` — live test, **outside** `npm test`
- `web/src/` — `App.svelte` + `lib/` (`download.js`, `save-mode.js`, `peer.js`, `release.js`) ; `web/public/dl-sw.js` — download service worker
- `deploy/` — `compose.yml` (Linux), `macos/agent.sh` + `DebridRemoteBar.swift` (LaunchAgent, menu-bar icon), `frpc-proxy.toml`
- `.github/workflows/pages.yml` — tests, build, Pages deploy on push to `main` touching `web/`

## Gotchas

- Never print `server/.env` (Alldebrid key, tokens) ; `docker compose config` interpolates `env_file`, use `--no-interpolate`.
- Anything holding `ALLDEBRID_APIKEY` runs from the home connection only : Alldebrid bans accounts seen from several IPs.
- Run every `web/` npm command in the devcontainer : `web/node_modules` holds per-platform binaries (Rolldown, Lightning CSS).
- On macOS the server runs natively, never in Docker : Docker Desktop's VM hides the Mac's addresses from WebRTC. It stays native on the Mac mini (LaunchAgent on :8098).
- Stream links go through frp + Traefik with grey-cloud DNS, never through Cloudflare (tunnel or orange cloud).
- frp renders `frpc.toml` as a Go template, comments included : no `{{ }}` in `deploy/frpc-proxy.toml`, or every tunnel (Jellyfin too) goes down.
- werift refuses messages over the remote's max-message-size (64 KB) : `rpc.js` fragments big replies ; test doubles must throw above 64 KB like werift.
- `live/` is outside `npm test` : when a dependency of `createRpc` or the Alldebrid client changes, grep the callers in `live/` too.
- `server/src/index.js` loads `server/.env` by path relative to the module : a smoke run from a scratch dir still reads the real key. Check startup through `config.test.js`.
- `web/src/lib/release.js` and `util.js` are ports of `apps/media-sorter` code : change both repos or neither.
- The Mac mini runs its own clone of `meitogi/minidebrid` : a host test needs the commits pushed and pulled there first.
- The devcontainer's dind cannot pull `node:24-alpine` (no registry DNS), and its firewall blocks the VPS : HTTPS checks run on the host.
- Known open issue : the relay is open and peer ids are public, so a squatter registered first could receive a device's token.
