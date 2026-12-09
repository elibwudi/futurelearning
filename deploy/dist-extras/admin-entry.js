/**
 * 管理员入口：管理员登录后，在课程列表页左下角显示“班级管理”按钮，点击进入班级管理页面。
 * 非管理员或未登录时不显示；登录、退出后自动出现或消失。
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'cognitive_map_jwt_token';
  var USER_KEY = 'cognitive_map_auth_user';
  var ENTRY_ID = 'class-admin-entry';
  var CHECK_INTERVAL = 500;

  function isAdmin() {
    try {
      if (!localStorage.getItem(TOKEN_KEY)) return false;
      var user = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      return !!(user && user.role === 'admin');
    } catch (e) {
      return false;
    }
  }

  function createEntry() {
    var link = document.createElement('a');
    link.id = ENTRY_ID;
    link.href = '/classadmin.html';
    link.textContent = '班级管理';
    link.title = '进入班级管理页面';
    link.style.cssText = [
      'position:fixed',
      'left:16px',
      'bottom:16px',
      'z-index:40',
      'padding:8px 16px',
      'border-radius:9999px',
      'background:#2563eb',
      'color:#fff',
      'font-size:14px',
      'font-weight:500',
      'text-decoration:none',
      'box-shadow:0 4px 12px rgba(37,99,235,.3)'
    ].join(';');
    return link;
  }

  // 只在课程列表页显示入口，避免在创建课程、学习等页面遮挡其他按钮
  function onCourseList() {
    var headings = document.querySelectorAll('h2');
    for (var i = 0; i < headings.length; i++) {
      if ((headings[i].textContent || '').trim() === '课程列表') return true;
    }
    return false;
  }

  function sync() {
    if (!document.body) return;
    var entry = document.getElementById(ENTRY_ID);
    // 窄屏下不显示入口，班级管理在电脑上操作
    var show = isAdmin() && window.innerWidth >= 768 && onCourseList();
    if (show && !entry) {
      document.body.appendChild(createEntry());
    } else if (!show && entry) {
      entry.parentNode.removeChild(entry);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sync);
  } else {
    sync();
  }
  window.addEventListener('storage', sync);
  window.addEventListener('resize', sync);
  setInterval(sync, CHECK_INTERVAL);
})();
