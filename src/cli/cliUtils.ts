/**
 * Shared CLI helper utilities for argument parsing, workspace directory resolution,
 * and consistent `--json` vs human-readable output.
 */

export function splitCsv(value: unknown): string[] {
  if (!value) return []
  return String(value)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

export function resolveRepoDir(dirArg: unknown): string {
  return typeof dirArg === 'string' && dirArg.trim() ? dirArg.trim() : process.cwd()
}

export function printJsonOrText(
  isJson: boolean,
  payload: unknown,
  renderText: () => void,
): void {
  if (isJson) {
    console.log(JSON.stringify(payload, null, 2))
    return
  }
  renderText()
}
