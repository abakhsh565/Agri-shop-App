# Reminders — product discovery and design brief

**Status:** discovery complete. Build decisions are listed in §16.
**Date:** 2026-12-12. **Evidence:** this repository at `dev`, read file by file. Nothing below is guessed.

---

## 0. Questions I had to answer — and what the app says

These are the questions that decide the product. Each answer is checked in our own code.

| # | Question | Answer from the app | Where |
|---|---|---|---|
| Q1 | How many reminder engines exist? | Three: diary, conditions, credit chase | `src/lib/paymentReminders.ts`, `reminderRules.ts`, `reminderEngine.ts` |
| Q2 | What is a diary reminder? | The owner's own note. Never a message. | `paymentReminders.ts` header; `0257` `notes` comment |
| Q3 | Diary kinds and states? | customer/supplier/general; upcoming, completed, cancelled | `RawReminder` in `paymentReminders.ts`; `0257` |
| Q4 | How many conditions? | Nine | `REMINDER_TRIGGERS`, `reminderRules.ts:92` |
| Q5 | When does a condition fire? | Only when a screen calls `evaluate_reminder_rules` | call sites: `SmartReminderRulesPage.tsx:158`, `RemindersOverviewPage.tsx:462`, `RemindersPage.tsx:250` |
| Q6 | What does a condition produce? | Results with subject, amount, detail, open/resolved, who closed | `reminder_rule_events` in `0349` |
| Q7 | What is a chase schedule? | Anchor + start days + repeat + stages + end, one row per customer | `reminderEngine.ts`, `ReminderConfig` in `src/types` |
| Q8 | Where are stages defaulted? | Gentle 15, Firmer 30, Final notice 45 | `DEFAULT_ESCALATION`, `reminderEngine.ts:542` |
| Q9 | What are the chase states? | scheduled → due → sent → completed → cancelled | `0039_reminder_occurrence_model.sql` |
| Q10 | Does anything run in the background? | No. The app says so in three files. | headers of `paymentReminders.ts`, `reminderRules.ts`, `RemindersOverviewPage.tsx` |
| Q11 | How is a chase delivered? | WhatsApp or SMS, sent by a person; channel, tone, message and time are logged | `RemindersOverviewPage.tsx` `handleSend`; `reminder_logs` |
| Q12 | Is `is_active` a second truth? | No, it mirrors `status = upcoming` | `0257` lines 72–73, 271–273 |
| Q13 | Can the same schedule be saved twice? | No: unique index on (shop, customer, dedupe key) | `0143_reminder_config_dedupe.sql:104` |
| Q14 | Can a low-stock line be set? | Yes in the engine, but the client dropped it (see §5.4) | `0349` `stock_low` branch; `THRESHOLD_TRIGGERS` before this pass |
| Q15 | Who may create or delete? | Only the owner, on the screens that check the role | `isOwner` in `SmartReminderRulesPage`, `ReminderBuilderPage`, `ReminderCategoryPage`, `ReminderCustomerPage`, `RemindersPage` |
| Q16 | Does the payment reminder book create reminders? | No. It only reads them. | `ReminderPaymentPage.tsx` (no create sheet) |
| Q17 | How many places create a diary reminder? | Seven share one sheet | `CustomerReceivablePage:610`, `SupplierPayablePage:610`, `PaymentRemindersPage:406`, `CompanyDetailPage:757`, `ReminderCategoryPage:489`, `ReminderCustomerPage:231`, `ReminderHistoryPage:259` |
| Q18 | How many places create a chase schedule? | Three: customer profile, add customer, and the two group sheets | `CustomerProfilePage:998`, `AddCustomerPage:390`, `GroupDetailPage:208`, `RemindersOverviewPage:1038` |
| Q19 | What links to the reminders area? | Sidebar, "More", search index, dashboard alerts | `webNav.ts:64`, `MoreWithHisabPay.tsx:132`, `appSearchIndex.ts:46`, `AdminDashboardPage` |

---

## 1. Problem discovery

**The job.** The owner is not configuring software. They are trying not to forget four promises:
money in ("Ahmed said Friday"), money out ("pay Syngenta on the 28th"), stock ("don't run out of
urea"), and follow-up ("keep asking Imran").

**Why the current build fails that job.** The system has three engines, and it asks the owner to
know which engine owns the job before they start:

- The diary is created from **seven** screens and read on **five**.
- The condition list is its own world, with its own add flow and its own look.
- The chase schedule — the most complex form in the product — sits on the customer profile.
- The payment book is read-only, so "here is what I owe" has no "add" next to it.
- Duplicate names for one idea: payment reminder, smart reminder, credit reminder, customer
  reminder.

**Cost.** Learning cost (pick the right door), duplicate cost (three composers for one table),
lost work (a row is invisible on the screen the owner expects), silent gaps (§5.4), and trust cost
(nothing says when a condition was last checked).

**Problem statement.** *Give a non-technical owner one place to say "remind me about this" with
only the questions that apply, and show every promise back in the order it needs them, with
everything that happened to it.*

---

## 2. Users and context

| Who | Facts from the app | What it means for design |
|---|---|---|
| Owner | `membershipRole === "owner"` gates create/edit/delete | The only writer. Design for one person's speed |
| Manager / employee | Reaches screens through `payments.view`, `alerts.view`, `notifications.view` | Can read; must not see create/delete controls |
| Customer / supplier | Never opens the app; receives WhatsApp or SMS chases | A wrong schedule is a wrong message to a real person |
| Context | Laptop at the counter, phone in the market; EN + UR (RTL) | Both widths; every string through `t()`; logical properties |
| Skill | Not technical; the app avoids jargon by guard | No "trigger", "cadence", "occurrence", "schedule" in copy |

---

## 3. Goals and non-goals

**Goals**
1. Any of the 13 usable reminders creatable from one place, in ≤ 3 taps and ≤ 20 seconds.
2. Every reminder visible, explainable, editable, pausable, resumable, snoozable, completable,
   cancellable and deletable from that place.
3. Every stored value visible somewhere on that page.
4. Zero change to the engines, the tables, the messages and the history.
5. The customer profile sheet and the payment book keep working as they do.

**Non-goals now:** push notifications, a scheduler, a new engine, a new table, wording changes,
redesigning the customer profile or the payment book.

---

## 4. Use cases

U1 customer pays on a day · U2 a repeating payment · U3 a private note · U4 a bill is old ·
U5 credit is high · U6 a customer stopped buying · U7 a supplier is owed · U8 expenses are high ·
U9 stock is low · U10 stock is expiring · U11 sales are low · U12 the till is not counted ·
U13 chase one debtor · U14 chase a group · U15 mark a result done · U16 snooze · U17 pause or delete.

U1–U13 must be creatable from the one page. U14 stays in the credit book (group sheet), which the
owner asked not to change. U15–U17 must be possible on every row.

---

## 5. Current state, precisely

### 5.1 Diary (`payment_reminders`)
Title, party (customer, supplier, or typed name), amount (optional), day, time (default 09:00),
repeat every 1–60 of day/week/month/none, notes, status, created by. Completing removes the row and
offers undo (`useCompletePaymentReminder`). Nothing is sent.

### 5.2 Conditions (`reminder_rules`, `reminder_rule_events`)
Nine conditions; threshold and/or window days; repeat every N day/week/month; active; last checked.
Results are open or resolved, resolved by `owner` or `condition_cleared`.

### 5.3 Chase (`reminder_configs`, `reminder_occurrences`, `reminder_logs`)
Anchor (after credit, before due, after due, before harvest), start days, repeat (once, interval,
escalating), stages with tone and day, end (paid, date, count), enabled, optional group. Occurrence
states as in Q9. Sends are logged with channel, tone, message, time.

### 5.4 Defects found in this pass
1. **A low-stock line could never be saved.** `THRESHOLD_TRIGGERS` did not include `stock_low`, so
   the client sent `p_threshold = 0` and the engine silently used the product's own level (5 when
   missing). The owner's number was dropped with no message.
2. **No snooze anywhere.** Not ready today means delete, or leave it red.
3. **The payment book cannot add** even though it is the screen an owner opens for money.
4. **A condition is only read when a screen asks.** That is honest, but no screen says when it was
   last checked, so silence looks like forgetting.

---

## 6. Business rules the design must not break

1. A diary row is a note: no payment, no balance change.
2. A party must belong to the same business (enforced by the write RPC and a table check).
3. `is_active` mirrors `status = upcoming` (`0257`).
4. A low-stock line of 0 means "use the product's own level" (`0349`).
5. A paused condition has no results; the database closes its open events.
6. One open result per rule and subject.
7. Chase stages must increase in days.
8. A duplicate schedule is refused by the unique index (`0143`).
9. A chase message is only sent by a person, from a screen that shows the words.
10. No screen claims a delivery the log does not contain.

---

## 7. Functional requirements

**See** — FR1 one list, all three kinds, ordered by need; FR2 counts at the top; FR3 each row says
what, who, when, state; FR4 paused and done folded away.

**Create** — FR5 one entry, opens in place; FR6 the first choice is only the kind of promise
(a day, a condition, a chase); FR7 only the needed fields; FR8 optional values behind "More
options"; FR9 save confirms and the row appears; FR10 a new condition is evaluated at once.

**Act** — FR11 open a row in place: view, edit, pause, resume, snooze, complete, cancel, delete;
FR12 snooze only where a day exists; FR13 completing a condition closes its results and keeps the
count; FR14 every action reloads from the database.

**Understand** — FR15 every stored value visible; FR16 results open their subject; FR17 messages
show channel and date, and say plainly when nothing was sent.

**Keep** — FR18 customer profile chase sheet unchanged; FR19 payment book unchanged; FR20 groups
still created and edited where they are today.

---

## 8. Non-functional requirements

NFR1 EN + UR, LTR + RTL, `t()` only, logical properties. NFR2 tokens and primitives only.
NFR3 one accent, ≤ 5% of the screen; status by text tone and small dots. NFR4 no new table, RPC or
migration. NFR5 read under 300 ms locally with 100 rows per kind. NFR6 a failed read says so and
offers retry. NFR7 keyboard and ARIA states. NFR8 destructive actions confirm in the app dialog.
NFR9 ramp sizes, one font. NFR10 works at 390 px and 1440 px.

---

## 9. Permissions

| Area | Grant | Owner only |
|---|---|---|
| `/admin/reminders*` | `notifications.view` | create, edit, pause, delete |
| `/admin/alerts/reminders` | `alerts.view` | send |
| Payment book | `payments.view` | edit |

The page must hide create and delete for a non-owner, and no deep link may show another shop's row.

---

## 10. Failure behaviour

| Failure | Required behaviour |
|---|---|
| Rules table missing in an old environment | "reminders cannot load here", never "nothing to watch" |
| Duplicate schedule rejected | keep the typed values, say which reminder already exists |
| Offline on open | lists still draw from the last read; evaluation fails quietly |
| A condition finds nothing | "nothing found right now" |
| Two tabs evaluate at once | database uniqueness keeps one open result |
| Double tap on save | button disables; one row is written |

---

## 11. Information architecture

```
Reminders
├── counts ("2 need you · 5 watching")
├── Add a reminder (in place, never first a popup)
│   ├── Payment → title, who (or just a note), day      more: amount, repeat, note
│   ├── Watch   → title, condition, limit or days       more: check cadence
│   └── Chase   → customer, then the existing schedule form
├── Overdue
├── Today
├── This week
├── Later
└── Paused and done (folded)
    └── row opened in place: every value · results · stages · messages · actions
```

Outside this page on purpose: customer profile chase sheet, payment book, credit book (send +
groups), rule builder (long form), alert screens.

---

## 12. Journeys

**J1 Payment reminder (≤ 20 s):** Add → type "Ahmed 50,000" → who → day → Save.
**J2 Condition (≤ 25 s):** Add → type "Urea low" → Watch → condition → 5 → Save.
**J3 Chase (≤ 60 s):** Add → type "Imran" → Chase → customer → existing schedule form → Save.
**J4 Daily review (≤ 45 s):** open → read counts → work through Overdue and Today → act.
**J5 Correct one:** open row → Edit → owning editor with values → save.

---

## 13. Wireframes (structure only)

```
Reminders
2 need you · 5 watching
┌ ( + ) Add a reminder ─────────────────────────┐
OVERDUE · 1
┌ (icon) Ahmed · 50,000              Late    ⌄ ┐
TODAY · 1
┌ (icon) Stock below 5 · 4 found   Today    ⌄ ┐
THIS WEEK · 3
PAUSED AND DONE · 2                          ⌄
```

```
Add (in place)
┌ [ What must you not forget?                 ]┐
│ [Payment] [Watch] [Chase]                   │
│ (person) Choose a person, or just a note  ⌄ │
│ DAY  [ Today                              ] │
│ ⌄ More options                              │
│                        [ Save ]   Close     │
└─────────────────────────────────────────────┘
```

```
Row opened
│ It checks your books when you open this screen.
│ CONDITION Stock is low   LIMIT 5
│ REPEAT Every week        CHECKED 2026-12-12
│ FOUND 4   CLOSED 4
│ [Edit] [Snooze] [Done] [Pause] [Cancel] [Delete]
```

---

## 14. Edge cases

Customer removed while a reminder points at them · supplier renamed · empty escalation list ·
threshold 0 · a result whose subject is gone · a past day typed in (it is born late) ·
another branch's record · Urdu digits and the "·" separator · very long names · 200 results.

---

## 15. Prioritisation

| Item | Value | Effort | Decision |
|---|---|---|---|
| One list, one add, one detail | Very high | M | MVP |
| All thirteen use cases creatable | Very high | M | MVP |
| Row actions (edit, pause, resume, snooze, done, cancel, delete) | High | S | MVP |
| Results, stages, messages visible | High | S | MVP |
| Low-stock line fix | High (data loss) | S | MVP |
| Group creation here | Medium | M | Next |
| Send from here | Medium | M | Next |
| Push | High long-term | XL | Later |

**MVP** = §7 FR1–FR17, NFR1–NFR10, and the low-stock fix.
**Out of MVP:** groups here, sending here, cross-screen "remind me about this", push, reports.

---

## 16. Validation and success criteria

Prototype is the built page on the development stack. Five owners, at least three Urdu-first, at
least two who say they are not good with phones. Five unaided tasks (payment reminder, stock
condition, find and change the day, pause, explain what it did).

Pass: 5/5 create a payment reminder in ≤ 20 s; ≥ 4/5 create the stock condition in ≤ 25 s; 5/5 find
the row again; nobody asks which kind to choose. Any participant who opens the wrong tab twice is a
fail signal.

| # | Criterion | Measure | Target |
|---|---|---|---|
| S1 | Parity of kinds | audit of U1–U13 | 13/13 |
| S2 | Parity of fields | audit against §5 | 100% |
| S3 | Create time | 5 owners × 3 runs | median ≤ 20 s |
| S4 | Task success | usability test | ≥ 4/5 |
| S5 | Duplicate reminders | saves repeated within 24 h | < 2% |
| S6 | The list is used | opened ÷ created | ≥ 1.0 |
| S7 | "Where do I set a reminder?" | pilot support log | 0 in week 1 |
| S8 | Delete right after create | audit query | < 5% |
| S9 | Nothing broken | tsc, guards, build, both languages | green |

S3–S8 are UNKNOWN until the pilot. They will be reported as measured or UNKNOWN, never assumed.

---

## 17. Build order

| Batch | Work | Evidence |
|---|---|---|
| B1 | Low-stock line persists (client + name) | unit guard, tsc, a saved rule with a line |
| B2 | One list with Overdue / Today / This week / Later / folded | browser at 390 and 1440 |
| B3 | Add in place: three kinds, only needed fields, More options | all 13 use cases created and removed in the browser |
| B4 | Row opened in place: values, results, stages, messages, actions | each action re-read from the database |
| B5 | Duplicate entries removed or redirected | route audit, no dead ends |
| B6 | Pilot with five owners, then the fixes it finds | §16 numbers |

Each batch: `npx tsc --noEmit`, the unit guards, `npm run build`, and a real browser run.

---

## 18. Decisions I need from the owner

1. Keep the credit book's own "add", or point it here? *Recommendation: point here; keep send and
   groups there.*
2. Urdu words for the three kinds: ادائیگی / نظر رکھیں / یاد دلائیں — correct?
3. Snooze choices Tomorrow / 3 days / 1 week — enough?
4. May a manager snooze or complete? *Recommendation: snooze yes, delete no.*
