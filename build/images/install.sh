#!/bin/sh
set -eu
root=/opt/n8n/custom
dest="$root/n8n-nodes-quasit"
mkdir -p "$root"
stage=$(mktemp -d "$root/.quasit.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cp -a /extension "$stage/package"
# Resolve the same CommonJS error classes as the n8n host, including without NODE_PATH.
ln -s /usr/local/lib/node_modules/n8n/node_modules/n8n-workflow "$stage/package/node_modules/n8n-workflow"
if [ -e "$dest" ] || [ -L "$dest" ]; then
  mv -T "$dest" "$stage/previous"
fi
if ! mv -T "$stage/package" "$dest"; then
  if [ -e "$stage/previous" ] || [ -L "$stage/previous" ]; then
    mv -T "$stage/previous" "$dest"
  fi
  exit 1
fi
