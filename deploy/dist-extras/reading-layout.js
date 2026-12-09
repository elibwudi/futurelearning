/* Original-site presentation only. Never call application actions or data APIs. */
(() => {
  'use strict';
  const media = window.matchMedia('(max-width: 767px)');
  let current = null;
  let frame = 0;
  let nextId = 0;
  const text = (element, value) => {
    if (element.textContent !== value) element.textContent = value;
  };
  const flag = (element, name, enabled) => {
    if (element.hasAttribute(name) !== enabled) element.toggleAttribute(name, enabled);
  };
  function mark(state, element, name, value = '') {
    if (!element) return;
    let attributes = state.marked.get(element);
    if (!attributes) state.marked.set(element, attributes = new Map());
    if (!attributes.has(name)) attributes.set(name, element.getAttribute(name));
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  function identify(state, element, purpose) {
    if (!element.id) mark(state, element, 'id', `reading-${purpose}-${++nextId}`);
    return element.id;
  }
  function dispose(state) {
    if (!state) return;
    state.panoramaObserver?.disconnect();
    state.graph.removeEventListener('pointerdown', state.stopFraming, true);
    state.graph.removeEventListener('wheel', state.stopFraming, true);
    state.toolbar.remove();
    for (const [element, attributes] of state.marked) {
      for (const [name, value] of attributes) {
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
      }
    }
    for (const name of ['data-reading-graph-open', 'data-reading-chat-open', 'data-reading-details-open']) {
      state.root.removeAttribute(name);
    }
  }
  function button(label, handler) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.className = 'reading-display-button';
    element.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      handler();
    });
    return element;
  }
  function render(state) {
    flag(state.root, 'data-reading-graph-open', state.graphOpen);
    flag(state.root, 'data-reading-chat-open', state.chatOpen);
    flag(state.root, 'data-reading-details-open', state.detailsOpen);
    text(state.graphButton, state.graphOpen ? '返回阅读' : '展开完整图谱');
    state.graphButton.setAttribute('aria-expanded', String(state.graphOpen));
    text(state.chatButton, state.chatOpen ? '收起提问' : '提问');
    state.chatButton.setAttribute('aria-expanded', String(state.chatOpen));
    text(state.detailsButton, state.detailsOpen ? '收起信息' : '课程信息');
    state.detailsButton.setAttribute('aria-expanded', String(state.detailsOpen));
  }
  function framePanorama(state, layoutMoved = false) {
    const svg = state.graph.querySelector('svg');
    const group = svg?.querySelector(':scope > g');
    if (!group || (!layoutMoved && state.framedSvg === svg) || !group.querySelector('circle')) return;
    const box = group.getBBox();
    if (!box.width || !box.height) return;
    const matrix = group.transform.baseVal.consolidate()?.matrix;
    const corners = [[box.x, box.y], [box.x + box.width, box.y],
      [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]];
    const points = corners.map(([x, y]) => matrix ?
      [matrix.a * x + matrix.c * y + matrix.e, matrix.b * x + matrix.d * y + matrix.f] : [x, y]);
    const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
    const padding = Math.max(60, width * 0.06, height * 0.06);
    mark(state, svg, 'viewBox', `${left - padding} ${top - padding} ${width + padding * 2} ${height + padding * 2}`);
    if (state.framedSvg !== svg) {
      state.panoramaObserver?.disconnect();
      state.framedSvg = svg;
      // Follow the original force layout until the learner first manipulates the graph.
      // Camera changes target the outer group; node layout changes target descendants.
      state.panoramaObserver = new MutationObserver(records => {
        if (records.some(record => record.target !== group)) framePanorama(state, true);
      });
      state.panoramaObserver.observe(group, {attributes: true, subtree: true, attributeFilter: ['transform']});
    }
  }
  function create(root, header, main, graph, lesson) {
    const state = {
      root, header, main, graph, lesson, marked: new Map(),
      graphOpen: false, chatOpen: false, detailsOpen: false,
      title: '', chatReadingTop: null, body: null, chat: null,
    };
    state.stopFraming = () => state.panoramaObserver?.disconnect();
    graph.addEventListener('pointerdown', state.stopFraming, {capture: true, passive: true});
    graph.addEventListener('wheel', state.stopFraming, {capture: true, passive: true});
    state.toolbar = document.createElement('nav');
    state.toolbar.className = 'reading-display-toolbar';
    state.toolbar.setAttribute('aria-label', '学习显示选项');
    state.graphButton = button('展开完整图谱', () => {
      state.graphOpen = !state.graphOpen;
      if (state.graphOpen) framePanorama(state);
      render(state);
    });
    state.graphButton.setAttribute('aria-controls', identify(state, graph, 'graph'));
    state.chatButton = button('提问', () => {
      if (!state.body || !state.chat) return;
      state.graphOpen = false;
      if (!state.chatOpen) state.chatReadingTop = state.body.scrollTop;
      state.chatOpen = !state.chatOpen;
      render(state);
      requestAnimationFrame(() => {
        if (current !== state || !state.body.isConnected) return;
        if (state.chatOpen) state.chat.scrollIntoView({block: 'end', inline: 'nearest'});
        else if (state.chatReadingTop !== null) state.body.scrollTop = state.chatReadingTop;
      });
    });
    state.detailsButton = button('课程信息', () => {
      const top = state.body?.scrollTop;
      state.detailsOpen = !state.detailsOpen;
      render(state);
      requestAnimationFrame(() => {
        if (current === state && state.body && top !== undefined) state.body.scrollTop = top;
      });
    });
    state.toolbar.append(state.graphButton, state.chatButton, state.detailsButton);
    mark(state, root, 'data-reading-layout');
    mark(state, header, 'data-reading-course-header');
    mark(state, main, 'data-reading-main');
    mark(state, graph, 'data-reading-graph');
    mark(state, lesson, 'data-reading-lesson');
    return state;
  }
  function decorate(state) {
    const {header, lesson} = state;
    if (state.framedSvg && !state.graph.contains(state.framedSvg)) {
      state.panoramaObserver?.disconnect();
      state.framedSvg = null;
    }
    for (const element of state.marked.keys()) {
      if (!state.root.contains(element)) state.marked.delete(element);
    }
    const courseTitle = header.querySelector('h1');
    mark(state, courseTitle, 'data-reading-course-title');
    const identity = courseTitle?.parentElement.children[1];
    if (identity) mark(state, identity, 'data-reading-detail');
    const progress = header.children[1];
    if (progress) {
      mark(state, progress, 'data-reading-progress');
      Array.from(progress.children).slice(1).forEach(element => mark(state, element, 'data-reading-detail'));
      const fraction = progress.firstElementChild?.children[1];
      if (fraction) mark(state, fraction, 'data-reading-detail');
    }
    const inner = Array.from(lesson.children).find(element => element.classList.contains('h-full'));
    mark(state, inner, 'data-reading-inner');
    const card = inner?.querySelector('.h-full.flex.flex-col');
    mark(state, card, 'data-reading-card');
    const nodeHeader = card && Array.from(card.children).find(element =>
      element.classList.contains('p-6') && element.classList.contains('border-b'));
    if (nodeHeader) {
      mark(state, nodeHeader, 'data-reading-node-header');
      mark(state, nodeHeader, 'data-reading-node-actions', nodeHeader.querySelector(':scope > button') ? 'yes' : 'no');
      const status = Array.from(nodeHeader.children).find(element =>
        element.tagName === 'DIV' && element.classList.contains('uppercase'));
      mark(state, status, 'data-reading-node-status');
      Array.from(nodeHeader.children).filter(element => element.tagName === 'P')
        .forEach(element => mark(state, element, 'data-reading-detail'));
      const title = nodeHeader.querySelector('h2');
      mark(state, title, 'data-reading-node-title');
      const value = title?.textContent.trim();
      if (value && state.title && value !== state.title) {
        state.graphOpen = false;
        state.chatOpen = false;
        state.chatReadingTop = null;
      }
      if (value) state.title = value;
    }
    state.body = card && Array.from(card.children).find(element => element.classList.contains('overflow-y-auto'));
    mark(state, state.body, 'data-reading-body');
    const prose = state.body?.querySelector('.prose');
    const previousChat = state.chat;
    state.chat = null;
    if (prose) {
      const siblings = Array.from(prose.parentElement.children);
      // Existing teaching text, divider, chat widget, and original quiz button stay in place.
      state.chat = siblings.find(element => element !== prose && element.tagName === 'DIV' &&
        element.classList.contains('flex-col') && element.classList.contains('overflow-hidden'));
      if (state.chat) {
        mark(state, state.chat, 'data-reading-chat');
        state.chatButton.setAttribute('aria-controls', identify(state, state.chat, 'chat'));
        siblings.filter(element => element.tagName === 'HR').forEach(element => mark(state, element, 'data-reading-chat-divider'));
      }
      mark(state, prose.parentElement, 'data-reading-document');
    }
    if (previousChat !== state.chat) {
      state.chatOpen = false;
      state.chatReadingTop = null;
    }
    if (!state.chat) state.chatButton.removeAttribute('aria-controls');
    state.chatButton.hidden = !state.chat;
    if (!state.toolbar.isConnected) state.main.insertBefore(state.toolbar, state.graph);
    if (state.graphOpen) framePanorama(state);
    render(state);
  }
  function update() {
    frame = 0;
    if (!media.matches) return;
    const header = document.querySelector('#root > .h-screen > header.h-20');
    const root = header?.parentElement;
    const main = header?.nextElementSibling;
    const graph = main && Array.from(main.children).find(element => element.classList.contains('transition-all'));
    const lesson = main && Array.from(main.children).find(element => element.classList.contains('border-l'));
    if (!root || !graph || !lesson) {
      dispose(current);
      current = null;
      return;
    }
    if (!current || current.root !== root || current.graph !== graph || current.lesson !== lesson) {
      dispose(current);
      current = create(root, header, main, graph, lesson);
    }
    decorate(current);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function start() {
    const root = document.getElementById('root');
    if (!root) return;
    const observer = new MutationObserver(schedule);
    function resize() {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (media.matches) {
        observer.observe(root, {childList: true, subtree: true, characterData: true});
        schedule();
      } else {
        dispose(current);
        current = null;
      }
    }
    if (media.addEventListener) media.addEventListener('change', resize);
    else media.addListener(resize);
    resize();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();
})();
