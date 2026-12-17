#!/usr/bin/env bash
# Builds the public copy of the repository from HEAD, without history.
#   scripts/export-public.sh <empty target directory>
# The nine original specifications stay private: their condensed versions from
# docs/architecture/public-spec/ take their place, so the tests that read them still run.
set -euo pipefail

target="${1:?usage: scripts/export-public.sh <empty target directory>}"
if [ -e "$target" ] && [ -n "$(ls -A "$target")" ]; then
  echo "The target must not exist or must be empty: $target" >&2
  exit 1
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Commit your changes first: the export is built from HEAD." >&2
  exit 1
fi

mkdir -p "$target"
git archive --format=tar HEAD | tar -x -C "$target"
cd "$target"

# Private material: original specifications, the original kit prompts and its README.
rm -f docs/architecture/source/ENT-*.md
rm -rf prompts docs/KIT_README.es.md
cp docs/architecture/public-spec/ENT-*.md docs/architecture/source/
rm -rf docs/architecture/public-spec
cat > docs/architecture/source/README.md <<'EOF'
# Especificaciones (versiones condensadas)

Los nueve documentos ENT-001 a ENT-009 son las fuentes normativas del proyecto. Esta carpeta publica una versión condensada de cada uno: conserva decisiones, invariantes, reglas y criterios de aceptación. Los originales se mantienen privados, así que las sumas de `SOURCE_CHECKSUMS.md` corresponden a ellos y no a estas versiones.
EOF

# Nothing that looks like a credential, a session cookie or a local user path.
if grep -rInE --exclude=export-public.sh 'ghp_[A-Za-z0-9]{20,}|github_pat_|sk-ant-|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|session_token=[A-Za-z0-9]|C:\\Users\\[^%]|/c/Users/' . ; then
  echo "Possible secret or local path found: export stopped." >&2
  exit 1
fi
if find . -name '.env*' ! -name '.env.example' | grep -q .; then
  echo "Environment file found: export stopped." >&2
  exit 1
fi
echo "Public copy ready in $target"
