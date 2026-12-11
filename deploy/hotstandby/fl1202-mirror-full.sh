#!/bin/bash
# 镜像全备份：8.163.117.26 整机文件（只读密钥）→ /srv/mirror-8.163.117.26
#   current/       最新完整镜像
#   snapshots/日期  每日硬链接快照（未变化的文件不占额外空间），保留 14 天 + 每周日一份保留 8 周
# 不含：/proc /sys /dev /run /tmp 等运行时目录；/var/lib/containerd（公共 Docker 镜像层，见 current/var/backups/mirror/images/all-images.txt 可重新拉取，
#       本机构建的镜像已由正式站 mirror-dumps.sh 导出到 /var/backups/mirror/images/）；/opt/fl1202（由 sync-files.sh 实时同步到本机 /opt/fl1202）
# 数据库一致性备份：正式站每天 00:40 导出到 /var/backups/mirror/db/（随镜像一起拉取）
M=/srv/mirror-8.163.117.26; LOG=/home/ougz/hotstandby/logs/mirror-full.log; D=$(date +%Y%m%d)
exec 9>/run/fl1202-mirror.lock; flock -n 9 || { echo "$(date "+%F %T") 上一次镜像仍在进行，跳过" >> $LOG; exit 0; }
START=$(date +%s)
rsync -aHAX --numeric-ids --delete --partial --bwlimit=${BW:-0} \
  -e "ssh -i /home/ougz/.ssh/fl1202_backup -o BatchMode=yes -o UserKnownHostsFile=/home/ougz/.ssh/known_hosts -o ServerAliveInterval=30" \
  --exclude=/proc/ --exclude=/sys/ --exclude=/dev/ --exclude=/run/ --exclude=/tmp/ --exclude=/var/tmp/ --exclude=/mnt/ --exclude=/media/ \
  --exclude=/lost+found/ --exclude=/swapfile --exclude=/var/lib/containerd/ --exclude=/var/lib/docker/overlay2/ --exclude=/opt/fl1202/ \
  --exclude=/var/cache/apt/ --exclude=/snap/ \
  root@8.163.117.26:./ $M/current/
RC=$?
echo "$(date "+%F %T") mirror rc=$RC 用时$(( $(date +%s)-START ))s 大小$(du -sh $M/current | cut -f1)" >> $LOG
if [ $RC -eq 0 ] || [ $RC -eq 24 ]; then
  rm -rf $M/snapshots/$D; cp -al $M/current $M/snapshots/$D
  ls -d $M/snapshots/2* | while read S; do N=$(basename $S); AGE=$(( ($(date +%s) - $(date -d $N +%s)) / 86400 ));
    if [ $AGE -gt 56 ] || { [ $AGE -gt 14 ] && [ "$(date -d $N +%u)" != 7 ]; }; then rm -rf $S; fi; done
  echo "$(date +%s) $RC" > /home/ougz/hotstandby/mirror.status
fi
exit $RC
