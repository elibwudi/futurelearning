#!/bin/bash
# 正式站整机故障时，在 172.31.1.170 上按正式站端口一一对应拉起其余系统（图谱平台另由 failover.sh 切换）。
# 数据来源：/srv/mirror-8.163.117.26/current（每日镜像）。会把镜像复制到本机原路径后启动，不改动镜像本身。
# 用法：sudo /home/ougz/hotstandby/scripts/failover-all.sh YES        （状态：尚未演练，首次镜像完成后演练）
[ "$1" = "YES" ] || { echo "确认后运行：$0 YES"; exit 1; }
set -x
M=/srv/mirror-8.163.117.26/current
IMG=$M/var/backups/mirror/images; DB=$M/var/backups/mirror/db
LAST(){ ls -t $DB/$1-*.sql.gz 2>/dev/null | head -1; }
# 1) 本机构建镜像
for f in $IMG/*.tar.gz; do docker load -i "$f"; done
# 2) 门户 15499、证书已在线；宝塔面板 15498（正式站 15501 当前未运行）不自动拉起
# 3) 实训平台（8080 → traefik 8090，3001 api）
rsync -a $M/opt/chrono-eagle/ /opt/chrono-eagle/
for v in $(ls $M/var/lib/docker/volumes | grep -E "^(lab-|codeserver-)"); do
  docker volume create $v >/dev/null; rsync -a $M/var/lib/docker/volumes/$v/_data/ /var/lib/docker/volumes/$v/_data/; done
cd /opt/chrono-eagle && docker compose up -d lab-postgres 2>/dev/null || docker compose up -d postgres
sleep 10; F=$(LAST lab-postgres); [ -n "$F" ] && gunzip -c $F | docker exec -i lab-postgres sh -c 'psql -U $POSTGRES_USER -d postgres' >/dev/null
docker compose up -d
# 4) Dify（443 → 81，4443，5003）：数据库用一致性导出恢复，其余数据卷直接用镜像
rsync -a --exclude=/docker/volumes/db/ $M/opt/dify/ /opt/dify/
cd /opt/dify/docker && docker compose up -d db_postgres 2>/dev/null || docker compose up -d db
sleep 15; F=$(LAST dify-postgres); [ -n "$F" ] && gunzip -c $F | docker exec -i docker-db_postgres-1 psql -U postgres -d postgres >/dev/null
docker compose up -d
# 5) campus-board（5002）
[ -d $M/opt/campus-board ] && rsync -a $M/opt/campus-board/ /opt/campus-board/ && (cd /opt/campus-board && nohup python3 run.py > /var/log/campus-board.log 2>&1 &)
sleep 20; for p in 443 8080 15499 15500; do echo "$p $(curl -sk -o /dev/null -w %{http_code} https://127.0.0.1:$p/)"; done
echo "注意：实训平台 AI 在正式站走 172.18.0.1:8001（GPU 反向隧道到正式站）；本机只有 18000 端口的 GPU 隧道，需在实训平台 .env 中把 LLM_BASE_URL 改为 http://172.18.0.1:18000/v1 并确认模型名。"
