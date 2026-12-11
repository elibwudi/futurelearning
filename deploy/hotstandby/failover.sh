#!/bin/bash
# 正式站故障时，把本机热备切换为可读写的主用平台。仅在确认正式站无法恢复时运行！
# 用法：sudo /home/ougz/hotstandby/scripts/failover.sh YES
[ "$1" = "YES" ] || { echo "确认后运行：$0 YES   （会停止同步并把备库提升为主库，不可自动回退）"; exit 1; }
set -x
systemctl stop fl1202-sync-files.timer fl1202-cold-backup.timer
pkill -f "rsync -a --delete" || true
systemctl stop fl1202-pg-tunnel; systemctl disable fl1202-pg-tunnel
docker exec -u postgres fl1202-standby-pg pg_ctl promote -D /var/lib/postgresql/data
sleep 3
docker exec fl1202-standby-pg psql -U fl_app -d fl1202 -p 5434 -h 127.0.0.1 -tAc "select pg_is_in_recovery()"
systemctl restart fl1202-standby
sleep 3; curl -sk https://127.0.0.1:15500/api/health; echo
echo "$(date "+%F %T") 已切换为主用（FAILOVER）" >> /home/ougz/hotstandby/logs/monitor.log
echo "已切换。访问 https://172.31.1.170:15500/ 。正式站恢复后，需要以本机数据为准重新同步回去，不要直接再开正式站写入。"
