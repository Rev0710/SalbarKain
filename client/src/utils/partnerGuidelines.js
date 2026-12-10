// The SalbarKain partner guidelines: shown to stores before they apply, and
// again in their workspace under Store › Account standing. The report limits
// here match server/utils/partnerSanctions.js.
export const REPORT_RULES = { warningsUpTo: 2, pauseAt: 3, closeAt: 9, pauseDays: 7 };

export const STORE_GUIDELINES = [
  'Post only food that is safe to eat until the pickup time you set, and list allergens and storage honestly.',
  'Keep the price, quantity and photo true to what buyers will receive.',
  'Stay open until your pickup cutoff, and hand food over only after scanning the buyer’s pickup pass.',
  'Treat buyers and NGOs with respect in messages and at the counter.',
];

export const REPORT_STEPS = [
  { when: '1–2 confirmed reports', what: 'A warning. Your store stays open.' },
  { when: '3 confirmed reports', what: 'Your store is paused for 7 days: listings come down and open pickups are cancelled.' },
  { when: 'Each confirmed report after that', what: 'Another 7-day pause.' },
  { when: '9 confirmed reports', what: 'Your account is closed and your details are erased.' },
];

export const REPORT_NOTE = 'Every report is checked by the SalbarKain admin team first. Only reports the team confirms count, so a few unfair reports can’t close your store.';
