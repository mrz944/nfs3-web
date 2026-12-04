#!/bin/sh
# Native (Linux) build of the recompiled game, for bring-up and debugging.
#   ./build.sh <game dir>        lift (if needed) + compile
#   RELIFT=1 ./build.sh <dir>    force re-lift
#   LIFT_ONLY=1 ./build.sh <dir> lift (if needed) and stop (build-web.sh)
# A module is lifted again by itself when the lifter (tools/lift.py, discover.py, pe.py), the
# module's file or build/missing.txt changed since it was lifted.
# Lifted modules: nfs3.exe and the software thrash driver (drivers/softtri/softtria.dll).
set -e
cd "$(dirname "$0")"
GAME="${1:-game}"
# gen/ is written here (modules.c; a relift replaces it): never through a link into another
# checkout (an old staging setup had one; tools/staging.sh setup makes it a copy)
[ -L gen ] && { echo "gen/ is a link to $(readlink -f gen): run tools/staging.sh setup to make it a copy of its own"; exit 1; }
SEEDS=""; [ -f build/missing.txt ] && SEEDS="--seeds build/missing.txt"
# name, pe, base: every module gets a distinct base so lifted addresses never collide
MODULES="nfs3:nfs3.exe:400000 softtria:drivers/softtri/softtria.dll:b00000 eacsnd:eacsnd.dll:c00000 voodoo2a:drivers/glide3x/voodoo2a.dll:d00000"
for m in $MODULES; do
  n=${m%%:*}; r=${m#*:}; pe=${r%%:*}; base=${r##*:}
  stale=""
  for f in tools/lift.py tools/discover.py tools/pe.py "$GAME/$pe" build/missing.txt; do
    [ -f "$f" ] && [ "$f" -nt "gen/$n/dispatch.c" ] && stale="$f"
  done
  if [ ! -f "gen/$n/dispatch.c" ] || [ -n "$RELIFT" ] || [ -n "$stale" ]; then
    [ -n "$stale" ] && [ -f "gen/$n/dispatch.c" ] && echo "lifting $n again: $stale changed"
    rm -rf "gen/$n"; .venv/bin/python -I tools/lift.py "$GAME/$pe" "gen/$n" $SEEDS --name "$n" --base "$base"
  fi
done
mods=$(mktemp)
{
  echo '#include <stddef.h>'; echo '#include <stdint.h>'
  echo 'typedef struct { uint32_t addr; void (*fn)(void *); } FuncEnt;'
  for m in $MODULES; do n=${m%%:*}; echo "extern const FuncEnt g_functab_$n[]; extern const size_t g_functab_${n}_len;"; done
  echo 'const struct { const char *name; const FuncEnt *tab; const size_t *len; uint32_t base; } g_lifted[] = {'
  for m in $MODULES; do n=${m%%:*}; r=${m#*:}; pe=${r%%:*}; base=${r##*:}
    echo "  {\"$(basename "$pe")\", g_functab_$n, &g_functab_${n}_len, 0x${base}u},"; done
  echo '  {0}};'
} > "$mods"
cmp -s "$mods" gen/modules.c || cp "$mods" gen/modules.c   # unchanged: left alone, so nothing recompiles
rm -f "$mods"
[ -n "$LIFT_ONLY" ] && exit 0
mkdir -p build/obj
CFLAGS="-O2 -g -w -fno-strict-aliasing -Iruntime $(pkg-config --cflags sdl2 2>/dev/null)"
ls gen/*/*.c gen/modules.c runtime/*.c | xargs -P"$(nproc)" -I{} sh -c '
  d=$(dirname {}); inc=""; [ "$d" != runtime ] && inc="-I$d"
  o=build/obj/$(echo {} | tr / _ | sed "s/\.c$/.o/")
  if [ ! -f "$o" ] || [ {} -nt "$o" ] || [ runtime/cpu.h -nt "$o" ] || [ runtime/rt.h -nt "$o" ]; then clang '"$CFLAGS"' $inc -c {} -o "$o" || exit 255; fi'
clang build/obj/*.o -o build/nfs3 -lm -lpthread $(pkg-config --libs sdl2) -lGLESv2 -lEGL
echo "built build/nfs3"
