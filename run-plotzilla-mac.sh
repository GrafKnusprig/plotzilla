#!/bin/sh

cd -- "$(dirname -- "$0")" || exit 1

if ! command -v npm >/dev/null 2>&1; then
    printf '%s\n' 'npm was not found. Install Node.js 24 LTS and try again.' >&2
    exit 1
fi

if [ ! -x node_modules/.bin/vite ]; then
    npm ci || exit 1
fi

exec npm run dev -- --open
