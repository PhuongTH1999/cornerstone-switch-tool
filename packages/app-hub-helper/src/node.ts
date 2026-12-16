// Which Node.js each part needs. The helper's own minimum is checked at the top of the bundle (build.mjs).

/** From "engines" of appium 4: each line from this version on; the last one also for everything newer. */
const APPIUM: Array<[major: number, minor: number, patch: number]> = [[22, 22, 2], [24, 15, 0], [26, 0, 0]]
export const APPIUM_NODE = 'Appium cần Node.js 22.22.2, 24.15 hoặc từ 26 trở lên'

export function fitsAppium(version: string): boolean {
  const [major, minor, patch] = version.split('.').map(Number)
  const last = APPIUM[APPIUM.length - 1]
  if (major > last[0]) return true
  const line = APPIUM.find(a => a[0] === major)
  return !!line && (minor > line[1] || (minor === line[1] && patch >= line[2]))
}
