#!/bin/bash
# 每日冷备份：从本机热备库导出数据库（保留 14 天）+ 同步正式站的发布前备份目录 backups/（限速）
H=/home/ougz/hotstandby; D=$(date +%Y%m%d)
mkdir -p $H/dumps $H/prod-backups
if docker exec fl1202-standby-pg pg_dump -U fl_app -d fl1202 -p 5434 -h 127.0.0.1 -Fc > $H/dumps/fl1202-$D.dump.part; then
  mv $H/dumps/fl1202-$D.dump.part $H/dumps/fl1202-$D.dump; chmod 600 $H/dumps/fl1202-$D.dump
  echo "$(date "+%F %T") 冷备份 fl1202-$D.dump $(du -h $H/dumps/fl1202-$D.dump | cut -f1)" >> $H/logs/cold-backup.log
else
  echo "$(date "+%F %T") 冷备份失败" >> $H/logs/cold-backup.log; rm -f $H/dumps/fl1202-$D.dump.part
fi
find $H/dumps -name "fl1202-*.dump" -mtime +14 -delete
rsync -a --partial --bwlimit=${BW:-0} -e "ssh -i /home/ougz/.ssh/fl1202_backup -o BatchMode=yes -o ServerAliveInterval=30" \
  root@8.163.117.26:opt/fl1202/backups/ $H/prod-backups/ && echo "$(date "+%F %T") 发布前备份目录已同步" >> $H/logs/cold-backup.log
