/** Deal stages: which count as won or lost, and the win probability assumed at each. Client-safe. */
export const DEAL_STAGES = ['New Enquiry', 'Follow-up', 'Quote Sent', 'Negotiation', 'Won', 'Lost'] as const;

/** Stages that mean the deal is won, across business types (Goods: PO Received, Dispatched; Services: Onboarding). */
export const WON_STAGES = ['Won', 'PO Received', 'Dispatched', 'Onboarding'];
export const LOST_STAGES = ['Lost'];

export const isWonStage = (stage: unknown) => WON_STAGES.includes(String(stage ?? ''));
export const isLostStage = (stage: unknown) => LOST_STAGES.includes(String(stage ?? ''));
export const isClosedStage = (stage: unknown) => isWonStage(stage) || isLostStage(stage);

/** Used when a deal has no probability of its own. Older stage names are kept for existing data. */
export const STAGE_PROBABILITY: Record<string, number> = {
  'New Enquiry': 10,
  'Follow-up': 25,
  'Quote Sent': 50,
  Negotiation: 75,
  Won: 100,
  Lost: 0,
  // Goods
  'Sample / Catalogue Sent': 25,
  'PO Received': 100,
  Dispatched: 100,
  // Services
  'Discovery Call': 25,
  'Proposal Sent': 50,
  Onboarding: 100,
  // Older names
  Prospecting: 10,
  'Requirement Gathering': 25,
  'Proposal / Quotation': 50,
};
