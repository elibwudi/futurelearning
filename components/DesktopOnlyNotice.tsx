import React, { useEffect, useState } from 'react';
import { Monitor, ArrowLeft } from 'lucide-react';

// 手机端定位于学生学习（2026-12-11）：课程编辑、审核、导入、系统设置和账户管理只在电脑端操作。
// 手机上打开这些功能时显示本提示，而不是做手机排版。
export const MOBILE_QUERY = '(max-width: 767px)';

export function useIsMobile(): boolean {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches;
  const [mobile, setMobile] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const on = () => setMobile(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', on) : mq.removeListener(on));
  }, []);
  return mobile;
}

interface Props {
  feature: string;
  onBack: () => void;
}

const DesktopOnlyNotice: React.FC<Props> = ({ feature, onBack }) => (
  <div className="fixed inset-0 z-[200] bg-slate-50 flex items-center justify-center p-6" data-desktop-only-notice="">
    <div className="bg-white rounded-2xl shadow-lg border border-slate-200 p-6 max-w-sm w-full text-center">
      <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-blue-50 flex items-center justify-center">
        <Monitor size={28} className="text-blue-600" />
      </div>
      <h2 className="text-lg font-bold text-slate-800 mb-2">请在电脑端操作</h2>
      <p className="text-sm text-slate-600 leading-relaxed mb-1">“{feature}”需要在电脑上打开本网站使用。</p>
      <p className="text-xs text-slate-400 leading-relaxed mb-6">
        手机端用于学习：课程、知识图谱、讲义、测验和 AI 导师。课程编辑、教材审核与导入、系统设置和账户管理请在电脑上完成。
      </p>
      <button
        onClick={onBack}
        className="w-full py-3 bg-blue-600 text-white rounded-lg font-medium flex items-center justify-center gap-2 hover:bg-blue-700"
      >
        <ArrowLeft size={18} /> 返回
      </button>
    </div>
  </div>
);

export default DesktopOnlyNotice;
