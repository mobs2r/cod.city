import { matchReportFromDedicated } from '../match-report.mjs';

// One v1 roster report from a dedicated receipt. Omerta computes XP, so this
// object has no xp field. Training, local, and bot matches are not built.
export function matchReportFromDedicatedResult(result, { server } = {}) {
  return matchReportFromDedicated(result, { server });
}

export { matchReportFromDedicated };
