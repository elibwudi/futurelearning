#!/bin/bash
# 热备：从正式站同步 /opt/fl1202 文件（只读密钥，rrsync 限定 /opt/fl1202）。不含数据库目录、发布前备份、.env
set -o pipefail
BW=${BW:-0}
LOCK=/home/ougz/hotstandby/sync-files.lock
exec 9>$LOCK; flock -n 9 || { echo "$(date "+%F %T") 上一次同步仍在进行，跳过"; exit 0; }
START=$(date +%s)
rsync -a --delete --partial --bwlimit=$BW \
  -e "ssh -i /home/ougz/.ssh/fl1202_backup -o BatchMode=yes -o ServerAliveInterval=30" \
  --exclude=/pgdata/ --exclude=/backups/ --exclude=/server/.env --exclude=/textbook/imports/*/tmp/ \
  root@8.163.117.26:opt/fl1202/ /opt/fl1202/
RC=$?
echo "$(date "+%F %T") sync-files rc=$RC 用时$(( $(date +%s)-START ))s" | tee -a /home/ougz/hotstandby/logs/sync-files.log
echo "$(date +%s) $RC" > /home/ougz/hotstandby/files-sync.status
exit $RC
