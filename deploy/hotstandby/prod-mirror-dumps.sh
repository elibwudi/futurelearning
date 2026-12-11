#!/bin/bash
# 镜像全备份辅助（2026-12-11）：每天导出各数据库一致性备份、保存本机构建的 Docker 镜像，供内网 172.31.1.170 拉取
O=/var/backups/mirror; D=$(date +%Y%m%d); mkdir -p $O/db $O/images; chmod 700 $O
log(){ echo "$(date "+%F %T") $*" >> $O/mirror-dumps.log; }
docker exec docker-db_postgres-1 pg_dumpall -U postgres | gzip > $O/db/dify-postgres-$D.sql.gz.part && mv $O/db/dify-postgres-$D.sql.gz.part $O/db/dify-postgres-$D.sql.gz && log "dify ok" || log "dify FAIL"
docker exec lab-postgres sh -c "pg_dumpall -U \$POSTGRES_USER" | gzip > $O/db/lab-postgres-$D.sql.gz.part && mv $O/db/lab-postgres-$D.sql.gz.part $O/db/lab-postgres-$D.sql.gz && log "lab ok" || log "lab FAIL"
docker exec fl1202-postgres pg_dumpall -U fl_app | gzip > $O/db/fl1202-postgres-$D.sql.gz.part && mv $O/db/fl1202-postgres-$D.sql.gz.part $O/db/fl1202-postgres-$D.sql.gz && log "fl1202 ok" || log "fl1202 FAIL"
docker exec docker-redis-1 redis-cli BGSAVE >/dev/null 2>&1; docker exec lab-redis redis-cli BGSAVE >/dev/null 2>&1
find $O/db -name "*.sql.gz" -mtime +3 -delete
docker images --format "{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}" > $O/images/all-images.txt
docker ps -a --format "{{.Names}} {{.Image}} {{.Status}}" > $O/images/containers.txt
# 本机构建、无法从公共仓库拉取的镜像：按镜像 ID 保存，未变化不重复导出
for IMG in chrono-eagle-api-server:latest chrono-eagle-frontend:latest lab-codeserver:latest python-lab:latest langgenius/dify-plugin-daemon:0.6.10-local; do
  ID=$(docker image inspect -f "{{.Id}}" $IMG 2>/dev/null | cut -c8-19) || continue; [ -z "$ID" ] && continue
  F=$O/images/$(echo $IMG | tr "/:" "__")-$ID.tar.gz
  if [ ! -f $F ]; then docker save $IMG | gzip > $F.part && mv $F.part $F && log "image $IMG saved" ; ls $O/images/$(echo $IMG | tr "/:" "__")-*.tar.gz | grep -v $ID | xargs -r rm -f; fi
done
log "done"
