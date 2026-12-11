/**
 * 管理页面（教材审核、教材导入、班级管理）只在电脑端使用（2026-12-11）。
 * 手机（<768px）打开时显示“请在电脑端操作”，不做手机排版。
 */
(function () {
  'use strict';
  if (!window.matchMedia || !window.matchMedia('(max-width: 767px)').matches) return;
  var feature = document.body && document.body.getAttribute('data-feature') || document.title.split(' - ')[0] || '此功能';
  function show() {
    var box = document.createElement('div');
    box.setAttribute('data-desktop-only-notice', '');
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#f8fafc;display:flex;align-items:center;justify-content:center;padding:24px;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    box.innerHTML = '<div style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 4px 16px rgba(0,0,0,.06);padding:24px;max-width:360px;width:100%;text-align:center">' +
      '<div style="font-size:18px;font-weight:700;color:#1e293b;margin-bottom:8px">请在电脑端操作</div>' +
      '<p style="font-size:14px;color:#475569;line-height:1.7;margin:0 0 4px">“' + feature.replace(/[<>&"]/g, '') + '”需要在电脑上打开本网站使用。</p>' +
      '<p style="font-size:12px;color:#94a3b8;line-height:1.7;margin:0 0 20px">手机端用于学习：课程、知识图谱、讲义、测验和 AI 导师。课程编辑、教材审核与导入、班级和账户管理请在电脑上完成。</p>' +
      '<a href="/" style="display:block;padding:12px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none;font-size:14px">返回首页</a></div>';
    document.body.appendChild(box);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();
