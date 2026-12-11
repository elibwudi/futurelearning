# 热备份：172.31.1.170（内网虚拟机）← 8.163.117.26（正式站）

2026-12-11 建立。虚拟机上随时有一套和正式站同步、只读运行的认知图谱平台；正式站故障时运行切换脚本即可接管（约 1 分钟）。
本目录是虚拟机上脚本和服务配置的副本（不含任何密钥和密码）。

## 一、组成

| 部分 | 做法 | 位置（虚拟机） |
|---|---|---|
| 数据库 | PostgreSQL 15.13 物理流复制（与正式站同版本），经 SSH 隧道从正式站拉取，复制槽 `hotstandby_vm`；备库只读，延迟通常几秒 | Docker 容器 `fl1202-standby-pg`，监听 127.0.0.1:5434，数据 `~/hotstandby/pgdata` |
| SSH 隧道 | 本机 127.0.0.1:15433 → 正式站 127.0.0.1:5433 | `fl1202-pg-tunnel.service`（断线 10 秒重连） |
| 文件 | rsync 每 10 分钟同步 `/opt/fl1202`（代码、前端、uploads、textbook），只传变化部分，限速 300KB/s；不含 pgdata、backups、server/.env | `fl1202-sync-files.timer` → `scripts/sync-files.sh`，落到 `/opt/fl1202`（与正式站同路径） |
| 平台 | 与正式站同一套程序，Node 20，3008 端口；nginx 80 端口转发，`/uploads/` 直接出文件 | `fl1202-standby.service`，`/etc/nginx/sites-available/fl1202` |
| 冷备份 | 每天 01:30 从备库 pg_dump 一份（保留 14 天，防误删——流复制会把误删也同步过来）；同步正式站 `backups/` 目录 | `fl1202-cold-backup.timer`，`~/hotstandby/dumps/`、`~/hotstandby/prod-backups/` |
| 监控 | 每 10 分钟记录复制状态、文件同步时间、隧道/平台/HTTP 状态 | `fl1202-monitor.timer`，`~/hotstandby/status.txt`、`logs/monitor.log` |

访问热备平台（只读）：校内 http://172.31.1.170/ 。只读期间登录、浏览、学习可看；任何保存操作会失败（备库只读）。

查看状态：`cat ~/hotstandby/status.txt`，正常为 `OK ... 复制=streaming ... http=200`。

## 二、正式站上做的改动（12-11，均已备份，可撤销）

备份目录：`/opt/fl1202/backups/hotstandby-20261211/`（authorized_keys、pg_hba.conf、postgresql.auto.conf 改前版本）

1. `/root/.ssh/authorized_keys` 增加一把虚拟机专用密钥，限制为：只允许来自 58.62.200.0/24（学校出口）、只能只读 rsync `/opt/fl1202/`（rrsync -ro）、只能转发到 127.0.0.1:5433，不能开 shell。
2. 数据库新建仅复制账号 `replicator`（REPLICATION LOGIN，密码只存于虚拟机 `~/hotstandby/repl.pw` 与备库配置）；`pg_hba.conf` 增加一行只允许 172.17.0.1（经隧道）复制连接；复制槽 `hotstandby_vm`；`max_slot_wal_keep_size=10GB`（虚拟机长时间断开时最多保留 10GB WAL，防止撑满正式站磁盘）。只重新加载配置，未重启。

撤销方法：删除 authorized_keys 中 `hotstandby@172.31.1.170` 一行；`SELECT pg_drop_replication_slot('hotstandby_vm'); DROP ROLE replicator;`；把 pg_hba.conf 改回备份版本后 `SELECT pg_reload_conf();`。

## 三、切换（正式站故障时）

确认正式站短时间无法恢复后，在虚拟机上运行：

```bash
sudo /home/ougz/hotstandby/scripts/failover.sh YES
```

脚本会：停止文件同步和冷备份定时任务 → 关闭隧道 → 把备库提升为可读写主库 → 重启平台。之后 http://172.31.1.170/ 即为可读写的主用平台（账号密码与正式站相同；因网址不同，用户需重新登录一次）。

注意：
- 虚拟机在学校内网，切换后只有校内能访问；校外访问需学校网络中心做端口映射或改域名指向。
- 切换后数据以虚拟机为准。正式站恢复后，不要直接在正式站继续写入；应先把虚拟机数据库导回正式站（pg_dump/pg_restore，或以虚拟机为主重新建立复制），再切回。
- 切换前最多可能丢失最后几秒的数据库写入和最近 10 分钟内上传的文件。

演练（12-11）：从备库复制一份临时库并提升，提升用时 < 1 秒，提升后可写入；平台连接临时库启动正常（/api/health 200，课程列表正常）。演练环境用后已删除，未影响正在运行的备库。

## 四、首次同步与带宽

正式站出口带宽实测约 0.4–0.6MB/s。首次全量约 4.6GB，按 300KB/s 限速需 4–5 小时（12-11 中午开始）。完成前 uploads 中部分图片、视频在热备平台上会缺失，数据库已实时同步。之后每次增量通常几十秒。

## 五、虚拟机上的旧平台

12-11 按负责人要求删除：旧服务 fl1202（5 月版本）、旧数据库、旧目录 `~/fl1202`（不备份）。本机 PostgreSQL 14 服务和 Python 实训平台（chrono-eagle）未动。
