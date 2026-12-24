# 1. Product Requirements — UIU Campus Delivery

## Problem
Students lose time crossing campus for small errands: a printed assignment left at the gate, lunch between two classes, a calculator lent to a friend in another wing. Other students are already walking those routes with a free half hour and would like to earn from it.

## Product
A standalone web app where any UIU member can request an on-campus delivery and verified students can accept the job, carry it, and get paid.

## Users
| Role | Goal | Success looks like |
|---|---|---|
| Customer | Get a small item across campus | Knows price before sending, sees where it is, never argues about money |
| Delivery partner | Earn between classes | Sees reward and walk before accepting, is paid predictably |
| Admin / operations | Keep it safe and solvent | Approves people, settles disputes, books always balance |

A person has one account. Everyone is a customer; an approved application adds partner mode.

## Scope
**In:** documents, books, stationery, food, electronics, clothing and other permitted small items, inside campus boundaries.
**Out:** off-campus delivery, restaurant menus or ordering, cash carried on someone's behalf, prohibited items (alcohol, tobacco, drugs, weapons, exam material, live animals, cash).

## Decisions that shape the build
1. **Prepaid from a wallet.** A payment gateway needs a merchant contract, so the MVP uses verified top-ups: the customer sends bKash/Nagad or pays at the desk, and an admin confirms the reference. The delivery charge is held in escrow from request to completion, so partners never chase payment and refunds are instant.
2. **Two codes, two handovers.** The sender holds the pickup code and the recipient holds the drop-off code. Both exist as digits and QR. A partner cannot mark a handover without the matching code.
3. **Hybrid dispatch.** The best-matched partner gets a short exclusive offer; after a few unanswered rounds the job is open to everyone. Admins can switch to pure marketplace or pure automatic.
4. **Earnings clear after a hold.** Completed earnings are *pending* for a configurable window (24 h) so disputes can be settled before money leaves.
5. **The database is the last line of defence.** Duplicate acceptance, illegal status jumps, negative balances and unbalanced ledger entries are rejected by PostgreSQL itself, not only by application code.

## Functional requirements
- **Customer:** register, quote, create (now or scheduled), track live, chat, confirm, rate, cancel, dispute, top up, history.
- **Partner:** apply with student ID, go online, preferences and working hours, browse/hold/accept/decline, active job with route and code entry or QR scan, earnings, withdrawal, statements, performance, badges, referrals, community, leaderboard, competitions.
- **Admin:** live operations, manual assignment, partner review, users, pricing and dispatch rules, top-ups, withdrawals, ledger and reconciliation, disputes, risk flags, campus editor, announcements, competitions, audit log, CSV reports.

## Non-functional
Mobile first; WCAG AA contrast, keyboard operable, reduced-motion respected; API validation on every input; money stored as integer poisha; all times stored UTC and shown in Asia/Dhaka.

## Edge cases and their outcome
| Case | Outcome |
|---|---|
| Nobody accepts before expiry | `expired`, full refund |
| Customer cancels before pickup | Full refund before a partner is assigned; after that a configurable fee goes to the partner |
| Partner drops the job before pickup | Job returns to dispatch, counted against reliability |
| Partner accepts and never arrives | Auto-released after the no-show window and re-dispatched |
| Cannot hand over after pickup | `failed`, case opened, money stays in escrow until an admin settles it |
| Customer disputes after delivery | `disputed`, earnings reversed to escrow, admin splits it |
| Customer never confirms | Auto-completed after the confirmation window |

## Deferred
Payment-gateway integration, AI support assistant, push notifications to closed browsers, native apps. See the roadmap.
