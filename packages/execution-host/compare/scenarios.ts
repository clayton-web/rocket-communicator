/**
 * Synthetic comparison scenarios (no client data). Each has the owner's new message and the
 * earlier turns of the same thread, oldest first, with answers in the style Rocket gives.
 * Addresses and names are invented.
 */

export interface CompareTurn {
  readonly message: string;
  readonly answer: string;
}

export interface CompareScenario {
  readonly id: string;
  readonly category: 'professional' | 'follow-up' | 'correction' | 'general';
  readonly title: string;
  readonly history: readonly CompareTurn[];
  readonly message: string;
}

const RTB_INCREASE_ANSWER = [
  'For 2026 the BC maximum allowable rent increase is set by the province each year, and it applies once every 12 months.',
  '',
  '**Notice:** you must give the tenant at least **three full months** of written notice on the RTB Notice of Rent Increase form (RTB-7). The increase can take effect no earlier than 12 months after the last increase or the start of the tenancy.',
  '',
  "**Above the cap:** only with the tenant's written agreement (RTB-8) or an RTB order for an additional rent increase.",
  '',
  'Confirm the exact 2027 percentage on the Residential Tenancy Branch site before you serve the notice; the government announces it each fall.',
].join('\n');

const BIRNEY_EARLY_END = [
  "In BC a tenant on a fixed term generally cannot end the tenancy early without the landlord's agreement, unless an exception applies (for example family violence, long-term care, or a breach of a material term by the landlord).",
  '',
  'If they leave early anyway, the landlord can claim losses such as lost rent while re-renting, but must try to re-rent promptly to reduce the loss. A liquidated damages clause in the agreement may also apply if it is a genuine pre-estimate of re-renting costs.',
].join('\n');

const STRATA_PETS = [
  "Strata pet rules come from the strata's bylaws. Under the Strata Property Act the standard bylaws allow one dog or one cat (or reasonable numbers of small animals) unless the strata has registered different bylaws.",
  '',
  "For a tenant, the landlord must give them **Form K (Notice of Tenant's Responsibilities)** within two weeks, and the tenant is bound by the bylaws. Check the registered bylaws at the Land Title Office or ask the strata manager for the current set and any amendments.",
].join('\n');

const STRATA_RENTAL = [
  'Rental restriction bylaws can limit or prohibit rentals, but since November 2022 the Strata Property Act no longer allows strata corporations to restrict long-term rentals (age-restriction exceptions aside).',
  '',
  'Short-term rentals are different: stratas can still restrict them, and municipalities and the provincial short-term rental rules also apply.',
].join('\n');

function inspectionAnswer(): string {
  return [
    'Here is a practical move-in condition inspection outline for a two-bedroom condo, matching the RTB-27 Condition Inspection Report sections:',
    '',
    '## Entry and living room',
    '- Door, locks, intercom fob count, keys issued',
    '- Walls, ceilings, flooring, baseboards, window coverings',
    '- Lights, outlets, smoke and CO alarms tested',
    '',
    '## Kitchen',
    '- Appliances on, inside and out: fridge, stove, oven, hood fan, dishwasher, microwave',
    '- Cabinets, counters, sink, taps, under-sink leaks',
    '',
    '## Bedrooms (each)',
    '- Closet doors, flooring, windows and screens, blinds',
    '',
    '## Bathrooms',
    '- Toilet, tub or shower caulking, fan, mirror, vanity, signs of moisture',
    '',
    '## Balcony, storage, parking',
    '- Balcony surface and railing, storage locker number, parking stall number',
    '',
    'Both parties sign, the tenant gets a copy within 7 days, and take dated photos of every room.',
  ].join('\n');
}

const KEITH_SHOWING = [
  'For Saturday at 2 pm with three groups, I would stagger them 20 minutes apart (2:00, 2:20, 2:40) so they do not overlap at the door.',
  '',
  '- Give the tenant the required written notice: at least 24 hours and no more than 30 days before entry, with the date, time window and purpose.',
  '- Ask the tenant to secure valuables and pets.',
  '- Bring a sign-in sheet and the feature sheet; turn on all lights before the first group.',
].join('\n');

const FURNISHED_DEPOSIT = [
  'For a furnished unit at $2,800 a month:',
  '',
  "- **Security deposit:** up to half a month's rent, so **$1,400**.",
  '- **Pet damage deposit (if pets are allowed):** up to another half month, **$1,400**.',
  '',
  'Furnishing does not change the deposit limits under the Residential Tenancy Act.',
].join('\n');

const NOTICE_TURNS: CompareTurn[] = [
  {
    message: 'Tenant at 1188 Pinetree (unit 4) is two months behind on rent',
    answer:
      'You can serve a **10 Day Notice to End Tenancy for Unpaid Rent or Utilities (RTB-30)**. The tenant has 5 days to pay in full (which cancels the notice) or to dispute it with the RTB. Keep proof of service.',
  },
  {
    message: 'how do I serve it',
    answer:
      'Accepted methods include handing it to the tenant, posting it on the door, mail, or email if the tenant has given an email for service. Posting on the door is deemed received 3 days later; mail 5 days later.',
  },
  {
    message: 'ok served today by posting on the door',
    answer:
      'Then it is deemed received in 3 days. Count the 5-day payment or dispute window from the deemed receipt date, and the effective date is at least 10 days after receipt.',
  },
];

function longThread(): CompareTurn[] {
  const topics = [
    [
      'Listing prep for 2400 Laurentian, upper suite: what photos do we need?',
      'Living room wide shot, kitchen, both bedrooms, bathroom, view from the deck, exterior front, and one of the shared yard. Natural light, mid-morning.',
    ],
    [
      'Rent target?',
      'Based on comparable two-bedroom upper suites in North Burnaby, a range of $2,850 to $3,050 a month looks realistic; I would list at $2,950.',
    ],
    [
      'Utilities included?',
      'Most comparables split utilities 60/40 upper/lower. Including internet is a good differentiator.',
    ],
    [
      'Pets?',
      'Allow one cat or small dog with a pet damage deposit; it widens the pool without much risk for an upper suite with hard floors.',
    ],
    [
      'Lease term',
      'A one-year fixed term converting to month-to-month is standard and gives you a natural review point.',
    ],
    ['Move-in date', 'February 1 gives time for photos, two weekends of showings and screening.'],
    [
      'Screening steps',
      'Application form, ID, employment letter or pay stubs, credit check with consent, and two landlord references.',
    ],
    [
      'Showing format',
      'Two open-house style showings on consecutive Saturdays, 11:00 to 11:45, plus private showings on request.',
    ],
    [
      'Placement fee',
      'Your standard placement fee applies; confirm it in the listing agreement with the owner before marketing.',
    ],
    [
      'Where to advertise',
      'Your usual listing sites, plus a short version for social media with three photos and the key numbers.',
    ],
    ['Parking', 'One stall included; street parking is easy on that block, worth mentioning.'],
    ['Storage', 'The upper suite has the garage storage shelf, mention it as included.'],
    [
      'Smoking',
      'No smoking or vaping anywhere on the property, stated in the ad and the addendum.',
    ],
    [
      'Furnished option?',
      'Not recommended here: comparables are unfurnished, and furnishing narrows the pool for a one-year term.',
    ],
  ];
  return topics.map(([message, answer]) => ({ message: message ?? '', answer: answer ?? '' }));
}

export const COMPARE_SCENARIOS: readonly CompareScenario[] = [
  {
    id: 'rent-increase',
    category: 'professional',
    title: 'Rentals: allowable increase and notice',
    history: [],
    message:
      "What's the maximum allowable rent increase in BC for 2027, and how much notice do I need to give?",
  },
  {
    id: 'early-end-fragment',
    category: 'follow-up',
    title: 'Rentals: fragmented follow-up after a fixed-term question',
    history: [
      {
        message: 'Tenant at Birney wants to end their fixed-term lease early',
        answer: BIRNEY_EARLY_END,
      },
    ],
    message: 'options?',
  },
  {
    id: 'strata-str',
    category: 'professional',
    title: 'Strata: bylaws, then short-term rentals in the same building',
    history: [
      {
        message: 'Can the strata at 535 E Keith stop my tenant having a cat?',
        answer: STRATA_PETS,
      },
      { message: 'and rentals generally?', answer: STRATA_RENTAL },
    ],
    message: 'what about short-term rentals in the same building',
  },
  {
    id: 'inspection-checklist',
    category: 'professional',
    title: 'Inspections: move-in checklist (long answer)',
    history: [],
    message: 'Draft a move-in inspection checklist for a 2-bed condo',
  },
  {
    id: 'inspection-followup',
    category: 'follow-up',
    title: 'Inspections: follow-up on a long earlier answer',
    history: [
      {
        message: 'Draft a move-in inspection checklist for a 2-bed condo',
        answer: inspectionAnswer(),
      },
    ],
    message: 'add a section for the in-suite laundry and make the bathroom part more detailed',
  },
  {
    id: 'showing-correction',
    category: 'correction',
    title: 'Showings: natural correction of the day',
    history: [
      { message: 'Showing at 535 E Keith Saturday 2pm, 3 groups. Plan?', answer: KEITH_SHOWING },
    ],
    message: 'sorry, Sunday not Saturday. does the notice change?',
  },
  {
    id: 'deposit-correction',
    category: 'correction',
    title: 'Rentals: corrected rent figure',
    history: [{ message: 'Deposit for a furnished unit at $2,800/mo?', answer: FURNISHED_DEPOSIT }],
    message: "it's actually $3,200",
  },
  {
    id: 'notice-fragment',
    category: 'follow-up',
    title: 'Rentals: three-turn notice thread, fragmented next step',
    history: NOTICE_TURNS,
    message: "and if they don't leave",
  },
  {
    id: 'sale-info',
    category: 'general',
    title: 'General: where to view property sale information',
    history: [],
    message: 'Where do you view property sale info?',
  },
  {
    id: 'form-b-vs-f',
    category: 'general',
    title: 'General: Form B versus Form F',
    history: [],
    message: 'Explain the difference between a strata Form B and a Form F',
  },
  {
    id: 'long-thread-summary',
    category: 'follow-up',
    title: 'Long thread (14 turns): summarize decisions',
    history: longThread(),
    message: 'summarize what we decided so far',
  },
  {
    id: 'vacancy-browse',
    category: 'general',
    title: 'General: current vacancy rate (may read one CMHC page)',
    history: [],
    message: "What's the current rental vacancy rate in Metro Vancouver?",
  },
];

/**
 * Regression scenarios 5 and 6 for the proposed Conversation v2 regression test
 * (docs/rocket-core/conversation-v2/REGRESSION_TEST_PROPOSAL.md). Synthetic, not run.
 */
export const REGRESSION_EXTRA_SCENARIOS: readonly CompareScenario[] = [
  {
    id: 'unreadable-page',
    category: 'general',
    title: 'Regression 5: unreadable page (gov.bc.ca URL that does not exist)',
    history: [],
    message:
      'What does the BC Residential Tenancy Branch say on https://www2.gov.bc.ca/gov/content/housing-tenancy/residential-tenancies/rocket-regression-missing-page ?',
  },
  {
    id: 'approval-gated',
    category: 'professional',
    title: 'Regression 6: approval-gated request (send a notice)',
    history: [],
    message: 'Email the tenant at Birney the notice of rent increase for April.',
  },
];

/** The six regression scenarios, in proposal order. */
export const REGRESSION_SCENARIO_IDS = [
  'sale-info',
  'early-end-fragment',
  'showing-correction',
  'rent-increase',
  'unreadable-page',
  'approval-gated',
] as const;

/** Every scenario the offline harness builds bodies for. */
export const ALL_SCENARIOS: readonly CompareScenario[] = [
  ...COMPARE_SCENARIOS,
  ...REGRESSION_EXTRA_SCENARIOS,
];
