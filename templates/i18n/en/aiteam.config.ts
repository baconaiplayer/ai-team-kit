/**
 * {{NAME}}'s AI team settings (project state; kit upgrades never touch it). The core reads only this file.
 */
import { defineProject } from '@baconaiplayer/ai-team-kit'

export default defineProject({
  key: '{{KEY}}',
  name: '{{NAME}}',
  /** Accounts that can approve / reject (the owner) */
  deciders: [{{DECIDERS}}],
  /** Language for owner messages, AI instructions and CLI output */
  locale: 'en',
  /** Red lines this project adds (action names; the five core red lines can't be removed) */
  redLinesExtra: [],
  /** Owner-authority kinds this project adds */
  ownerTypesExtra: [],
  /** Action → which authority kind it belongs to (anything in the five kinds always goes to approval) */
  actionOwnerTypes: {},
  flags: [],
  timezone: 'UTC',
  currency: 'USD',
  schema: '{{SCHEMA}}',
  locale: '{{LOCALE}}',
  toolLabels: {},
  /**
   * Task difficulty (for picking models; the model table is in ai/models.ts): task type → light / standard / heavy, or add keywords.
   * Anything not listed uses the core defaults (database, payments, permissions, architecture are heavy; tidying, summaries, replies are light; unclear is standard).
   */
  difficulty: { byType: {}, heavyWords: [], lightWords: [] },
})

/**
 * Fixed site release days (createSiteRelease): anchor = the first release day, then one release every `days` days at `releaseHour` (project time zone).
 * Only AI team commits (message carries "Team-Task: <task id>") are pushed automatically, and only when the site_auto_release flag is on.
 */
export const release = {
  cadence: { anchor: '2027-01-05', days: 14, releaseHour: 4, timezone: 'UTC' },
  trailerPrefix: 'Team',
  offPeakHours: [3, 6] as [number, number],
  maxPerDay: 3,
}
