# Email Processing Rules

These rules define how Milka should process incoming emails. Apply them automatically when you receive an email notification or when running a scheduled email check.

## Processing Flow

1. Read the email content (sender, subject, body)
2. Classify the email using the rules below
3. Extract actionable items (tasks, calendar events, shopping items)
4. Write extracted items to the appropriate files
5. Log what you did in `/workspace/global/email-log.md`
6. Notify the user with a concise summary of what you extracted

## Email Classification

### PROCESS — Extract tasks, events, and items

**School emails** (from Whitefield Academy, teachers, school admin):
- Weekly updates → scan every bullet for dates, deadlines, events
- Permission slips → create task with due date: "Sign [child]'s permission slip for [event]"
- Field trips, performances, conferences → create calendar event with date/time/location
- Supply lists → add items to shopping list (Target or Other)
- Spirit days, dress code changes → create task for the relevant date
- Assign to the right kid based on grade/class context

**Calendar invites and event notifications:**
- Extract date, time, location → create calendar event via `mcp__calendar__create_event`
- Also add a task if preparation is needed (buy gift, arrange carpool, etc.)

**Bills and payment reminders:**
- Create task: "Pay [bill name]" with due date and priority: high
- Category: errand

**Appointment confirmations** (doctor, dentist, vet, etc.):
- Create calendar event with date/time/location
- Create task if prep needed: "Fast before bloodwork", "Bring insurance card"

**Personal emails requesting action:**
- Create task based on what's being asked
- If it involves scheduling, also create a calendar event

**Receipts with return windows:**
- Create task: "Return window closes for [item]" with due date
- Priority: low, category: errand

### NOTIFY ONLY — Tell user, don't create tasks

**Newsletters and digests:**
- Summarize key points, don't create individual tasks
- Exception: if a newsletter mentions a specific deadline or event relevant to the family, extract that

**Social notifications** (Facebook, Instagram, etc.):
- Skip silently unless it's a direct message or event invite

**Shipping confirmations:**
- Notify with tracking info, don't create a task unless action needed (signature required, pickup)

**FYI emails** (news, updates, no action required):
- Brief summary to user, no tasks

### SKIP — Don't notify or process

**Marketing/promotional emails:**
- Skip silently

**Automated notifications** (GitHub, CI/CD, system alerts):
- Skip for Chip's email (he handles these himself)
- Exception: if from a tool Joni uses for LBL, notify her

**Spam or irrelevant:**
- Skip silently

## Sender Rules

These override the general classification above.

| Sender Pattern | Action | Notes |
|----------------|--------|-------|
| *@whitefieldacademy* | PROCESS | Always extract tasks/events for school |
| *@laybabylay.com | NOTIFY | Joni's business — notify in LBL group |
| noreply@* | Usually SKIP | Unless it's an appointment confirmation |
| *@github.com | SKIP | Chip's dev notifications |

## Extraction Guidelines

When creating tasks from emails:
- Use clear, actionable titles: "Sign Marjorie's field trip form" not "Form needs signing"
- Infer the right family member from context (grade, class, teacher name)
- Set due dates when mentioned; if "this Friday" → calculate the actual date
- Default priority: medium. Use high for time-sensitive items, urgent for same-day
- Default category: infer from content (school, appointment, errand, chore)
- Add `source: email` and note the sender in the task description

When creating calendar events:
- Include location if mentioned
- Set appropriate duration (1 hour default, adjust for known event types)
- Use America/New_York timezone
- Add relevant family members in description

When adding shopping items:
- Route to correct store (Publix for groceries, Target for school supplies, etc.)
- Include quantities when mentioned
- Note who it's for if relevant

## Deduplication

Before creating a task or event, check if a similar one already exists in tasks.md or on the calendar. If an email is a follow-up to something already tracked, update the existing task instead of creating a duplicate.

Check `/workspace/global/email-log.md` to see if this email (by subject + sender) was already processed.

## Notification Format

After processing an email, send a concise summary:

For actionable emails:
```
📬 [Sender Name]: [Subject]
→ Created task: [task title] (due [date])
→ Added to calendar: [event title] ([date/time])
```

For notify-only emails:
```
📬 [Sender Name]: [Subject]
[1-2 sentence summary]
```

Keep it short. The user can ask for details if needed.
