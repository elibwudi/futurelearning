# 教材驱动的课程生成（服务器路径 /opt/fl1202/textbook）

| 文件 | 作用 |
|---|---|
| prep_pdf.py | 文字版 PDF 解析：逐页文字、章节（书签或字号）、插图、页面预览；扫描版退出码 3 拒绝（需 venv 中的 PyMuPDF） |
| prep_generic.py | mkdocs 网络教材（docs/chapters/NN-xx/index.md，按 ## 小节切分）解析，含插图、Mermaid、交互动画 |
| prep_secfiles.py | mkdocs 网络教材（一节一个文件）解析 |
| import_generate.js | 构建知识图谱（graph）、逐知识点生成讲义和题库（gen）；PDF 出处标页码，网站版标小节 |
| import_worker.js | “教材导入”后台任务：下载仓库/识别结构/解析/生成/嵌入动画，更新 import_job |
| add_sims.js | 把教材交互动画嵌入对应讲义（幂等） |
| qa.js | 教材版课程质量检查 |
| web_generate.js / nlp_generate.js / tb_generate.js / extract_pdf_cloud.py / run_course.sh / courses.tsv | 12-08/09 批量生成 17 门课时使用的脚本 |
