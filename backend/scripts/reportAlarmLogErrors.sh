#!/usr/bin/env bash
# Reports the CloudWatch log events that may have triggered a backend alarm.
# Read-only. Uses the AWS credentials and region of the environment.
#
# It lists the alarms (see monitoring.tf) that went into ALARM within the
# lookback window, then prints the matching log events for each one:
#   - "...-logged-errors" alarms: events matching that alarm's log metric
#     filter, in the filter's log group.
#   - Lambda "Errors" alarms: the same error-like pattern monitoring.tf uses,
#     in /aws/lambda/<FunctionName>.
# Other alarms (iterator age, SQS) have no log source; they are only listed.
# Logs are searched in a short window ending just after each ALARM transition,
# because the alarm evaluates one-minute periods.
set -euo pipefail

hours=24
prefix=svelte-derby-
maxEvents=20
all=false
transitions=5
related=false
context=5

usage() {
  cat >&2 <<EOF
Usage: $0 [--hours N] [--prefix PREFIX] [--max N] [--all]
  --hours N      lookback window in hours (default $hours)
  --prefix P     alarm name prefix (default $prefix)
  --max N        most log events shown per alarm (default $maxEvents)
  --transitions N  newest ALARM transitions searched per alarm (default $transitions)
  --context N    minutes of logs searched before each transition (default $context)
  --related      also show the other log lines of each failing invocation
                 (same Lambda request ID), e.g. the input that was rejected
  --all          also scan alarms that did not enter ALARM in the window
EOF
  exit 2
}

isNumber() { [[ $1 =~ ^[1-9][0-9]*$ ]]; }

while [[ $# -gt 0 ]]; do
  case $1 in
    --hours) [[ $# -ge 2 ]] && isNumber "$2" || usage; hours=$2; shift 2 ;;
    --prefix) [[ $# -ge 2 ]] || usage; prefix=$2; shift 2 ;;
    --max) [[ $# -ge 2 ]] && isNumber "$2" || usage; maxEvents=$2; shift 2 ;;
    --transitions) [[ $# -ge 2 ]] && isNumber "$2" || usage; transitions=$2; shift 2 ;;
    --context) [[ $# -ge 2 ]] && isNumber "$2" || usage; context=$2; shift 2 ;;
    --related) related=true; shift ;;
    --all) all=true; shift ;;
    *) usage ;;
  esac
done

for tool in aws jq; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "Error: $tool is required" >&2
    exit 1
  }
done

# Same pattern as aws_cloudwatch_log_metric_filter.lambda_logged_errors.
lambdaErrorPattern='?ERROR ?Error ?Exception ?"Task timed out" ?"Process exited before completing request"'

nowSec=$(date +%s)
startSec=$((nowSec - hours * 3600))
startMs=$((startSec * 1000))
endMs=$((nowSec * 1000))
# GNU date uses -d @N, BSD date (macOS) uses -r N.
startIso=$(date -u -d "@$startSec" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null ||
  date -u -r "$startSec" +%Y-%m-%dT%H:%M:%SZ)

alarms=$(aws cloudwatch describe-alarms \
  --alarm-name-prefix "$prefix" --alarm-types MetricAlarm --output json)

# name, time, summary, epoch seconds; newest first within each alarm.
triggered=$(aws cloudwatch describe-alarm-history \
  --history-item-type StateUpdate --start-date "$startIso" --output json |
  jq -r --arg p "$prefix" '.AlarmHistoryItems[]
         | select(.AlarmName | startswith($p))
         | select(.HistorySummary | test("to ALARM"))
         | [.AlarmName, .Timestamp, .HistorySummary,
            (.Timestamp | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z")
             | fromdateiso8601)] | @tsv' |
  sort -t$'\t' -k1,1 -k4,4nr)

if [[ -z $triggered && $all != true ]]; then
  echo "No alarms with $prefix* entered ALARM in the last ${hours}h." >&2
  exit 0
fi

isoOf() {
  date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null ||
    date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ
}

# showRelated GROUP START_MS END_MS EVENTS_JSON: for the first few matched
# events, prints every line logged by the same Lambda invocation.
showRelated() {
  local group=$1 from=$2 to=$3 events=$4 id lines
  while IFS= read -r id; do
    [[ -n $id ]] || continue
    echo "    -- invocation $id:"
    lines=$(aws logs filter-log-events --log-group-name "$group" \
      --start-time "$from" --end-time "$to" --filter-pattern "\"$id\"" \
      --max-items 50 --output json 2>&1) || {
      echo "      Could not read the invocation: $lines" >&2
      continue
    }
    jq -r '.events[]
           | select(.message | test("^(START|END|REPORT) ") | not)
           | "      \(.timestamp / 1000 | floor | todate)  \(.message | rtrimstr("\n") | gsub("\n"; " ") | .[0:1500])"' <<<"$lines"
  done < <(jq -r '[.events[].message
                   | capture("(?<id>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})")?
                   | .id] | unique | .[0:3][]' <<<"$events")
}

# searchLogs GROUP PATTERN START_MS END_MS: prints matches, or says why none.
searchLogs() {
  local group=$1 pattern=$2 from=$3 to=$4 events count any
  events=$(aws logs filter-log-events --log-group-name "$group" \
    --start-time "$from" --end-time "$to" --filter-pattern "$pattern" \
    --max-items "$maxEvents" --output json 2>&1) || {
    echo "    Could not read the log group: $events" >&2
    return 0
  }
  count=$(jq '.events | length' <<<"$events")
  if [[ $count -gt 0 ]]; then
    jq -r '.events[]
           | "    \(.timestamp / 1000 | floor | todate)  [\(.logStreamName | split("/") | last)]  \(.message | rtrimstr("\n") | gsub("\n"; " ") | .[0:600])"' <<<"$events"
    [[ $related != true ]] || showRelated "$group" "$from" "$to" "$events"
    return 0
  fi
  # Nothing matched: show whether the group has any events in this window.
  any=$(aws logs filter-log-events --log-group-name "$group" \
    --start-time "$from" --end-time "$to" --max-items 3 --output json 2>&1) || {
    echo "    No match, and an unfiltered read failed: $any" >&2
    return 0
  }
  if [[ $(jq '.events | length' <<<"$any") -eq 0 ]]; then
    echo "    No log events at all in this window (logs expired, or a different log group/region?)."
  else
    echo "    Nothing matched the pattern, but the group has events here. Sample:"
    jq -r '.events[]
           | "      \(.timestamp / 1000 | floor | todate)  \(.message | rtrimstr("\n") | gsub("\n"; " ") | .[0:300])"' <<<"$any"
  fi
}

if [[ $all == true ]]; then
  names=$(jq -r '.MetricAlarms[].AlarmName' <<<"$alarms" | sort -u)
else
  names=$(cut -f1 <<<"$triggered" | sort -u)
fi

while IFS= read -r name; do
  [[ -n $name ]] || continue
  alarm=$(jq -c --arg n "$name" '.MetricAlarms[] | select(.AlarmName == $n)' <<<"$alarms")
  if [[ -z $alarm ]]; then
    echo "== $name (alarm no longer exists)"
    echo
    continue
  fi
  namespace=$(jq -r '.Namespace' <<<"$alarm")
  metric=$(jq -r '.MetricName' <<<"$alarm")
  rows=$(awk -F'\t' -v n="$name" '$1 == n' <<<"$triggered")
  total=0
  [[ -z $rows ]] || total=$(wc -l <<<"$rows" | tr -d ' ')
  echo "== $name  [$namespace/$metric]"
  echo "  Entered ALARM $total time(s) since $startIso"

  logGroup=
  pattern=
  if [[ $namespace == AWS/Lambda && $metric == Errors ]]; then
    fn=$(jq -r '.Dimensions[] | select(.Name == "FunctionName") | .Value' <<<"$alarm")
    logGroup=/aws/lambda/$fn
    pattern=$lambdaErrorPattern
  else
    filter=$(aws logs describe-metric-filters \
      --metric-name "$metric" --metric-namespace "$namespace" --output json |
      jq -c '.metricFilters[0] // empty')
    if [[ -n $filter ]]; then
      logGroup=$(jq -r '.logGroupName' <<<"$filter")
      pattern=$(jq -r '.filterPattern' <<<"$filter")
    fi
  fi

  if [[ -z $logGroup ]]; then
    echo "  No log source for this alarm (see its description in monitoring.tf)."
    echo
    continue
  fi
  retention=$(aws logs describe-log-groups --log-group-name-prefix "$logGroup" \
    --output json | jq -r --arg g "$logGroup" \
    '.logGroups[] | select(.logGroupName == $g) | .retentionInDays // "never expires"')
  echo "  Log group: $logGroup (retention: ${retention:-group not found})"
  echo "  Pattern:   $pattern"

  if [[ -z $rows ]]; then
    echo "  Whole window:"
    searchLogs "$logGroup" "$pattern" "$startMs" "$endMs"
  else
    [[ $total -le $transitions ]] || echo "  Showing the newest $transitions."
    while IFS=$'\t' read -r _ ts _ epoch; do
      from=$(((epoch - context * 60) * 1000))
      to=$(((epoch + 60) * 1000))
      echo "  ALARM at $(isoOf "$epoch") (searched ${context}m before to 1m after; $ts):"
      searchLogs "$logGroup" "$pattern" "$from" "$to"
    done < <(head -n "$transitions" <<<"$rows")
  fi
  echo
done <<<"$names"
