#!/usr/bin/env bash
set -eu
mkdir -p .aegis/testnet
# One publisher and one reputation writer operate on a given topic at a time.
case "${1:-}" in
  watch|audit|reputation) exec flock -n -E 75 .aegis/testnet/topic.lock npx --no-install tsx --env-file-if-exists=.env scripts/cli.ts "$@" ;;
  init|register) exec flock -n -E 75 .aegis/testnet/setup.lock npx --no-install tsx --env-file-if-exists=.env scripts/cli.ts "$@" ;;
  *) exec npx --no-install tsx --env-file-if-exists=.env scripts/cli.ts "$@" ;;
esac
