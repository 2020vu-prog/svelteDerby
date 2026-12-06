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
set -euo pipefail

hours=24
prefix=svelte-derby-
maxEvents=20
all=false

usage() {
  cat >&2 <<EOF
Usage: $0 [--hours N] [--prefix PREFIX] [--max N] [--all]
  --hours N      lookback window in hours (default $hours)
  --prefix P     alarm name prefix (default $prefix)
  --max N        most log events shown per alarm (default $maxEvents)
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

# Alarm names that transitioned to ALARM in the window.
triggered=$(aws cloudwatch describe-alarm-history \
  --history-item-type StateUpdate --start-date "$startIso" --output json |
  jq -r '.AlarmHistoryItems[]
         | select(.AlarmName | startswith($p))
         | select(.HistorySummary | test("to ALARM"))
         | [.AlarmName, .Timestamp, .HistorySummary] | @tsv' --arg p "$prefix" |
  sort -k1,1 -k2,2r)

if [[ -z $triggered && $all != true ]]; then
  echo "No alarms with $prefix* entered ALARM in the last ${hours}h." >&2
  exit 0
fi

echo "Alarm transitions to ALARM since $startIso:"
if [[ -n $triggered ]]; then
  cut -f1,2 <<<"$triggered" | sed 's/^/  /'
else
  echo "  (none)"
fi
echo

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
  echo "== $name  [$namespace/$metric]"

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
  echo "  Log group: $logGroup"
  echo "  Pattern:   $pattern"

  # --max-items stops paging early; the CLI would otherwise fetch every page.
  events=$(aws logs filter-log-events \
    --log-group-name "$logGroup" \
    --start-time "$startMs" --end-time "$endMs" \
    --filter-pattern "$pattern" \
    --max-items "$maxEvents" --output json 2>&1) || {
    echo "  Could not read the log group: $events" >&2
    echo
    continue
  }

  count=$(jq '.events | length' <<<"$events")
  if [[ $count -eq 0 ]]; then
    echo "  No matching log events in the window."
  else
    echo "  First $count matching events (oldest first):"
    jq -r '.events[]
           | "  \(.timestamp / 1000 | floor | todate)  [\(.logStreamName | split("/") | last)]  \(.message | rtrimstr("\n") | gsub("\n"; " ") | .[0:400])"' <<<"$events"
  fi
  echo
done <<<"$names"
