// Google Apps Script. Paste into script.google.com while logged in as the accounts mailbox.
// Every 15 minutes it sends new emails to Atom Accounts.
// It only reads: it never changes, deletes or sends anything in the mailbox.
// INBOX_KEY is secret: the real script (with the key filled in) is never put in this repo.

const URL_ = 'PASTE-THE-ADDRESS-HERE'
const KEY = 'PASTE-THE-KEY-HERE'
const MAX_SIZE = 10 * 1024 * 1024

function post(body) {
  const r = UrlFetchApp.fetch(URL_, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-inbox-key': KEY }, payload: JSON.stringify(body) })
  if (r.getResponseCode() !== 200) throw new Error('Atom Accounts said ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200))
  return JSON.parse(r.getContentText())
}

function sendNewEmails() { run_('newer_than:3d') }

// Run once by hand to bring in the last 30 days. If it stops early, run it again: nothing is sent twice.
function bringInLast30Days() { run_('newer_than:30d') }

function run_(when) {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return // the last check is still running
  const start = Date.now()
  const me = Session.getEffectiveUser().getEmail().toLowerCase()
  let found = 0
  let problem = null
  try {
    for (let page = 0; Date.now() - start < 240000; page += 50) {
      const threads = GmailApp.search(when + ' -in:spam -in:trash -in:drafts -in:chats', page, 50)
      if (!threads.length) break
      const days = Number(when.match(/\d+/)[0])
      const mails = {}
      for (const t of threads) for (const m of t.getMessages()) {
        if (m.isDraft() || Date.now() - m.getDate().getTime() > days * 86400000) continue
        if (m.getFrom().toLowerCase().indexOf(me) >= 0) continue // sent by this mailbox itself
        mails[m.getId()] = { m: m, thread: t.getId() }
      }
      const ids = Object.keys(mails)
      for (let i = 0; i < ids.length; i += 200) {
        for (const id of post({ check: ids.slice(i, i + 200) }).wanted) {
          if (Date.now() - start > 240000) break // Google allows 6 minutes; the next check carries on
          try { sendOne_(mails[id].m, mails[id].thread); found++ }
          catch (e) { problem = e; console.log('Could not send "' + mails[id].m.getSubject() + '": ' + e) } // one bad email never stops the rest
        }
      }
      if (threads.length < 50) break
    }
    post({ ping: true, found: found })
    console.log('Sent ' + found + ' new emails.' + (problem ? ' Some failed and will be tried again.' : ''))
  } finally { lock.releaseLock() }
}

function sendOne_(m, thread) {
  const from = m.getFrom()
  const files = m.getAttachments({ includeInlineImages: true, includeAttachments: true })
    // Small pictures are logos in signatures; payment screenshots are bigger.
    .filter((a) => !(/^image\//.test(a.getContentType()) && a.getSize() < 20000))
  let total = 0
  post({
    id: m.getId(), threadId: thread,
    from: ((from.match(/<([^>]+)>/) || [])[1] || from).trim(), fromName: from.replace(/<[^>]+>/, '').replace(/"/g, '').trim(),
    subject: m.getSubject(), date: m.getDate().toISOString(), body: m.getPlainBody().slice(0, 20000),
    attachments: files.slice(0, 15).map((a) => {
      const out = { name: a.getName() || 'picture.png', mime: a.getContentType() }
      total += a.getSize()
      if (a.getSize() > MAX_SIZE || total > 20 * 1024 * 1024) out.problem = 'Too big to keep here. Open the email to see it.'
      else out.data = Utilities.base64Encode(a.getBytes())
      return out
    }),
  })
}

// Run this once: it checks every 15 minutes from then on.
function setUp() {
  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === 'sendNewEmails') ScriptApp.deleteTrigger(t)
  ScriptApp.newTrigger('sendNewEmails').timeBased().everyMinutes(15).create()
  bringInLast30Days()
}
