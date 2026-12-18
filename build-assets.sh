#!/bin/sh
# Run against a staging copy of web/. Local Flask development keeps its CDN fallback.
set -eu
npm install --no-save --ignore-scripts --no-audit --no-fund tailwindcss@3.4.17 @tailwindcss/forms@0.5.10 @tailwindcss/container-queries@0.1.1 @fontsource-variable/newsreader@5 @fontsource-variable/schibsted-grotesk@5 material-symbols@0
mkdir -p web/assets
node build-assets.cjs
printf '%s\n' '@tailwind base; @tailwind components; @tailwind utilities;' > input.css
node_modules/.bin/tailwindcss -c tailwind.config.cjs -i input.css -o web/assets/utilities.css --minify
