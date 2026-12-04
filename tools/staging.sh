#!/bin/sh
# Staging site: staging.nfs3.xyz, its own data, kept out of search engines, open to anyone with
# the address (or closed with a password). Run from a staging worktree of this repository
# (../nfs3-webgl-staging, on the branch under test); see docs/web-lobby-plan.md, section 8:
#
#   tools/staging.sh setup         once: copies of the live game build and mods, the same game
#                                  files source (R2), copies of gen/ and game/, the TURN key
#   tools/staging.sh tunnel-setup  once: the Cloudflare tunnel (named by TUNNEL_NAME=...) and the DNS name
#   tools/staging.sh status        the server and the tunnel (systemd user services)
#   tools/staging.sh password      the testers' password, when it is closed
#
# The server and the tunnel run as nfs-classics-web@nfs3-webgl-staging and
# nfs-classics-web-tunnel@nfs3-webgl-staging (deploy/systemd/README.md); restart them with
# systemctl --user restart. Port and arguments: ~/.config/nfs-classics-web/nfs3-webgl-staging.env
# (deploy/systemd/site.env.example); without --open it is closed with a password page.
#
# The live site is never touched: its tunnel, game/, gen/, web/dist and build/ stay as they are.
set -e
cd "$(dirname "$0")/.."
here=$(pwd)
main=$(cd "$(git rev-parse --git-common-dir)/.." && pwd)    # the main checkout (nfs3.xyz)
[ "$here" != "$main" ] || { echo "run this from the staging worktree, not the live checkout"; exit 1; }
env="$HOME/.config/nfs-classics-web/$(basename "$here").env"     # port and server arguments (deploy/systemd)
PORT=$(sed -n 's/^ARGS=\([0-9][0-9]*\).*/\1/p' "$env" 2>/dev/null || true)
HOST=staging.nfs3.xyz
NAME=${TUNNEL_NAME:-}                                      # staging's Cloudflare tunnel (tunnel-setup)
UNIT=nfs-classics-web@$(basename "$here")
TUNNEL=nfs-classics-web-tunnel@$(basename "$here")
cf="$main/build/bin/cloudflared"

case "$1" in
setup)
  # reflink copies (btrfs: no extra space until they change); never links, so a staging build
  # can't write into the live files
  for d in web/dist web/mods; do [ -e "$d" ] || cp -a --reflink=auto "$main/$d" "$d"; done
  # the same game files as nfs3.xyz, from R2 (its CORS rule allows staging.nfs3.xyz: docs/r2.md)
  cp "$main/web/game-source.json" web/game-source.json
  # gen/ (the lifted code) and game/ (the game's files): reflink copies too, so a staging build or
  # relift (build.sh) and the native tests never write into the live checkout's. Links from an
  # older setup are replaced by copies of what they point to: only the link goes. Each copy is
  # made beside it (.gen.part), named .gen.new once complete, and only then takes the link's
  # place: stopped halfway, the link still works, and running setup again finishes the job.
  for d in gen game; do
    part=".$d.part" new=".$d.new"
    if [ ! -e "$new" ] && { [ -L "$d" ] || [ ! -e "$d" ]; }; then
      if [ -L "$d" ]; then src=$(readlink -f "$d"); else src="$main/$d"; fi
      rm -rf -- "./${part:?}"
      cp -a --reflink=auto "$src" "$part"
      mv -- "$part" "$new"
    fi
    if [ -e "$new" ]; then
      if [ -L "$d" ]; then rm -- "$d"; fi
      if [ -e "$d" ]; then echo "$d is a directory already: $new left as it is"; else mv -- "$new" "$d"; fi
    fi
  done
  mkdir -p build/cloudflare
  [ -e build/cloudflare/turn.json ] || { [ -e "$main/build/cloudflare/turn.json" ] && install -m 600 "$main/build/cloudflare/turn.json" build/cloudflare/turn.json; } || true
  echo "staging ready in $here (game files: $(cat web/game-source.json))"
  ;;
tunnel-setup)
  [ -n "$NAME" ] || { echo "name the tunnel: TUNNEL_NAME=<name> tools/staging.sh tunnel-setup"; exit 1; }
  [ -n "$PORT" ] || { echo "no port: put ARGS=<port> ... in $env first (deploy/systemd/site.env.example)"; exit 1; }
  mkdir -p build/cloudflare
  if [ ! -e build/cloudflare/credentials.json ]; then
    "$cf" tunnel create --cred-file build/cloudflare/credentials.json "$NAME"
    chmod 600 build/cloudflare/credentials.json
  fi
  id=$(sed -n 's/.*"TunnelID": *"\([^"]*\)".*/\1/p' build/cloudflare/credentials.json)
  cat > build/cloudflare/config.yml <<EOF
tunnel: $id
credentials-file: $here/build/cloudflare/credentials.json

ingress:
  - hostname: $HOST
    service: http://127.0.0.1:$PORT
  - service: http_status:404
EOF
  "$cf" tunnel route dns "$NAME" "$HOST"
  echo "tunnel $NAME ($id) -> $HOST -> 127.0.0.1:$PORT"
  echo "start it: systemctl --user enable --now $UNIT $TUNNEL (deploy/systemd/README.md)"
  ;;
status)
  systemctl --user --no-pager status "$UNIT" "$TUNNEL"
  ;;
server|tunnel)
  [ "$1" = server ] && u=$UNIT || u=$TUNNEL
  echo "the $1 runs under systemd: systemctl --user restart $u (logs: journalctl --user -u $u)"
  exit 1
  ;;
password)
  cat build/staging-password 2>/dev/null || echo "none yet: the server makes build/staging-password when it starts without --open"
  ;;
*)
  sed -n '2,/^set -e/p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 1
  ;;
esac
