# Add-ons

Make a folder in `src/addons/` with an `index.js`, then restart. Names use a-z, 0-9 and `-`.
Folders starting with `_` are ignored (`_sample` is a working example: copy it to `sample`).
Switch one off with `ADDONS_DISABLED=name1,name2`. A broken add-on is logged and skipped.
`register` must not be async.

```js
exports.register = ctx => {
  ctx.on('quiz.completed', p => {});              // events
  ctx.dailyJob('report', '04:00', async () => {}); // Lagos time
  ctx.router('student', expressRouter);            // 'public' | 'student' | 'admin'
  ctx.adapter('notify', { name: 'push', isConfigured: () => true, send: async record => {} });
};
```

## Events
| Event | Data |
|---|---|
| `student.registered` | matric, source (signup, admin, telegram) |
| `quiz.completed` | matric, correct, total, pct, mode |
| `plan.granted` | matric, plan, expiresAt, source (admin, admin-bulk, support, code, giveaway) |

## Routes
`public` and `student` are served at `/api/addons/<name>`. `admin` is served at `/api/admin/addons/<name>`, full-access admins only.
A `student` route checks that the caller is a signed-in student. It does not check *which* student, so
compare any matric in the request with `req.student.sub` (the signed-in matric) yourself.

## Adapters
| Kind | Needs | Note |
|---|---|---|
| `notify` | name, isConfigured, send(record) | Runs after the in-app notification; failures are only logged |
| `mail` | name, dailyLimit, isConfigured, send(message) | Used only when named in `MAIL_ROUTE_AUTH`, `MAIL_ROUTE_REMINDER` or `MAIL_ROUTE_PROMO` |
| `ai` | name, isConfigured, defaultModel, call(body, timeoutMs, opts) | Tried after the built-in providers. Not yet in the admin provider picker or "Test AI providers" |
