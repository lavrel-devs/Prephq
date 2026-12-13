Wreddi v1.30.0 change-only update

Apply these files over the previous project:
- src/routes/admin/admin.sources.routes.js
- public/js/admin-sources.js
- package.json

Added:
- Select multiple PDFs for one course in Admin > Sources.
- PDFs are read locally in the browser, combined into one source, and never uploaded or stored.
- Existing local OCR/correction/approval workflow remains unchanged.
- One-click course backup export from the Saved sources filter.
- Backup includes course metadata, approved source pages, MCQ question bank, course notes, and MCQ AI review drafts.
- Theory questions are intentionally excluded.
- Export uses JSON and consumes no AI/API credits.
