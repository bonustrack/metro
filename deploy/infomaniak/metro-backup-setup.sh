#!/usr/bin/env bash
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run it with sudo." >&2; exit 1; }
conf=/etc/metro-backup

read -r -p "Swiss Backup endpoint (https://s3.swiss-backupNN.infomaniak.com): " endpoint
endpoint=${endpoint%/}
[[ $endpoint == https://* ]] || endpoint="https://$endpoint"
[[ $endpoint =~ ^https://s3\.swiss-backup[0-9]{2}\.infomaniak\.com$ ]] || { echo "That is not a Swiss Backup S3 endpoint, nothing changed." >&2; exit 1; }
IFS= read -r -s -p "Access key: " access
echo
IFS= read -r -s -p "Secret key: " secret
echo
for key in "$access" "$secret"; do
  [[ $key =~ ^[A-Za-z0-9+/=_-]{16,}$ ]] || { echo "A key is too short or has an unexpected character, nothing changed." >&2; exit 1; }
done
IFS= read -r -s -p "Backup password (keep it in your password manager): " pw
echo
IFS= read -r -s -p "The same password again: " again
echo
[ "$pw" = "$again" ] || { echo "The two passwords differ, nothing changed." >&2; exit 1; }
[ ${#pw} -ge 20 ] || { echo "Use at least 20 characters, nothing changed." >&2; exit 1; }
[[ ! $pw =~ [[:space:]] ]] || { echo "Use a password without spaces, nothing changed." >&2; exit 1; }
unset again

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s' "$pw" >"$work/password"
unset pw
cat >"$work/env" <<EOF
RESTIC_REPOSITORY=s3:$endpoint/default/metro-geneva
RESTIC_PASSWORD_FILE=$conf/password
AWS_ACCESS_KEY_ID=$access
AWS_SECRET_ACCESS_KEY=$secret
EOF
try() {
  RESTIC_REPOSITORY="s3:$endpoint/default/metro-geneva" RESTIC_PASSWORD_FILE="$work/password" \
    AWS_ACCESS_KEY_ID="$access" AWS_SECRET_ACCESS_KEY="$secret" restic "$@"
}

if try cat config >/dev/null 2>&1; then
  echo "The repository is already there and opens with this password."
else
  try init || { echo "restic refused (see above), nothing changed." >&2; exit 1; }
  try cat config >/dev/null
fi
unset secret

install -d -m 700 "$conf"
mv "$work/password" "$work/env" "$conf/"
systemctl enable --now metro-backup.timer
systemctl start --no-block metro-backup.service
echo "Done: the first backup runs now. Follow it with: journalctl -u metro-backup -f"
