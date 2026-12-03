#!/usr/bin/env bash
# Lists the events, across all organizations, that are neither archived nor
# frozen. Read-only. Uses the AWS credentials and region of the environment.
#
# The rules follow EventConfig.checkIfFrozenOrArchived (EntityFactory.js): an
# event is archived when `archived` is "true" or its TTL has passed, and frozen
# within the hour before its TTL.
set -euo pipefail

usage() {
  echo "Usage: $0 [tableName]   (default: DerbyMain)" >&2
  exit 2
}

[[ $# -le 1 && ${1:-} != -* ]] || usage
tableName=${1:-DerbyMain}

for tool in aws jq; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "Error: $tool is required" >&2
    exit 1
  }
done

# Every organization's events share one partition. The CLI follows all pages.
events=$(aws dynamodb query \
  --table-name "$tableName" \
  --key-condition-expression 'PK = :pk' \
  --expression-attribute-values '{":pk": {"S": "EventConfig"}}' \
  --consistent-read \
  --output json)

rows=$(jq -r --argjson now "$(date +%s)" '
  .Items
  | map({
      orgIz: (.orgIz.S // (.SK.S | split(":")[0])),
      orgId: (.orgId.S // (.SK.S | split(":")[1:] | join(":"))),
      name: (.name.S // ""),
      archived: (.archived.S // ""),
      ttl: (.TTL.N // null | if . then tonumber else null end)
    })
  | map(select(
      .archived != "true" and (.ttl == null or .ttl - $now >= 3600)
    ))
  | sort_by(.orgIz, .orgId)
  | .[]
  | [
      .orgIz,
      .orgId,
      (if .ttl then "\((.ttl - 3600 - $now) / 3600 * 10 | floor / 10)h"
       else "no TTL" end),
      (if .ttl then (.ttl - 3600 | todate) else "never" end),
      (.name | gsub("[\t\r\n]"; " "))
    ]
  | @tsv
' <<<"$events")

if [[ -z $rows ]]; then
  echo "No open events in $tableName." >&2
  exit 0
fi

printf 'ORGIZ\tORGID\tFREEZES_IN\tFREEZES_AT_UTC\tNAME\n%s\n' "$rows" |
  column -t -s $'\t'
echo "$(wc -l <<<"$rows" | tr -d ' ') open event(s) in $tableName." >&2
