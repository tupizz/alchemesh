/** Why the free trial does not answer, by the type of the error. Several people can share one address, so none of them says "you". */
export const SENTENCES = {
  trial_person_used_up: "The free messages of this network are used up for today.",
  trial_day_used_up: "The free messages for everyone are used up for today.",
  trial_month_used_up: "The free messages of this month are used up.",
  trial_closed: "The free trial is closed right now.",
  trial_unavailable: "Claude cannot answer right now.",
  trial_refused: "Claude cannot go on with this conversation.",
  trial_too_many: "Too many requests came from this network. Try again in an hour.",
  trial_busy: "Another message from this network is being answered. Try again in a moment.",
  trial_too_long: "This scene is too big for the free trial.",
};
export type TrialError = keyof typeof SENTENCES;
