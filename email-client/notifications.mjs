import moment from "moment";
import { sendMail, DAILY_RECIPIENT_LIMIT } from "./mailer.mjs";
import queries from "../queries.mjs";
const { getLeaderEmails, tripPrice } = queries;
import "dotenv/config";

//Every link points back into the site; the trip page is a query param, not a path.
//Keep this in sync with project-boc's routing - a rename there sends students dead links.
const SITE = process.env.FRONTEND_URL || "http://localhost:3000";
const tripUrl = (trip) => `${SITE}/trips/view?id=${trip.id}`;
//Trips recur seasonally, so the year matters
const when = (trip) => moment(trip.plannedDate).format("dddd, MMMM D, YYYY");
const SIGNOFF = "See you outside,\nThe Brown Outing Club";
const WEBSITE_SIGNOFF = "Still pushing bits,\nThe Brown Outing Club Website";
//Where participants pay. Also hardcoded in project-boc's SignupButton.tsx.
const STORE_URL = "https://payment.brown.edu/C20460_ustores/web/store_cat.jsp?STOREID=2&CATID=396";
//The club's listserv. Also in project-boc's get-involved page, which sends people here to join.
const LISTSERV_GROUP_URL = "https://groups.google.com/a/group.brown.edu/g/boc/";
//The club's own inbox (receipts reach us through it). Replies go here when no trip, and so no leader, is known.
const CLUB_EMAIL = "outing@brown.edu";

//What to buy on the Marketplace, worded exactly as the site's Pay popup words it
//(project-boc SignupButton.tsx) so a reminder never contradicts the page. Class items
//are priced $5 x letter (A=$5 ... J=$50), so an over-priced trip is bought as J plus one
//more; payments/receipt.mjs adds up such a cart. Needs trip.TripClass included.
const classPrice = (letter) => 5 * (letter.charCodeAt(0) - 64);
const dollars = (n) => `$${n}`;
function purchase(trip) {
  const cost = tripPrice(trip);
  if (trip.class) return `the *Outing Club-Class ${trip.class} Trip* item (${dollars(cost)})`;
  if (cost % 5 !== 0) return `the special Marketplace item priced *${dollars(cost)}* for this trip`;
  const remainder = cost % 50;
  const classes = [...(remainder ? [String.fromCharCode(64 + remainder / 5)] : []), ...Array(Math.floor(cost / 50)).fill("J")];
  const combo = classes.map((c) => `Class ${c} (${dollars(classPrice(c))})`).join(" + ");
  return `a special Marketplace item priced exactly *${dollars(cost)}* for this trip if there is one, ` +
    `and otherwise the Class items that add up to it - *${combo}* - *in the same cart, in one checkout* ` +
    `(bought separately they won't be recorded)`;
}
const howToPay = (trip) =>
  `You can pay on [Brown Marketplace](${STORE_URL}). Check out with your *Brown or RISD email address* (this is how the payment gets matched to you) and buy ${purchase(trip)}. Financial aid promo codes are applied at checkout; if cost is a concern, check out our [financial aid policy](${SITE}/about/financial-aid).`;

//Each template returns { subject, text }. Copy lives here and nowhere else - editing
//the wording of an email should never mean touching sending logic.

//Written to read like a note from a person, not a notice. The previous wording -
//"[ACTION REQUIRED]", "Congratulations, you were selected", "click Confirm", "you might
//lose it" - was bounced by Gmail's outbound spam filter for every recipient of the
//2026-09-17 Apple Picking lottery. No shouting, no urgency, one plain link.
const selected = (trip) => ({
  subject: `SELECTED - ${trip.tripName}`,
  text: `The lottery for ${trip.tripName} (${when(trip)}) has run, and you have a spot on the trip!

To keep it, please confirm on the [trip page](${tripUrl(trip)}). You'll need to be signed in to the site with your Brown account to see the Confirm button. Spots that are still unconfirmed a couple days or so before the trip may be offered to those on the waitlist.

If you can no longer make it, please cancel on that same page so your spot can go to someone else.

The leaders will send trip details (meeting time, what to bring) before the day. Any questions, just reply to this email, and it will go straight to them.

${SIGNOFF}`,
});

const waitlisted = (trip) => ({
  subject: `WAITLISTED - ${trip.tripName}`,
  text: `You are currently on the waitlist for ${trip.tripName} on ${when(trip)}. While you weren't directly selected, spots open up pretty regularly and your odds of getting on the trip if you're still interested are probably better than you think. 

If you're still interested, please *confirm your interest* via the [trip page](${tripUrl(trip)}) (you'll need to be signed in to the site with your Brown account to see the Confirm button). Confirming your interest now will give you priority over all other waitlisted participants who have not done so. However, please note that confirming your interest means you *would most likely come on the trip if offerred a spot*, so refrain from doing so if you believe you are more likely to make other plans at this point.  

If you do not end up with a spot on the trip, we're sorry we weren't able to bring you with us! To compensate, your odds of getting on the next trip you sign up for will be increased.

${SIGNOFF}`,
});

const notSelected = (trip) => ({
  subject: `Status Update: ${trip.tripName}`,
  text: `Unfortunately you were not selected for ${trip.tripName} on ${when(trip)}, and you didn't make the waitlist either. Sorry about that.

We're sorry we weren't able to bring you with us; to compensate, your odds of getting on the next trip you sign up for are increased. Feel free to take a look at what we have coming up on our [trips page](${SITE}/trips). 

${SIGNOFF}`,
});

//To drivers a leader locks in before the lottery runs - so not `selected`, which says the
//lottery has run. Same plain register as `selected`, for the same reason.
const driverSelected = (trip) => ({
  subject: `SELECTED AS A DRIVER - ${trip.tripName}`,
  text: `Thanks for signing up to drive for ${trip.tripName} (${when(trip)})! The trip's leaders have selected you as a driver, so you have a spot on the trip.

To keep it, please sign the waiver and confirm on the [trip page](${tripUrl(trip)}). You'll need to be signed in to the site with your Brown account to see the Confirm button. As a driver selected for the trip, the trip leaders are now accepting participants with the assumption that they can fill your car seats; *if you can no longer make it, the trips' leaders need to know as a soon as possible so they can try to find a replacement driver!* To do so, cancel on the trip page (the same one you signed up on) and let the trip leaders know with an email.

Thanks for driving for us; it's a massive help! Questions? Just reply to this email, and it will go straight to the trip leaders.

${SIGNOFF}`,
});

//To drivers whose driver signups became normal ones because the leaders turned Drivers
//Wanted off (only possible before any driver was selected)
const driverSignupConverted = (trip) => ({
  subject: `Your signup for ${trip.tripName}`,
  text: `The leaders of ${trip.tripName} (${when(trip)}) are no longer looking for drivers, so your driver signup has been changed to a regular signup. You're still signed up for the trip, and you'll hear from us once the lottery has run.

Any questions, just reply to this email, and it will go straight to the trip's leaders.

${SIGNOFF}`,
});

//To the leaders once the lottery has run: where every driver ended up, and registered drivers
//who signed up without the driver button, as people to ask if the trip is short. It is the
//record of who signed up to drive, since the lottery turns those signups regular - see
//queries.driverReport.
const STATUS_NOTE = { "Selected": "on the trip", "Waitlisted": "on the waitlist", "Not Selected": "not selected" };
const driverLine = (d) => `${d.firstName} ${d.lastName} - ${d.email} - ${d.driverSeats} seats` +
  (d.status ? ` (${STATUS_NOTE[d.status]})` : "");
const driverSection = (heading, list) => `*${heading}*\n${list.length ? list.map(driverLine).join("\n") : "None"}`;
const driverReport = (trip, report) => ({
  subject: `Drivers for ${trip.tripName}`,
  text: `The lottery for ${trip.tripName} (${when(trip)}) has run. Here is where everyone who signed up to drive stands, with how many seats (driver's included) each one's car has.

${driverSection("Selected as drivers before the lottery", report.preSelected)}

${driverSection("Selected in the lottery", report.selected)}

${driverSection("On the waitlist", report.waitlisted)}
${report.notSelected.length ? `\n${driverSection("Not selected (the waitlist was full)", report.notSelected)}\n` : ""}
${driverSection("Registered drivers who signed up without the driver button", report.others)}

Only the drivers selected before the lottery are on the trip as drivers. Everyone else above is now a regular participant, including those selected in the lottery and on the waitlist; the last group are registered drivers who chose not to sign up as one, but may be willing to drive if the trip needs it. To make any of them a driver on the trip, use Add Participants on the [trip page](${tripUrl(trip)}) and add them by email with the Driver switch on - this works for people already on the trip, too.

${WEBSITE_SIGNOFF}`,
});

//Same register as `selected`, for the same reason
const promoted = (trip) => ({
  subject: `You have a spot on ${trip.tripName}!`,
  text: `A spot opened up on ${trip.tripName} (${when(trip)}), and it's yours - you've been moved off the waitlist!

If you haven't already, please sign the waiver and confirm on the [trip page](${tripUrl(trip)}) so the leaders know you're coming. You'll need to be signed in to the site with your Brown account to see the Confirm button. If some time passes without a confirmation, the spot may be passed along to the next person on the waitlist; if you're no longer interested, please cancel on the same page instead.

The leaders will send trip details (meeting time, what to bring) before the day. Any questions, just reply to this email, and it will go straight to them.

${SIGNOFF}`,
});

const thanks = (trip) => ({
  subject: `Thanks for coming on ${trip.tripName}`,
  text: `Thanks for coming out on ${trip.tripName} - we hope you enjoyed it as much as we did!

Everything else we have coming up is [here](${SITE}/trips) and we look forward to seeing you on another trip soon!

${SIGNOFF}`,
});

const noShow = (trip) => ({
  subject: `We missed you on ${trip.tripName}`,
  text: `Our records show you were signed up for ${trip.tripName} on ${when(trip)} but didn't make it, and we didn't hear from you beforehand.

Things come up, and we understand that. But a spot nobody claims is a spot another student could have had, so missing a trip without notice does *lower your odds in future trip lotteries*.

If you know ahead of time that you can't make a trip, cancel on the [trip page](${tripUrl(trip)}) or let the leaders know. That costs you nothing and frees the spot for someone on the waitlist.

If you think this is a mistake, just reply to this email, and the trip's leaders will see it.

${SIGNOFF}`,
});

//Sent daily for a week after a trip to attendees who haven't paid (see remindPayments in
//server_jobs.mjs). Passive on purpose: most people just haven't got round to it.
const paymentDue = (trip) => ({
  subject: `Payment reminder - ${trip.tripName}`,
  text: `Thanks again for coming out on ${trip.tripName} on ${when(trip)}! Our records show the ${dollars(tripPrice(trip))} trip fee hasn't come through yet.

${howToPay(trip)}

The [trip page](${tripUrl(trip)}) will show you as paid within a few minutes of checkout. Until then, you'll get one of these a day. 

If you believe you have already paid, you probably did so with an email address not linked to your BOC account (a personal or alias address). In this case (or any other case where you believe you have already paid), please reply to this with your Marketplace order number, and the trip's leaders will sort it out. In the future, please check out with your unaliased Brown or RISD email address so we can properly match your payments.

${SIGNOFF}`,
});

//The last automated reminder, on day seven; the leaders get the list the same day.
const paymentOverdue = (trip) => ({
  subject: `[ACTION REQUIRED] Payment overdue - ${trip.tripName}`,
  text: `It has been a week since ${trip.tripName} on ${when(trip)}, and our records still show the ${dollars(tripPrice(trip))} trip fee unpaid. This is the last automated reminder you'll get: your name has been passed to the trip's leaders, who will follow up with you directly.

${howToPay(trip)}

If you've already paid, or if cost is the issue, just reply to this email---it goes to the trip's leaders---and they'll work it out with you.

${SIGNOFF}`,
});

const unpaidHandoff = (trip, participants) => ({
  subject: `Unpaid participants - ${trip.tripName}`,
  text: `A week has passed since ${trip.tripName} on ${when(trip)}, and these participants are still recorded as unpaid (${dollars(tripPrice(trip))} each). They have had a reminder every day and were told today that you would be following up, so it's over to you:

${participants.map((p) => `${p.firstName} ${p.lastName} - ${p.email}`).join("\n")}

The [trip page](${tripUrl(trip)}) shows who has paid, and updates within minutes of a Marketplace checkout. If someone shows you a receipt the site never matched, an admin can mark them paid by hand.


${WEBSITE_SIGNOFF}`,
});

//To the account a receipt was matched to by name alone (see queries.applyPayment). Confirms
//it in the usual case - a checkout alias - and lets the namesake in the rare wrong case say so.
const paidByName = (trip, receipt, user) => ({
  subject: `Payment recorded - ${trip.tripName}`,
  text: `We received a Brown Marketplace payment (order ${receipt.orderNumber}) from ${receipt.email}. That isn't the address on your BOC account, but the name on the order matches yours, so we've recorded it as your payment for ${trip.tripName} on ${when(trip)}.

If that was you, you're all set. To have future payments matched straight away, check out with ${user.email}, the address you sign in with.

If it *wasn't* you, please reply to this email and the trip's leaders will correct it.

${SIGNOFF}`,
});

//To the checkout address of any receipt that marked nothing paid: no account matched, only
//a namesake did (who isn't revealed), or a known account owes nothing at that price. Most
//are trips run off the website. Without it the payment vanishes silently.
const paymentUnmatched = (receipt, { knownAccount }) => ({
  subject: `About your Outing Club payment (order ${receipt.orderNumber})`,
  text: `We received your Brown Marketplace payment (order ${receipt.orderNumber}) for an Outing Club Class ${receipt.tripClass} trip, ${knownAccount
    ? `and matched it to your account on the [BOC website](${SITE}), but not to any unpaid trip of yours at that price.`
    : `but couldn't match it to an account on the [BOC website](${SITE}): payments are matched by the email address used at checkout, and ${receipt.email} isn't the one on any account.`}

What to do depends on what you paid for:

*A trip not run through the website* -> you're all set; feel free to disregard this email!
${knownAccount ? "" : `
*A trip you're signed up for on the website* -> you must have checked out with an email other than your account's (a personal address or an alias, perhaps). Reply to this email saying you paid with a different address, and give the email address on your account; we'll match this payment to it. To avoid this next time, check out on Brown Marketplace with your account's email address.
`}
*A trip you haven't yet been selected for, or recorded as attending* -> contact your trip's leaders, so they can mark you as paid once you're recorded as a participant.

*None of the above* -> please reply to this email and briefly explain the situation; something we didn't anticipate has happened.

${SIGNOFF}`,
});

//To the leaders of a trip runTrips deleted overnight for still being Open on its date.
//Nobody else hears about it, and the temporary backup taken just before is what makes a
//restore possible - so it says both.
const autoDeleted = (trip, signups) => ({
  subject: `REMOVED - ${trip.tripName}`,
  text: `${trip.tripName}, planned for ${when(trip)}, was still open for signups on its planned date (its lottery was never run), so the website removed it automatically overnight${signups ? `, along with its ${signups} participant signup${signups === 1 ? "" : "s"}. None of those participants have been told.` : "."}

If the trip went ahead anyway, or this wasn't meant to happen, reply to this email: a backup was taken just before the removal, so the trip can be restored for about a month afterwards.

To avoid this in future, run the lottery from the trip page before the trip date.

${WEBSITE_SIGNOFF}`,
});

//Weekly, to the club inbox: who signed up for the listserv on the site, split by whether the
//group let them join themselves. The site only knows they were sent to the group, not that
//they finished, so it says "sent".
const listservReport = (signups) => {
  const list = (direct) => signups.filter((s) => s.direct === direct).map((s) => s.email).join("\n") || "None";
  return {
    subject: `Listserv signups this week (${signups.length})`,
    text: `These people signed up for the BOC listserv on the website this week. The site sends everyone to the [Google Group](${LISTSERV_GROUP_URL}) to finish: Brown members can join it themselves, and everyone else sends a request that a manager approves in Google Groups.

*Brown members, sent to join directly*
${list(true)}

*Everyone else, sent to ask to join (approve their requests in Google Groups)*
${list(false)}

${WEBSITE_SIGNOFF}`,
  };
};

//Deliberately links to the trips page, not the trip page: by the time this sends, the
//trip has been deleted and its page would 404.
const cancelled = (trip) => ({
  subject: `CANCELLED - ${trip.tripName}`,
  text: `We're sorry to say that ${trip.tripName} on ${when(trip)} has been *cancelled* and will not be running.

You don't need to do anything; your spot has been released. If you already paid for this trip, just reply to this email and the trip's leaders will sort out a refund with you.

We're sorry to miss out on this one with you. Everything else we have coming up is on our [trips page](${SITE}/trips), and we hope to see you on one of those soon.

${SIGNOFF}`,
});

//One message per recipient group. Participants are BCC'd so they never see each
//other's addresses - which also keeps a no-show from seeing who else no-showed.
//Leaders are CC'd so they see exactly what their participants got, and are Reply-To
//so a reply reaches a person rather than the unattended service account. Resolves
//false only when the daily quota guard in mailer.mjs dropped the message.
async function send(leaders, recipients, { subject, text }, { copyLeaders = true } = {}) {
  if (recipients.length === 0) return true; //Nothing to tell anyone
  return sendMail({
    cc: copyLeaders ? leaders : [],
    replyTo: leaders.join(", "),
    bcc: recipients,
    subject,
    text,
  });
}

//Told to the leaders when the guard dropped one of their participants' messages. The
//action itself already went through; only the email is lost, and nothing retries it.
const quotaExceeded = (trip, subject, count) => ({
  subject: `NOT SENT: ${subject}`,
  text: `The website just tried to email ${count} participant(s) of ${trip.tripName}---the message titled "${subject}"---but sending it would have taken the club Gmail account past its daily limit of ${DAILY_RECIPIENT_LIMIT} recipients, so it was *not sent* and will not be retried.

Whatever you did on the site (lottery, adding from the waitlist, attendance, cancellation) *did* go through - only the email didn't. The people affected are listed on the [trip page](${tripUrl(trip)}); please reach them yourselves, or wait for the limit to reset (it is a rolling 24 hours) before running the next email-sending action.

${WEBSITE_SIGNOFF}`,
});

//For the four route-triggered senders: sends to each group, then tells the leaders
//about any group the quota guard dropped. `groups` is [[recipients, template], ...].
async function sendGroups(trip, leaders, groups) {
  const results = await Promise.all(groups.map(([recipients, template]) => send(leaders, recipients, template)));
  await Promise.all(groups.map(([recipients, template], i) =>
    results[i] ? null : sendMail({ to: leaders, ...quotaExceeded(trip, template.subject, recipients.length) })));
}

export async function notifyLottery(trip, { accepted, waitlisted: waited, notAccepted }) {
  const leaders = await getLeaderEmails(trip);
  await sendGroups(trip, leaders, [
    [accepted, selected(trip)],
    [waited, waitlisted(trip)],
    [notAccepted, notSelected(trip)],
  ]);
}

//To the leaders themselves, so no BCC and no CC, like the unpaid handoff
export async function notifyDriverReport(trip, report) {
  const leaders = await getLeaderEmails(trip);
  if (leaders.length === 0) return;
  await sendMail({ to: leaders, ...driverReport(trip, report) });
}

export async function notifyDriverSignupsConverted(trip, emails) {
  if (emails.length === 0) return;
  await sendGroups(trip, await getLeaderEmails(trip), [[emails, driverSignupConverted(trip)]]);
}

export async function notifyDriversSelected(trip, emails) {
  if (emails.length === 0) return;
  await sendGroups(trip, await getLeaderEmails(trip), [[emails, driverSelected(trip)]]);
}

//Takes a list of emails, not one address, so a batch waitlist add sends one message
export async function notifyWaitlistPromotion(trip, emails) {
  if (emails.length === 0) return; //Nothing promoted, so no leader lookup needed
  await sendGroups(trip, await getLeaderEmails(trip), [[emails, promoted(trip)]]);
}

//Takes the leader list rather than looking it up: the trip and its signups are already
//gone by the time this runs, so getLeaderEmails would come back empty.
export async function notifyTripCancellation(trip, { leaders, recipients }) {
  await sendGroups(trip, leaders, [[recipients, cancelled(trip)]]);
}

//Excused absences appear in neither list: they cancelled ahead of time and are
//deliberately mailed nothing.
export async function notifyAttendance(trip, { attended, noShow: noShows }) {
  const leaders = await getLeaderEmails(trip);
  await sendGroups(trip, leaders, [
    [attended, thanks(trip)],
    [noShows, noShow(trip)],
  ]);
}

//Leaders are Reply-To but not CC'd: seven copies per trip would be noise, and the
//day-seven handoff below is the one they act on. A quota drop here just logs - the
//next day's run sends the same thing.
export async function notifyPaymentReminder(trip, emails, { final }) {
  const leaders = await getLeaderEmails(trip);
  await send(leaders, emails, final ? paymentOverdue(trip) : paymentDue(trip), { copyLeaders: false });
}

//To the leaders themselves, so no BCC and no CC
export async function notifyUnpaidHandoff(trip, participants) {
  const leaders = await getLeaderEmails(trip);
  await sendMail({ to: leaders, ...unpaidHandoff(trip, participants) });
}

//Payment confirmations go to one person, so To rather than BCC
export async function notifyPaidByName(trip, receipt, user) {
  const leaders = await getLeaderEmails(trip);
  await sendMail({ to: user.email, replyTo: leaders.join(", "), ...paidByName(trip, receipt, user) });
}

export async function notifyPaymentUnmatched(receipt, { knownAccount = false } = {}) {
  await sendMail({ to: receipt.email, replyTo: CLUB_EMAIL, ...paymentUnmatched(receipt, { knownAccount }) });
}

//Takes the leader list rather than looking it up, as notifyTripCancellation does: the trip is gone by now
export async function notifyAutoDeletion(trip, leaders, signups) {
  if (leaders.length === 0) return;
  await sendMail({ to: leaders, replyTo: CLUB_EMAIL, ...autoDeleted(trip, signups) });
}

//To the club inbox, not to anyone who signed up - so To, with no BCC
export async function notifyListservSignups(signups) {
  await sendMail({ to: CLUB_EMAIL, ...listservReport(signups) });
}
