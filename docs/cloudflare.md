# Public hosting at nfs3.xyz

Cloudflare terminates public HTTPS on port 443 and forwards requests through
`cloudflared` to the game server on its local port (set in
`~/.config/nfs-classics-web/<checkout>.env`).
The game server does not listen on local port 443. The same tunnel carries the
page, the lobby and the `/net` WebSocket relay; the game files come from R2
(`docs/r2.md`, `web/game-source.json`).

## Authorize the domain

1. Add `nfs3.xyz` to your Cloudflare account as a website/zone. Review imported
   DNS records so existing services, including email, are preserved.
2. At your domain registrar, replace the current nameservers with the exact
   two nameservers assigned by Cloudflare. Wait for the zone to become active.
3. From the repository root, authenticate and select `nfs3.xyz`:

   ```sh
   build/bin/cloudflared tunnel login
   ```

The client is downloaded locally into the git-ignored `build/bin/` directory.
The login certificate is stored in `~/.cloudflared/`. Do not commit certificates
or tunnel credentials.

## Create and configure the tunnel

Run these commands once, after authorization:

```sh
mkdir -p build/cloudflare
build/bin/cloudflared tunnel create --credentials-file build/cloudflare/credentials.json nfs3-web
cp deploy/cloudflared.yml.example build/cloudflare/config.yml
```

In `build/cloudflare/config.yml`, replace `TUNNEL_UUID` with the UUID reported
by the create command, and set `credentials-file` to the absolute path of
`build/cloudflare/credentials.json`.

Validate the configuration, then add the DNS route:

```sh
build/bin/cloudflared tunnel --config build/cloudflare/config.yml ingress validate
build/bin/cloudflared tunnel route dns nfs3-web nfs3.xyz
```

If the apex already has an A, AAAA or CNAME record, review and replace only
the web record that conflicts with this route. Preserve unrelated DNS records.

## Run

The server and the tunnel run as systemd user services, with the other games'
sites and the staging sites: `deploy/systemd/README.md` (ports, commands, a new
host). In short:

```sh
systemctl --user restart nfs-classics-web@nfs3-webgl          # after ./build-web.sh or server changes
journalctl --user -u nfs-classics-web@nfs3-webgl -f           # its output
```

Visit `https://nfs3.xyz/`. Players download the game automatically. Their
browser storage is specific to this domain, so switching from the old
Tailscale URL requires another initial download.

Check that `/` and `/dist/nfs3.wasm` return HTTP 200 and preserve the server's
COOP/COEP headers. Verify `/net` connects in the browser before testing
multiplayer.

Official instructions: [Create a locally managed tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/).

## Services on this host

The deployed tunnel is `nfs3-web` (UUID `2c13c682-df56-4834-8e37-8eced7a39e88`).
Its live config and credentials are in the git-ignored `build/cloudflare/`
directory. Keep that directory when cleaning build outputs. The services are
`nfs-classics-web@nfs3-webgl` and `nfs-classics-web-tunnel@nfs3-webgl`
(`deploy/systemd/README.md`).

If OpenSnitch filtering is re-enabled, allow the executable the tunnels run,
`~/.local/bin/cloudflared` (and `build/bin/cloudflared` for the setup commands
above). An existing denial for a cloudflared path prevented both DNS resolution
and tunnel authentication during setup.
