/**
 * 教师/管理员入口：在课程列表页左下角显示“教材审核”按钮（管理员的“班级管理”按钮在其下方）。
 * 学生和未登录用户不显示。2026-12-08
 */
(function () {
  'use strict';
  var TOKEN_KEY = 'cognitive_map_jwt_token';
  var USER_KEY = 'cognitive_map_auth_user';
  var ENTRY_ID = 'textbook-review-entry';

  function role() {
    try {
      if (!localStorage.getItem(TOKEN_KEY)) return null;
      var u = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      return u && u.role;
    } catch (e) { return null; }
  }
  function onCourseList() {
    var hs = document.querySelectorAll('h2');
    for (var i = 0; i < hs.length; i++) if ((hs[i].textContent || '').trim() === '课程列表') return true;
    return false;
  }
  function create(isAdmin) {
    var a = document.createElement('a');
    a.id = ENTRY_ID; a.href = '/review.html'; a.textContent = '教材审核'; a.title = '核对讲义和题目的教材出处';
    a.style.cssText = ['position:fixed', 'left:16px', 'bottom:' + (isAdmin ? '64px' : '16px'), 'z-index:40', 'padding:8px 16px',
      'border-radius:9999px', 'background:#16a34a', 'color:#fff', 'font-size:14px', 'font-weight:500', 'text-decoration:none',
      'box-shadow:0 4px 12px rgba(22,163,74,.3)'].join(';');
    return a;
  }
  function createImport(isAdmin) {
    var a = create(isAdmin);
    a.id = 'textbook-import-entry'; a.href = '/import.html'; a.textContent = '教材导入'; a.title = '上传教材 PDF 或仓库地址，自动生成课程';
    a.style.bottom = (isAdmin ? '112px' : '64px'); a.style.background = '#7c3aed'; a.style.boxShadow = '0 4px 12px rgba(124,58,237,.3)';
    return a;
  }
  function sync() {
    if (!document.body) return;
    var r = role(), e = document.getElementById(ENTRY_ID), e2 = document.getElementById('textbook-import-entry');
    var show = (r === 'teacher' || r === 'admin') && window.innerWidth >= 768 && onCourseList();
    if (show && !e) document.body.appendChild(create(r === 'admin'));
    else if (!show && e) e.parentNode.removeChild(e);
    if (show && !e2) document.body.appendChild(createImport(r === 'admin'));
    else if (!show && e2) e2.parentNode.removeChild(e2);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync); else sync();
  window.addEventListener('storage', sync); window.addEventListener('resize', sync);
  setInterval(sync, 500);
})();
