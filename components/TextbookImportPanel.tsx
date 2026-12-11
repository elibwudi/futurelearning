import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Github, Loader2, Upload, AlertCircle, CheckCircle2 } from 'lucide-react';

// 教材全书解析：把 PDF 或教材仓库交给服务器后台处理（/api/import/*）。
// 第一步只生成知识图谱（mode=graph），完成后交回“创建新课程”页供教师修剪，
// 再由“一键生成全课内容”依据教材生成讲义和题库。2026-12-09
const TOKEN_KEY = 'cognitive_map_jwt_token';

interface Props {
  title: string;
  onGraphReady: (courseId: string) => void;
}

interface Job {
  id: string;
  status: 'queued' | 'running' | 'graph_ready' | 'done' | 'rejected' | 'failed';
  stage?: string;
  progress?: number;
  message?: string;
  course_id?: string;
}

export async function importApi(path: string, opts: RequestInit = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(opts.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const r = await fetch('/api' + path, { ...opts, headers });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error('无权限或登录已过期，请重新登录');
  if (!r.ok) throw new Error(d.error || `请求失败（${r.status}）`);
  return d;
}

const TextbookImportPanel: React.FC<Props> = ({ title, onGraphReady }) => {
  const [source, setSource] = useState<'pdf' | 'repo'>('pdf');
  const [file, setFile] = useState<File | null>(null);
  const [repo, setRepo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const poll = async (id: string) => {
    try {
      const j: Job = await importApi(`/import/jobs/${encodeURIComponent(id)}`);
      setJob(j);
      if (j.status === 'graph_ready' && j.course_id) { onGraphReady(j.course_id); return; }
      if (j.status === 'done' && j.course_id) {
        timer.current = window.setTimeout(() => { window.location.href = `/review.html?course=${encodeURIComponent(j.course_id!)}`; }, 1500);
        return;
      }
      if (j.status === 'queued' || j.status === 'running') timer.current = window.setTimeout(() => poll(id), 3000);
    } catch (e: any) {
      setError(e.message);
      timer.current = window.setTimeout(() => poll(id), 10000);
    }
  };

  const start = async () => {
    setError('');
    try {
      setSubmitting(true);
      let d: { id: string };
      if (source === 'pdf') {
        if (!file) throw new Error('请选择教材 PDF 文件');
        const fd = new FormData();
        fd.append('file', file);
        fd.append('title', title.trim());
        fd.append('mode', 'graph');
        d = await importApi('/import/pdf', { method: 'POST', body: fd });
      } else {
        if (!repo.trim()) throw new Error('请填写教材仓库地址');
        d = await importApi('/import/repo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: repo.trim(), title: title.trim(), mode: 'graph' }),
        });
      }
      setJob({ id: d.id, status: 'queued', stage: '排队中', progress: 0 });
      poll(d.id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const busy = !!job && (job.status === 'queued' || job.status === 'running');

  return (
    <div className="flex-1 flex flex-col gap-3">
      <p className="text-xs text-slate-600 bg-emerald-50 p-3 rounded border border-emerald-100 leading-relaxed">
        第一步：服务器通读<b>整本教材</b>，识别章节和插图，构建<b>知识图谱</b>。图谱生成后进入“调整图谱”，您可以按教学对象增删、修改知识点和先修关系；
        第二步：点右上角<b>“一键生成全课内容”</b>，为每个知识点依据对应的教材原文生成讲义（含插图）和题库，每道题可追溯教材出处，完成后转到教材审核页。
        扫描版（图片型）PDF 无法提取文字，会被拒绝。
      </p>
      <div className="flex p-1 bg-slate-200 rounded-lg">
        <button
          onClick={() => setSource('pdf')}
          disabled={busy}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 ${source === 'pdf' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
        >
          <Upload size={14} /> 上传 PDF
        </button>
        <button
          onClick={() => setSource('repo')}
          disabled={busy}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 ${source === 'repo' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
        >
          <Github size={14} /> 教材仓库地址
        </button>
      </div>
      {source === 'pdf' ? (
        <div className="flex items-center gap-2">
          <input type="file" ref={fileRef} accept="application/pdf,.pdf" className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)} />
          <button onClick={() => fileRef.current?.click()} disabled={busy}
            className="text-xs px-3 py-2 bg-white border border-slate-300 text-slate-600 rounded-md hover:bg-slate-50">
            选择 PDF 文件
          </button>
          <span className="text-xs text-slate-500 truncate">{file ? file.name : '须为文字版 PDF，最大 500MB'}</span>
        </div>
      ) : (
        <input type="url" value={repo} onChange={(e) => setRepo(e.target.value)} disabled={busy}
          placeholder="https://github.com/用户名/仓库名"
          className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
      )}
      {job && (
        <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs">
          {busy && (
            <>
              <div className="flex justify-between mb-1 text-slate-600"><span>{job.stage}</span><span>{job.progress || 0}%</span></div>
              <div className="h-2 bg-slate-100 rounded overflow-hidden"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${job.progress || 0}%` }} /></div>
              {job.message && <p className="mt-2 text-slate-500">{job.message}</p>}
              <p className="mt-2 text-slate-400">解析教材和构建图谱一般需要 1–5 分钟，请稍候。</p>
            </>
          )}
          {job.status === 'done' && (
            <p className="text-emerald-700 flex items-start gap-1"><CheckCircle2 size={14} className="shrink-0 mt-0.5" />{job.message} 正在转到审核页…</p>
          )}
          {(job.status === 'rejected' || job.status === 'failed') && (
            <p className="text-red-600 flex items-start gap-1"><AlertCircle size={14} className="shrink-0 mt-0.5" />{job.message}</p>
          )}
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex-1" />
      <button onClick={start} disabled={submitting || busy}
        className="w-full py-3 rounded-lg flex items-center justify-center gap-2 font-semibold transition-all shadow-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400">
        {submitting || busy ? <Loader2 size={18} className="animate-spin" /> : <BookOpen size={18} />}
        {submitting ? ' 正在提交…' : busy ? ' 后台解析中…' : ' 解析教材，生成知识图谱'}
      </button>
      <a href="/import.html" className="text-center text-xs text-slate-500 hover:text-emerald-700">查看全部导入记录 →</a>
    </div>
  );
};

export default TextbookImportPanel;
