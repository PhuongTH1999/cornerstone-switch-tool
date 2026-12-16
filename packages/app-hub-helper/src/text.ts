/** Text from a tool, a phone or a file name, safe to print: no control characters, so it cannot move the cursor or hide a line. */
export const clean = (text: string): string => text.replace(/\p{Cc}/gu, '')

/** npx puts folders of packages first on the PATH: a command there must not stand in for the person's own npm, adb or claude. */
export const withoutPackageBins = (path: string): string => path.split(':').filter(entry => !/(^|\/)node_modules\/\.bin\/*$/.test(entry)).join(':')
