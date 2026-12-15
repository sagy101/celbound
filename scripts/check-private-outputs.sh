#!/usr/bin/env bash
# Exercise the real Git and Docker ignore rules with disposable placeholders only.
set -euo pipefail
# Check the files that survived Git staging and checkout.
sha256sum --check --quiet SHA256SUMS
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/source/nested"
cp .gitignore .dockerignore "$scratch/source/"
cd "$scratch/source"
# A developer's global *.csv or *.txt exclusions must not mask a missing rule.
git init --quiet --template=
git config --local core.excludesFile /dev/null
printf 'FROM scratch\nCOPY . /\n' >Dockerfile
touch nested/public.txt
files=(owner-0123456789abcdef.txt shows.csv episodes.csv reconciliation.json)
for file in "${files[@]}"; do
  touch "$file" "nested/$file"
done
timeout 45 docker build --network=none --output "type=local,dest=$scratch/build" .
test -f "$scratch/build/nested/public.txt"
test "$(git ls-files --others --exclude-standard nested/public.txt)" = nested/public.txt
failed=0
for file in "${files[@]}"; do
  for path in "$file" "nested/$file"; do
    if ! git check-ignore -q -- "$path"; then
      echo "Git includes $path" >&2
      failed=1
    fi
    if [[ -e "$scratch/build/$path" ]]; then
      echo "Docker includes $path" >&2
      failed=1
    fi
  done
done
exit "$failed"
