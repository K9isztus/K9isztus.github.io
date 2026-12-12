// Minimal static site generator: pages/*.md + posts/*.md -> dist/
// Bilingual: pages/<slug>.md (中文) and optional pages/<slug>.en.md (English).
import { readFile, writeFile, readdir, mkdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import { marked } from 'marked';

const site = {
  title: 'K9isztus',
  description: { zh: '记录与思考', en: 'Notes and thoughts' },
  author: 'K9isztus',
};

const nav = [
  { href: '/', zh: '主页', en: 'Home' },
  { href: '/posts/', zh: '文章', en: 'Posts' },
  { href: '/about/', zh: '关于', en: 'About' },
];

// Images/GIFs: lazy-load, and use the alt text as a visible caption.
marked.use({
  renderer: {
    // External links open in a new tab; internal (/..., #..., relative) stay in the page.
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const t = title ? ` title="${escapeHtml(title)}"` : '';
      const external = /^(https?:)?\/\//i.test(href);
      const attrs = external ? ' target="_blank" rel="noopener noreferrer" class="external"' : '';
      return `<a href="${escapeHtml(href)}"${t}${attrs}>${text}</a>`;
    },
    image({ href, title, text }) {
      const t = title ? ` title="${escapeHtml(title)}"` : '';
      const img = `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${t} loading="lazy" decoding="async">`;
      return text ? `<figure>${img}<figcaption>${escapeHtml(text)}</figcaption></figure>` : img;
    },
  },
});

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, 'dist');
const cssVersion = Date.now().toString(36);

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Parses a simple "key: value" front matter block delimited by ---.
function parse(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const meta = {};
  if (match) {
    for (const line of match[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return { meta, body: match ? source.slice(match[0].length) : source };
}

const icons = {
  search: '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  moon: '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="i-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  sun: '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="i-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  lang: '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>',
};

// Both language versions are rendered; CSS shows the active one.
const bi = (zh, en) => `<span class="zh">${zh}</span><span class="en">${en ?? zh}</span>`;

const clientScript = `
(function () {
  var root = document.documentElement;
  function apply() {
    var t = document.querySelector('title');
    t.textContent = t.dataset[root.dataset.lang] || t.textContent;
    root.lang = root.dataset.lang === 'en' ? 'en' : 'zh-CN';
    var ph = document.getElementById('search-input');
    if (ph) ph.placeholder = root.dataset.lang === 'en' ? 'Search…' : '搜索…';
  }
  apply();
  document.getElementById('theme-toggle').onclick = function () {
    var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    function set() {
      root.dataset.theme = next;
      localStorage.setItem('theme', next);
    }
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { set(); return; }
    // circular reveal expanding from the button
    var r = this.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    var end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    var t = document.startViewTransition(set);
    t.ready.then(function () {
      root.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + end + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 550, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
      );
    });
  };
  document.getElementById('lang-toggle').onclick = function () {
    var next = root.dataset.lang === 'en' ? 'zh' : 'en';
    root.dataset.lang = next;
    localStorage.setItem('lang', next);
    apply();
    render();
  };

  var box = document.getElementById('search');
  var input = document.getElementById('search-input');
  var results = document.getElementById('search-results');
  var index = null;
  function open() {
    box.hidden = false;
    input.focus();
    if (!index) fetch('/search-index.json').then(function (r) { return r.json(); }).then(function (d) { index = d; render(); });
  }
  function close() { box.hidden = true; }
  function render() {
    results.textContent = '';
    var q = input.value.trim().toLowerCase();
    if (!q || !index) return;
    var lang = root.dataset.lang;
    index.filter(function (e) {
      return (e.title[lang] + ' ' + e.text[lang]).toLowerCase().indexOf(q) !== -1;
    }).slice(0, 20).forEach(function (e) {
      var a = document.createElement('a');
      a.href = e.url;
      var h = document.createElement('strong');
      h.textContent = e.title[lang];
      var p = document.createElement('span');
      var text = e.text[lang];
      var i = Math.max(0, text.toLowerCase().indexOf(q) - 20);
      p.textContent = text.slice(i, i + 80);
      a.append(h, p);
      results.append(a);
    });
    if (!results.children.length) results.textContent = lang === 'en' ? 'No results' : '没有结果';
  }
  document.getElementById('search-toggle').onclick = open;
  box.onclick = function (e) { if (e.target === box) close(); };
  input.oninput = render;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
  });
})();`;

function layout({ title, content, description = site.description, current = '' }) {
  const t = { zh: title?.zh ? `${title.zh} · ${site.title}` : site.title, en: title?.en ? `${title.en} · ${site.title}` : site.title };
  const links = nav
    .map((n) => `<a href="${n.href}"${n.href === current ? ' class="active"' : ''}>${bi(n.zh, n.en)}</a>`)
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title data-zh="${escapeHtml(t.zh)}" data-en="${escapeHtml(t.en)}">${escapeHtml(t.zh)}</title>
<meta name="description" content="${escapeHtml(description.zh)}">
<script>
(function () {
  var d = document.documentElement;
  var theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  var lang = localStorage.getItem('lang') || (/^zh/i.test(navigator.language) ? 'zh' : 'en');
  d.dataset.theme = theme;
  d.dataset.lang = lang;
})();
</script>
<link rel="stylesheet" href="/style.css?v=${cssVersion}">
</head>
<body>
<header class="site-header">
  <nav class="nav">${links}</nav>
  <div class="tools">
    <button id="search-toggle" type="button" aria-label="Search" title="Search (Ctrl/⌘ K)">${icons.search}</button>
    <button id="theme-toggle" type="button" aria-label="Toggle theme" title="Light / Dark">${icons.moon}${icons.sun}</button>
    <button id="lang-toggle" type="button" aria-label="Switch language" title="中 / EN">${icons.lang}<span class="lang-label">${bi('EN', '中')}</span></button>
  </div>
</header>
<main>
${content}
</main>
<footer class="site-footer">© ${new Date().getFullYear()} ${escapeHtml(site.author)}</footer>
<div id="search" class="search" hidden>
  <div class="search-panel">
    <input id="search-input" type="search" autocomplete="off" placeholder="搜索…">
    <div id="search-results" class="search-results"></div>
  </div>
</div>
<script>${clientScript}</script>
</body>
</html>
`;
}

async function writePage(urlPath, html) {
  const dir = path.join(OUT, urlPath);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), html);
}

const stripText = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Loads pages/<slug>.md plus optional pages/<slug>.en.md.
async function loadPages() {
  const files = (await readdir(path.join(ROOT, 'pages'))).filter((f) => f.endsWith('.md'));
  const slugs = [...new Set(files.map((f) => f.replace(/(\.en)?\.md$/, '')))];
  return Promise.all(
    slugs.map(async (slug) => {
      const read = async (file) => {
        if (!files.includes(file)) return null;
        const { meta, body } = parse(await readFile(path.join(ROOT, 'pages', file), 'utf8'));
        return { title: meta.title || slug, html: marked.parse(body) };
      };
      const zh = (await read(`${slug}.md`)) || (await read(`${slug}.en.md`));
      const en = (await read(`${slug}.en.md`)) || zh;
      return { slug, zh, en };
    }),
  );
}

async function loadPosts() {
  const files = (await readdir(path.join(ROOT, 'posts'))).filter((f) => f.endsWith('.md'));
  const posts = await Promise.all(
    files.map(async (file) => {
      const { meta, body } = parse(await readFile(path.join(ROOT, 'posts', file), 'utf8'));
      return { slug: file.replace(/\.md$/, ''), meta, html: marked.parse(body) };
    }),
  );
  return posts
    .filter((p) => p.meta.draft !== 'true')
    .sort((a, b) => String(b.meta.date).localeCompare(String(a.meta.date)));
}

async function build() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await cp(path.join(ROOT, 'static'), OUT, { recursive: true });

  const searchIndex = [];
  const pages = await loadPages();
  const posts = await loadPosts();

  for (const page of pages) {
    const isHome = page.slug === 'index';
    const url = isHome ? '/' : `/${page.slug}/`;
    const body = (p) => `<article class="${isHome ? 'home' : ''}">${isHome ? '' : `\n<h1>${escapeHtml(p.title)}</h1>`}\n<div class="content">${p.html}</div>\n</article>`;
    const content =
      `<div class="zh">${body(page.zh)}</div>\n<div class="en">${body(page.en)}</div>`;
    await writePage(isHome ? '' : page.slug, layout({ title: isHome ? null : { zh: page.zh.title, en: page.en.title }, content, current: url }));
    searchIndex.push({
      url,
      title: { zh: page.zh.title, en: page.en.title },
      text: { zh: stripText(page.zh.html), en: stripText(page.en.html) },
    });
  }

  for (const post of posts) {
    const title = post.meta.title || post.slug;
    await writePage(
      `posts/${post.slug}`,
      layout({
        title: { zh: title, en: title },
        current: '/posts/',
        content: `<article>
<h1>${escapeHtml(title)}</h1>
<time class="meta" datetime="${escapeHtml(post.meta.date)}">${escapeHtml(post.meta.date)}</time>
<div class="content">${post.html}</div>
</article>`,
      }),
    );
    searchIndex.push({
      url: `/posts/${encodeURIComponent(post.slug)}/`,
      title: { zh: title, en: title },
      text: { zh: stripText(post.html), en: stripText(post.html) },
    });
  }

  const list = posts
    .map(
      (p) => `<li><time datetime="${escapeHtml(p.meta.date)}">${escapeHtml(p.meta.date)}</time>` +
        `<a href="/posts/${encodeURIComponent(p.slug)}/">${escapeHtml(p.meta.title || p.slug)}</a></li>`,
    )
    .join('\n');
  await writePage(
    'posts',
    layout({
      title: { zh: '文章', en: 'Posts' },
      current: '/posts/',
      content: `<article>\n<h1>${bi('文章', 'Posts')}</h1>\n<ul class="post-list">\n${list}\n</ul>\n</article>`,
    }),
  );

  await writeFile(path.join(OUT, 'search-index.json'), JSON.stringify(searchIndex));
  console.log(`Built ${pages.length} page(s), ${posts.length} post(s) into dist/`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
