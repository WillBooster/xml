#!/usr/bin/env bash
# Downloads the W3C XML Conformance Test Suite. The terms of some of its collections forbid redistribution in another
# form, so it must not be committed here.
set -euo pipefail

cd "$(dirname "$0")/../fixtures"
archive="$(mktemp)"
trap 'rm -f "$archive"' EXIT
curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$archive" \
  https://www.w3.org/XML/Test/xmlts20130923.tar.gz
echo "9b61db9f5dbffa545f4b8d78422167083a8568c59bd1129f94138f936cf6fc1f  $archive" | shasum -a 256 --check --quiet
rm -rf xmlconf
tar -xzf "$archive"
