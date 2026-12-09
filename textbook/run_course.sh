#!/bin/bash
# 单门课程：仓库 -> 教材版隐藏课程（讲义+插图+题库+交互动画）
# 用法: run_course.sh <repo> <课程名>
set -u
REPO="$1"; TITLE="$2"
T=/opt/fl1202/textbook; W=$T/work/$REPO; UP=/opt/fl1202/server/public/uploads/textbook
SITE="https://mingzifu9.github.io/$REPO/"
export NODE_PATH=/opt/fl1202/server/node_modules
LOG=$T/logs/$REPO.log; mkdir -p $T/logs
exec >>"$LOG" 2>&1
echo "==== $(date -Is) start $REPO $TITLE"
if [ -f "$W/course_id" ]; then CID=$(cat $W/course_id); TOK=$(cat $W/sec_tok); echo "resume $CID"; else
  rm -rf "$W"; python3 $T/prep_generic.py $T/repos/$REPO $W "$SITE" || { echo FAIL prep; exit 1; }
  CID=c$(date +%s%3N)$((RANDOM % 10)); TOK=$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')
  mkdir -p $UP/$CID; cp $W/fig/* $UP/$CID/ 2>/dev/null; cp $W/sections.json $UP/$CID/sections-$TOK.json
  [ -d $T/repos/$REPO/docs/sims ] && (cd $T/repos/$REPO/docs && tar cf - --exclude='*.md' sims | tar xf - -C $UP/$CID)
  cd /opt/fl1202/server
  SITE="$SITE" COURSE_TITLE="$TITLE" node $T/web_generate.js $CID $W c1764488744451 $TOK graph || { echo FAIL graph; exit 1; }
  echo $CID > $W/course_id; echo $TOK > $W/sec_tok
fi
cd /opt/fl1202/server
SITE="$SITE" COURSE_TITLE="$TITLE" node $T/web_generate.js $CID $W c1764488744451 $TOK gen
cp $W/report-$CID.json $W/report-main.json
FAILED=$(python3 -c "import json;print(' '.join(x['id'] for x in json.load(open('$W/report-main.json')) if x.get('error')))")
if [ -n "$FAILED" ]; then echo "retry: $FAILED"; SITE="$SITE" COURSE_TITLE="$TITLE" node $T/web_generate.js $CID $W c1764488744451 $TOK gen $FAILED; cp $W/report-$CID.json $W/report-retry.json; fi
[ -s $W/sims.json ] && node $T/add_sims.js $CID $W/sims.json
echo "==== $(date -Is) end $REPO $CID"
