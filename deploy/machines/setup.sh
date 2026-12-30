#!/bin/bash
# sudo bash setup.sh: puts this machine's jobs in place and tries each one. Safe to run again.
# niflheim: disk check, updates report. core-01: the same, the monthly practice restore, and one time only the
# node-exporter flag that shows the reports to the hub and Woodpecker switched off.
# If a step fails, what it replaced is put back.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
cd "$(dirname "$0")"
machine=$(hostname)
say() { printf '\n== %s\n' "$*"; }
undo=()
trap 'code=$?; [ $code = 0 ] || { echo; echo "STOPPED. Putting back what was changed."; for u in "${undo[@]}"; do eval "$u"; done; }; exit $code' EXIT
# keep FILE: one rollback copy, removed at the end when everything worked.
kept=()
keep() { if [ -e "$1" ]; then cp -p "$1" "$1.rollback"; undo+=("mv '$1.rollback' '$1'"); kept+=("$1.rollback"); else undo+=("rm -f '$1'"); fi; }
put() { keep "$2"; install -m "$3" "$1" "$2"; }

say "Reports folder and jobs"
install -d -m 755 /var/lib/mesh-report
put mesh-job-ok /usr/local/sbin/mesh-job-ok 755
put mesh-updates-report /usr/local/sbin/mesh-updates-report 755

if [ "$machine" = core-01 ]; then
  disk=/usr/local/sbin/smart-report hour=8
  if ! command -v smartctl >/dev/null; then
    say "Installing smartmontools (reads the disk's own health data)"
    # Its own background service isn't needed: the daily job asks the disk itself.
    ln -sf /dev/null /etc/systemd/system/smartmontools.service
    ln -sf /dev/null /etc/systemd/system/smartd.service
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends smartmontools >/dev/null
  fi
else
  disk=/usr/local/bin/smart-report hour=6 # UTC there: 08:15 in Israel in winter
fi
put smart-report "$disk" 755

cat > cron.tmp <<CRON
# Each job tells the hub when it went well; the hub's Automations screen says when one is late.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 $hour * * * root smart-report >> /var/log/smart-report.log 2>&1 && mesh-job-ok "Disk check" 86400
20 $hour * * * root mesh-updates-report >/dev/null 2>&1 && mesh-job-ok "Update check" 86400
@reboot root sleep 60; mesh-updates-report >/dev/null 2>&1
CRON
if [ "$machine" = core-01 ]; then
  echo '0 5 1 * * root nice ionice -c3 practice-restore >> /var/log/practice-restore.log 2>&1 && mesh-job-ok "Practice restore" 2678400' >> cron.tmp
  put practice-restore /usr/local/sbin/practice-restore 755
fi
put cron.tmp /etc/cron.d/mesh-jobs 644
rm cron.tmp
if [ -e /etc/cron.d/smart-report ]; then keep /etc/cron.d/smart-report; rm /etc/cron.d/smart-report; fi # now in mesh-jobs

say "Disk check"
"$disk"
mesh-job-ok "Disk check" 86400
say "Update check"
if mesh-updates-report; then mesh-job-ok "Update check" 86400; else echo "(Not every package list could be refreshed; it tries again tomorrow.)"; fi
cat /var/lib/mesh-report/updates.prom

if [ "$machine" = core-01 ]; then
  main=/root/system/services/docker-compose.yml
  compose() { docker compose -f "$main" --project-directory "$(dirname "$main")" "$@"; }
  flag='command: ["--path.rootfs=/host"]'
  if [ "$(grep -cF "$flag" "$main")" = 1 ]; then
    say "node-exporter shows the reports folder"
    keep "$main"
    sed -i 's|command: \["--path.rootfs=/host"\]|command: ["--path.rootfs=/host", "--collector.textfile.directory=/host/var/lib/mesh-report"]|' "$main"
    compose config -q
    undo+=("compose up -d --no-deps node-exporter")
    compose up -d --no-deps node-exporter
  fi
  grep -q 'textfile.directory=/host/var/lib/mesh-report' "$main" || { echo "node-exporter's command line isn't the one expected in $main"; exit 1; }
  if [ -n "$(docker ps -aq --filter name=woodpecker)" ]; then
    say "Woodpecker off (its data stays in /mesh/data/woodpecker)"
    [ -e "$main.rollback" ] || keep "$main"
    sed -i -E 's|^(  woodpecker-(server\|agent):)$|\1\n    profiles: ["off"] # to use it again: docker compose --profile off up -d woodpecker-server woodpecker-agent|' "$main"
    compose config -q
    [ "$(compose config --services | grep -c woodpecker)" = 0 ]
    compose --profile off rm -sf woodpecker-server woodpecker-agent
  fi
fi

for i in $(seq 1 20); do
  grep -q '^mesh_updates_waiting' <(curl -sf "http://$([ "$machine" = core-01 ] && echo 172.19.0.30 || echo 100.100.101.100):9100/metrics") && break
  [ "$i" = 20 ] && { echo "node-exporter doesn't show the reports yet"; exit 1; }
  sleep 1
done
say "node-exporter shows the reports"
if [ -e /etc/cron.d/mesh-updates ]; then
  say "The separate Sunday updates email is off: \"Your week\" has it now"
  rm -f /etc/cron.d/mesh-updates /usr/local/sbin/mesh-updates.sh # a copy stays in mesh-backups' history
fi
undo=()
rm -f "${kept[@]}"

if [ "$machine" = core-01 ]; then
  say "First practice restore, about 5 to 10 minutes. Leave this open."
  nice ionice -c3 practice-restore | tee -a /var/log/practice-restore.log
  mesh-job-ok "Practice restore" 2678400
fi
say "ALL DONE on $machine"
