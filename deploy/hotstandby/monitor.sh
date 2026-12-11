#!/bin/bash
# 每 10 分钟记录一次热备状态：数据库复制延迟、文件同步时间、各服务状态
H=/home/ougz/hotstandby
REC=$(docker exec fl1202-standby-pg psql -U fl_app -d fl1202 -p 5434 -h 127.0.0.1 -tAc "select pg_is_in_recovery(), coalesce((select status from pg_stat_wal_receiver),'none'), coalesce(extract(epoch from now()-pg_last_xact_replay_timestamp())::int,-1)" 2>/dev/null | tr "|" " ")
read INREC RECV LAG <<< "$REC"
FS=$(cat $H/files-sync.status 2>/dev/null); FT=${FS%% *}; FRC=${FS##* }; FAGE=$(( $(date +%s) - ${FT:-0} ))
APP=$(systemctl is-active fl1202-standby); TUN=$(systemctl is-active fl1202-pg-tunnel)
HTTP=$(curl -sk -o /dev/null -w "%{http_code}" https://127.0.0.1:15500/api/health)
LVL=OK
[ "$RECV" != "streaming" ] && LVL=WARN
[ "$FAGE" -gt 3600 ] && LVL=WARN
[ "$HTTP" != "200" ] && LVL=WARN
LINE="$(date "+%F %T") $LVL 备库只读=$INREC 复制=$RECV 最后事务距今=${LAG}s(无写入时会变大) 文件同步距今=${FAGE}s rc=$FRC 隧道=$TUN 平台=$APP http=$HTTP"
echo "$LINE" >> $H/logs/monitor.log; echo "$LINE" > $H/status.txt; echo "$LINE"
