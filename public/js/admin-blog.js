// Blog editor in the admin panel.
(function () {
  let editing = null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = async (url, method, body) => {
    const r = await adminFetch('/api/admin/blog' + url, { method: method || 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error || 'Could not do that', 'warn'); throw new Error('blog'); }
    return d;
  };

  async function open() {
    editing = null;
    const { posts } = await api('');
    $('v-blog').innerHTML = `<div class="ph"><div><div class="ph-title">Blog</div><div class="ph-sub">Public posts at /blog</div></div>
      <button class="btn-main" style="width:auto;padding:9px 18px;" onclick="AdminBlog.edit()">+ New post</button></div>
      <div class="tw" style="padding:18px;">${posts.map(p => `<div style="display:flex;gap:10px;justify-content:space-between;align-items:center;padding:10px 0;flex-wrap:wrap;">
        <div><b>${esc(p.title)}</b><div style="font-size:12px;color:var(--t3);">${p.published ? `Published: <a href="/blog/${esc(p.slug)}" target="_blank">/blog/${esc(p.slug)}</a>` : 'Draft'}</div></div>
        <button class="btn-main" style="width:auto;padding:7px 14px;" onclick="AdminBlog.edit('${esc(p._id)}')">Edit</button></div>`).join('') || 'No posts yet.'}</div>`;
  }

  async function edit(id) {
    const p = id ? (await api('/' + id)).post : {};
    editing = id || null;
    const field = (key, label, value, max) => `<label>${label}<input class="f-input" id="bl-${key}" maxlength="${max}" value="${esc(value)}"></label>`;
    $('v-blog').innerHTML = `<div class="ph"><div class="ph-title">${id ? 'Edit post' : 'New post'}</div></div>
      <div class="tw" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
      ${field('title', 'Title', p.title, 120)}${field('summary', 'Short description (shown on Google and WhatsApp)', p.summary, 200)}${field('author', 'Author', p.author || 'Wreddi', 60)}
      <label>Cover image (wide pictures look best)<input type="file" id="bl-file" accept="image/jpeg,image/png,image/webp"></label>
      ${p.hasCover ? '<label><input type="checkbox" id="bl-remove"> Remove the current image</label>' : ''}
      <label>Text. Use "## Heading", "- bullet", **bold** and [link text](https://…)<textarea class="f-input" id="bl-body" rows="16" maxlength="40000">${esc(p.body)}</textarea></label>
      <label><input type="checkbox" id="bl-pub"${p.published ? ' checked' : ''}> Published (leave unticked to keep as a draft)</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-main" id="bl-save" style="width:auto;padding:9px 20px;" onclick="AdminBlog.save()">Save</button>
        <button class="btn-main" style="width:auto;padding:9px 20px;" onclick="AdminBlog.preview()">Preview</button>
        <button class="btn-main" style="width:auto;padding:9px 20px;" onclick="AdminBlog.open()">Back</button>
        ${id ? '<button class="btn-main" style="width:auto;padding:9px 20px;" onclick="AdminBlog.remove()">Delete</button>' : ''}</div>
      <iframe id="bl-frame" title="Post preview" sandbox="allow-same-origin" hidden style="width:100%;height:70vh;border:1px solid var(--bd);border-radius:14px;background:#fff;"></iframe></div>`;
  }

  // Shrink photos in the browser so uploads stay small and pages load quickly.
  async function shrink(file) {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1200 / img.width);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }

  // what is in the editor at this moment
  async function draft() {
    const file = $('bl-file').files[0];
    return { title: $('bl-title').value, summary: $('bl-summary').value, author: $('bl-author').value, body: $('bl-body').value,
      published: $('bl-pub').checked, removeCover: !!$('bl-remove')?.checked, cover: file ? await shrink(file) : '' };
  }

  async function preview() {
    try {
      const d = await api('/preview', 'POST', { ...(await draft()), id: editing });
      const frame = $('bl-frame');
      frame.hidden = false; frame.srcdoc = d.html;
      frame.scrollIntoView({ behavior: 'smooth' });
    } catch (e) { if (e.message !== 'blog') toast('Could not preview. Check the image and your connection.', 'warn'); }
  }

  async function save() {
    const button = $('bl-save'); button.disabled = true;
    try {
      const body = await draft();
      await api(editing ? '/' + editing : '', editing ? 'PUT' : 'POST', body);
      toast('Saved'); await open();
    } catch (e) { if (e.message !== 'blog') toast('Could not save. Check the image and your connection.', 'warn'); }
    finally { button.disabled = false; }
  }

  async function remove() {
    if (!confirm('Delete this post? Its shared link will stop working.')) return;
    await api('/' + editing, 'DELETE'); await open();
  }

  window.AdminBlog = { open, edit, preview, save, remove };
})();
