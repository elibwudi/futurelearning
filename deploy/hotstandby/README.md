# 热备份：172.31.1.170（内网虚拟机）← 8.163.117.26（正式站）

2026-12-11 建立。虚拟机上随时有一套和正式站同步、只读运行的认知图谱平台；正式站故障时运行切换脚本即可接管（约 1 分钟）。
本目录是虚拟机上脚本和服务配置的副本（不含任何密钥和密码）。

## 〇、端口对照（正式站 8.163.117.26 ↔ 热备 172.31.1.170，一一对应，切换时只换 IP）

| 端口 | 服务 | 正式站后端 | 热备状态 |
|---|---|---|---|
| 15500 (https) | 认知图谱学习平台 | nginx → node 3008，PG 5433 | **热备在线**（只读，数据库流复制、文件每 10 分钟同步）；`failover.sh` 切为可写 |
| 15499 (https) | ougz AI 门户（静态站 /srv/ougz-ai-portal） | nginx 静态 | **热备在线**（每日随镜像同步） |
| 80 (http) | 跳转 https（443）+ ACME 验证 | nginx | 在线，与正式站相同 |
| 443 (https) | Dify | nginx → docker-nginx 81（另 4443、5003 插件调试） | 冷备：nginx 已监听（后端未起，返回 502）；`failover-all.sh` 从镜像拉起 |
| 8080 (https) | 实训平台 chrono-eagle | nginx → traefik 8090，api 3001，lab-postgres 5432，redis 6379 | 冷备：同上 |
| 15498 (https) | 宝塔面板 | nginx → 15501（正式站该服务目前未运行） | 冷备：nginx 已监听，不自动拉起 |
| 5002 | campus-board（/opt/campus-board/run.py） | python3 | 冷备：`failover-all.sh` 拉起 |
| 22 | SSH | sshd | 本机自身 |

- 证书：与正式站相同（Let's Encrypt，IP 证书签发给 8.163.117.26），每日随镜像同步；用 172.31.1.170 访问时浏览器会提示证书与地址不符。
- 内存：正式站全部服务约 6.2GB（Dify 约 5.9GB），本机 15GB，全部拉起可以容纳。
- 端口冲突：无。本机 18000 端口是 GPU 服务器 10.255.1.118 发起的大模型反向隧道（gemma-4-moe），与上表端口不冲突；正式站的实训平台 AI 走正式站自己的 172.18.0.1:8001（qwen），切换到本机后需把实训平台的 LLM 地址改为 172.18.0.1:18000。
- Dify 等的公共 Docker 镜像需要从镜像加速源拉取；本机 Docker 尚未配置加速源（需重启 Docker，待确认），在此之前 `failover-all.sh` 只能使用已导出的本机构建镜像。
- `failover-all.sh` 尚未演练，首次整机镜像完成后演练。

## 一、组成

| 部分 | 做法 | 位置（虚拟机） |
|---|---|---|
| 数据库 | PostgreSQL 15.13 物理流复制（与正式站同版本），经 SSH 隧道从正式站拉取，复制槽 `hotstandby_vm`；备库只读，延迟通常几秒 | Docker 容器 `fl1202-standby-pg`，监听 127.0.0.1:5434，数据 `~/hotstandby/pgdata` |
| SSH 隧道 | 本机 127.0.0.1:15433 → 正式站 127.0.0.1:5433 | `fl1202-pg-tunnel.service`（断线 10 秒重连） |
| 文件 | rsync 每 10 分钟同步 `/opt/fl1202`（代码、前端、uploads、textbook），只传变化部分，不限速；不含 pgdata、backups、server/.env | `fl1202-sync-files.timer` → `scripts/sync-files.sh`，落到 `/opt/fl1202`（与正式站同路径） |
| 平台 | 与正式站同一套程序，Node 20，3008 端口；nginx 15500 端口（与正式站相同配置和证书），`/uploads/` 直接出文件 | `fl1202-standby.service`，`/etc/nginx/sites-available/mirror-8.163.117.26`（副本见 nginx-mirror-8.163.117.26.conf） |
| 冷备份 | 每天 01:30 从备库 pg_dump 一份（保留 14 天，防误删——流复制会把误删也同步过来）；同步正式站 `backups/` 目录 | `fl1202-cold-backup.timer`，`~/hotstandby/dumps/`、`~/hotstandby/prod-backups/` |
| 监控 | 每 10 分钟记录复制状态、文件同步时间、隧道/平台/HTTP 状态 | `fl1202-monitor.timer`，`~/hotstandby/status.txt`、`logs/monitor.log` |

访问热备平台（只读）：校内 https://172.31.1.170:15500/ （与正式站端口相同）。只读期间登录、浏览、学习可看；任何保存操作会失败（备库只读）。

查看状态：`cat ~/hotstandby/status.txt`，正常为 `OK ... 复制=streaming ... http=200`。

## 一之二、整机镜像全备份（正式站上的所有系统，12-11 负责人要求）

范围：8.163.117.26 整机文件——Dify（/opt/dify，含数据卷）、实训平台 chrono-eagle、宝塔面板（/www）、nginx/systemd/证书/crontab 等全部 /etc 配置、/root、/var（含 Docker 卷与容器配置、日志）、/usr 等。
不传：/proc /sys /dev /run /tmp 等运行时目录；`/var/lib/containerd`（Docker 镜像层，19GB）——公共镜像按 `var/backups/mirror/images/all-images.txt` 清单可重新拉取，本机构建的镜像（chrono-eagle-api-server、chrono-eagle-frontend、lab-codeserver、python-lab、dify-plugin-daemon:0.6.10-local）由正式站每天导出为 tar.gz 随镜像拉取；`/opt/fl1202` 由热备单独同步。

| 部分 | 做法 |
|---|---|
| 正式站导出 | `/usr/local/sbin/mirror-dumps.sh`（cron 每天 00:40，`/etc/cron.d/mirror-dumps`）：Dify、实训平台、图谱平台三个 Postgres 的 pg_dumpall（一致性备份，保留 3 天）；Redis BGSAVE；Docker 镜像清单与本机构建镜像（按镜像 ID，未变化不重复导出），放在 `/var/backups/mirror/` |
| 虚拟机拉取 | `/usr/local/sbin/fl1202-mirror-full.sh`（root，`fl1202-mirror-full.timer` 每天 02:30）：`rsync -aHAX --numeric-ids` 到 `/srv/mirror-8.163.117.26/current/`（目录仅 root 可读） |
| 快照 | 每次成功后 `cp -al` 硬链接快照到 `snapshots/日期`，保留 14 天每日 + 8 周每周日；未变化文件不占额外空间 |

恢复思路：新机器装同版本 Ubuntu 22.04 + Docker，把 `current/` 中需要的目录拷回原位置，`docker load` 本机构建镜像、按清单拉取公共镜像，用 `var/backups/mirror/db/*.sql.gz` 恢复各数据库，再 `docker compose up`。镜像数据在虚拟机上只存放，不启动。

## 二、正式站上做的改动（12-11，均已备份，可撤销）

备份目录：`/opt/fl1202/backups/hotstandby-20261211/`（authorized_keys、pg_hba.conf、postgresql.auto.conf 改前版本）

1. `/root/.ssh/authorized_keys` 增加一把虚拟机专用密钥，限制为：只允许来自 58.62.200.0/24（学校出口）、只能只读 rsync（rrsync -ro，12-11 整机镜像后范围由 `/opt/fl1202/` 放宽为 `/`，仍为只读）、只能转发到 127.0.0.1:5433，不能开 shell。
2. 数据库新建仅复制账号 `replicator`（REPLICATION LOGIN，密码只存于虚拟机 `~/hotstandby/repl.pw` 与备库配置）；`pg_hba.conf` 增加一行只允许 172.17.0.1（经隧道）复制连接；复制槽 `hotstandby_vm`；`max_slot_wal_keep_size=10GB`（虚拟机长时间断开时最多保留 10GB WAL，防止撑满正式站磁盘）。只重新加载配置，未重启。

3. 新增 `/usr/local/sbin/mirror-dumps.sh` 与 `/etc/cron.d/mirror-dumps`（每天导出数据库与本机构建镜像到 `/var/backups/mirror/`）。

撤销方法：删除 `/etc/cron.d/mirror-dumps` 和 `/var/backups/mirror/`；删除 authorized_keys 中 `hotstandby@172.31.1.170` 一行；`SELECT pg_drop_replication_slot('hotstandby_vm'); DROP ROLE replicator;`；把 pg_hba.conf 改回备份版本后 `SELECT pg_reload_conf();`。

## 三、切换（正式站故障时）

确认正式站短时间无法恢复后，在虚拟机上运行：

```bash
sudo /home/ougz/hotstandby/scripts/failover.sh YES
```

脚本会：停止文件同步和冷备份定时任务 → 关闭隧道 → 把备库提升为可读写主库 → 重启平台。之后 https://172.31.1.170:15500/ 即为可读写的主用平台（账号密码与正式站相同；因网址不同，用户需重新登录一次）。

注意：
- 虚拟机在学校内网，切换后只有校内能访问；校外访问需学校网络中心做端口映射或改域名指向。
- 切换后数据以虚拟机为准。正式站恢复后，不要直接在正式站继续写入；应先把虚拟机数据库导回正式站（pg_dump/pg_restore，或以虚拟机为主重新建立复制），再切回。
- 切换前最多可能丢失最后几秒的数据库写入和最近 10 分钟内上传的文件。

演练（12-11）：从备库复制一份临时库并提升，提升用时 < 1 秒，提升后可写入；平台连接临时库启动正常（/api/health 200，课程列表正常）。演练环境用后已删除，未影响正在运行的备库。

## 四、首次同步与带宽

正式站出口带宽实测约 0.4MB/s（不限速时也是这个速度，瓶颈在阿里云公网出口带宽）。首次需传输：图谱平台文件约 4.4GB、整机镜像约 20GB（含本机构建镜像）、发布前备份 5.2GB，合计约 30GB，约 20 小时（12-11 中午开始，先图谱平台、后整机镜像）。完成前热备平台上部分插图、视频缺失，数据库已实时同步。之后每天增量通常几十 MB。

## 五、虚拟机上原有系统的清理（12-11 按负责人要求）

- 旧图谱平台：服务 fl1202（5 月版本）、旧数据库、旧目录 `~/fl1202` 已删除（不备份）。
- 内网实训平台 chrono-eagle：容器（lab-api-server、lab-frontend、lab-traefik、lab-postgres、lab-redis）、全部数据卷（数据库、Redis、12 个学生工作区 lab-workspace-*/codeserver-*）、lab-network 网络、相关镜像和 `~/chrono-eagle` 目录已删除，不可恢复；删除前把除 .env 外的代码与配置存档到 `~/hotstandby/archive/chrono-eagle-config-20261211.tar.gz`。8080/3001/443/28080 端口已释放。
- 未动：本机 PostgreSQL 14 服务；GPU 服务器 10.255.1.118 发起的 LLM 反向隧道（本机 18000 端口，由 118 上的 llm-tunnel.service 建立，终止于本机 sshd）。正式站的实训平台 AI 使用自己的 `172.18.0.1:8001`，不经过这台虚拟机，不受影响。
