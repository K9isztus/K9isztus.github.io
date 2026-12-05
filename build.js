// Minimal static site generator: posts/*.md + pages/*.md -> dist/
import { readFile, writeFile, readdir, mkdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import { marked } from 'marked';

const site = {
  title: 'K9',
  description: '记录与思考',
  author: 'K9',
  lang: 'zh-CN',
};

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, 'dist');

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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

function layout({ title, content, description = site.description }) {
  const fullTitle = title ? `${escapeHtml(title)} · ${escapeHtml(site.title)}` : escapeHtml(site.title);
  return `<!doctype html>
<html lang="${site.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fullTitle}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="site-header">
  <a class="site-title" href="/">${escapeHtml(site.title)}</a>
  <nav><a href="/">文章</a><a href="/about/">关于</a></nav>
</header>
<main>
${content}
</main>
<footer class="site-footer">© ${new Date().getFullYear()} ${escapeHtml(site.author)}</footer>
</body>
</html>
`;
}

async function writePage(urlPath, html) {
  const dir = path.join(OUT, urlPath);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), html);
}

async function loadMarkdown(dir) {
  const files = (await readdir(path.join(ROOT, dir))).filter((f) => f.endsWith('.md'));
  return Promise.all(
    files.map(async (file) => {
      const { meta, body } = parse(await readFile(path.join(ROOT, dir, file), 'utf8'));
      return { slug: file.replace(/\.md$/, ''), meta, html: marked.parse(body) };
    }),
  );
}

async function build() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await cp(path.join(ROOT, 'static'), OUT, { recursive: true });

  const posts = (await loadMarkdown('posts'))
    .filter((p) => p.meta.draft !== 'true')
    .sort((a, b) => String(b.meta.date).localeCompare(String(a.meta.date)));

  for (const post of posts) {
    const title = post.meta.title || post.slug;
    await writePage(
      `posts/${post.slug}`,
      layout({
        title,
        description: post.meta.description,
        content: `<article>
<h1>${escapeHtml(title)}</h1>
<time class="meta" datetime="${escapeHtml(post.meta.date)}">${escapeHtml(post.meta.date)}</time>
<div class="content">${post.html}</div>
</article>`,
      }),
    );
  }

  const list = posts
    .map(
      (p) => `<li><time datetime="${escapeHtml(p.meta.date)}">${escapeHtml(p.meta.date)}</time>` +
        `<a href="/posts/${encodeURIComponent(p.slug)}/">${escapeHtml(p.meta.title || p.slug)}</a></li>`,
    )
    .join('\n');
  await writePage('', layout({ content: `<ul class="post-list">\n${list}\n</ul>` }));

  for (const page of await loadMarkdown('pages')) {
    const title = page.meta.title || page.slug;
    await writePage(page.slug, layout({ title, content: `<article>\n<h1>${escapeHtml(title)}</h1>\n<div class="content">${page.html}</div>\n</article>` }));
  }

  console.log(`Built ${posts.length} post(s) into dist/`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
